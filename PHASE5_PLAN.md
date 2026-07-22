# PHASE 5 — Giao diện web chạy full pipeline (thay CLI)

> **Trục D — Mặt tiền.** Phase 1 trả lời "một mã thì sao", Phase 4 trả lời "N mã thì sao".
> Phase 5 trả lời: **"người không biết gõ lệnh thì làm sao chạy được cả hai?"**
>
> Mẫu giao diện: [`mst-captcha-ui-demo.html`](./mst-captcha-ui-demo.html) — hiện là **mô phỏng thuần
> client** (canvas vẽ captcha giả, `fakeOCR()`, `buildRows()` hard-code). Phase 5 giữ nguyên bố cục &
> CSS đó, **thay toàn bộ ruột giả bằng dữ liệu thật**.
>
> Phạm vi phase: chạy được **Phase 1 → Phase 3·GĐ1 → Phase 4 → Phase 5** từ trình duyệt.
> **Tạm gác:** Phase 2 (dịch vụ trả phí — `ARCHITECTURE.md §6.3` ghi ⏸ Hoãn) và
> Phase 3·GĐ2 (driver Playwright — ⏳ chưa làm). Cả hai gác được vì UI chỉ nói chuyện qua 3 interface
> ở §2; đổi solver/driver sau này không đụng UI.

---

## 0. TL;DR

| | |
|---|---|
| **Làm gì** | Một server `127.0.0.1` phục vụ UI + JSON API + SSE. Ba màn hình: **Tra 1 mã** · **Chạy hàng loạt** · **Nhật ký/bằng chứng** |
| **Mảnh ghép mới duy nhất chạm lõi** | `WebReviewer implements Reviewer` — thay `BrowserReviewer` (server một-lượt) bằng server sống lâu |
| **KHÔNG làm gì** | Không sửa `phase1/pipeline.ts`, `phase3/solvers/*`, `phase4/store*.ts`, `worker.ts`. Không thêm request nào lên cổng thuế. Không framework, không build step |
| **Dùng lại** | `MstLookupPipeline` · `makeSolver()` · `ReviewSolver`+`Reviewer` · `parseResultTable/toRecords/toCsv` · `Store` · `BatchRunner`+`RateLimiter` |
| **Xong khi** | Mở trình duyệt → nhập MST → duyệt captcha → thấy bảng kết quả; nạp file 200 mã → bấm Chạy → tắt server giữa chừng → mở lại → chạy tiếp đúng chỗ dở → tải CSV |

---

## 1. Mục tiêu & Definition of Done

**Mục tiêu nghiệm thu:** một người **chưa từng mở terminal** làm được trọn vẹn: tra 1 mã, chạy 1 lô,
lấy file CSV — và **không** làm được điều gì nguy hiểm cho server thuế mà CLI không cho phép.

- [ ] **DoD-1 — Tra 1 mã thật.** Nhập MST → ảnh captcha **thật** hiện lên (đúng bytes đã tải 1 lần) →
      duyệt/sửa → bấm Gửi → bảng kết quả thật + tải được CSV. Không lần nào phải nhìn terminal.
- [ ] **DoD-2 — Không POST lén.** Ở `REVIEW=always`, không byte nào lên `tracuunnt.gdt.gov.vn` trước khi
      người bấm nút. Chứng minh bằng log SSE có mốc `CAPTCHA_SHOWN` → `USER_SUBMIT` → `POST_START`.
- [ ] **DoD-3 — Tab cũ không giết lượt mới.** Mở 2 tab, bấm ở tab cũ ⇒ HTTP **409 stale**, lượt hiện tại
      **không** bị ảnh hưởng (kế thừa bài học nonce của `BrowserReviewer`).
- [ ] **DoD-4 — Chạy hàng loạt từ UI.** Kéo-thả file CSV → `ingest` → bảng đếm theo status cập nhật
      **realtime** → nút Dừng dừng **sau khi xong mã đang chạy** (`BatchRunner.stop()`), không để `in_progress` treo.
- [ ] **DoD-5 — Resume qua UI.** Kill server giữa lô ⇒ mở lại ⇒ bảng đếm khớp DB, bấm Chạy tiếp
      **không** mã nào chạy hai lần (DoD-3 của Phase 4, nhìn từ trình duyệt).
- [ ] **DoD-6 — Người biến mất không treo worker.** UI không kết nối / không ai bấm trong `REVIEW_TTL_SEC`
      ⇒ tự trả rỗng ⇒ pipeline huỷ phiên, lấy captcha mới. Worker **không** đứng chờ vô hạn.
- [ ] **DoD-7 — Không mở được cửa DoS.** `RPM_LIMIT` hiện trên UI và **không sửa được từ UI**; server
      chỉ `listen` trên `127.0.0.1`; không có nút nào bắn nhiều hơn CLI cùng cấu hình.
- [ ] **DoD-8 — Test.** `cd phase5 && npm test` xanh, **0 request mạng** (fake pipeline + fake store,
      như `phase4/test/runner.test.ts`).

> 🚧 **GATE:** DoD-2, DoD-3, DoD-7 chưa xanh thì **không** dùng UI để chạy lô thật.

---

## 2. Phạm vi — ranh giới cứng

**Điểm nối duy nhất với phần đã nghiệm thu — đúng 3 interface, đều đã tồn tại:**

| Interface | File | Phase 5 dùng để |
|---|---|---|
| `MstLookupPipeline.lookup(q)` | `phase1/pipeline.ts:67` | tra 1 mã |
| `Reviewer.review(image, guess, expectedLen)` | `phase3/solvers/review.ts:12` | đẩy ảnh lên UI, chờ người bấm |
| `Store` + `BatchRunner` | `phase4/store.ts:71`, `phase4/worker.ts:84` | lô, resume, đếm, export |

**Ngoài phạm vi (đừng đụng vào):**

| Thứ | Vì sao không đụng |
|---|---|
| `phase1/pipeline.ts` | I1–I6 đã nghiệm thu ≥99%. UI chỉ **gọi** `lookup()` |
| `phase3/solvers/*` | Trục A độc lập. `WebReviewer` là **file mới**, không sửa `review.ts`/`ddddocr.ts` |
| `phase4/store*.ts`, `worker.ts` | Trục C đã 48/48 test. UI **gọi** `BatchRunner`, không fork logic |
| Cách lấy captcha / POST | Thêm UI mà phát sinh request là đã đi sai hướng |

> Nếu thấy mình phải sửa `pipeline.ts` để UI hiện được ảnh ⇒ **dừng lại**, sai thiết kế:
> ảnh đã có sẵn ở tham số đầu tiên của `Reviewer.review()`.

**Cố ý KHÔNG làm ở phase này:** đăng nhập/nhiều người dùng, deploy ra internet, React/Vue/bundler,
sửa cấu hình rate-limit từ UI, hàng đợi `captcha_review` bất đồng bộ (§4.6 Phase 4 — vướng I1/I2).

---

## 3. Đọc lại file demo: giữ gì, bỏ gì, thêm gì

File demo đẹp và **đúng luồng**, nhưng có 2 chỗ **không thể tồn tại ngoài đời thật** — phải xử lý dứt
khoát, đừng bê nguyên:

| Trong demo | Ngoài đời thật | Xử lý ở Phase 5 |
|---|---|---|
| `state.truth` — đáp án captcha | **Không tồn tại.** Chỉ server thuế biết | Bỏ hẳn |
| Nút `👁 Xem đáp án (demo)` (`peekBtn`) | Không có gì để xem | **Xoá** |
| Dải "Đối chiếu từng ký tự" tô xanh/vàng theo `state.truth` | Không so được với cái không có | **Đổi ý nghĩa**: giữ 5 ô hiển thị ký tự đang gõ (để soi HOA/thường và ký tự nhìn giống nhau), bỏ class `.match`/`.diff`, chỉ còn `.empty` vs đã điền |
| `drawCaptcha()` vẽ canvas | Ảnh PNG thật từ cổng thuế | `<img src="data:image/png;base64,…">` — **đúng buffer** solver nhận (I2), không GET lại |
| `fakeOCR()` | `guess` thật từ `DdddocrSolver`/`AiVisionSolver` | Lấy từ tham số `guess` của `review()` |
| `buildRows()` hard-code Kalapa | HTML thật | `parseResultTable()` + `toRecords()` của `phase3/result-parser.ts` |
| `.cfgstrip` chip hard-code | Env thật | `GET /api/config` → solver name, proxy BẬT/TẮT (`describeProxy`), `MAX_TRIES`, `DELAY_MS`, `CAPTCHA_LEN`, `RPM_LIMIT` |
| `exportCsv()` viết CSV trong JS | Đã có `toCsv()` (BOM UTF-8, đã kiểm chứng Excel) | Gọi `GET /api/export.csv` — **không** viết lại logic CSV lần thứ hai |
| `nodeId()` random | `r.node` thật từ `lookup()` | Hiển thị nguyên |

**Giữ nguyên (đã đúng):** bố cục 3 thẻ + CSS, nhật ký kiểu terminal, toast, `maxlength=5`,
`spellcheck=false`, **không** `text-transform:uppercase` (captcha phân biệt hoa/thường — bài học đã
ghi ở `types.ts:18`), ngữ nghĩa 3 nút ✅ Gửi / ✏️ Sửa / 🔄 Bỏ qua (bỏ qua = trả rỗng = huỷ phiên,
đúng cách diệt R1).

**Phải THÊM (demo chưa có, đời thật bắt buộc):**

1. **Đồng hồ đếm ngược phiên** — I1/I2: phiên captcha không sống lâu. Ô nhập đổi màu khi sắp hết hạn,
   hết giờ thì tự Bỏ qua (DoD-6).
2. **Trạng thái kết nối SSE** — mất kết nối phải báo, vì lúc đó bấm nút không tới được server.
3. **Màn hình "Chạy hàng loạt"** — demo hoàn toàn không có Phase 4.
4. **Xử lý các `kind` còn lại** — demo chỉ có `SUCCESS`/`CAPTCHA_WRONG`. Thiếu `NOT_FOUND` (kết thúc
   bình thường, **không phải lỗi**), `RATE_LIMITED` (dừng cả lô + backoff), `UNKNOWN`.

---

## 4. Kiến trúc

```mermaid
flowchart LR
    B["Trình duyệt<br/>index.html (không build step)"]
    subgraph S["phase5/server.ts — node:http @127.0.0.1"]
      API["JSON API"]
      SSE["SSE /api/events"]
      WR["WebReviewer<br/>implements Reviewer"]
      HUB["ReviewHub<br/>(1 chỗ chờ + reviewId + TTL)"]
    end
    P1["MstLookupPipeline<br/>(phase1 — KHÔNG SỬA)"]
    SOL["makeSolver()<br/>ReviewSolver(ddddocr, WebReviewer)"]
    ST["Store + BatchRunner<br/>(phase4 — KHÔNG SỬA)"]

    B -->|"POST /api/lookup · /api/review · /api/batch/*"| API
    SSE -->|"captcha · log · stats"| B
    API --> P1 --> SOL --> WR --> HUB
    HUB --> SSE
    API --> ST --> P1
    style S fill:#eef6f6,stroke:#0e7c7b,color:#000
```

**Ý tưởng cốt lõi — đảo ngược quyền sở hữu server.** Hôm nay `BrowserReviewer` *tự dựng* một server
mỗi lượt rồi tắt. Phase 5: server sống suốt phiên làm việc, `WebReviewer.review()` chỉ **đặt ảnh vào
`ReviewHub` rồi `await` một Promise**; UI đang mở nhận qua SSE, bấm nút → `POST /api/review` →
Hub `resolve()`. Toàn bộ bài học của `browser-reviewer.ts` được bê sang nguyên vẹn:

| Bài học cũ (đã trả giá) | Ở Phase 5 |
|---|---|
| Nonce mỗi lượt, URL đổi mỗi lượt | `reviewId = randomUUID()` gửi kèm sự kiện SSE; `POST /api/review` sai id ⇒ **409 stale** |
| `no-store` chống cache | Mọi response API đặt `cache-control: no-store` |
| Chống double-click (`done` flag) | Hub `resolve` đúng **một** lần; lần POST thứ hai ⇒ 409 |
| Đóng cả keep-alive kẻo log rớt sang lượt sau | Hub xoá slot ngay khi resolve; SSE gửi `REVIEW_CLOSED` để UI khoá nút |

### 4.1. API (nhỏ, thẳng, không REST học thuật)

| Method | Đường dẫn | Việc |
|---|---|---|
| `GET` | `/` | `index.html` (từ demo) |
| `GET` | `/api/config` | solver, proxy, MAX_TRIES, DELAY_MS, CAPTCHA_LEN, RPM_LIMIT, DB_PATH |
| `GET` | `/api/events` | **SSE**: `captcha` · `log` · `result` · `stats` · `review_closed` |
| `POST` | `/api/lookup` | `{mst}` → khởi động 1 lượt (trả `202`, kết quả về qua SSE) |
| `POST` | `/api/review` | `{reviewId, value}` → `value=""` nghĩa là Bỏ qua |
| `POST` | `/api/ingest` | multipart/text CSV → gọi `ingest` → `{đã nạp, mới, đã có}` |
| `POST` | `/api/batch/start` · `/stop` | `BatchRunner.run()` / `.stop()` |
| `GET` | `/api/stats` | `store.counts()` (SSE cũng đẩy, đây là bản đồng bộ lúc mở trang) |
| `GET` | `/api/export.csv` | `toCsv()` của Phase 3 — stream về, có BOM |
| `GET` | `/api/raw/:targetId` | HTML gốc trong `raw_responses` (bằng chứng I9) |

### 4.2. Vòng đời một lượt duyệt

```mermaid
sequenceDiagram
    participant U as Người dùng
    participant UI as Trình duyệt
    participant H as ReviewHub
    participant P as Pipeline (phase1)
    participant G as tracuunnt.gdt.gov.vn

    UI->>P: POST /api/lookup {mst}
    P->>G: GET mstdn.jsp + captcha.png (ĐÚNG 1 LẦN — I2)
    P->>H: solve(image) → review(image, guess)
    H-->>UI: SSE captcha {reviewId, pngBase64, guess, hạn}
    Note over G: Chưa có gì được POST
    U->>UI: sửa/giữ nguyên → ✅ Gửi
    UI->>H: POST /api/review {reviewId, value}
    H-->>P: resolve(value)
    P->>G: POST mst+captcha (retry ≤ MAX_TRIES)
    P-->>UI: SSE result {kind, node, tries, rows}
```

**Hết giờ / không ai bấm:** Hub `resolve("")` sau `REVIEW_TTL_SEC` ⇒ `ReviewSolver` trả rỗng ⇒
pipeline coi như sai ⇒ huỷ phiên, captcha mới. Đúng bằng hành vi nút "Bỏ qua", không thêm đường code.

### 4.3. Chọn công nghệ

| Quyết định | Vì sao |
|---|---|
| `node:http` thuần, **0 dependency mới** | Cả `phase3`/`phase4` giữ được nếp "ít phụ thuộc"; `browser-reviewer.ts` đã chứng minh đủ dùng |
| HTML/CSS/JS tĩnh, **không bundler** | Demo đã là 1 file chạy được. Thêm bundler = thêm một thứ để hỏng, đổi lại 0 lợi ích |
| **SSE** chứ không WebSocket | Luồng một chiều server→UI; SSE tự reconnect, không thư viện |
| Chỉ `listen('127.0.0.1')` | DoD-7. Không có cờ nào mở ra `0.0.0.0` |
| Chạy trong **cùng tiến trình** với BatchRunner | `RateLimiter` phải là **một** instance dùng chung — 2 tiến trình = âm thầm gấp đôi RPM (`worker.ts:63`) |

---

## 5. Cấu trúc thư mục

```
phase5/
  server.ts          # node:http — route + SSE, KHÔNG chứa logic nghiệp vụ
  review-hub.ts      # 1 slot chờ + reviewId + TTL (nơi duy nhất giữ trạng thái "đang chờ người")
  web-reviewer.ts    # WebReviewer implements Reviewer — 30 dòng, cầu nối Hub ↔ ReviewSolver
  session.ts         # 1 lượt tra: gọi lookup(), phát SSE, parse HTML → rows
  batch.ts           # bọc BatchRunner: start/stop + đẩy stats qua SSE
  events.ts          # kiểu sự kiện SSE (dùng chung server ↔ client, 1 nguồn chuẩn)
  public/
    index.html       # từ mst-captcha-ui-demo.html — bỏ phần mô phỏng (§3)
    app.js           # nối SSE + fetch (thay hàm giả trong demo)
    styles.css       # tách nguyên si <style> của demo
  test/
    hub.test.ts      # TTL, 409 stale, double-submit, resolve 1 lần
    server.test.ts   # route + SSE với FakePipeline (0 request mạng)
    batch.test.ts    # start/stop, stats đẩy đúng
  package.json  README.md  .env.example
```

**Quy tắc:** `server.ts` **không** chứa SQL, không chứa HTTP đi cổng thuế, không chứa logic parse —
nó chỉ *dịch* HTTP ↔ 3 interface ở §2. Thấy `INSERT` hay `got(` trong `server.ts` ⇒ đã sai tầng.

---

## 6. Các bước thi công

### M1 — Xương sống review (giá trị lớn nhất, làm trước) — ✅ **ĐÃ THI CÔNG** (2026-07-21)

- [x] `review-hub.ts`: `open(image, guess, expectedLen) → {review, answer}` · `submit(reviewId, value)` ·
      TTL tự `resolve('')` · resolve **đúng một lần** · id sai ⇒ ném `StaleReviewError`.
- [x] `web-reviewer.ts`: `implements Reviewer`, gọi `hub.open()`, trả `answer`. Không log, không HTTP.
- [x] `server.ts` tối thiểu: `GET /`, `GET /api/config`, `GET /api/events`, `POST /api/lookup`, `POST /api/review`.
- [x] Cắm vào `makeSolver()` bằng **tiêm phụ thuộc**, không phải env:
      `makeSolver(new WebReviewer(hub))` — `phase3/config.ts` chỉ thêm tham số **tuỳ chọn** `reviewer?`,
      bỏ trống thì hành vi cũ (`REVIEW_UI=browser|cli`) y nguyên.
      > ✍️ **Sửa so với bản plan đầu:** dự định ban đầu là thêm env `REVIEWER=web`. Không dùng nữa —
      > `WebReviewer` cần *instance* `hub`, mà `config.ts` không có và không nên biết. Tiêm vào là
      > cách duy nhất giữ được quy tắc `REVIEW`/`CAPTCHA_LEN`/`CAPTURE` ở **một** chỗ.
- [ ] **Đo, đừng đoán:** `phase5/measure-ttl.ts` đã viết xong (`npm run measure`) — **cần mạng + người
      ngồi gõ**, chưa chạy được ở bước này. `REVIEW_TTL_SEC=90` hiện là **số tạm**; điền bảng đo vào §11
      rồi chốt lại.

> ✅ Xong M1 = đã thay được `BrowserReviewer` bằng UI sống lâu. DoD-2, DoD-3, DoD-6 (§11).

### M2 — Màn hình "Tra 1 mã" (Phase 1 + 3 lên web) — ✅ **ĐÃ THI CÔNG** (2026-07-21)

- [x] Tách demo thành `public/index.html` + `styles.css` + `app.js`; xoá `drawCaptcha`, `fakeOCR`,
      `genCaptcha`, `peekBtn`, `state.truth`, `buildRows`, `nodeId` (bảng §3) — có test canh không cho quay lại.
- [x] `app.js`: SSE → điền `<img>` + `guess`; `POST /api/review`; nhận `result` → dựng bảng.
- [x] `session.ts`: `lookup()` → `parseResultTable`/`toRecords` → phát `result`. Xử lý **đủ 5 `kind`**
      (banner đổi màu + câu giải thích riêng cho từng loại).
- [x] Nút "Xuất CSV" → `GET /api/export.csv` (dùng `toCsv()`, không viết lại).
- [x] Chip cấu hình đọc từ `GET /api/config` (kể cả `describeProxy` — I5 bắt buộc báo mọi lượt).
- [x] Đồng hồ đếm ngược + báo mất kết nối SSE.
- [x] **Bỏ ô chọn "Bộ đọc" của demo.** Solver dựng MỘT LẦN lúc khởi động theo `SOLVER`/`REVIEW`/
      `CAPTURE` (`phase3/config.ts`); đổi giữa chừng = thay linh kiện dưới chân pipeline đang chạy.
      Solver đang dùng hiện ở dải cấu hình (đọc từ `/api/config`), muốn đổi thì sửa `phase3/.env`
      rồi khởi động lại — thà thiếu một nút còn hơn có nút nói dối.

> ✅ Xong M2 = đã thay được `npx tsx run.ts <MST>`. DoD-1 còn chờ một lượt `SUCCESS` thật (§11.4).

### M3 — Màn hình "Chạy hàng loạt" (Phase 4 lên web) — ✅ **ĐÃ THI CÔNG** (2026-07-21)

- [x] Kéo-thả CSV/TXT → `POST /api/ingest` → hiện `… dòng hợp lệ · mới … · đã có …`.
- [x] Bảng đếm theo `status` (`store.counts()`), đẩy qua SSE **theo nhịp 1s** khi đang chạy — ảnh
      chụp từ CSDL, không bám vào từng sự kiện của runner (đỡ phải sửa Phase 4 để thêm hook).
- [x] Nút **Chạy** / **Dừng** → `BatchRunner.run()` / `.stop()`; nút Dừng ghi rõ *"dừng sau khi xong mã
      đang chạy"*.
- [x] `RATE_LIMITED` ⇒ banner vàng + đếm ngược backoff; `POST /api/batch/start` trả **409** khi đang nghỉ.
- [x] Khuyến nghị hiện ngay trên màn hình khi solver là `review:*`, kèm ép `CONCURRENCY=1`.
- [x] `GET /api/batch/export.csv` — xuất toàn bộ CSDL (`exportRows` + `toTable` + `toCsv` của Phase 4/3).
- [x] Không mở được CSDL ⇒ **ẩn hẳn** màn hình này, các route batch trả 503 (không để nút bấm vô hồn).

> ✅ Xong M3 = DoD-4, DoD-5 (kiểm bằng SQLite thật, xem §11.2).

### M4 — Nhật ký & bằng chứng

- [ ] Danh sách mã `failed`/`needs_captcha` + nút xem `raw_responses` (HTML gốc) — I9 nhìn được bằng mắt.
- [ ] Nút Xuất CSV theo `--status` / `--source`.
- [ ] `README.md`: 1 lệnh chạy, ảnh chụp màn hình, giới hạn ("chỉ chạy ở máy bạn, đừng mở ra internet").

---

## 7. Test plan (không chạm mạng)

| Test | Chứng minh |
|---|---|
| `hub.submit()` sai `reviewId` ⇒ ném `StaleReview`, promise cũ **vẫn chờ** | DoD-3 (tab cũ) |
| `hub.submit()` hai lần ⇒ lần 2 bị từ chối, `resolve` chạy **1** lần | Double-click |
| Không ai submit trong TTL ⇒ resolve `''` | DoD-6 |
| `WebReviewer` + `ReviewSolver` với solver giả ⇒ pipeline nhận đúng chuỗi đã sửa | Hợp đồng `Reviewer` không lệch |
| `POST /api/lookup` với `FakePipeline` ⇒ SSE phát đúng thứ tự `captcha` → `result` | Luồng UI |
| `kind=NOT_FOUND` ⇒ UI hiện "không tìm thấy", **không** hiện lỗi đỏ | Không coi not_found là lỗi |
| `kind=RATE_LIMITED` ⇒ batch chuyển `paused`, nút Chạy bị khoá | DoD-7 |
| `batch.stop()` giữa chừng ⇒ không target nào còn `in_progress` | DoD-4 |
| `server.listen` được gọi với host `127.0.0.1` | DoD-7 |

Dùng `FakePipeline` (đúng chữ ký `PipelineLike` của `worker.ts:25`) + SQLite `:memory:` — **fake ranh
giới trong nhà, không fake cổng thuế**, giữ đúng nguyên tắc từ Phase 1.

---

## 8. Vận hành

```bash
# Cửa sổ 1 — OCR service (như Phase 3)
cd phase3 && npm run ocr

# Cửa sổ 2 — chỉ một lệnh, rồi không cần terminal nữa
cd phase5 && npm start          # → http://127.0.0.1:8790  (tự mở trình duyệt)
```

| Env | Mặc định | Ý nghĩa |
|---|---|---|
| `UI_PORT` | `8790` | Cổng UI (khác `REVIEW_PORT=8787` của `BrowserReviewer` để chạy song song được) |
| `REVIEW_TTL_SEC` | `90` *(số TẠM — chờ đo)* | Hết giờ ⇒ tự Bỏ qua |
| `NO_OPEN` | `0` | `=1` không tự mở tab (chạy nền/kiểm thử) |
| *(kế thừa)* | | `SOLVER` `REVIEW` `CAPTCHA_LEN` `PROXY_URL` `MAX_TRIES` `DELAY_MS` `RPM_LIMIT` `DB_PATH` — **cùng tên, cùng nghĩa** với Phase 3/4, không đặt tên mới |

---

## 9. Rủi ro & cách chặn trước

| Rủi ro | Dấu hiệu | Chặn thế nào |
|---|---|---|
| **UI thành nút DoS** — bấm Chạy dễ hơn gõ lệnh nhiều | 429 dồn dập | `RPM_LIMIT` **chỉ đọc** trên UI; một `RateLimiter` dùng chung; banner đỏ khi `paused` |
| **Người duyệt chậm ⇒ captcha hết hạn ⇒ `CAPTCHA_WRONG` triền miên** | tỷ lệ wrong tăng vọt so với CLI | Đo TTL thật ở M1, đồng hồ đếm ngược, TTL tự Bỏ qua |
| **Logic parse bị chép sang JS client** (demo đang tự dựng CSV) | `app.js` phình to | Mọi parse/CSV nằm ở server, `app.js` chỉ vẽ |
| **Hai tab cùng duyệt** | mã của ảnh cũ lọt sang ảnh mới | `reviewId` + 409 (đã trả giá ở `browser-reviewer.ts`) |
| **Server hở ra mạng LAN** | truy cập được từ máy khác | Hard-code `127.0.0.1`, có test |
| **Mở 2 tiến trình (CLI + UI) cùng lúc** | RPM thật gấp đôi mà không ai biết | README cảnh báo; UI in `workerId`+PID; cân nhắc lock file trên `DB_PATH` |
| **UI đóng giữa lượt POST** | lượt vẫn chạy nhưng không ai thấy kết quả | Kết quả luôn ghi DB/`result.html` trước khi phát SSE — SSE là *bản sao*, không phải nơi chứa |

---

## 10. Checklist Definition of Done

**Nền**
- [ ] `server.ts` không có SQL, không có request đi cổng thuế, không có logic parse
- [ ] `WebReviewer` là file mới; `review.ts`, `pipeline.ts`, `store.ts`, `worker.ts` **không đổi một dòng**
- [ ] Env dùng lại đúng tên cũ; `REVIEWER=browser|cli` vẫn chạy như trước

**Hành vi**
- [ ] DoD-1..8 ở §1 xanh hết
- [ ] Đã đo và ghi lại tuổi thọ phiên captcha (M1) — có số, không đoán

**Tài liệu**
- [ ] `HUONG-DAN-CHAY.md` thêm mục "chạy bằng giao diện" trỏ về §8
- [ ] `ARCHITECTURE.md §6.2/§6.3` thêm dòng Phase 5 (Trục D — Mặt tiền) + trạng thái
- [ ] `PLAN.md` cập nhật: Phase 2 ⏸, Phase 3·GĐ2 ⏳, Phase 5 là mặt tiền cho những gì đã xong

---

## 11. Kết quả thi công M1 + M2 + M3 (2026-07-21) — đo, không đoán

### 11.1. Đã có gì

```
phase5/
  review-hub.ts      # reviewId · TTL · resolve đúng 1 lần — NƠI DUY NHẤT giữ trạng thái chờ
  web-reviewer.ts    # implements Reviewer (Phase 3) — 3 dòng thân hàm
  session.ts         # 1 lượt tra + chặn bấm hai lần + parse kết quả + giữ bảng để xuất CSV
  batch.ts           # bọc BatchRunner của Phase 4: tiến độ ra SSE · báo nghỉ 429 · Dừng ăn ngay
  server.ts          # node:http — route + SSE + file tĩnh (danh sách trắng) + chặn CSRF/rebinding
  events.ts          # hợp đồng sự kiện SSE (nguồn chuẩn dùng chung server ⇄ trang)
  main.ts            # điểm chạy thật: makeSolver(new WebReviewer(hub)) + openStore + tắt tử tế
  measure-ttl.ts     # đo tuổi thọ phiên captcha (cần mạng + người)
  public/            # index.html · styles.css · app.js — bản THẬT dựng từ file demo
  test/ hub · web-reviewer · server · batch · page
  package.json  tsconfig.json  vitest.config.ts  .env.example  README.md
```

### 11.2. Kiểm chứng

| Việc | Lệnh | Kết quả |
|---|---|---|
| Hub + cầu nối + HTTP + batch + trang | `cd phase5 && npm test` | ✅ **48/48**, 0 request mạng |
| Type-check | `npm run typecheck` | ✅ EXIT=0 |
| Không phá Phase 3 (đã sửa `config.ts`) | `cd phase3 && npm test && npm run typecheck` | ✅ **63/63**, EXIT=0 |
| Nối dây thật (solver + proxy + pipeline + CSDL) | `NO_OPEN=1 npm start` | ✅ `Solver = review:always(ddddocr)` · `Proxy: BẬT (1) → http://***@…` · `CSDL: SQLite — …\phase4\smoke.db` |
| Parse kết quả | test trên **HTML thật** `phase3/fixtures/result-sample.html` | ✅ 2 dòng, nhận đúng chi nhánh `…-001` |
| CSV (1 mã) | `GET /api/export.csv` | ✅ 3 byte đầu `EF BB BF`, 1 tiêu đề + 2 dòng |
| Nạp file qua trình duyệt | `POST /api/ingest` ×2 cùng nội dung | ✅ `added 2` rồi `added 0, existed 2`; dòng `#` và dòng trùng bị loại |
| Batch trên **SQLite thật** (`:memory:`) | `test/batch.test.ts` | ✅ done/not_found/resume/429/export — 8/8 |
| CSV (toàn bộ CSDL) | `GET /api/batch/export.csv` | ✅ `EF BB BF`, tên `mst-export-YYYY-MM-DD.csv` |
| Chặn CSRF / MST rác / file ngoài whitelist / không có CSDL | `curl` | ✅ **403** / **400** / **404** / **503** |

DoD đã xanh: **DoD-2** (không POST lén), **DoD-3** (tab cũ ⇒ 409), **DoD-4** (nạp + Chạy/Dừng, không
để `in_progress` treo), **DoD-5** (chạy tiếp không làm lại mã đã xong — đếm số lần gọi pipeline),
**DoD-6** (hết TTL tự bỏ qua), **DoD-7** (`listen` 127.0.0.1 + Origin/Host guard + whitelist file
tĩnh + `RPM_LIMIT` chỉ đọc trên UI), **DoD-8** (48 test, 0 mạng).
**DoD-1** còn chờ một lượt `SUCCESS` thật trên mạng.

### 11.3. Những điều học được khi làm

1. **`makeSolver()` không thể chọn `WebReviewer` bằng env.** `BrowserReviewer`/`CliReviewer` tự dựng
   được nên `REVIEW_UI` là đủ; `WebReviewer` thì cần *instance* `ReviewHub` của server. Nếu cố nhét
   qua env sẽ phải đặt hub vào biến toàn cục — trạng thái ngầm, đúng thứ `SessionGuard` sinh ra để
   diệt. Tiêm phụ thuộc (`makeSolver(reviewer?)`) rẻ hơn và giữ được "một nơi duy nhất".
2. **Server sống lâu đẻ ra một lỗ hổng mà server một-lượt không có.** `BrowserReviewer` sống vài giây
   nên gần như không bị tấn công; server nghe `127.0.0.1` suốt buổi thì **bất kỳ trang web nào** đang
   mở trong trình duyệt cũng POST tới được. Vì vậy M1 đã có sẵn kiểm tra `Origin` + `Host` (403), chứ
   không để dành tới lúc "làm bảo mật".
3. **`Response.text()` của fetch NUỐT BOM** (đúng chuẩn WHATWG). Test "CSV có BOM" viết theo cách
   thông thường sẽ **xanh cả khi BOM biến mất** — mà Excel thì đọc byte, không đọc qua `fetch`.
   Phải kiểm ở mức byte: 3 byte đầu là `EF BB BF`. Bài học chung: đo qua lăng kính tự sửa dữ liệu
   thì phép đo vô nghĩa.
4. **Bỏ một nút của bản demo còn hơn để nó nói dối.** Ô chọn "Bộ đọc" (ddddocr/claude/hybrid) chỉ
   là ảo trong demo; muốn thật thì phải dựng lại solver giữa chừng, kéo theo `REVIEW`/`CAPTURE` đổi
   theo mà người dùng không hề biết. Đã bỏ, thay bằng chip **chỉ đọc** lấy từ `/api/config`.
5. **`DB_PATH=mst.db` là cái bẫy im lặng khi có hai chỗ chạy.** CLI Phase 4 chạy từ `phase4/` nên
   chuỗi đó trỏ tới `phase4/mst.db`; giao diện chạy từ `phase5/` thì **cùng chuỗi** lại trỏ sang
   `phase5/mst.db` — một CSDL rỗng khác, và triệu chứng là "chạy batch bằng CLI xong mở UI thấy
   trống trơn", không có lỗi nào để mà tra. `phase5/env-init.ts` neo mọi đường dẫn tương đối vào
   `phase4/`, và đường dẫn **tuyệt đối** được in ra lúc khởi động.
6. **Bọc `sleep` của `BatchRunner` được hai thứ bằng một mũi tên.** `RunnerOptions.sleep` vốn chỉ
   dùng trong `backoff()` của 429. Bọc lại là (a) giao diện biết đang nghỉ tới bao giờ, (b) bấm Dừng
   cắt ngang được giấc ngủ. Không có (b) thì backoff tới **15 phút** sẽ làm người bấm Dừng tưởng máy
   treo. Đây là seam có sẵn của Phase 4 — không sửa một dòng nào của nó.
7. **CSV của "1 mã" và CSV của "toàn bộ" KHÁC nhau về dòng chi nhánh.** Bản 1 mã xuất đúng bảng đang
   hiển thị (có `…-001`); bản toàn bộ lấy từ `taxpayers`, mà Phase 4 cất chi nhánh sang
   `taxpayer_branches` ⇒ **không có** dòng chi nhánh. Đây là thiết kế sẵn của Phase 4, không phải
   lỗi M3 — đã ghim bằng test để sau này ai đổi thì thấy ngay là đang đổi đầu ra bàn giao.
8. **Trang không có build step ⇒ không ai bắt lỗi gõ nhầm `id`.** `test/page.test.ts` thay việc đó:
   soi mọi `$('...')` trong `app.js` có tồn tại trong `index.html` không, và **cấm** mã mô phỏng của
   demo (`fakeOCR`, `drawCaptcha`, `state.truth`, `<canvas>`) quay lại — chạy bằng dữ liệu bịa mà
   trông như thật còn tệ hơn hỏng hẳn.

### 11.4. Còn lại của M1 (cần mạng + người)

- [ ] Chạy `npm run measure` để lấy số thật cho `REVIEW_TTL_SEC` (mỗi mốc ≥3 lần). Bảng đo:

| chờ (giây) | KIND | POST tries | ghi chú |
|---|---|---|---|
| *(chưa đo)* | | | |

- [ ] Nghiệm thu DoD-1 bằng tay: mở trình duyệt, tra một MST thật đến khi ra `SUCCESS`.

### 11.5. Vá lỗi TLS "unable to verify the first certificate" (2026-07-21)

**Triệu chứng:** chạy thật (bất kỳ phase nào) ném `LỖI: unable to verify the first certificate`.

**Nguyên nhân gốc (đo, không đoán):** `tracuunnt.gdt.gov.vn` **gia hạn cert ngày 14/11/2025** và
deploy CHỈ gửi leaf `CN=*.gdt.gov.vn`, **thiếu intermediate** `GlobalSign RSA OV SSL CA 2018`.
Trình duyệt tự lấy intermediate qua AIA nên vẫn xanh; Node **không** làm AIA fetching ⇒ gãy chuỗi
(`UNABLE_TO_VERIFY_LEAF_SIGNATURE`). Đây là lý do Phase 1 từng đạt ≥99% rồi **tự nhiên hỏng** dù
không ai sửa gì. Kiểm bằng `tls.connect(rejectUnauthorized:false)` thấy server chỉ gửi **1** cert.

**Cách sửa (không hạ bảo mật):** bù đúng intermediate bị thiếu — `phase1/certs/gdt-chain.pem`
(lấy từ AIA của chính leaf, đã kiểm `checkIssued=true`). `phase1/tls.ts` gom
`[...tls.rootCertificates, <cert bù>]`, `makeClient` truyền vào `got` qua `certificateAuthority`.
Verify **vẫn bật đầy đủ**: chuỗi thành leaf → intermediate (bù) → GlobalSign Root R3 (Node có sẵn).
`rejectUnauthorized` giữ mặc định. **Không** dùng `NODE_TLS_REJECT_UNAUTHORIZED=0`.

**Kiểm chứng:** GET trang thật `status=200` trên **cả** đường trực tiếp lẫn qua proxy Bright Data
(đúng option `makeClient` dùng); `phase5/test/tls-ca.test.ts` canh cert không mất/hết hạn.

**Đây là ngoại lệ có chủ đích của ranh giới "không đụng `phase1/`" (§2):** đó là lỗi của **lõi**,
sửa ở lõi thì cả 4 phase cùng hưởng; sửa ở phase5 vô nghĩa vì phase5 mượn HTTP client của Phase 1.
Thay đổi tối thiểu (thêm `ca`, không đổi logic I1–I6) và cộng thêm — chỉ cho verify được nhiều
chuỗi hơn, không loại chuỗi nào trước đây đã nhận. Kèm theo: thêm `phase1/tsconfig.json` (phase duy
nhất còn thiếu) để test import được `phase1/tls.ts` mà esbuild không đi ngược lên tsconfig của monorepo.
