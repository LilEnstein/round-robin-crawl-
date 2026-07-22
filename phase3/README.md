# Phase 3 · Giai đoạn 1 — AI đọc captcha (chưa cần Playwright)

> Khung code triển khai **Giai đoạn 1** của [PHASE3_PLAN.md](../PHASE3_PLAN.md) §5.1.
> Lõi bất biến **I1–I5** và quan hệ giữa các phase: xem [ARCHITECTURE.md §3.0 và §6](../ARCHITECTURE.md).
>
> 🚀 **Chỉ muốn chạy, chưa cần hiểu code?** → [HUONG-DAN-CHAY.md](../HUONG-DAN-CHAY.md) (hướng dẫn cho người mới).
> Mục tiêu: thay "người gõ mã" bằng **AI đọc mã** (`ddddocr` mặc định), cắm vào **pipeline
> `got` của Phase 1** bằng cách **đổi 1 dòng** — không dùng Playwright.
>
> Vì sao chưa cần Playwright? Vì với máy tính, *"tự động điền" = "gửi HTTP POST đúng các
> trường form"*; pipeline `got` của Phase 1 đã làm đúng việc đó. Giải thích đầy đủ ở
> [PHASE3_PLAN.md §5.1](../PHASE3_PLAN.md).

---

## 1. Cấu trúc thư mục

```
phase3/
├─ solvers/
│  ├─ types.ts          # interface CaptchaSolver (giống Phase 1) + normalize()
│  ├─ ddddocr.ts        # DdddocrSolver — MẶC ĐỊNH (gọi microservice OCR)
│  ├─ ai-vision.ts      # AiVisionSolver — fallback trả phí (Claude), client tiêm được
│  ├─ hybrid.ts         # HybridSolver — chuỗi fallback
│  ├─ review.ts         # ReviewSolver (Decorator) + interface Reviewer
│  ├─ browser-reviewer.ts # BrowserReviewer — trang XÁC NHẬN có NÚT BẤM (mặc định)
│  ├─ cli-reviewer.ts   # CliReviewer — dự phòng, hỏi ở terminal (REVIEW_UI=cli)
│  ├─ capture.ts        # CaptureSolver — lưu bằng chứng (ảnh + mã + Δt) khi CAPTURE=1
│  ├─ custom-model.ts   # CustomModelSolver — KHUNG cho model tự train (tương lai)
│  └─ index.ts
├─ config.ts            # makeSolver(): chọn solver theo env SOLVER — "đổi 1 dòng"
├─ env.ts / env-init.ts # nạp .env (PROXY_URL...) TRƯỚC khi phase1 đọc process.env
├─ check-captcha.ts     # công cụ kiểm riêng: mã captcha nhập có ĐÚNG không
├─ proxy.ts             # TẦNG PROXY dùng chung mọi phase (I5): parse/che/báo cáo PROXY_URL
├─ run.ts               # chạy thật: cắm solver vào MstLookupPipeline Phase 1 + retry budget
├─ bench.ts             # đo accuracy/độ trễ trên tập ảnh có nhãn (fixtures/)
├─ ocr-service/         # microservice ddddocr (Python) — Sidecar
│  ├─ server.py
│  └─ requirements.txt
├─ fixtures/            # ảnh captcha thật + nhãn (không commit) — xem fixtures/README.md
├─ test/                # test đầy đủ (vitest)
├─ package.json  tsconfig.json  vitest.config.ts
```

Nguyên tắc kiến trúc (bám sát plan): **Strategy** (đổi solver = đổi class), **DI** (tiêm
solver/client/fetch), **Open/Closed** (thêm solver = thêm class, không sửa pipeline),
**Sidecar** (ddddocr Python tách riêng). Bất biến **I1–I5** của Phase 1 **giữ nguyên** vì
ta tái dùng đúng `MstLookupPipeline`.

---

## 2. Yêu cầu môi trường

- **Node.js ≥ 18** (đã có v22) — cần `fetch` toàn cục.
- **Python ≥ 3.10** cho `ddddocr` (Windows: dùng `py`/`python`).
- **Phase 1 đã cài deps** (`phase1/node_modules` — có `got`). `run.ts` và `wiring.test.ts`
  import `../phase1/pipeline`, `got` được resolve từ đó.
- *(Tùy chọn — chỉ khi dùng fallback Claude)* biến môi trường `ANTHROPIC_API_KEY`.

---

## 3. Cài đặt & chạy — từng bước

### Bước 1 — dựng microservice OCR (ddddocr)

```bash
cd phase3/ocr-service
pip install -r requirements.txt
uvicorn server:app --host 127.0.0.1 --port 8000      # nạp model 1 lần, giữ nóng
# kiểm tra: mở http://127.0.0.1:8000/health  → {"ok": true}
```
> Hoặc từ `phase3/`: `npm run ocr`. Có thể đổi endpoint bằng env `OCR_URL`.

### Bước 2 — cài deps Node của phase3

```bash
cd phase3
npm install
```

### Bước 3 — chạy tra cứu thật (Giai đoạn 1)

```bash
# ddddocr (mặc định) — miễn phí, offline:
SOLVER=ddddocr npx tsx run.ts 0101248141

# fallback Claude (trả phí):
SOLVER=claude ANTHROPIC_API_KEY=sk-... npx tsx run.ts 0101248141

# hybrid (ddddocr → claude):
SOLVER=hybrid ANTHROPIC_API_KEY=sk-... npx tsx run.ts 0101248141

# TẮT chốt xác nhận, chạy tự động hoàn toàn (automation):
REVIEW=off SOLVER=ddddocr npx tsx run.ts 0101248141

# Chỉ hỏi khi OCR đọc lệch độ dài (nhanh hơn, có kẽ hở — xem §4b):
REVIEW=mismatch npx tsx run.ts 0101248141

# CHẠY NHẸ TAY khi hay bị 429 (ít POST hơn, giãn cách hơn):
MAX_TRIES=8 DELAY_MS=1500 npx tsx run.ts 0101248141

# QUA PROXY (I5 — chỉ dùng proxy bạn ĐƯỢC PHÉP dùng):
PROXY_URL="http://user:pass@host:8080" npx tsx run.ts 0101248141
```

**Biến môi trường (một hợp đồng dùng chung mọi phase):**

| Biến | Mặc định | Ý nghĩa |
|---|---|---|
| `SOLVER` | `ddddocr` | `ddddocr` \| `claude` \| `hybrid` |
| `REVIEW` | `always` | **LUÔN hỏi trước khi POST** (§4b). `mismatch` = chỉ hỏi khi lệch độ dài · `off` = tự động |
| `REVIEW_UI` | `browser` | `browser` (nút bấm) \| `cli` (hỏi ở terminal) |
| `REVIEW_PORT` | `8787` | Cổng trang xác nhận |
| `CAPTCHA_LEN` | `5` | Độ dài mã kỳ vọng |
| `PROXY_URL` | *(trống)* | Proxy, nhiều cái ngăn bằng `,` — **bất biến I5**, sticky 1 proxy/phiên |
| `MAX_TRIES` | `20` | Số POST tối đa/lượt — giảm để nhẹ tay với server |
| `DELAY_MS` | `500` | Giãn cách giữa các POST — tăng để tránh 429 |
| `CAPTURE` | *(tắt)* | `=1` → lưu **ảnh captcha + mã đã gửi + Δt** vào `debug/` để chẩn đoán `CAPTCHA_WRONG` |
| `OCR_URL` | `http://127.0.0.1:8000/ocr` | Endpoint microservice ddddocr |

> ⚙️ **Đặt một lần dùng mãi:** ghi các biến trên vào file **`.env`** trong `phase3/`
> (chép từ `.env.example`; đã gitignore). Biến môi trường thật **luôn thắng** `.env`.
> `env-init.ts` phải được import ĐẦU TIÊN vì `phase1/pipeline.ts` đọc `PROXY_URL` ngay ở cấp module.

> Mọi lượt chạy đều in **`Proxy: BẬT/TẮT ...`** và **`Cấu hình POST-retry: ...`** ngay đầu log,
> nên đọc log nghiệm thu là biết chắc lượt đó chạy bằng cấu hình gì (*đo, đừng đoán*).
In ra: `Solver = ...` và `[lần k] KIND=SUCCESS|NOT_FOUND|CAPTCHA_WRONG|RATE_LIMITED|UNKNOWN`.

### Bước 4 — chạy test

```bash
cd phase3
npm test           # vitest run — 49/49 unit test (không đụng mạng)
npm run typecheck  # tsc --noEmit — cũng bảo chứng "đổi 1 dòng" biên dịch được (run.ts import phase1)
```

### Bước 5 — benchmark accuracy (offline)

```bash
# Chuẩn bị fixtures/labels.json (xem fixtures/README.md), rồi:
SOLVER=ddddocr npm run bench
```

---

## 4. Cách hoạt động — "đổi 1 dòng"

`config.ts` chọn solver theo env `SOLVER`; `run.ts` chỉ **tiêm** solver đó vào
`MstLookupPipeline` của Phase 1 (đã có ghim-node + POST-retry + throttle + classify):

```ts
const pipeline = new MstLookupPipeline(makeSolver());   // ⬅ chỗ DUY NHẤT thay đổi
const r = await pipeline.lookup({ mst });
```

Toàn bộ phần khó (I1–I5) nằm trong pipeline Phase 1 và **không bị đụng tới**. Solver chỉ
làm một việc: `solve(image: Buffer): Promise<string>`.

---

## 4b. Xác nhận trước khi POST — **mặc định LUÔN hỏi** (không tự ý submit)

**Nguyên tắc:** không mã nào được gửi lên trang thuế mà chưa qua mắt người, kèm **ảnh captcha
để đối chiếu**. Đây là **mặc định**, không cần bật.

**Luồng:**

```mermaid
flowchart TD
    A["OCR đọc xong → guess"] --> M{"REVIEW mode?"}
    M -- "always (MẶC ĐỊNH)" --> D
    M -- "mismatch" --> B{"len == CAPTCHA_LEN ?"}
    B -- "Đúng" --> C["tự động submit"]
    B -- "Khác" --> D
    M -- "off" --> C
    D["Dựng web server tạm + mở trình duyệt<br/>trái = ẢNH captcha · phải = ô mã (sửa được)"] --> F{"Người bấm nút"}
    F -- "✅ ĐỒNG Ý" --> G["Gửi nội dung trong ô"]
    F -- "✏️ SỬA" --> E["Nhập tay → rồi ĐỒNG Ý"]
    F -- "🔄 BỎ QUA" --> S["Trả rỗng ⇒ KHÔNG POST<br/>huỷ phiên, lấy captcha mới"]
    E --> G
    G --> I["normalize() → pipeline POST"]
    style D fill:#fdf2e0,stroke:#e67e22,color:#000
    style S fill:#fbeaea,stroke:#c0392b,color:#000
    style I fill:#eafbea,stroke:#27ae60,color:#000
```

**Thiết kế:** `ReviewSolver` là **Decorator** bọc quanh solver nền và **bản thân cũng là
`CaptchaSolver`** ⇒ pipeline Phase 1 **không đổi một dòng nào**. Vì `solve()` là thứ duy nhất
pipeline gọi *trước* khi POST, chặn ở đây đảm bảo **không có đường vòng nào submit được**.

Giao diện duyệt trừu tượng qua interface `Reviewer`:

| Hiện thực | Mô tả | Bật bằng |
|---|---|---|
| `BrowserReviewer` | **Mặc định** — web server tạm ở `127.0.0.1:8787`, trang có **3 nút bấm**, ô mã sửa trực tiếp, Enter để gửi nhanh | *(mặc định)* |
| `CliReviewer` | Dự phòng — mở trang tĩnh + hỏi ở terminal (dòng điền sẵn guess; gõ `bo` để bỏ qua) | `REVIEW_UI=cli` |

**Cấu hình:**

| Env | Giá trị | Ý nghĩa |
|---|---|---|
| `REVIEW` | *(không set)* / `always` | **LUÔN hỏi trước khi POST** — mặc định |
| | `mismatch` | Chỉ hỏi khi độ dài ≠ `CAPTCHA_LEN` |
| | `off` | Tự động hoàn toàn (automation/benchmark) |
| `REVIEW_UI` | `browser` *(mặc định)* / `cli` | Giao diện duyệt |
| `REVIEW_PORT` | `8787` | Cổng trang xác nhận |

> ⚠️ Chỉ ở mode `mismatch` mới có kẽ hở "đọc đủ độ dài nhưng sai ký tự sẽ tự gửi" — mode
> `always` (mặc định) không có kẽ hở đó.

---

## 5. Acceptance Criteria (AC) — bám sát DoD ở PHASE3_PLAN.md §7

| # | Tiêu chí (map plan) | Cách kiểm chứng |
|---|---|---|
| **AC1** | `DdddocrSolver` gọi được microservice, trả chuỗi đã `normalize` (G1.1) | `test/ddddocr.test.ts` (mock fetch) ✅ + `GET /health` + live Bước 3 |
| **AC2** | "Đổi 1 dòng" chạy được trên pipeline Phase 1; live ra `SUCCESS/NOT_FOUND` **không cần người** (G1.2) | `npm run typecheck` (bảo chứng biên dịch: `run.ts` import phase1) + LIVE `SOLVER=ddddocr npx tsx run.ts <mst>` |
| **AC3** | *(tùy chọn)* Fallback `AiVisionSolver` (Claude) hoạt động; `HybridSolver` rơi tầng đúng (G1.3) | `test/ai-vision.test.ts`, `test/hybrid.test.ts` + LIVE `SOLVER=hybrid` |
| **AC4** | Interface `CaptchaSolver` **giữ nguyên** shape Phase 1; `CustomModelSolver` là khung, ném TODO (G1.4) | `test/custom-model.test.ts` + `test/wiring.test.ts` (contract) + `npm run typecheck` (structural compat với phase1) |
| **AC5** | Solver **không** tự GET lại captcha — chỉ nhận `Buffer` (I2) | Interface nhận `Buffer`; `test/ddddocr.test.ts` khẳng định **đúng 1** request |
| **AC6** | `normalize` ép A-Z0-9 in HOA (exact-string) | `test/normalize.test.ts` |
| **AC7** | Benchmark in accuracy toàn-chuỗi + độ trễ trên tập ảnh Phase 1 (C.1) | `npm run bench` với `fixtures/labels.json` |
| **AC8** | `CAPTCHA_WRONG` ⇒ hủy phiên, **captcha mới** (không retry cùng ảnh); có retry budget (C.2) | Vòng lặp trong `run.ts` (mỗi `lookup()` = phiên mới) + hành vi ghim-node của Phase 1 |
| **AC9** | **Mặc định KHÔNG tự ý submit**: luôn hiện ẢNH + mã, có nút ĐỒNG Ý / SỬA / BỎ QUA; chỉ POST sau khi người chốt (§4b) | `test/review.test.ts` (11 test) + `test/wiring.test.ts` (`review:always(ddddocr)`) + smoke test round-trip server đã chạy (§8b) |
| **AC10** | **I5** — hợp đồng `PROXY_URL` dùng chung mọi phase; trạng thái proxy **in ra mọi lượt chạy**; log không lộ `user:pass` | `test/proxy.test.ts` (10 test) + `run.ts` in `Proxy: ...` + [ARCHITECTURE §3.0](../ARCHITECTURE.md) |

> **AC2/AC8 là nghiệm thu LIVE** (đụng trang thật) — chạy thưa, 1 luồng, tôn trọng
> `robots.txt`/ToS (xem plan §6.5). Các AC còn lại kiểm bằng unit test, chạy offline.

**Định nghĩa "Giai đoạn 1 XONG":** AC1, AC2, AC4, AC5, AC6, AC8 đạt (AC3, AC7 tùy chọn/khi có dữ liệu).

---

## 6. Test plan (đầy đủ)

| File test | Phủ gì | Kỹ thuật |
|---|---|---|
| `test/normalize.test.ts` | in HOA, lọc A-Z0-9, chuỗi rỗng; **chứng minh** `normalize` không bóc prose → vì sao cần prompt nghiêm ngặt | thuần |
| `test/ddddocr.test.ts` | POST đúng `image_b64`; normalize output; ném lỗi khi !ok; **đúng 1 request** (I2); text thiếu → rỗng | tiêm `fetchImpl` giả |
| `test/ai-vision.test.ts` | gửi ảnh base64 + prompt có độ dài; đổi model; bỏ block non-text; content rỗng → rỗng | tiêm `VisionClient` giả (không cần SDK) |
| `test/hybrid.test.ts` | trả solver đầu tiên khác rỗng; không gọi solver thừa; lỗi → rơi tầng; tất cả rỗng → rỗng; chain rỗng → ném | stub solver |
| `test/custom-model.test.ts` | tên `custom-onnx`; `solve()` ném TODO | thuần |
| `test/review.test.ts` | len==5 → **không** hỏi người; thiếu/thừa/rỗng → hỏi; truyền đúng (ảnh, guess, len); người sửa / đồng ý; normalize input người nhập; len cấu hình được; tên Decorator | stub `Reviewer` |
| `test/wiring.test.ts` | contract `CaptchaSolver`; `makeSolver()` mặc định = `review:always(ddddocr)`; `REVIEW=mismatch` / `off` đúng chế độ; **không** import phase1 (để bộ test độc lập với tsconfig monorepo) | thuần |
| `test/env.test.ts` | nạp `.env` (bóc nháy, bỏ chú thích, `=` trong value); **env thật thắng `.env`**; thiếu file không lỗi | thuần |
| `test/proxy.test.ts` | hợp đồng `PROXY_URL` (rỗng/1/nhiều/dấu phẩy thừa); che `user:pass` khi log; khớp regex của phase1; mô tả **không bao giờ lộ mật khẩu** | thuần |

Tất cả unit test **không đụng mạng** (mock/DI) nên deterministic. Chạy: `npm test` → **38/38 pass**.

> Bảo chứng "đổi 1 dòng" **tương thích** với `MstLookupPipeline` của Phase 1 nằm ở **`npm run typecheck`** (tsc typecheck `run.ts` — file này import `../phase1/pipeline` và construct pipeline với `makeSolver()`). Runtime test cố ý KHÔNG import phase1 vì Vite dò ngược lên `tsconfig.build.json` của monorepo (extends `@apify/tsconfig`) và lỗi — tách ra giúp bộ test chạy độc lập.

---

## 7. Khác biệt CÓ CHỦ ĐÍCH so với snippet minh họa trong PHASE3_PLAN.md

Interface và hành vi **giống hệt** plan; chỉ thêm *seam để test* (thực hành tốt cho code thật):
- `DdddocrSolver` nhận `fetchImpl` (mặc định = global fetch) → test tiêm fetch giả.
- `AiVisionSolver` dùng **options object** `{ client?, model?, len? }` và **lazy import**
  `@anthropic-ai/sdk` (chỉ khi solve thật) → test tiêm `client` giả, **không cần cài SDK**;
  khởi tạo solver **không** đòi `ANTHROPIC_API_KEY`.

Plan đã được cập nhật để `AiVisionSolver`/config khớp với khung này.

---

## 8b. Ghi chú vận hành — ĐÃ KIỂM CHỨNG THỰC TẾ

Đã dựng service (venv Python 3.11) + chạy end-to-end trên **ảnh captcha thật của Phase 1**:

- **Captcha trang thuế là PNG RGBA nền TRONG SUỐT.** Đưa thẳng cho ddddocr → đọc ra **RỖNG**
  (nó quy nền trong suốt thành ĐEN, nuốt mất chữ). `server.py` đã **flatten lên nền trắng**
  trước khi OCR → sau đó đọc đúng. Đây là bước tiền xử lý **bắt buộc** (phát hiện khi chạy thật,
  không có trong snippet gốc của plan).
- `npm run bench` trên 2 ảnh mẫu: `cap001 "b7hyd"` ✅ ; `cap002 "myrrh"` → ddddocr đọc `"myrh"` ❌
  (rớt 1 chữ `r` lặp — điểm yếu quen thuộc của OCR với ký tự đôi). Accuracy 1/2, ~78ms/ảnh
  → minh chứng vì sao cần **fallback** (Claude) và tương lai **model tự train**.
- ⚠️ 2 ảnh **không** đủ kết luận — gom nhiều ảnh có nhãn hơn (§fixtures) để có accuracy đáng tin.
- **Chính ca `myrrh→myrh` này** là lý do mặc định LUÔN chốt người trước khi gửi (§4b).
- **Bẫy đã gặp & sửa khi smoke-test CLI reviewer:** `readline.write()` để điền sẵn guess chỉ đúng
  khi stdin là **TTY**; lúc stdin bị pipe nó **nối** vào dòng pipe (ra `"MYRHMYRRH"`). Đã guard
  `input.isTTY`, và quy ước **để trống = giữ nguyên guess** cho cả 2 chế độ. Đã test lại 3 ca:
  sửa → `MYRRH`; Enter → giữ `MYRH`; `"  myrrh  "` → `MYRRH`.

### ⚠️ Bất biến I6 — captcha PHÂN BIỆT HOA/THƯỜNG (bug đã sửa 2026-07-21)

Bằng chứng (`CAPTURE=1`): ảnh `76kpb` · `r5w7b` · `23dy8` — ddddocr đọc **đúng cả 3**, Δt chỉ
3–4 giây, node đúng (`POST tries=1,1,2`) — nhưng bản cũ `normalize()` có `.toUpperCase()` nên
gửi `76KPB`… ⇒ **`CAPTCHA_WRONG` 100%**.

Đã bỏ ép hoa ở **mọi tầng**: `normalize()`, ô nhập của trang duyệt (kể cả CSS
`text-transform`), và prompt của `AiVisionSolver`. Có test hồi quy trong `test/normalize.test.ts`.

> 💡 Bài học: khi *mọi* tín hiệu đều "xanh" (node đúng, nhanh, mã khớp ảnh) mà vẫn sai, hãy
> nghi ngờ phép biến đổi âm thầm trên chính chuỗi gửi đi — và so với bản đã chạy được (Phase 1
> dùng `ans.trim()`, không ép hoa).

## 8. Bước tiếp theo

- **Giai đoạn 2** (plan §5.2): dựng `PlaywrightMstPipeline` (trình duyệt thật) — dùng LẠI
  y nguyên các solver ở đây; chỉ đổi *driver*.
- **Tương lai:** điền `CustomModelSolver` (model tự huấn luyện ONNX) — chỉ sửa 1 class, không đụng pipeline.
