# Kiến trúc Pipeline Tra cứu MST — tracuunnt.gdt.gov.vn

> Thiết kế theo phong cách Crawlee (SessionPool, ProxyConfiguration, Router, Template Method + Strategy).
> Mục tiêu: tra cứu thông tin người nộp thuế (dữ liệu **công khai**) một cách ổn định, giải quyết triệt để lỗi
> "captcha nhập đúng vẫn báo sai".
>
> **Đây là tài liệu TRỤC** — mô tả phần *không đổi* xuyên suốt mọi phase. Các phase chỉ thay
> **linh kiện cắm vào** trục này. Xem [§6 Kết nối giữa các phase](#6-kết-nối-giữa-các-phase) trước
> nếu bạn muốn biết mảnh nào thuộc phase nào.

### Bản đồ tài liệu & mã nguồn

| Tài liệu | Nội dung | Mã nguồn tương ứng |
|---|---|---|
| [**HUONG-DAN-CHAY.md**](./HUONG-DAN-CHAY.md) ⭐ | **Chỉ muốn chạy được?** Hướng dẫn từng bước cho người mới hoàn toàn | — |
| **ARCHITECTURE.md** (file này) | Cơ chế trang thật, R1/R2/R3, 5 tầng, **bất biến I1–I5**, trục xuyên phase | — |
| [PHASE1_RUNBOOK.md](./PHASE1_RUNBOOK.md) | Runbook chứng minh & nghiệm thu Phase 1 (người gõ) | `phase1/pipeline.ts`, `phase1/A_happy_path.sh`, `phase1/bench.ts` (đo trung bình POST/lượt — §2.3) |
| [PHASE3_PLAN.md](./PHASE3_PLAN.md) | Kế hoạch Phase 3 (đưa lên trước): AI đọc + Playwright, chia **Giai đoạn 1 / 2** | `phase3/` |
| [phase3/README.md](./phase3/README.md) | Hướng dẫn chạy + AC + test plan Giai đoạn 1 | `phase3/solvers/`, `phase3/run.ts` |
| [PHASE4_PLAN.md](./PHASE4_PLAN.md) | Kế hoạch Phase 4: **CSDL + chạy hàng loạt + resume** (xem §7 file này) | `phase4/` |
| [phase4/README.md](./phase4/README.md) | Hướng dẫn chạy batch, `.env`, đổi SQLite ⇄ PostgreSQL | `phase4/store.ts`, `phase4/worker.ts` |
| [PLAN.md](./PLAN.md) | Tổng quan 3 phase (bản gốc) | — |
| [BAO-CAO-NGUOI-MOI.md](./BAO-CAO-NGUOI-MOI.md) | Giải thích cho người mới | — |

---

## 0. Nguyên tắc sử dụng có trách nhiệm (đọc trước)

Đây là cổng công khai của Tổng cục Thuế, dữ liệu tra cứu là công khai. Pipeline này chỉ hợp lệ khi:

- **Tôn trọng hạ tầng**: giới hạn tốc độ (rate limit), thêm delay ngẫu nhiên, chạy tối đa vài luồng — không được biến thành DoS lên server chính phủ.
- **Tuân thủ ToS/robots.txt**: kiểm tra `https://tracuunnt.gdt.gov.vn/robots.txt` và điều khoản trước khi chạy quy mô lớn.
- **Ưu tiên kênh chính thức**: nếu Tổng cục Thuế / cơ quan có API chính thức cho nghiệp vụ (vd. eKYC, xác thực MST), dùng kênh đó thay vì scraping.
- Tài liệu này phục vụ mục đích truy cập dữ liệu công khai hợp pháp (vd. xác thực MST trong quy trình KYC doanh nghiệp), **không** nhằm né tránh phát hiện cho mục đích lạm dụng.

---

## 1. Kết quả khảo sát trang thật (bằng chứng, không phải giả định)

Khảo sát trực tiếp `GET https://tracuunnt.gdt.gov.vn/tcnnt/mstdn.jsp` ngày 2026-07-20:

### 1.1. Cookie do server set (response headers thật)

```
Set-Cookie: SCOUTER=z1r0fqg1b8h7bt; Expires=...              # APM monitoring (SCOUTER)
Set-Cookie: JSESSIONID=000073-RffIaFsBnjiyn_UmueTU:19ciqlppd; Path=/   # session + node id
Set-Cookie: TS0151a243=011c0ae7...; Path=/; Domain=.tracuunnt.gdt.gov.vn  # F5 BIG-IP WAF cookie
Strict-Transport-Security: max-age=16070400; ...
```

- `JSESSIONID` có **định danh node cluster** nhúng trong giá trị (tiền tố `000073-`, hậu tố `:19ciqlppd`) → có **nhiều backend node**.
- `TS0151a243` là cookie đặc trưng của **F5 BIG-IP ASM (WAF)** — vừa làm bảo mật/bot-detection, vừa tham gia routing/affinity.
- ⇒ Đây là hệ thống **load-balanced + WAF**, khớp chính xác giả thuyết **Node Affinity**.

### 1.2. Cấu trúc form (HTML thật)

```html
<form action="" method="post" name="myform">
  <input type="hidden" name="cm" value="cm">
  <input type="text" name="mst">        <!-- Mã số thuế (bắt buộc) -->
  <input type="text" name="fullname">   <!-- Tên tổ chức/cá nhân -->
  <input type="text" name="address">    <!-- Địa chỉ -->
  <input type="text" name="cmt">         <!-- Số CMND/CCCD người đại diện -->
  <input type="text" name="captcha" id="captcha" autocomplete="off">  <!-- Mã xác nhận (bắt buộc) -->
  <img height="35" src="/tcnnt/captcha.png?uid=" />
  <input type="button" class="subBtn" onclick="search();" />
</form>
```

- `action=""` → POST về chính `mstdn.jsp`, `method=post`.
- Nút bấm gọi JS `search()` → cuối cùng chỉ `document.myform.submit()`.
- **`captcha.png?uid=` có tham số `uid` RỖNG** → captcha **không** gắn theo `uid`, mà gắn **theo session cookie (JSESSIONID)**.

### 1.3. Hành vi captcha (thí nghiệm thật)

GET `/tcnnt/captcha.png?uid=` **3 lần liên tiếp trong cùng một session** → 3 ảnh có **MD5 khác nhau hoàn toàn**:

```
cap1.png  a8a1e4ec48b99f2d2f3958e0060038c0
cap2.png  fb1966684cfb27f8cdbd9b7728b948fe
cap3.png  31dbb4c5503a8382f44f3997a6ff6ed3
```

⇒ **Mỗi lần tải ảnh captcha, server sinh mã mới và GHI ĐÈ giá trị captcha lưu trong session.**

### 1.4. Captcha PHÂN BIỆT HOA/THƯỜNG (đo được 2026-07-21)

Ảnh captcha dùng **chữ thường** + chữ số (đã thấy: `76kpb`, `r5w7b`, `23dy8`, `b7hyd`, `myrrh`).
Thí nghiệm: đọc **đúng** mã nhưng gửi lên dạng IN HOA (`76KPB`) ⇒ server trả `CAPTCHA_WRONG`
**dù đã trúng đúng node giữ mã** (`POST tries=1`) và chỉ mất **3–4 giây** từ lúc tải ảnh.

⇒ **So khớp captcha là exact-string CÓ phân biệt hoa/thường.** Đây là bất biến **I6** (§3.0).
Đó cũng là lý do Phase 1 (`return ans.trim()`, giữ nguyên chữ) đạt ≥99%, còn bản Phase 3 đầu
tiên — có thêm `.toUpperCase()` — sai 100% dù OCR đọc đúng.

### 1.5. Khảo sát connection affinity (đo trực tiếp, 2026-07-22)

Khảo sát trực tiếp bổ sung (curl + Node `https.Agent` + `got@13` thật, ~200 request tới
`tracuunnt.gdt.gov.vn`, throttle 1.5-2s/lượt) để trả lời câu hỏi: **cái gì thật sự quyết định việc
GET captcha và POST có rơi vào cùng 1 backend node hay không** — cookie (JSESSIONID/`TS...`) hay kết
nối TCP?

**Test A — cô lập biến, N=15/nhánh, độ trễ ~0ms, CÙNG 1 cookie jar (đầy đủ JSESSIONID + `TS0151a243`
+ `TS2ec19012027` + `SCOUTER`) ở cả hai nhánh, biến DUY NHẤT = có tái dùng TCP connection hay không:**

| Nhánh | Giữ nguyên node |
|---|---|
| `reuse=true` (giữ 1 socket) | **15/15 (100%)** |
| `reuse=false` (mở socket mới mỗi request, cookie y hệt) | **1/15 (7%)** |

⇒ **Connection-driven, KHÔNG PHẢI cookie-driven.** Cookie (kể cả cookie F5 ASM tưởng là persistence
cookie) không quyết định routing ở site này — chỉ việc giữ nguyên kết nối TCP mới quyết định.

**Test B — idle vs. heartbeat, N=6/nhánh, độ trễ 8000ms (mô phỏng thời gian giải captcha thật), luôn
giữ 1 connection:**

| Nhánh | Giữ nguyên node |
|---|---|
| idle (không làm gì trong lúc chờ) | 3/6 (50%) |
| heartbeat (chạm nhẹ ~1.5s/lần, KHÔNG gọi lại `captcha.png`) | 4/6 (67%) |

N=6 quá nhỏ để khẳng định heartbeat tốt hơn idle có ý nghĩa thống kê, nhưng CẢ HAI đều cao hơn hẳn
baseline "mở connection mới" (7% ở Test A) — điểm quan trọng nhất: **chỉ cần giữ nguyên 1 connection
TCP xuyên suốt (kể cả hoàn toàn idle) đã giữ được ~50% xác suất trúng ở độ trễ 8 giây thực tế**, tốt
hơn nhiều so với việc mở connection mới mỗi lần.

**got-reuse-check — kiểm chứng bằng chính driver thật (`got@13`, không phải mô phỏng), N=4, độ trễ
6000ms:** đọc `response.request.reusedSocket` (API chính thức của `got`, forward từ
`http.ClientRequest.reusedSocket` của Node) song song với việc JSESSIONID có bị cấp lại không:

```
trial 1-4: reusedSocket=true (connection KHÔNG hề chết) NHƯNG jsessionReissued=true (node đổi) — 4/4
```

⇒ **Bác bỏ giả thuyết "socket chết là nguyên nhân duy nhất".** Client-side connection được xác nhận
vẫn sống (không bị đóng/thay — đo bằng API chính thức, không phải suy đoán), nhưng backend vẫn đổi.
Cơ chế thật nhiều khả năng nằm ở tầng F5-to-backend connection pool (kiểu OneConnect), chọn lại
backend theo elapsed time, tách biệt một phần khỏi việc client có giữ được connection hay không.

**Hai giả thuyết khác đã thử và BÁC BỎ bằng dữ liệu (không dùng, để không lặp lại công khảo sát):**

- *"Có 1 node mặc định cố định luôn nhận response"*: mẫu N=6 độc lập cho node "trượt" rải đều
  (rd2×3/ppd×1/l0q×1), không dồn về 1 node — và dù có dồn thật, cũng không có lever nào để CHỌN node
  theo tên từ phía client (chỉ có 1 hostname công khai, LB tự quyết định nội bộ).
- *"Check `reusedSocket` ngay trước POST để bỏ captcha chết sớm, khỏi tốn 1 nhịp solve+POST"*: đã test
  trực tiếp bằng `got` thật (bảng trên) — tín hiệu này KHÔNG dự đoán được trúng/trượt ở độ trễ thực tế
  (`reusedSocket=true` xảy ra ở CẢ lượt trúng lẫn lượt trượt), nên không dùng được làm "early-exit".

⇒ **Kết luận dùng cho §2.4 và I1/I3 (§3.0):** vẫn không có cách nào target đích danh 1 node từ client;
nhưng giữ 1 connection dính (đặc biệt ở độ trễ thấp) là đòn bẩy thật, đo được, và là cơ sở cho chiến
lược batch-level connection persistence ở §2.4.

---

## 2. Nguyên nhân gốc của lỗi "nhập đúng vẫn sai"

Ghép các bằng chứng lại, có **3 nguyên nhân độc lập**, bất kỳ cái nào cũng đủ gây lỗi:

| # | Nguyên nhân | Cơ chế | Hệ quả |
|---|---|---|---|
| **R1** | **Captcha regenerate mỗi lần tải ảnh** | `captcha.png` ghi đè giá trị session mỗi request | Nếu ảnh bị tải >1 lần (prefetch, render lại, code OCR tải lại), mắt người thấy ảnh #1 nhưng session giữ mã của ảnh #2 → nhập "đúng" vẫn sai |
| **R2** ⭐ | **Round-robin KHÔNG dính session (nguyên nhân chính)** | Có **~4 backend node** (đã thấy: `ppd`, `rd2`, `l0q`, `o0c`) sau F5. F5 route **NGẪU NHIÊN mỗi request**, các node **KHÔNG chia sẻ / KHÔNG replicate session**. Đã test: gửi lại `JSESSIONID`/`TS` cố định **vẫn không ghim được node** (node nhảy mỗi request). Captcha lưu ở HttpSession của **node đã phục vụ ảnh (X)**; POST rơi node khác X → node đó không có mã | Mỗi POST chỉ **~1/4** khả năng trúng node X → "nhập đúng vẫn sai đa số lần" |
| **R3** | **Cookie jar không nhất quán** | GET captcha bằng jar A, POST bằng jar khác / mất `JSESSIONID`/`TS` | Chắc chắn không trúng session giữ mã → sai |

> **Chốt lại (đã kiểm chứng LIVE):** captcha khoá theo **node phục vụ ảnh** và **đổi mỗi lần tải ảnh**. Vì routing ngẫu nhiên nên **không thể ghim node bằng cookie**; lời giải là **ghim JSESSIONID của node X rồi POST lặp tới khi trúng lại X** (xem §2.2). Bất biến còn lại: *một cookie jar — tải ảnh đúng 1 lần — luôn gửi `Referer` — một proxy dính theo phiên*.
>
> **Đính chính so với bản đầu:** giả định ban đầu "F5 sticky, chỉ cần giữ cookie `TS`" là SAI. Thực tế F5 ở đây **không dính** — phải dùng chiến lược retry-until-same-node.
>
> **Đính chính lần 2 (2026-07-22, số liệu ở §1.5):** phát biểu "không thể ghim node bằng cookie" ở
> trên vẫn ĐÚNG — nhưng **CÓ THỂ ghim node bằng cách giữ nguyên 1 kết nối TCP** (connection-level,
> không phải cookie-level). Cookie (`JSESSIONID`/`TS...`) vẫn CẦN THIẾT để server nhận diện đúng phiên
> MỘT KHI request đã rơi đúng node, nhưng bản thân cookie KHÔNG quyết định request đó rơi vào node
> nào — quyết định đó nằm ở việc có tái sử dụng kết nối TCP đang có hay mở kết nối mới. Vì vậy cụm
> "ghim `JSESSIONID` của node X" ở §2.2 bên dưới nên hiểu là **"ghim BẰNG CÁCH giữ nguyên kết nối TCP
> đã lấy captcha"**, không phải "gửi lại đúng giá trị cookie". Điều này biến vòng lặp retry từ chỗ
> THUẦN TUÝ xác suất độc lập (~1/N mỗi lần) thành có đòn bẩy thật — xem chiến lược batch-level ở §2.4.

### 2.1. Sơ đồ nguyên nhân lỗi (luồng SAI — R2 round-robin)

```mermaid
sequenceDiagram
    autonumber
    participant U as Client
    participant LB as F5 (route NGẪU NHIÊN, không dính)
    participant X as Node X (l0q)
    participant Y as Node khác (rd2/ppd/o0c)

    U->>LB: GET captcha.png
    LB->>X: rơi node X → sinh mã, lưu session X
    X-->>U: ảnh + JSESSIONID(:l0q)
    Note over U: người đọc đúng mã
    U->>LB: POST captcha (gửi JSESSIONID :l0q)
    LB->>Y: F5 route NGẪU NHIÊN sang node Y ≠ X
    Note over Y: Y không có session/mã của X<br/>(node không replicate)
    Y-->>U: ❌ "Vui lòng nhập đúng mã xác nhận!" + cấp JSESSIONID mới
    Note over U,Y: đúng mã vẫn sai vì trượt node (xác suất trượt ~3/4)
```

### 2.2. Lời giải đã kiểm chứng (ghim node X + POST lặp tới khi trúng)

```mermaid
sequenceDiagram
    autonumber
    participant U as Client
    participant LB as F5 (ngẫu nhiên)
    participant X as Node X (giữ mã)
    participant Y as Node khác

    U->>LB: GET captcha.png (Referer)
    LB->>X: sinh mã, lưu session X
    X-->>U: ảnh + JSESSIONID(:X)  ← GHIM cứng cái này
    Note over U: solver ra text (người/OCR/dịch vụ), chỉ 1 lần
    loop tới khi trúng node X (tối đa N lần)
        U->>LB: POST (JSESSIONID CỐ ĐỊNH = :X)
        alt rơi node Y (F5 cấp JSESSIONID mới)
            LB->>Y: Y không nhận session X
            Y-->>U: sai + Set-Cookie JSESSIONID mới ⇒ TRƯỢT, thử lại
        else rơi trúng node X (KHÔNG cấp cookie mới)
            LB->>X: X so mã đã lưu
            X-->>U: ✅ HTML kết quả (hoặc NOT_FOUND) — captcha ĐÚNG
        end
    end
```

> Mấu chốt nhận biết: **trượt node** ⇔ response có `Set-Cookie: JSESSIONID` mới (node lạ tự tạo session); **trúng node X** ⇔ **không** có Set-Cookie JSESSIONID (X đã nhận session ta gửi). Trung bình ~4 POST là trúng; POST rất nhanh nên người/solver chỉ giải captcha **một lần**.

> ⚠️ Con số "trung bình ~4 POST" ở trên là ước lượng LÝ THUYẾT (1/xác suất trúng ≈ 1/4), **không
> phải** số đo thực nghiệm đã tổng hợp — bảng nghiệm thu 30 lượt của `PHASE1_RUNBOOK.md` §9 chỉ ghi
> tay `nodeId`/`captchaFetches`/`KIND`, không có cột tổng hợp trung bình POST. Xem §2.3 để đo thật.

### 2.3. Tối ưu bổ sung: tái sử dụng kết nối TCP (giả thuyết cơ chế đã verify — chưa đo tại đích thật)

Cơ chế F5 BIG-IP LTM (round robin, không persistence): nếu virtual server **không** bật
`OneConnect` profile, quyết định chọn backend node chỉ xảy ra **một lần mỗi kết nối TCP** — giữ 1
connection alive xuyên suốt GET captcha → POST sẽ tự ghim node, không cần vòng lặp §2.2. Đã verify
trực tiếp trên máy (Node v22.13.0, `got@13`, `https-proxy-agent@9.1.0`):

- **Nhánh KHÔNG proxy** (`phase1/pipeline.ts` không set `agent` khi gọi `makeClient()`) đã hưởng
  lợi ích này **ngay hôm nay, không cần sửa gì**: Node 19+ đổi mặc định
  `https.globalAgent.keepAlive = true`, và `got` khi không truyền `agent` sẽ để `undefined` rồi rơi
  thẳng xuống global agent của Node (không tự tạo agent riêng).
- **Nhánh CÓ proxy** trước đây thiếu: `new HttpsProxyAgent(proxyUrl)` không kèm option nào →
  `https-proxy-agent`/`agent-base` không tự set `keepAlive`, rơi về default gốc của `Agent` là
  `false`. Đã vá: `new HttpsProxyAgent(proxyUrl, { keepAlive: true })`
  (`phase1/pipeline.ts`, `makeClient()`).

**Điều CHƯA biết — chỉ đo được, không suy luận được**: liệu F5 của tracuunnt.gdt.gov.vn có bật
`OneConnect` hay không (ảnh hưởng cả 2 nhánh). Nếu KHÔNG bật, giữ 1 connection sẽ giảm số POST cần
thử về gần 1. Nếu CÓ bật (thường đi kèm F5 ASM/WAF), mỗi request vẫn re-chọn backend dù cùng
connection — đúng y hệt hiện tượng "node nhảy mỗi request" đã đo trước đây — và tối ưu này sẽ
KHÔNG có tác dụng.

**Cách đo**: `phase1/bench.ts` (`npx tsx bench.ts <mst> [N]`) chạy N lượt lookup thật (người vẫn tự
nhập captcha qua `HumanInLoopSolver`), tổng hợp trung bình POST/lượt tách theo có/không qua proxy,
ghi log thô vào `bench-log.jsonl`. Chạy 1 lượt KHÔNG `PROXY_URL` (đã sẵn keepAlive) và 1 lượt CÓ
`PROXY_URL` để so sánh. **Đây là tối ưu CỘNG THÊM, không thay thế** vòng lặp POST-retry lẫn bất
biến I1–I6 ở §3.0 — không thể chứng minh OneConnect tắt từ bên ngoài nên vòng lặp vẫn là fallback
bắt buộc.

### 2.4. Chiến lược batch-level connection persistence (2026-07-22, dựa trên §1.5)

Vòng lặp POST-lặp-tới-khi-trúng (I3) vẫn là fallback bắt buộc (§2.2) — nhưng §1.5 cho thấy nó không
cần THUẦN TUÝ dựa vào may rủi round-robin (~1/N mỗi lần, độc lập): **giữ nguyên 1 kết nối TCP xuyên
suốt cho tới khi thật sự trượt** nâng xác suất trúng của MỖI lượt thử lên rất nhiều (gần 100% ở độ trễ
thấp), và lợi ích đó không cần dừng lại ở PHẠM VI một lượt tra cứu — nó áp dụng được cho CẢ MỘT BATCH
nhiều lượt tra liên tiếp của một worker.

**Ý tưởng:** thay vì mở 1 connection MỚI cho MỖI lượt `.lookup()` (như hiện tại — xem `makeClient()`
ở §4), cache một `https.Agent`/`HttpsProxyAgent` (`keepAlive: true`) THEO TỪNG proxy key (kể cả key
"không proxy"), tạo LAZY lần đầu cần tới, và TÁI SỬ DỤNG cho mọi lượt `.lookup()` sau đó rơi vào cùng
proxy đó — thay vì huỷ đi sau mỗi lượt.

```mermaid
flowchart LR
    subgraph OLD["Trước — 1 connection / 1 lượt"]
        direction TB
        O1["lượt 1: mở connection mới → GET→captcha→POST → HUỶ connection"]
        O2["lượt 2: mở connection MỚI → GET→captcha→POST → HUỶ connection"]
        O3["lượt 3: mở connection MỚI → ..."]
    end
    subgraph NEW["Sau — 1 connection / cả batch (theo proxy key)"]
        direction TB
        N1["lượt 1: dùng connection cache[proxy] (tạo mới nếu chưa có)"]
        N2["lượt 2: TÁI SỬ DỤNG connection cache[proxy] — vẫn ấm"]
        N3["lượt 3: TÁI SỬ DỤNG — chỉ mở lại nếu I3 phát hiện trượt/connection lỗi"]
    end
    style OLD fill:#fbeaea,stroke:#c0392b,color:#000
    style NEW fill:#eafbea,stroke:#27ae60,color:#000
```

**Vì sao thiết kế này không đụng tới các bất biến khác:**

- **Không đổi nhịp xoay proxy** — `nextProxy()` vẫn xoay theo TỪNG lượt như cũ (không đổi lever phân
  tải/chống-phát-hiện theo IP, I5 giữ nguyên); chỉ khác là mỗi khi một proxy "quay lại" trong vòng
  xoay, nó dùng LẠI connection ấm của chính nó thay vì mở connection mới.
- **Không đổi vòng lặp I3** — POST vẫn được gửi và kiểm `Set-Cookie: JSESSIONID` y hệt; đó vẫn là
  cách DUY NHẤT để biết trúng/trượt (post-hoc) — không có tín hiệu nào phía client báo trước được
  trượt (đã test và bác bỏ ở §1.5). Khi trượt, vòng lặp I3 hiện có TỰ ĐỘNG trở thành fallback đúng
  như trước.
- **Không target node theo tên** — không cache theo "node X", chỉ cache theo proxy key; node nào phục
  vụ là do LB tự quyết định, đúng bản chất đã xác nhận ở §1.5.
- **Không phá I2** — mỗi lượt `.lookup()` vẫn là 1 phiên/captcha MỚI (cookie jar riêng từng lượt);
  chỉ có TRANSPORT (connection) là tài nguyên dài hạn được chia sẻ, không phải danh tính phiên (xem
  phân biệt `SessionContext` ↔ `ConnectionPool` ở §4).

**KHÔNG áp dụng** (đã thử, bác bỏ bằng thực nghiệm ở §1.5 — không làm lại):
- Ghim/chọn node theo tên (`rd2`, `l0q`, …) — không có lever để yêu cầu LB route tới 1 node cụ thể.
- Check `reusedSocket` ngay trước POST để bỏ sớm captcha "chết" — tín hiệu này không phân biệt được
  trúng/trượt ở độ trễ thực tế.

**Known-gap liên quan (chưa sửa, xem §7.6):** cache theo proxy chỉ có tác dụng nếu MỖI worker sở hữu
cache RIÊNG của nó — `phase4/worker.ts` hiện tại tạo một `MstLookupPipeline` DÙNG CHUNG cho mọi worker
khi `CONCURRENCY>1`, sẽ triệt tiêu lợi ích này nếu không tách instance theo worker trước khi bật cache.

---

## 3. Kiến trúc pipeline (5 tầng tuần tự + tầng giải captcha cắm nóng)

Cấu trúc theo đúng xác nhận: 5 tầng đi tuần tự, riêng **tầng giải captcha** nằm giữa Tầng 3 và Tầng 4, có thể thay 3 chiến lược (thủ công / OCR / dịch vụ) mà không đụng các tầng khác.

| Tầng | Tên | Trách nhiệm | Bất biến bắt buộc |
|---|---|---|---|
| **1** | **GET mstdn.jsp** | Gửi request tới `https://tracuunnt.gdt.gov.vn/tcnnt/mstdn.jsp` — TÁI SỬ DỤNG connection ấm của batch nếu có (§2.4), chỉ mở connection mới nếu chưa có/đã trượt | 1 phiên = 1 cookie jar cố định; 1 batch (theo proxy key) = 1 connection dính tới khi trượt (§2.4) |
| **2** | **Nhận HTML + cookie** | Nhận response, **trích & lưu cookie** `JSESSIONID` (+ `TS`, `SCOUTER`) vào jar; đọc `nodeId` từ JSESSIONID | Giữ nguyên toàn bộ cookie server set |
| **3** | **GET ảnh captcha (cùng cookie)** | GET `captcha.png?uid=` **bằng đúng jar của Tầng 2**, **đúng 1 lần**, lưu bytes + timestamp | **Không bao giờ tải lại** ảnh sau khi đã lấy |
| **Giải captcha** ⭐ | **CaptchaSolver** (Strategy, cắm nóng) | Ra text từ ảnh Tầng 3: ① Nhập thủ công (Phase 1) → ② Dịch vụ 2captcha/anti-captcha (Phase 2) → ③ OCR Tesseract/ddddocr (Phase 3) | Không trigger tải lại captcha; giữ nguyên phiên |
| **4** | **POST form** | POST `mst + captcha + cm=cm (+ fullname/address/cmt) + cookie` về `mstdn.jsp` | **Cùng cookie jar & proxy** như Tầng 1–3 (cùng node) |
| **5** | **Nhận HTML kết quả** | Nhận & parse HTML: phân biệt thành công / sai captcha / không thấy MST | Phân loại lỗi để xử lý đúng (sai captcha ⇒ huỷ phiên) |

> **Tầng giải captcha là tầng quan trọng nhất** và cũng là điểm khác biệt giữa 3 phase — nhưng nó chỉ nhận **bytes ảnh đã lấy ở Tầng 3** và trả về text; nó **tuyệt đối không** được tự GET lại `captcha.png` (nếu không sẽ dính R1).

### 3.0. HỢP ĐỒNG BẤT BIẾN I1–I5 (áp dụng cho MỌI phase, MỌI driver)

Đây là phần **không bao giờ đổi**. Mọi phase (1 → 3 → 2), mọi driver (`got` ↔ Playwright), mọi solver (người / OCR / LLM / model tự train) đều phải tôn trọng đủ 5 điều:

| # | Bất biến | Vi phạm thì sao | Ai chịu trách nhiệm |
|---|---|---|---|
| **I1** | GET captcha và POST phải đi qua **CÙNG 1 kết nối TCP đã phát ảnh** — không phải "cùng giá trị cookie" (cookie không quyết định routing, xem §1.5/§2.4). `JSESSIONID` của node X vẫn phải gửi kèm để SERVER nhận đúng phiên một khi đã rơi đúng node, nhưng tự thân việc gửi cookie KHÔNG ghim được node nếu kết nối bị đổi | Node khác không có mã ⇒ sai dù đọc đúng (**R2**) | Driver |
| **I2** | GET `captcha.png` **đúng 1 lần**; solver **chỉ nhận `Buffer`**, không tự tải lại | Mã người/AI nhìn thấy hết hiệu lực (**R1**) | Driver + Solver |
| **I3** | F5 không dính theo cookie ⇒ **giữ nguyên 1 kết nối TCP xuyên suốt GET captcha → mọi POST** là đòn bẩy chính (đã đo: ~100% trúng ở độ trễ thấp, §1.5), áp dụng ở PHẠM VI CẢ BATCH chứ không chỉ 1 lượt (§2.4). Vòng lặp **POST lặp với `JSESSIONID` cố định = X tới khi trúng lại X** (nhận biết: response **không** cấp `JSESSIONID` mới) vẫn PHẢI giữ làm fallback bắt buộc — đã đo (§1.5) rằng ngay cả kết nối được xác nhận còn sống cũng có thể bị đổi node theo độ trễ (cơ chế nhiều khả năng ở tầng F5-to-backend connection pool), nên không có gì đạt 100% | Không giữ kết nối ⇒ xác suất trúng chỉ ~1/N mỗi lần (đã đo ~7%, gần worst-case); có giữ kết nối mà không có fallback ⇒ vẫn có tỉ lệ trượt thật ở độ trễ thực tế | Driver |
| **I4** | Luôn gửi `Referer: mstdn.jsp` + cùng `User-Agent`; giữ cookie `TS`; **throttle** giữa các POST | Thiếu Referer ⇒ ảnh rỗng ~245B; bắn dồn ⇒ **429 Too Many Requests** | Driver |
| **I5** ⭐ | **Một phiên = một proxy dính (sticky).** Cả GET trang → GET captcha → mọi POST của một lượt phải đi qua **đúng một** lối ra mạng. Cấu hình chung: env `PROXY_URL` | Đổi IP giữa chừng ⇒ mất session/node đang ghim — tự tay tái tạo **R2/R3** | Tầng proxy + Driver |
| **I6** ⭐ | **GIỮ NGUYÊN HOA/THƯỜNG của mã captcha.** Không `.toUpperCase()`/`.toLowerCase()` ở bất kỳ tầng nào: solver, ô nhập của người, CSS `text-transform`, hay prompt gửi LLM | Captcha **phân biệt hoa/thường** ⇒ `CAPTCHA_WRONG` **dù mã đọc đúng, node đúng, gửi nhanh** — cực khó chẩn đoán vì mọi thứ khác đều "xanh" | Solver + UI duyệt |

> **I5 tồn tại kể cả khi bạn KHÔNG bật proxy.** Không bật = "lối ra mạng" là IP máy bạn — vẫn phải *dính* suốt phiên. Vì vậy proxy là **một tầng kiến trúc**, không phải tuỳ chọn gắn thêm: cùng một hợp đồng `PROXY_URL` cho mọi phase/driver, và **mọi lượt chạy đều in ra trạng thái proxy** để log nghiệm thu luôn nói rõ lượt đó đi thẳng hay qua proxy (*đo, đừng đoán*).
>
> ⚠️ **Trách nhiệm:** chỉ dùng proxy bạn **được phép** dùng. Proxy **không** phải công cụ để né 429 mà server vừa áp — gặp 429 thì **chờ + chạy thưa** (xem §0).

### 3.1. Sơ đồ tầng & ánh xạ sang pattern Crawlee

```mermaid
graph TB
    subgraph P["MstLookupPipeline (orchestrator)"]
        direction TB
        T1["Tầng 1 — GET mstdn.jsp"]
        T2["Tầng 2 — Nhận HTML + cookie<br/><i>trích JSESSIONID/TS/SCOUTER → jar</i>"]
        T3["Tầng 3 — GET ảnh captcha<br/><i>cùng cookie, ĐÚNG 1 LẦN</i>"]
        SOLVE["Tầng giải captcha ⭐<br/><i>CaptchaSolver (Strategy)</i>"]
        T4["Tầng 4 — POST form<br/><i>mst + captcha + cookie, cùng node</i>"]
        T5["Tầng 5 — Nhận HTML kết quả<br/><i>≈ parseWithCheerio + Router labels</i>"]
        T1 --> T2 --> T3 --> SOLVE --> T4 --> T5
    end

    subgraph SOLV["TRỤC A — CaptchaSolver (cắm nóng, không đụng T1–T5)"]
        H["HumanInLoopSolver — người gõ (Phase 1) ✅"]
        OCR["DdddocrSolver — OCR chuyên dụng (P3·G1) ✅"]
        LLM["AiVisionSolver — vision LLM Claude (P3·G1) ✅"]
        REV["ReviewSolver — Decorator: LUÔN chốt người trước POST ✅"]
        CM["CustomModelSolver — model tự train (tương lai)"]
        TP["ThirdPartySolver — 2captcha/anti-captcha (Phase 2)"]
    end
    SOLVE -.implements.-> H
    SOLVE -.implements.-> OCR
    SOLVE -.implements.-> LLM
    SOLVE -.implements.-> REV
    SOLVE -.implements.-> CM
    SOLVE -.implements.-> TP

    subgraph DRV["TRỤC B — Driver (ai đi lấy trang & nộp form)"]
        GOT["got + HttpsProxyAgent (Phase 1, P3·G1) ✅"]
        PW["Playwright (P3·G2 — sắp làm)"]
    end
    T1 -.chạy trên.-> DRV
    T4 -.chạy trên.-> DRV

    subgraph GUARD["Bất biến I1–I5 — phần KHÔNG ĐỔI"]
        G1["I1 cùng JSESSIONID node X?"]
        G2["I2 captcha.png chỉ tải 1 lần?"]
        G3["I3 POST lặp tới khi trúng X?"]
        G4["I4 Referer/UA/cookie TS + throttle?"]
        G5["I5 một proxy DÍNH suốt phiên?"]
    end
    T4 --> GUARD

    subgraph PX["Tầng proxy — env PROXY_URL (xuyên phase)"]
        P1["phase3/proxy.ts — parse · che user:pass · BÁO CÁO mọi lượt"]
        P2["Áp dụng: got→HttpsProxyAgent · Playwright→newContext({proxy})"]
    end
    PX -.cấp lối ra mạng.-> DRV
    G5 -.- PX

    style SOLVE fill:#fdf2e0,stroke:#e67e22,color:#000
    style GUARD fill:#fbeaea,stroke:#c0392b,color:#000
    style PX fill:#eef7ff,stroke:#2980b9,color:#000
    style DRV fill:#f4ecf7,stroke:#8e44ad,color:#000
```

### 3.2. Luồng ĐÚNG (đã sửa) — pin session + node, tải captcha 1 lần

```mermaid
sequenceDiagram
    autonumber
    participant PL as Pipeline
    participant S as Session (cookie jar)
    participant SITE as tracuunnt.gdt.gov.vn
    participant SV as CaptchaSolver

    Note over PL,SITE: TÁI SỬ DỤNG connection ấm của batch nếu có (§2.4); chỉ mở mới nếu chưa có/đã trượt
    PL->>SITE: (T1) GET mstdn.jsp
    SITE-->>S: (T2) HTML + Set-Cookie JSESSIONID/TS/SCOUTER (ghim vào jar)
    PL->>SITE: (T3) GET captcha.png?uid=  [gửi cả jar] — CHỈ 1 LẦN
    SITE-->>PL: bytes ảnh + lưu mã vào session(node A)
    Note over PL: lưu ảnh + t_acquire + snapshot cookie
    PL->>SV: (Giải captcha) solve(imageBytes) — 1 lần
    SV-->>PL: text = "7K9QF"
    Note over PL: Đã ghim node X NHỜ giữ nguyên kết nối TCP (không phải nhờ cookie — §1.5/§2.4); JSESSIONID vẫn gửi kèm để server nhận đúng phiên
    loop (T4) POST tới khi trúng node X
        PL->>SITE: POST mst,captcha,cm=cm [JSESSIONID CỐ ĐỊNH = X]
        alt trượt node (có Set-Cookie JSESSIONID mới)
            SITE-->>PL: sai → thử lại (mã ở X còn nguyên)
        else trúng node X (không Set-Cookie mới)
            SITE-->>PL: (T5) HTML: SUCCESS / NOT_FOUND ✅ hoặc CAPTCHA_WRONG (đọc nhầm)
        end
    end
    Note over PL: CAPTCHA_WRONG tại node X ⇒ huỷ phiên, làm captcha mới (không retry cùng ảnh)
```

### 3.3. Máy trạng thái của một lượt tra cứu (một session = một lần thử)

```mermaid
stateDiagram-v2
    [*] --> Bootstrapping
    Bootstrapping --> CaptchaAcquired: GET captcha.png (1 lần)
    CaptchaAcquired --> Solving: gửi ảnh cho solver
    Solving --> Guarding: có text
    Guarding --> Submitting: bất biến OK
    Guarding --> Discarded: vi phạm bất biến (đổi node/tải lại/timeout)
    Submitting --> Success: HTML có bảng kết quả
    Submitting --> CaptchaWrong: "Mã xác nhận không đúng"
    Submitting --> NotFound: không có NNT khớp
    CaptchaWrong --> Discarded: KHÔNG retry cùng session
    Discarded --> [*]: tạo session mới ở lượt sau
    Success --> [*]
    NotFound --> [*]
```

---

## 4. Thiết kế module (theo phong cách Crawlee)

```mermaid
classDiagram
    class MstLookupPipeline {
        +run(query: MstQuery) LookupResult
        -bootstrap() SessionContext
        -acquireCaptcha(ctx) CaptchaChallenge
        -submit(ctx, answer) RawResponse
    }
    class SessionContext {
        +cookieJar
        +proxyUrl
        +nodeId  // trích từ JSESSIONID
        +createdAt
        +captchaFetchCount
    }
    class ConnectionPool {
        <<sở hữu bởi MstLookupPipeline, §2.4>>
        +getAgent(proxyKey) Agent
        +destroyAll() void
    }
    class CaptchaSolver {
        <<interface>>
        +solve(img: Buffer) Promise~string~
        +name: string
    }
    class HumanInLoopSolver
    class DdddocrSolver
    class AiVisionSolver
    class HybridSolver
    class CustomModelSolver
    class ThirdPartySolver
    class ReviewSolver {
        +expectedLen: number
    }
    class Reviewer {
        <<interface>>
        +review(img, guess, len) Promise~string~
    }
    class CliReviewer
    class ProxyPlan {
        +enabled: boolean
        +urls: string[]
        +masked: string[]
    }
    class SessionGuard {
        +validate(ctx, challenge) GuardResult
    }
    class ResultParser {
        +parse(html) LookupResult
        +classify(html) ResultKind
    }
    class HttpClient {
        <<interface>>
        +get(url, ctx)
        +post(url, form, ctx)
    }

    MstLookupPipeline --> SessionContext
    MstLookupPipeline --> CaptchaSolver
    MstLookupPipeline --> SessionGuard
    MstLookupPipeline --> ResultParser
    MstLookupPipeline --> HttpClient
    MstLookupPipeline --> ConnectionPool : cache theo proxy key, sống xuyên nhiều lượt (§2.4)
    CaptchaSolver <|.. HumanInLoopSolver
    CaptchaSolver <|.. DdddocrSolver
    CaptchaSolver <|.. AiVisionSolver
    CaptchaSolver <|.. HybridSolver
    CaptchaSolver <|.. CustomModelSolver
    CaptchaSolver <|.. ThirdPartySolver
    CaptchaSolver <|.. ReviewSolver
    ReviewSolver --> CaptchaSolver : bọc (Decorator)
    ReviewSolver --> Reviewer
    Reviewer <|.. CliReviewer
    HybridSolver --> CaptchaSolver : chuỗi fallback
    SessionContext --> ProxyPlan : I5 sticky
```

> **Đọc sơ đồ:** `HybridSolver` và `ReviewSolver` vừa **là** `CaptchaSolver` vừa **chứa** `CaptchaSolver` — đó là lý do chúng cắm được vào pipeline mà pipeline không biết gì (Composite/Decorator). `Reviewer` tách riêng nên đổi giao diện duyệt (`BrowserReviewer` có nút bấm ↔ `CliReviewer`) mà không đụng solver.

**Pattern áp dụng (giống lõi Crawlee):**

- **Strategy** — `CaptchaSolver` interface; 3 hiện thực (Human/ThirdParty/OCR) cắm nóng qua config, đúng như Crawlee hoán đổi `BaseHttpClient`/parser. Đổi phase = đổi 1 dòng config, không sửa pipeline.
- **Template Method** — `MstLookupPipeline.run()` cố định khung 5 bước (bootstrap → acquire → solve → guard → submit → parse); chỉ solver thay đổi.
- **Facade + DI qua constructor** — pipeline nhận `HttpClient`, `CaptchaSolver`, `SessionGuard` qua constructor (không new bên trong) → test được, không global state.
- **Guard/Invariant object** — `SessionGuard` gom toàn bộ kiểm tra bất biến (node/tải lại/timeout) vào một chỗ, tránh rải rác if lồng nhau.
- **Session per attempt (Object lifecycle)** — mượn tinh thần `SessionPool`: một `SessionContext` (danh tính LOGIC: cookie jar, node, captcha) = một lượt; hỏng thì retire, không tái sử dụng. **Tách bạch khỏi đó**: kết nối TCP (transport, `ConnectionPool`, §2.4) sống xuyên NHIỀU `SessionContext` trong cùng batch/proxy key — danh tính logic (ngắn hạn, per-lượt, giữ I2 "mỗi lượt = 1 phiên + captcha mới") tách khỏi tài nguyên transport (dài hạn, per-batch, chỗ đòn bẩy connection-affinity ở §1.5/§2.4 phát huy tác dụng).

**Chống lặp (DRY):** mọi HTTP đi qua một `HttpClient` duy nhất luôn đính kèm cookie jar + proxy của `SessionContext` → không có chỗ nào tự tay set cookie, nên không thể "quên" cookie `TS`/`SCOUTER` (diệt tận gốc R2/R3).

---

## 5. Ánh xạ sang Crawlee thực tế (nếu triển khai trên Crawlee)

| Thành phần pipeline | Cơ chế Crawlee |
|---|---|
| SessionContext (cookie jar + node) | `Session` của `SessionPool` (tự giữ cookie qua các request) |
| Ghim proxy/node theo phiên | `ProxyConfiguration` + `useSessionPool: true` (proxy dán theo session) |
| Không rotate giữa GET captcha và POST, và (§2.4) không rotate giữa NHIỀU lượt trong cùng batch | `sessionRotationCount` đặt CAO (hoặc tắt rotate tự động); chỉ đổi `session`/proxy khi I3 phát hiện trượt (ném `SessionError`) hoặc theo nhịp đổi-proxy đã cấu hình — KHÔNG rotate mỗi request |
| Tải HTML + parse kết quả | `HttpCrawler` + `parseWithCheerio()` |
| Phân loại kết quả theo nhãn | `Router` + `request.label` (SUCCESS / CAPTCHA_WRONG / NOT_FOUND) |
| Hủy phiên khi captcha sai | ném `SessionError` → Crawlee tự retire session + retry với phiên mới |

> Điểm khớp mấu chốt: `SessionError` của Crawlee được sinh ra đúng cho tình huống này — captcha sai ⇒ ném `SessionError` ⇒ session bị retire ⇒ request thử lại với **phiên + captcha hoàn toàn mới**, không bao giờ retry trên cùng ảnh (diệt R1).

---

## 6. Kết nối giữa các phase

Các phase **không phải là những dự án rời rạc** — chúng là **cùng một kiến trúc**, chỉ thay linh kiện cắm vào 2 trục, còn lõi bất biến I1–I5 giữ nguyên tuyệt đối.

### 6.1. Cái gì ĐỔI, cái gì KHÔNG ĐỔI

| | Đổi theo phase? | Chi tiết |
|---|---|---|
| **Bất biến I1–I5** | ❌ **KHÔNG BAO GIỜ** | Ghim node · tải ảnh 1 lần · POST lặp · Referer/throttle · proxy dính phiên |
| **5 tầng T1–T5** | ❌ Không | Khung xử lý cố định (Template Method) |
| **`classify()`** | ❌ Không | Cùng 4 nhãn, cùng thứ tự CAPTCHA_WRONG → NOT_FOUND → SUCCESS |
| **Interface `CaptchaSolver`** | ❌ Không | `solve(Buffer) → string` — hợp đồng chung mọi phase |
| **Hợp đồng `PROXY_URL`** | ❌ Không | Một env var, mọi driver (I5) |
| **Bất biến lưu trữ I7–I9** | ❌ Không | UPSERT idempotent · DB là nguồn chuẩn · lưu HTML thô để parse lại (xem §7.4) |
| **TRỤC A — Solver** | ✅ Có | người → OCR → LLM → model tự train → dịch vụ |
| **TRỤC B — Driver** | ✅ Có | `got` → Playwright |
| **TRỤC C — Store** | ✅ Có | file rời (`result.html`/`result.csv`) → **SQLite** → **PostgreSQL** |

> Nói cách khác: **đổi phase = thay linh kiện, không xây lại**. Nếu một thay đổi buộc bạn phải sửa T1–T5 hay I1–I5, gần như chắc chắn là thiết kế đang đi sai hướng.

### 6.2. Trục xuyên phase

```mermaid
flowchart LR
    subgraph CORE["LÕI BẤT BIẾN — I1..I5 + T1..T5 + classify() (KHÔNG ĐỔI)"]
        K["ghim node X · tải ảnh 1 lần · POST lặp<br/>Referer/UA/throttle · proxy dính phiên"]
    end

    P1["Phase 1 ✅ XONG<br/>Solver: người gõ<br/>Driver: got<br/>Store: file rời"] --> G1["Phase 3·GĐ1 ✅ XONG<br/>Solver: ddddocr (+Claude, +Review)<br/>Driver: got"]
    G1 --> G2["Phase 3·GĐ2 ⏳<br/>Solver: DÙNG LẠI y nguyên<br/>Driver: Playwright"]
    G2 --> P4["Phase 4 ✅ XONG<br/>Solver/Driver: DÙNG LẠI<br/>Store: SQLite ⇄ Postgres<br/>+ batch · resume · audit"]
    P4 --> P2["Phase 2 (tuỳ chọn)<br/>Solver: dịch vụ trả phí<br/>Driver: bất kỳ"]

    P1 -.tuân thủ.-> CORE
    G1 -.tuân thủ.-> CORE
    G2 -.tuân thủ.-> CORE
    P4 -.tuân thủ.-> CORE
    P2 -.tuân thủ.-> CORE

    style CORE fill:#fbeaea,stroke:#c0392b,color:#000
    style P1 fill:#eafbea,stroke:#27ae60,color:#000
    style G1 fill:#eafbea,stroke:#27ae60,color:#000
    style G2 fill:#fdf2e0,stroke:#e67e22,color:#000
    style P4 fill:#eafbea,stroke:#27ae60,color:#000
```

> **Phase 4 vuông góc với Phase 3.** Nó không đụng gì tới *đọc captcha* hay *nộp form* — nó chỉ trả lời
> "chạy **N mã** thì input/kết quả/bằng chứng nằm ở đâu, và cúp điện giữa chừng thì chạy tiếp thế nào".
> Vì vậy Phase 4 chạy được ngay trên GĐ1 (`got`) và **không cần đợi** GĐ2 (Playwright).

### 6.3. Bảng đối chiếu phase ↔ linh kiện ↔ mã nguồn

| Phase | Solver (Trục A) | Driver (Trục B) | Proxy (I5) | Mã nguồn | Trạng thái |
|---|---|---|---|---|---|
| **Phase 1** | `HumanInLoopSolver` | `got` + `HttpsProxyAgent` | `PROXY_URL`, sticky/lượt | `phase1/pipeline.ts` | ✅ Đã nghiệm thu (GATE ≥99%) |
| **Phase 3 · GĐ1** | `DdddocrSolver` (mặc định) · `AiVisionSolver` · `HybridSolver` · `ReviewSolver` | **DÙNG LẠI** `got` của Phase 1 | **DÙNG LẠI** + báo cáo mọi lượt | `phase3/solvers/`, `phase3/run.ts`, `phase3/proxy.ts` | ✅ Code xong, 38/38 test, chạy thật OK |
| **Phase 3 · GĐ2** | **DÙNG LẠI** y nguyên GĐ1 | `Playwright` (`newContext({proxy})`) | **DÙNG LẠI** hợp đồng `PROXY_URL` | `phase3/` (sẽ thêm driver) | ⏳ Chưa làm |
| **Phase 4** ⭐ | **DÙNG LẠI** (bất kỳ) | **DÙNG LẠI** (bất kỳ) | như trên | `phase4/` — `schema.sql`, `store*.ts`, `ingest.ts`, `worker.ts`, `reparse.ts`, `export.ts` | ✅ Code xong, 48/48 test (SQLite + Postgres), CLI chạy thật OK |
| **Phase 2** | `ThirdPartySolver` | bất kỳ | như trên | (chưa cần) | ⏸ Hoãn — chỉ làm nếu AI chưa đủ |

**Điểm nối cụ thể — bằng chứng "không rời rạc":**

- Giai đoạn 1 **không viết lại pipeline**: `phase3/run.ts` `import { MstLookupPipeline } from '../phase1/pipeline'` rồi chỉ tiêm solver mới. Toàn bộ I1–I5 kế thừa nguyên vẹn.
- Solver của Giai đoạn 1 **sẽ chạy y nguyên** ở Giai đoạn 2 — Playwright chỉ thay cách *lấy ảnh* và *nộp form*, không đụng cách *đọc mã*.
- `Reviewer` là interface riêng ⇒ GĐ2 chỉ thay `CliReviewer` bằng overlay trong trình duyệt.
- **Proxy là tầng chung**: cùng `PROXY_URL`, `phase3/proxy.ts` lo parse/che/báo cáo, driver lo áp dụng (`got` hôm nay, Playwright ngày mai).

### 6.4. Kiểm chứng tính liên tục (đừng tin, hãy đo)

| Điều cần đảm bảo | Cách kiểm | Kết quả |
|---|---|---|
| Solver mới cắm được vào pipeline Phase 1 | `cd phase3 && npm run typecheck` (tsc kiểm `run.ts` import phase1) | ✅ EXIT=0 |
| Hợp đồng `CaptchaSolver` không lệch giữa phase | `phase3/test/wiring.test.ts` | ✅ |
| Hợp đồng proxy `PROXY_URL` nhất quán + không lộ mật khẩu | `phase3/test/proxy.test.ts` (10 test) | ✅ |
| Trạng thái proxy quan sát được mọi lượt | `run.ts` in `Proxy: BẬT/TẮT ...` trước khi chạy | ✅ |
| Toàn bộ hành vi solver | `cd phase3 && npm test` | ✅ 38/38 |
| Store cắm được vào pipeline mà không sửa Phase 1/3 | `cd phase4 && npm run typecheck` | ✅ EXIT=0 |
| Toàn bộ hành vi lưu trữ + batch | `cd phase4 && npm test` | ✅ 48/48 |
| SQL Postgres đúng cú pháp & ngữ nghĩa | `phase4/test/store-postgres.test.ts` chạy trên PGlite (Postgres WASM) | ✅ 10/10 |

---

## 7. Tầng lưu trữ (TRỤC C — Store): CSDL, schema & idempotency

Tới hết Phase 3, pipeline trả lời được **"một mã thì sao"**: chạy `run.ts <mst>` → ghi đè `result.html`.
Chạy mã thứ hai là **mất** kết quả mã thứ nhất. Tầng lưu trữ trả lời câu hỏi khác hẳn — **"N mã thì sao"**:

| Câu hỏi vận hành | File rời (hiện tại) | Có CSDL |
|---|---|---|
| Chạy 50k mã, đang ở mã thứ 31.402 thì cúp điện | mất sạch, chạy lại từ đầu | `status='pending'` còn nguyên ⇒ **chạy tiếp** |
| Nạp lại đúng file input lần 2 | trùng lặp, chạy lại toàn bộ | `UNIQUE(lookup_key,…)` ⇒ **không nạp trùng, không chạy lại** |
| Sửa logic `toRecords()` rồi muốn parse lại | phải **bắn lại lên trang thuế** ❌ | parse lại từ `raw_responses` — **0 request mạng** ✅ |
| Mã nào lỗi, lỗi vì cái gì, thử mấy lần rồi | không biết | `status` + `attempts` + `last_error` |
| 2–3 worker chạy song song | giẫm chân nhau | claim theo hàng (§7.6) |

> **Ranh giới rất rõ:** tầng lưu trữ **không biết gì** về captcha, node, cookie. Nó chỉ nhận `MstQuery` ra,
> nhận `LookupResult` vào. Toàn bộ I1–I6 vẫn nằm nguyên trong driver — thêm CSDL **không** được phép
> làm phát sinh thêm một request nào lên `tracuunnt.gdt.gov.vn`.

### 7.1. Chọn CSDL nào?

| Khối lượng / nhu cầu | Đề xuất | Lý do |
|---|---|---|
| ≤ ~300k bản ghi, 1 máy, resume đơn giản | **SQLite** | 0 cấu hình, 1 file, resume/backup = copy file |
| Lớn hơn / nhiều worker / phân tích | **PostgreSQL** | Concurrency tốt, `ON CONFLICT` upsert, JSONB, index mạnh |
| Cần bàn giao phẳng | **+ CSV/Excel export từ DB** | DB vẫn là **nguồn chuẩn**, CSV chỉ là bản chụp |

Thực tế của bài này: cổ chai là **mạng + captcha** (vài giây/lượt), **không phải CSDL**. Ngay cả 300k mã
cũng chỉ vài chục MB. ⇒ **Bắt đầu bằng SQLite**, chỉ đổi sang Postgres khi thật sự cần nhiều worker.
Vì thế `store.ts` được thiết kế sau **một interface** (§7.7) — đổi SQLite ⇄ Postgres là đổi implementation,
không sửa `worker.ts`.

### 7.2. Sơ đồ quan hệ (ERD)

```mermaid
erDiagram
    targets ||--o{ raw_responses : "mỗi lần thử lưu 1 bản HTML thô"
    targets ||--o{ lookup_hits   : "1 lượt tra ra 0..N dòng kết quả"
    taxpayers ||--o{ lookup_hits : "1 NNT có thể trúng nhiều lượt tra"
    taxpayers ||--o{ taxpayer_branches : "đơn vị chủ quản → chi nhánh"
    targets ||--o{ captcha_review : "hàng đợi người duyệt (Mức 3)"

    targets {
        int  id PK
        text lookup_key  "MST / tên / CCCD"
        text key_type    "mst | fullname | cmt"
        text source      "tên file input"
        text status      "pending|in_progress|done|failed|not_found|needs_captcha|skipped_by_robots|paused"
        int  attempts
        text last_error
        text updated_at
    }
    taxpayers {
        int  id PK
        text tax_id UK
        text name
        text address
        text tax_department
        text status
        text fetched_at
    }
    lookup_hits {
        int target_id FK
        int taxpayer_id FK
        text seen_at
    }
    raw_responses {
        int  id PK
        int  target_id FK
        int  attempt_no
        int  http_status
        text result_kind "SUCCESS|NOT_FOUND|CAPTCHA_WRONG|RATE_LIMITED|UNKNOWN"
        text body
        text fetched_at
    }
```

### 7.3. Schema (SQLite — bản chuẩn)

```sql
-- Input + trạng thái job (RESUME & chống trùng)
CREATE TABLE targets (
    id INTEGER PRIMARY KEY,
    lookup_key TEXT NOT NULL, key_type TEXT NOT NULL, source TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending',
      -- pending | in_progress | done | failed | not_found
      -- | needs_captcha | skipped_by_robots | paused
    attempts INTEGER NOT NULL DEFAULT 0, last_error TEXT,
    worker_id TEXT, leased_until TIMESTAMP,      -- claim an toàn khi chạy nhiều worker (§7.6)
    created_at TIMESTAMP, updated_at TIMESTAMP,
    UNIQUE (lookup_key, key_type, source)        -- idempotent: không nạp trùng input
);

CREATE TABLE taxpayers (
    id INTEGER PRIMARY KEY, tax_id TEXT NOT NULL, name TEXT, address TEXT,
    tax_department TEXT, status TEXT, updated_at_src TIMESTAMP,
    fetched_at TIMESTAMP, target_id INTEGER REFERENCES targets(id),  -- lượt tra ĐẦU TIÊN thấy NNT này
    UNIQUE (tax_id)                              -- chống trùng bản ghi
);

-- N-N: một lượt tra ra nhiều NNT (tra theo tên), một NNT trúng nhiều lượt tra.
-- Không có bảng này thì taxpayers.target_id bị GHI ĐÈ mỗi lần tra lại ⇒ mất vết "ai tìm ra nó".
CREATE TABLE lookup_hits (
    target_id INTEGER NOT NULL REFERENCES targets(id),
    taxpayer_id INTEGER NOT NULL REFERENCES taxpayers(id),
    row_no INTEGER, seen_at TIMESTAMP,
    PRIMARY KEY (target_id, taxpayer_id)
);

CREATE TABLE taxpayer_branches (
    id INTEGER PRIMARY KEY, parent_id INTEGER REFERENCES taxpayers(id),
    branch_tax_id TEXT NOT NULL, name TEXT, address TEXT, status TEXT,
    UNIQUE (branch_tax_id)
);

CREATE TABLE raw_responses (                     -- audit / parse lại khi đổi logic
    id INTEGER PRIMARY KEY, target_id INTEGER REFERENCES targets(id),
    attempt_no INTEGER NOT NULL DEFAULT 1,
    http_status INTEGER, result_kind TEXT, body TEXT, fetched_at TIMESTAMP,
    UNIQUE (target_id, attempt_no)               -- chạy lại lần thử k ⇒ ĐÈ, không phình DB
);

CREATE TABLE captcha_review (                    -- hàng đợi CAPTCHA cho con người (Mức 3)
    id INTEGER PRIMARY KEY, target_id INTEGER REFERENCES targets(id),
    worker_id TEXT, image_path TEXT, session_ref TEXT,
    status TEXT DEFAULT 'waiting',               -- waiting | solved | expired
    created_at TIMESTAMP, solved_text TEXT, solved_at TIMESTAMP
);

CREATE TABLE robots_cache (                      -- cache robots.txt (không tải lại mỗi lần)
    host TEXT PRIMARY KEY, body TEXT, fetched_at TIMESTAMP
);

CREATE INDEX idx_targets_status   ON targets(status);
CREATE INDEX idx_targets_claim    ON targets(status, leased_until);   -- worker claim nhanh
CREATE INDEX idx_captcha_status   ON captcha_review(status);
CREATE INDEX idx_taxpayers_taxid  ON taxpayers(tax_id);
```

**Ba điểm khác so với bản phác thảo đầu, và lý do:**

1. **`lookup_hits`** — bản đầu để `target_id` thẳng trong `taxpayers` (quan hệ 1-N). Tra theo *tên công ty*
   trả về **nhiều dòng**, và tra lại mã cũ sẽ **ghi đè** `target_id`. Bảng nối giữ đủ vết mà vẫn giữ
   `UNIQUE(tax_id)`. (Giữ luôn `taxpayers.target_id` = lượt tra đầu tiên, tiện query nhanh.)
2. **`raw_responses.attempt_no` + `UNIQUE(target_id, attempt_no)`** — không có nó, mỗi lần chạy lại là một
   dòng HTML mới (~50–200 KB); 50k mã × 5 lần thử ⇒ DB phình chục GB. Có nó thì chạy lại là **UPSERT**,
   đúng tinh thần "chạy lại không sinh bản ghi trùng".
3. **`worker_id` + `leased_until`** — worker chết giữa chừng sẽ để lại `in_progress` **vĩnh viễn** (job kẹt,
   không ai nhặt). Lease hết hạn ⇒ tự động quay lại `pending` (§7.6).

**Khác biệt khi chuyển sang PostgreSQL** (không đổi ứng dụng, chỉ đổi DDL):

| SQLite | PostgreSQL |
|---|---|
| `INTEGER PRIMARY KEY` | `BIGSERIAL PRIMARY KEY` / `GENERATED ALWAYS AS IDENTITY` |
| `TIMESTAMP` (thực chất là TEXT) | `TIMESTAMPTZ` |
| `body TEXT` | `body TEXT` (+ cân nhắc nén) hoặc `JSONB` cho dữ liệu đã parse |
| claim bằng `UPDATE … WHERE id IN (SELECT … LIMIT 1)` | `SELECT … FOR UPDATE SKIP LOCKED` |
| 1 writer tại một thời điểm (bật `WAL`) | nhiều writer thật sự |

> **Quy ước thời gian:** SQLite không có kiểu ngày giờ thật. Luôn ghi **ISO-8601 UTC** (`2026-07-21T09:15:00Z`)
> qua một hàm `nowIso()` duy nhất — trộn `datetime('now')` (UTC) với `new Date().toString()` (giờ máy)
> là kiểu bug chỉ lộ ra khi so sánh `leased_until`.

### 7.4. Bất biến lưu trữ I7–I9 (nối tiếp I1–I6 ở §3.0)

| # | Bất biến | Vi phạm thì sao | Ai chịu trách nhiệm |
|---|---|---|---|
| **I7** | **Mọi ghi dữ liệu là UPSERT trên UNIQUE key** (`INSERT … ON CONFLICT DO UPDATE`) | Chạy lại / nạp lại input ⇒ nhân bản bản ghi, số liệu bàn giao sai | `store.ts` |
| **I8** | **DB là nguồn chuẩn duy nhất.** CSV/Excel/`result.html` chỉ là **bản xuất**, không bao giờ là input của bước sau | Hai nguồn sự thật lệch nhau, không biết tin cái nào | `export.ts` |
| **I9** | **Luôn lưu HTML thô + `result_kind`** trước khi parse. Đổi logic parse ⇒ chạy lại trên `raw_responses`, **không** gọi mạng | Mỗi lần sửa regex parse lại phải bắn 50k request lên server chính phủ — vi phạm §0 | `worker.ts` |

> I7–I9 **không thay thế** I1–I6, chúng nằm ở tầng khác: I1–I6 giữ cho *một lượt* đúng, I7–I9 giữ cho
> *N lượt* chạy lại được. Một lượt vi phạm I2 thì I9 chỉ giúp bạn lưu lại được bằng chứng của cái sai.

### 7.5. Máy trạng thái của `targets.status`

```mermaid
stateDiagram-v2
    [*] --> pending: ingest.ts nạp input (UPSERT)
    pending --> in_progress: worker claim (đặt lease)
    in_progress --> done: SUCCESS — đã ghi taxpayers
    in_progress --> not_found: NOT_FOUND (kết quả HỢP LỆ, không phải lỗi)
    in_progress --> needs_captcha: CAPTCHA_WRONG quá ngân sách retry
    in_progress --> paused: RATE_LIMITED (429) — cả batch nghỉ
    in_progress --> failed: attempts >= MAX_ATTEMPTS
    in_progress --> pending: lease hết hạn (worker chết)
    needs_captcha --> pending: người duyệt xong ở captcha_review
    paused --> pending: hết thời gian nghỉ
    failed --> pending: vận hành reset thủ công
    done --> [*]
    not_found --> [*]
```

**Ba chỗ dễ làm sai:**

- **`not_found` là trạng thái KẾT THÚC, không phải lỗi.** MST không tồn tại là một *câu trả lời*. Gộp nó
  vào `failed` ⇒ mỗi lần chạy lại batch sẽ bắn lại toàn bộ mã không tồn tại — tốn công vô ích lên server.
- **`RATE_LIMITED` không được tính vào `attempts`.** Đó là lỗi *của cả batch*, không phải của mã đó; tính
  vào sẽ đẩy mã hợp lệ sang `failed` oan.
- **`in_progress` phải có lease.** Không có lease thì worker bị kill -9 sẽ khoá mã đó mãi mãi.

### 7.6. Chạy nhiều worker — claim an toàn

Nguyên tắc: **không worker nào được cầm cùng một `target`**. Cách claim khác nhau theo DB, nhưng *hợp đồng
thì giống nhau*: `claim(workerId, leaseSeconds) → Target | null`.

```sql
-- SQLite (bật PRAGMA journal_mode=WAL; giao dịch IMMEDIATE để không đọc-rồi-mới-khoá)
UPDATE targets SET status='in_progress', worker_id=?, leased_until=?, attempts=attempts+1, updated_at=?
WHERE id = (SELECT id FROM targets
            WHERE status='pending' OR (status='in_progress' AND leased_until < ?)
            ORDER BY id LIMIT 1)
RETURNING *;                                  -- SQLite ≥ 3.35

-- PostgreSQL (nhiều worker thật sự)
WITH c AS (SELECT id FROM targets
           WHERE status='pending' OR (status='in_progress' AND leased_until < now())
           ORDER BY id FOR UPDATE SKIP LOCKED LIMIT 1)
UPDATE targets t SET status='in_progress', worker_id=$1, leased_until=now()+$2, attempts=attempts+1
FROM c WHERE t.id=c.id RETURNING t.*;
```

> ⚠️ **Nhiều worker ≠ bắn nhanh hơn.** §0 vẫn có hiệu lực: giới hạn tổng số request/phút của **cả hệ
> thống**, không phải mỗi worker. Và mỗi worker phải có **proxy/lối ra riêng, dính theo phiên** (I5) —
> hai worker chung một IP chỉ làm F5 WAF trả 429 sớm hơn.
>
> ⚠️ **Known-gap (2026-07-22, CHƯA SỬA):** `phase4/worker.ts` `main()` hiện tạo **một
> `MstLookupPipeline` DÙNG CHUNG cho MỌI worker** khi `CONCURRENCY>1` (`new BatchRunner(store,
> pipeline, ...)` lặp lại với cùng 1 `pipeline`). Cache connection theo proxy key (§2.4) đặt bên
> trong `MstLookupPipeline` sẽ VÔ TÁC DỤNG (hoặc tệ hơn — làm các worker tranh chấp cùng 1 connection)
> nếu không tách MỖI worker một `MstLookupPipeline` RIÊNG (và do đó một `ConnectionPool` riêng) trước
> khi bật cache. Cần sửa `main()` để mỗi worker tự gọi `makeRealPipeline()` của chính nó — việc này
> để lại cho một lượt sửa code riêng, KHÔNG nằm trong bản cập nhật tài liệu này.

### 7.7. Vị trí trong kiến trúc — `Store` là một interface, giống `CaptchaSolver`

```mermaid
classDiagram
    class BatchRunner {
        +run(concurrency) void
        -claim() Target
        -lookupOne(t) LookupResult
        -persist(t, result) void
    }
    class Store {
        <<interface>>
        +ingest(rows) int
        +claim(workerId, leaseSec) Target
        +saveRaw(targetId, attemptNo, kind, html) void
        +upsertTaxpayers(targetId, records) void
        +finish(targetId, status, error) void
        +exportCsv(query) string
    }
    class SqliteStore
    class PostgresStore
    class MstLookupPipeline
    class ResultParser

    Store <|.. SqliteStore
    Store <|.. PostgresStore
    BatchRunner --> Store : DI qua constructor
    BatchRunner --> MstLookupPipeline : DÙNG LẠI y nguyên (I1..I6)
    BatchRunner --> ResultParser : parse HTML đã lưu
```

`BatchRunner` **không** chứa SQL và **không** chứa HTTP: nó chỉ ghép `Store` (dữ liệu) với
`MstLookupPipeline` (mạng) — cùng một kiểu DI đã dùng cho `CaptchaSolver` ở §4.

### 7.8. Ánh xạ sang Crawlee

| Bảng | Cơ chế Crawlee tương đương | Ghi chú |
|---|---|---|
| `targets` | `RequestQueue` | `status` ≈ handled/pending, `attempts` ≈ `retryCount`, lease ≈ lock của RQ v2 |
| `taxpayers`, `taxpayer_branches` | `Dataset.pushData()` | Crawlee **không** khử trùng — `UNIQUE(tax_id)` + UPSERT là phần ta phải tự làm |
| `raw_responses` | `KeyValueStore.setValue(key, html)` | Crawlee lưu file; ta lưu trong DB để join & query được |
| `captcha_review` | (không có sẵn) | Hàng đợi người-trong-vòng-lặp, đặc thù bài này |
| `robots_cache` | `RobotsTxtFile` cache nội bộ | Crawlee có `respectRobotsTxtFile: true` |

> Nếu sau này chuyển hẳn sang chạy trên Crawlee: `targets` → `RequestQueue`, còn `raw_responses` +
> `taxpayers` vẫn nên giữ trong SQL — `Dataset` là kho *append-only*, không cho UPSERT theo khoá (I7).
