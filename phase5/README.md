# Phase 5 · M1+M2+M3 — giao diện web thay CLI

Thay `BrowserReviewer` (dựng server mới mỗi lượt rồi tắt) bằng **một server sống lâu**: pipeline
đặt ảnh captcha vào `ReviewHub` rồi `await`, trang web đang mở nhận qua SSE, người bấm nút thì
Promise được đánh thức. Xong lượt: server parse HTML bằng `phase3/result-parser.ts`, đẩy bảng lên
màn hình, nút Xuất CSV tải file `toCsv()` dựng sẵn.

Màn hình thứ hai — **chạy hàng loạt** — bọc `BatchRunner` của Phase 4: kéo thả file mã số thuế,
bấm Chạy, xem bảng đếm cập nhật liên tục, bấm Dừng bất cứ lúc nào rồi chạy tiếp đúng chỗ đang dở.

> Trạng thái: **M1 + M2 + M3 xong** (51/51 test, typecheck sạch) — đã thay được cả
> `npx tsx run.ts <MST>` lẫn `npm run ingest / work / export`.
> Kế hoạch đầy đủ: [`../PHASE5_PLAN.md`](../PHASE5_PLAN.md).

## Chạy

```bash
# Cửa sổ 1 — dịch vụ OCR (như Phase 3)
cd phase3 && npm run ocr

# Cửa sổ 2
cd phase5 && npm install && npm start      # → http://127.0.0.1:8790 (tự mở trình duyệt)
```

**Tra 1 mã:** nhập MST → **Bắt đầu** → ảnh captcha thật hiện lên kèm mã OCR đọc được → sửa nếu cần
→ **Đồng ý** (hoặc Enter). Không byte nào được POST lên cổng thuế trước khi bạn bấm.

**Chạy hàng loạt:** kéo thả file `.csv`/`.txt` (mỗi dòng một mã) vào ô nạp → **Chạy**. Bảng đếm tự
cập nhật; **Dừng** dừng sau khi xong mã đang chạy; bấm **Chạy** lại là đi tiếp đúng chỗ đang dở.
Tắt server giữa chừng cũng vậy — trạng thái nằm trong CSDL, không nằm trong trang web.

| Biến | Ở đâu | Ý nghĩa |
|---|---|---|
| `UI_PORT` | `phase5/.env` | Cổng giao diện (mặc định 8790) |
| `REVIEW_TTL_SEC` | `phase5/.env` | Hết hạn ⇒ tự Bỏ qua. **Đang là số tạm — xem "Đo TTL"** |
| `NO_OPEN=1` | `phase5/.env` | Không tự mở tab (chạy nền/kiểm thử) |
| `SOLVER` `REVIEW` `CAPTCHA_LEN` `PROXY_URL` `MAX_TRIES` `DELAY_MS` | `phase3/.env` | Y như Phase 3, **không** khai lại ở đây |
| `DB_PATH` `RPM_LIMIT` `MAX_ATTEMPTS` `LEASE_SEC` `CONCURRENCY` | `phase4/.env` | Y như Phase 4 |

`REVIEW=off npm start` ⇒ chạy tự động hoàn toàn, giao diện chỉ để xem log. `REVIEW=mismatch` ⇒
chỉ hỏi khi OCR đọc lệch độ dài. **Lô lớn thì dùng một trong hai** — `review:always` nghĩa là bạn
phải ngồi bấm cho từng mã, và mỗi lượt chỉ sống vài chục giây (giao diện có cảnh báo sẵn).

> ⚠️ **Dùng chung CSDL với CLI Phase 4.** `DB_PATH` tương đối được neo vào `phase4/`, nên
> `phase4/mst.db` là cùng một file dù bạn chạy bằng CLI hay giao diện. Đường dẫn thật được in ra
> lúc khởi động — nếu nó không phải file bạn nghĩ thì thấy ngay dòng đầu tiên.
>
> **Đừng chạy CLI `npm run work` song song với giao diện**: `RPM_LIMIT` là trần của *một tiến
> trình*, hai tiến trình = bắn gấp đôi lên server thuế mà không ai biết.

## Kiến trúc — ai chịu trách nhiệm gì

| File | Việc | Không được làm |
|---|---|---|
| `review-hub.ts` | **Nơi duy nhất** giữ lượt đang chờ: `reviewId`, TTL, resolve đúng 1 lần | Không biết gì về HTTP |
| `web-reviewer.ts` | `implements Reviewer` của Phase 3 — 3 dòng, cầu nối | Không chuẩn hoá chuỗi (việc của `ReviewSolver`) |
| `session.ts` | Một lượt tra + chặn bấm hai lần + gọi `parseResultTable`/`toCsv` của Phase 3 | Không import `phase1/` (để test chạy không mạng) |
| `batch.ts` | Bọc `BatchRunner` Phase 4: đổ log ra SSE, báo mốc nghỉ 429, cho Dừng cắt ngang backoff | Không SQL — mọi thứ qua interface `Store` |
| `server.ts` | Dịch HTTP ↔ hub/pipeline, SSE, file tĩnh, chặn CSRF/rebinding | Không SQL, không `got(`, không tự parse HTML |
| `public/app.js` | **Chỉ vẽ và gửi nút bấm** | Không parse HTML, không dựng CSV, không suy luận nghiệp vụ |
| `main.ts` | Điểm chạy thật: `makeSolver(new WebReviewer(hub))` | — |

### Giao diện: khác gì bản demo

`public/` dựng từ `../mst-captcha-ui-demo.html`, giữ nguyên bố cục và bảng màu. Bỏ mọi thứ demo
mô phỏng: `<canvas>` vẽ captcha giả → `<img>` từ **đúng buffer** solver nhận (I2); `fakeOCR()` →
mã thật; `buildRows()` → bảng do server parse; CSV ghép trong JS → `GET /api/export.csv`.

Hai thứ của demo **không thể tồn tại ngoài đời** và đã bị bỏ hẳn: nút "👁 Xem đáp án" và dải ký tự
tô xanh/vàng theo đáp án — đáp án captcha chỉ server thuế biết. Dải ký tự nay đánh dấu ô **vàng**
cho ký tự dễ đọc nhầm (`0/O`, `1/l`, `5/S`…) để người soi kỹ trước khi gửi.

Ô chọn "Bộ đọc" cũng bị bỏ: solver dựng một lần lúc khởi động theo `phase3/.env`. Muốn đổi thì sửa
`.env` rồi khởi động lại — thà thiếu một nút còn hơn có nút không làm gì.

**Thay đổi duy nhất ở phase cũ:** `phase3/config.ts` — `makeSolver()` nhận thêm tham số `reviewer?`
(tuỳ chọn, mặc định giữ nguyên hành vi cũ). Nhờ vậy quy tắc `REVIEW`/`CAPTCHA_LEN`/`CAPTURE` vẫn chỉ
tồn tại ở một chỗ. `phase1/pipeline.ts`, `phase3/solvers/*`, `phase4/*`: **không đụng**.

## Đo TTL — đo, đừng đoán

`REVIEW_TTL_SEC=90` hiện là **số tạm**. Đo thật:

```bash
npm run measure -- 0101248141           # mốc 0,15,30,60,120 giây
TTL_STEPS=45,60,75 npm run measure      # thu hẹp quanh ngưỡng nghi ngờ
```

Người gõ mã **ngay**, script cố tình chờ N giây mới POST. Mốc nhỏ luôn `SUCCESS` mà mốc lớn
`CAPTCHA_WRONG` lặp lại ⇒ đó là ngưỡng hết hạn. Chạy mỗi mốc ≥3 lần (một lần sai có thể chỉ do
đọc nhầm ký tự). Chép bảng kết quả vào `PHASE5_PLAN.md §M1` rồi chốt `REVIEW_TTL_SEC` **dưới** ngưỡng đó.

## Test

```bash
npm test        # 51 test, 0 request mạng (pipeline giả + hub thật + SQLite thật + HTML thật đã lưu)
                # gồm test/tls-ca.test.ts — canh cert bù chuỗi TLS của cổng thuế còn hạn/đúng
npm run typecheck
```

Điều được kiểm: tab cũ bấm ⇒ 409 và lượt hiện tại **không** hề hấn · double-click chỉ tính một lần ·
hết TTL tự bỏ qua · ảnh lên web là **đúng buffer** solver nhận (I2) · mã người sửa tới pipeline
**không bị ép hoa** · parse đúng HTML thật (kể cả dòng chi nhánh `…-001`) · CSV có **3 byte BOM**
kiểm ở mức byte · `NOT_FOUND` không bị coi là lỗi · Origin lạ ⇒ 403 · file ngoài danh sách trắng ⇒ 404 ·
server chỉ nghe 127.0.0.1 · mọi `id` trong `app.js` tồn tại thật và mã mô phỏng của demo không quay lại.

Riêng phần batch được kiểm trên **SQLite thật** (`:memory:`): nạp lại không nhân bản · `not_found`
không bị bắn lại lần sau · Dừng không để `in_progress` treo · chạy tiếp không làm lại mã đã xong
(đếm số lần gọi pipeline) · 429 báo mốc nghỉ và Dừng cắt ngang được backoff 60s.

## Giới hạn hiện tại (M4 trở đi)

- Chưa có màn hình xem `raw_responses` / lọc mã `failed`·`needs_captcha` — đó là M4.
- CSV "toàn bộ" **không** có dòng chi nhánh (`…-001`): Phase 4 cất chúng ở `taxpayer_branches`.
  CSV của màn hình "tra 1 mã" thì có, vì nó xuất đúng bảng đang hiển thị.
- Mỗi lần chỉ tra được một mã ở màn hình 1; batch thì `CONCURRENCY` bị ép về 1 khi đang bật người duyệt.
- Chỉ chạy ở máy bạn. **Đừng** mở ra internet: ai vào được là tra cứu được bằng IP của bạn.
