# Luồng chạy thật: giữ đúng 1 connection thay vì nhiều worker — và đánh giá scale 100–1000 MST

> Tài liệu này giải thích **cơ chế thật** đứng sau §2.4 của `ARCHITECTURE.md` bằng chính luồng code
> đang chạy (`phase5/`), kèm bằng chứng thực nghiệm thu được ngày 2026-07-22, và đánh giá mức effort
> cần thiết nếu scale lên 100–1000 MST. Không phải tài liệu thiết kế mới — chỉ diễn giải lại những gì
> đã cắm vào `phase1/pipeline.ts`, `phase4/worker.ts`, `phase5/` cho một use case cụ thể.

## 1. Ngộ nhận cần bỏ: "chạy nhiều worker để tăng cơ hội trúng node"

Trực giác tự nhiên khi thấy captcha "nhập đúng vẫn sai" là: mở nhiều worker/nhiều phiên song song,
worker nào may mắn trúng node giữ đáp án thì thắng. **Ngộ nhận này sai ở gốc**, vì hai lý do đã đo được
(§1.5/§2.4 ARCHITECTURE.md):

1. Đáp án captcha bị khoá vào **1 node cụ thể** — chính là node đã phục vụ ảnh cho **phiên đó**. Một
   worker khác, dù chạy song song, đang tự lấy ảnh + đáp án CỦA RIÊNG NÓ trên node CỦA RIÊNG NÓ — không
   worker nào "giúp" worker khác trúng đúng node của captcha đang cầm. Nhiều worker = nhiều lượt tra
   ĐỘC LẬP chạy song song (tăng **thông lượng**), không phải nhiều lần thử cho CÙNG một captcha.
2. Muốn 1 lượt tra tự nó trúng node cao, thứ quyết định là **giữ nguyên 1 kết nối TCP** xuyên suốt GET
   captcha → POST — đo được 100% (N=15, độ trễ ~0ms) so với 7% (mở connection mới mỗi request), bất kể
   cookie giống hệt nhau. Đây là chuyện **transport của MỘT lượt**, không phải chuyện **có bao nhiêu
   worker**.

⇒ Sửa đúng chỗ là **tái sử dụng connection trong `MstLookupPipeline`** (một agent/socket dính theo
proxy key, sống xuyên nhiều lượt của cùng 1 pipeline — §2.4), KHÔNG PHẢI tăng `CONCURRENCY`.
`CONCURRENCY` vẫn có chỗ dùng (tăng thông lượng khi có nhiều proxy/IP hợp lệ), nhưng nó không giải
quyết bài toán "trúng node" — bài toán đó nằm ở tầng connection của từng lượt riêng lẻ.

## 2. Luồng chạy thật qua code (`phase5/`, đúng cái đang chạy trên máy bạn)

```mermaid
sequenceDiagram
    autonumber
    participant Main as phase5/main.ts
    participant Pipe as MstLookupPipeline (phase1/pipeline.ts)
    participant Pool as ConnectionPool (§2.4)
    participant BC as BatchController (phase5/batch.ts)
    participant BR as BatchRunner (phase4/worker.ts)
    participant SITE as tracuunnt.gdt.gov.vn

    Main->>Pipe: new MstLookupPipeline(solver, maxTries, delayMs) — TẠO 1 LẦN DUY NHẤT
    Note over Pipe,Pool: pipeline sở hữu 1 ConnectionPool riêng, sống suốt vòng đời process
    Main->>BC: new BatchController({ pipeline, reviewActive: solver.name.startsWith('review:') })
    Note over BC: reviewActive=true (đúng trường hợp bạn đang chạy) ⇒ ÉP concurrency=1
    BC->>BR: new BatchRunner(store, pipeline, limiter, opts) — CÙNG 1 pipeline

    loop mỗi target claim được
        BR->>Pipe: pipeline.lookup({ mst })
        Pipe->>Pool: connections.get(proxy) — LẤY LẠI agent đã cache (không tạo mới)
        Pipe->>SITE: GET trang (agent cũ, cùng socket nếu còn sống)
        Pipe->>SITE: GET captcha.png (CÙNG socket)
        Pipe->>Pipe: solver.solve(bytes) — ddddocr đề xuất, NGƯỜI duyệt qua WebReviewer (TỐN THỜI GIAN THẬT)
        loop tới khi trúng node HOẶC hết maxTries HOẶC 429
            Pipe->>SITE: POST (CÙNG socket, cùng agent)
        end
        Pipe-->>BR: { kind, tries, node, html }
    end
```

Điểm mấu chốt: **agent trong `ConnectionPool` không bị huỷ sau mỗi lượt** — nó nằm lại trong `Map`,
sẵn sàng cho lượt `.lookup()` kế tiếp của CÙNG pipeline. Đây chính là "giữ đúng node đầu" mà bạn hỏi:
không phải ghim theo tên node (không làm được — §1.5), mà là **không bao giờ chủ động đóng kết nối**
trừ khi bản thân nó chết hoặc bị trượt.

### 2.1. Vì sao hôm nay KHÔNG bị lỗi "nhiều worker giẫm chân nhau" dù có known-gap ở §7.6

`ARCHITECTURE.md` §7.6 đã ghi nhận: `phase4/worker.ts` `main()` dùng CHUNG 1 `MstLookupPipeline` cho
mọi worker khi `CONCURRENCY>1` — về lý thuyết sẽ làm các worker tranh chấp cùng 1 connection.
**`phase5/batch.ts` dòng 53** đã tự vô hiệu hoá rủi ro này cho đúng chế độ bạn đang chạy:

```ts
this.concurrency = deps.reviewActive ? 1 : wanted;   // review đang bật ⇒ LUÔN ép concurrency=1
```

Vì solver hiện tại là `review:always(ddddocr)` (người phải duyệt từng captcha), `BatchController` tự ép
`concurrency=1` — nên "known-gap chia sẻ pipeline giữa nhiều worker" **không xảy ra** ở chế độ này (chỉ
có đúng 1 `BatchRunner`, dùng đúng 1 `pipeline`, không ai tranh chấp ai). Gap đó CHỈ thật sự phát sinh
khi bạn chuyển sang `REVIEW=off` **và** đặt `CONCURRENCY>1` cùng lúc — xem §4.2.

## 3. Bằng chứng thực nghiệm hôm nay (2026-07-22, phase5, proxy Bright Data)

```
[lượt 1] gửi mã "3w7n8" …
KIND=RATE_LIMITED | node=19ciqlrd2 | POST tries=5
⏸ Bị chặn vì gọi quá dày (429).
```

Đọc kết quả này:

- **5 lần POST rồi mới bị 429** (không phải trúng ngay lần 1) — khớp với những gì đã đo ở §1.5/Test B:
  `REVIEW=always` nghĩa là NGƯỜI phải xem ảnh + gõ/duyệt qua `WebReviewer` trước khi POST — độ trễ này
  **thật**, không phải 0ms như Test A, nên cửa sổ dính-node đã phai bớt trước khi kịp POST, cần vài lần
  thử mới trúng (hoặc chưa kịp trúng thì đã dính 429).
- **Không tách bạch được** đây là do lượt tra hôm nay THẬT SỰ cần 5 lần thử (điều kiện sạch), hay do nó
  **cộng dồn** vào ~200 request đã bắn trong phiên khảo sát trước đó (curl/Node test §1.5) — WAF nhiều
  khả năng đếm theo cửa sổ thời gian trượt (rolling window) trên IP/phiên, không phải riêng theo từng
  lượt gọi. Vì proxy Bright Data mới được bật lần đầu ở lượt này (khác IP so với các khảo sát trước,
  vốn đi thẳng không proxy), có thể ngân sách của IP proxy này còn nguyên — nghĩa là 5-POST-rồi-429 có
  thể phản ánh khá sát ngưỡng THẬT của chính IP proxy đó, đáng tin hơn ước lượng lý thuyết.
- ⇒ **Không nên suy ra một con số "ngưỡng an toàn" chắc chắn từ 1 lượt dữ liệu.** Cần đo lại sau khi
  nghỉ đủ lâu, với `REVIEW=off` hoặc `mismatch` (bỏ độ trễ người duyệt) để tách bạch hai biến: (a) độ
  trễ solver và (b) ngưỡng 429 thật của IP.

## 4. Đánh giá scale lên 100–1000 MST

### 4.1. Điều kiện tiên quyết: đổi chế độ REVIEW

`REVIEW=always` (đang chạy) **không scale được** lên hàng trăm/nghìn mã theo thiết kế — mỗi captcha
cần một người ngồi bấm duyệt trong tối đa 90s (`REVIEW_TTL_SEC`), và độ trễ người duyệt lại chính là
thứ ăn mòn lợi ích connection-affinity vừa đo ở §3. Để chạy hàng trăm/nghìn mã không cần người canh:

| Chế độ | Phù hợp khi | Tác động tới connection-affinity |
|---|---|---|
| `REVIEW=off` | Tin OCR (ddddocr) hoàn toàn, chấp nhận vài % đọc sai | Solver ~vài trăm ms ⇒ gần điều kiện Test A (độ trễ thấp) ⇒ tỉ lệ trúng node cao nhất |
| `REVIEW=mismatch` | Muốn lưới an toàn nhẹ | Chỉ dừng lại hỏi người khi độ dài đọc được lệch — đa số lượt vẫn nhanh như `off` |
| `REVIEW=always` (hiện tại) | Chạy thử/giám sát thủ công vài mã | KHÔNG dùng cho batch lớn — đã thấy hệ quả ở §3 |

**Effort: THẤP** — đây là đổi 1 biến môi trường (`REVIEW=off` hoặc `REVIEW=mismatch`), không sửa code.

### 4.2. `CONCURRENCY` — chỉ cần khi muốn nhanh hơn 1 luồng, và cần dứt điểm known-gap trước

Nếu chạy `CONCURRENCY=1` (mặc định): mỗi worker DUY NHẤT, không có rủi ro chia sẻ connection sai —
chạy được ngay, không cần sửa gì thêm.

Nếu muốn `CONCURRENCY>1` **cùng với** `REVIEW=off` (batch tự động, nhiều luồng song song): known-gap ở
§7.6 ARCHITECTURE.md sẽ thật sự phát sinh (`BatchController`/`BatchRunner` lúc đó KHÔNG ép về 1 nữa —
xem điều kiện `deps.reviewActive` ở §2.1). Hai lựa chọn, effort khác nhau:

1. **Sửa code (effort THẤP-TRUNG BÌNH, ~vài chục dòng):** tách mỗi worker một `MstLookupPipeline`
   riêng (mỗi cái tự có `ConnectionPool` riêng) thay vì dùng chung 1 instance — đúng như known-gap đã
   ghi. Cần sửa ở `phase4/worker.ts main()` (hoặc chỗ tương đương trong `phase5`) để gọi
   `makeRealPipeline()`/`new MstLookupPipeline(...)` MỘT LẦN MỖI WORKER thay vì 1 lần dùng chung.
2. **Không sửa code — chạy nhiều PROCESS riêng biệt (effort THẤP nhất, vận hành thuần tuý):** mỗi
   process `phase4/worker.ts` (hoặc `phase5`) chạy với `CONCURRENCY=1` + 1 `PROXY_URL` riêng ⇒ mỗi
   process tự có `MstLookupPipeline`/`ConnectionPool` RIÊNG một cách tự nhiên (vì mỗi process có bộ
   nhớ riêng) — không đụng dòng code nào, chỉ cần N cửa sổ terminal (hoặc N tiến trình nền) + N proxy.

Với quy mô 100–1000 mã, phương án 2 (nhiều process, mỗi process 1 proxy) là đủ và rẻ nhất về effort kỹ
thuật — cái đắt hơn là **có đủ proxy hợp lệ để mỗi process đi một lối ra riêng** (I5).

### 4.3. Ước lượng thông lượng (CÓ ĐIỀU KIỆN — cần đo lại để chốt số, xem §3)

Giả định: `REVIEW=off`, solver `ddddocr` (~vài trăm ms), 1 proxy, `CONCURRENCY=1`, mỗi lượt trung bình
~1.5–2 lần POST (tốt hơn baseline ~4 lần cũ nhờ connection-pool, nhưng không hẳn 1.0 vì vẫn có % trượt
tự nhiên đã đo ở §1.5) + 2 GET ⇒ ~3.5–4 request/lượt.

| Quy mô | Ước lượng thời gian (1 proxy, nhịp thận trọng) | Effort triển khai |
|---|---|---|
| 100 MST | Vài chục phút tới ~1 giờ nếu chạy nhịp độ thận trọng hơn mặc định hôm nay (khuyến nghị hạ `RPM_LIMIT` xuống ~10 thay vì 20, sau bài học §3) | THẤP — chạy thẳng `phase4/worker.ts` hoặc `phase5` sẵn có, không cần sửa code |
| 1.000 MST | Khoảng vài giờ trên 1 proxy; rút ngắn còn ~1 buổi nếu chạy 3–5 process song song (mục 4.2, phương án 2) với từng proxy riêng | THẤP–TRUNG BÌNH — chủ yếu là cấu hình + có đủ proxy, không cần kiến trúc mới |

⚠️ **Đừng tin số phút/giờ ở trên là con số đo được** — đây là ước lượng dựa trên baseline cũ + lý
thuyết connection-pool, CHƯA có một lượt đo sạch (không cộng dồn với khảo sát trước, không lẫn độ trễ
người duyệt) để xác nhận. Khuyến nghị: sau khi hết thời gian nghỉ 429, chạy thử **10–20 mã** với
`REVIEW=off`, `RPM_LIMIT` thấp (~10), rồi đo lại avg-POST/lượt + có bị 429 không, trước khi cam kết
chạy 100 hay 1.000 mã thật.

## 5. Kết luận

- Cơ chế đúng là **giữ 1 connection cho MỖI pipeline/worker**, không phải mở nhiều worker để "thử vận
  may" trúng node — hai chuyện độc lập nhau (transport của 1 lượt vs. thông lượng của N lượt song
  song).
- Chế độ đang chạy hôm nay (`REVIEW=always`) an toàn với known-gap §7.6 (tự ép về 1 worker) nhưng
  **không phù hợp cho batch 100–1.000 mã** — cần chuyển `REVIEW=off`/`mismatch` trước.
- Effort tổng thể để scale 100–1.000 mã: **THẤP**, chủ yếu là cấu hình (`REVIEW`, `RPM_LIMIT`) + đủ
  proxy nếu muốn chạy nhiều process song song; sửa code chỉ cần thiết nếu muốn `CONCURRENCY>1` trong
  MỘT process duy nhất.
- Việc cần làm NGAY trước khi cam kết số liệu: nghỉ đủ lâu rồi đo lại bằng lô nhỏ (10–20 mã) sạch, tách
  bạch được ảnh hưởng của độ trễ người duyệt và ngưỡng 429 thật của proxy đang dùng.
