# PHASE 4 — Lưu trữ (CSDL) + chạy hàng loạt + resume

> ✅ **ĐÃ THI CÔNG** (2026-07-21) — mã nguồn ở [`phase4/`](./phase4/), hướng dẫn chạy ở
> [phase4/README.md](./phase4/README.md). Kết quả kiểm chứng: §9 cuối file.

> **Trục C — Store.** Phase 1/3 trả lời "một mã thì sao". Phase 4 trả lời **"N mã thì sao"**:
> input nằm ở đâu, chạy tới đâu rồi, cúp điện thì tiếp thế nào, bàn giao ra cái gì.
>
> Cơ chế & schema: [ARCHITECTURE.md §7](./ARCHITECTURE.md#7-tầng-lưu-trữ-trục-c--store-csdl-schema--idempotency).
> File này là **kế hoạch thi công** cho §7.

---

## 0. TL;DR

| | |
|---|---|
| **Làm gì** | Thêm CSDL (SQLite trước, Postgres sau) + `ingest` → `worker` → `export` |
| **KHÔNG làm gì** | Không đụng solver, không đụng driver, không đụng I1–I6, không thêm request mạng nào |
| **Dùng lại** | `MstLookupPipeline` (Phase 1) + `makeSolver()` (Phase 3) + `parseResultTable/toRecords` (Phase 3) |
| **Chạy được ngay trên** | Phase 3 · GĐ1 (`got`) — **không cần đợi** GĐ2 (Playwright) |
| **Xong khi** | Nạp 200 mã → giết tiến trình giữa chừng → chạy lại → **không mã nào chạy hai lần**, không bản ghi trùng |

---

## 1. Mục tiêu & Definition of Done

**Mục tiêu nghiệm thu:** chạy một batch ≥ 200 mã, **cố tình** kill giữa chừng ít nhất 2 lần, kết quả cuối
phải: (a) đủ số mã, (b) không có bản ghi trùng, (c) tổng số request lên `tracuunnt.gdt.gov.vn` **không
vượt quá** số mã × ngân sách retry.

- [x] **DoD-1 — Idempotent nạp input.** Chạy `ingest` **hai lần** trên cùng file ⇒ `SELECT COUNT(*) FROM targets` **không đổi**.
- [x] **DoD-2 — Idempotent ghi kết quả.** Tra lại một mã đã `done` ⇒ `taxpayers` **không** thêm dòng, chỉ `fetched_at` đổi.
- [x] **DoD-3 — Resume thật.** Kill worker giữa batch ⇒ chạy lại chỉ xử lý mã chưa `done/not_found`; mã đang `in_progress` của worker đã chết được nhặt lại sau khi lease hết hạn.
- [x] **DoD-4 — Parse lại không cần mạng.** Sửa `toRecords()` ⇒ chạy `reparse` dựng lại toàn bộ `taxpayers` từ `raw_responses`, **0 request**.
- [x] **DoD-5 — Export khớp DB.** `export.ts` ra CSV (BOM UTF-8) có số dòng **bằng** `SELECT COUNT(*)` tương ứng.
- [x] **DoD-6 — Nhẹ tay với server.** Có `RPM_LIMIT` toàn cục; gặp 429 ⇒ cả batch `paused` + backoff, **không** worker nào bắn tiếp.
- [x] **DoD-7 — Test.** `cd phase4 && npm test` xanh; test chạy trên SQLite **in-memory**, không chạm mạng.

> 🚧 **GATE:** DoD-1..3 chưa xanh thì **không** chạy batch thật quá 50 mã.

---

## 2. Phạm vi — ranh giới cứng

**Trong phạm vi:** schema, `Store`, nạp input, vòng lặp batch, resume, export, reparse, rate-limit toàn cục.

**Ngoài phạm vi (đừng đụng vào):**

| Thứ | Vì sao không đụng |
|---|---|
| `phase1/pipeline.ts` | Chứa I1–I6 đã nghiệm thu ≥99%. Phase 4 chỉ **gọi** `lookup()`, không sửa |
| `phase3/solvers/*` | Trục A độc lập — đổi solver vẫn là `SOLVER=…` như cũ |
| Cách lấy captcha / POST | Thêm CSDL mà làm phát sinh request là đã đi sai hướng |

> Nếu thấy mình đang phải sửa `phase1/pipeline.ts` để CSDL chạy được ⇒ **dừng lại**, sai thiết kế.
> Điểm nối duy nhất là `lookup(q) → { kind, html, node, tries }`.

---

## 3. Cấu trúc thư mục

```
phase4/
  schema.sql        # DDL §7.3 — nguồn chuẩn của schema, chạy được bằng sqlite3 CLI
  store.ts          # interface Store + SqliteStore (mọi câu SQL nằm ở ĐÂY, không nơi nào khác)
  ingest.ts         # CSV/TXT → targets (UPSERT, I7)
  worker.ts         # BatchRunner: claim → lookup → saveRaw → upsert → finish
  reparse.ts        # raw_responses → taxpayers (0 request mạng, I9)
  export.ts         # DB → CSV/Excel (I8)
  stats.ts          # bảng đếm theo status — biết batch đang ở đâu
  test/
    store.test.ts   # I7 idempotency, claim/lease, state machine
    ingest.test.ts  # nạp 2 lần không trùng, bỏ dòng rác
    runner.test.ts  # BatchRunner với FakePipeline (không mạng)
  package.json
```

**Quy tắc:** SQL **chỉ** xuất hiện trong `store.ts` và `schema.sql`. `worker.ts` thấy `store.claim()`,
không thấy `UPDATE targets SET…`. Đây chính là lý do đổi sang Postgres sau này chỉ là thêm
`PostgresStore` — giống hệt cách thêm một `CaptchaSolver` mới.

### Chọn driver SQLite

| Lựa chọn | Ưu | Nhược | Kết luận |
|---|---|---|---|
| **`node:sqlite`** (built-in) | 0 dependency, không biên dịch native trên Windows | Node ≥22.5 cần cờ `--experimental-sqlite` (máy này: **v22.13** ⇒ cần cờ); Node ≥24 không cần | ✅ **Chọn** |
| `better-sqlite3` | API chín, không cần cờ | Native module, phải có prebuild hợp Node/Windows | Dự phòng |

Vì mọi thứ nằm sau interface `Store`, đổi qua lại là sửa **một file**. Script chạy:

```jsonc
// phase4/package.json
"scripts": {
  "ingest": "node --experimental-sqlite --import tsx ingest.ts",
  "work":   "node --experimental-sqlite --import tsx worker.ts",
  "export": "node --experimental-sqlite --import tsx export.ts",
  "stats":  "node --experimental-sqlite --import tsx stats.ts",
  "test":   "vitest run"
}
```

---

## 4. Các bước thi công

### 4.1. `schema.sql` + `store.ts` (nền — làm trước tiên)

- [ ] Chép DDL §7.3 vào `schema.sql`. Áp dụng bằng `db.exec()` lúc mở, bọc trong `CREATE TABLE IF NOT EXISTS`.
- [ ] `PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;` ngay sau khi mở.
      Thiếu `foreign_keys=ON` ⇒ SQLite **im lặng bỏ qua** mọi `REFERENCES` (mặc định TẮT).
- [ ] `nowIso()` — **một** hàm duy nhất sinh thời gian, ISO-8601 UTC (xem cảnh báo §7.3).
- [ ] Hiện thực interface:

```ts
export interface Store {
  ingest(rows: TargetInput[]): number;                       // trả về số dòng MỚI
  claim(workerId: string, leaseSec: number): Target | null;
  saveRaw(targetId: number, attemptNo: number, kind: ResultKind, html: string): void;
  upsertTaxpayers(targetId: number, records: MstRecord[]): void;
  finish(targetId: number, status: TargetStatus, error?: string): void;
  counts(): Record<TargetStatus, number>;
}
```

- [ ] Mọi ghi dùng UPSERT (**I7**):

```sql
INSERT INTO taxpayers (tax_id, name, address, tax_department, status, fetched_at, target_id)
VALUES (?,?,?,?,?,?,?)
ON CONFLICT(tax_id) DO UPDATE SET
  name=excluded.name, address=excluded.address, tax_department=excluded.tax_department,
  status=excluded.status, fetched_at=excluded.fetched_at;   -- KHÔNG đè target_id: giữ lượt tra đầu tiên
```

- [ ] `upsertTaxpayers` bọc trong **một transaction** cùng với `lookup_hits` — nửa vời còn tệ hơn không ghi.
- [ ] Nhận diện chi nhánh: `mst` khớp `/^\d{10}-\d{3}$/` ⇒ vào `taxpayer_branches` với `parent_id` = NNT có
      `tax_id` = phần 10 số đầu (nếu có trong DB), ngược lại vẫn ghi `taxpayers` bình thường.

### 4.2. `ingest.ts` — input → `targets`

- [ ] Nhận `.csv` / `.txt` (mỗi dòng một khoá) → `{ lookup_key, key_type, source }`, `source` = tên file.
- [ ] Chuẩn hoá: trim, bỏ dấu cách/chấm trong MST, bỏ dòng rỗng & dòng tiêu đề.
- [ ] `INSERT … ON CONFLICT(lookup_key,key_type,source) DO NOTHING` — **DO NOTHING**, không phải DO UPDATE:
      nạp lại file **không được** reset `status`/`attempts` của mã đã chạy xong (**DoD-1**).
- [ ] In: `Đã nạp: 1.203 dòng | mới: 47 | đã có: 1.156`.

### 4.3. `worker.ts` — BatchRunner

Vòng lặp một mã (giữ nguyên tinh thần retry budget của `phase3/run.ts`):

```
claim() → không có việc? dừng
  → pipeline.lookup({ mst })
  → saveRaw(id, attempts, kind, html)          ← I9: LƯU TRƯỚC KHI PARSE
  → switch (kind)
      SUCCESS       → upsertTaxpayers(parse(html)) ; finish('done')
      NOT_FOUND     → finish('not_found')          ← trạng thái KẾT THÚC, không phải lỗi
      CAPTCHA_WRONG → còn ngân sách? trả về 'pending' : finish('needs_captcha')
      RATE_LIMITED  → finish('paused') + BÁO ĐỘNG TOÀN CỤC (dưới đây)
      UNKNOWN       → attempts >= MAX_ATTEMPTS ? finish('failed', lastError) : 'pending'
```

- [ ] `saveRaw` gọi **trước** khi parse, kể cả khi `kind` là lỗi — sửa parser xong mới biết mình cần
      chính cái HTML lỗi đó (**I9**).
- [ ] **`RATE_LIMITED` là sự kiện của cả batch, không phải của một mã:** đặt `pausedUntil` chung, mọi
      worker dừng claim tới thời điểm đó, backoff nhân đôi (60s → 120s → 240s, trần 15 phút). **Không**
      tăng `attempts` của mã đó (§7.5).
- [ ] Rate limit toàn cục `RPM_LIMIT` (mặc định thấp, vd 20 req/phút cho **cả** hệ thống) + jitter — §0.
- [ ] `CONCURRENCY` mặc định **1**. Bật >1 chỉ khi mỗi worker có `PROXY_URL` riêng (**I5**).
- [ ] Bắt `SIGINT`: worker đang chạy dở ⇒ `finish` hoặc thả `pending` rồi mới thoát, đừng để treo `in_progress`.

Biến môi trường (nối tiếp bảng của `phase3/run.ts`):

| Env | Mặc định | Ý nghĩa |
|---|---|---|
| `DB_PATH` | `mst.db` | File SQLite |
| `BATCH_LIMIT` | `0` (không giới hạn) | Chạy thử N mã rồi dừng |
| `CONCURRENCY` | `1` | Số worker trong tiến trình |
| `RPM_LIMIT` | `20` | Trần request/phút **toàn hệ thống** |
| `MAX_ATTEMPTS` | `5` | Quá số này ⇒ `failed` |
| `LEASE_SEC` | `120` | Hết hạn ⇒ mã quay lại `pending` |

### 4.4. `reparse.ts` — parse lại từ DB (chứng minh I9)

- [ ] Duyệt `raw_responses WHERE result_kind='SUCCESS'` → `parseResultTable` → `toRecords` → `upsertTaxpayers`.
- [ ] **Tuyệt đối không** import gì từ `phase1/pipeline.ts` — file này phải chạy được khi rút mạng.
- [ ] Có `--dry-run` in số dòng sẽ thay đổi trước khi ghi.

### 4.5. `export.ts` + `stats.ts` — bàn giao & quan sát

- [ ] `export.ts`: dùng lại `toCsv()` của `phase3/result-parser.ts` (đã có BOM UTF-8 cho Excel — **đừng
      viết lại**). Có `--status=done`, `--source=<file>`.
- [ ] `stats.ts`: in bảng `status → count` + ETA thô. Đây là thứ người vận hành nhìn nhiều nhất.

### 4.6. (Tuỳ chọn) `captcha_review` — người trong vòng lặp ở quy mô lớn

Chỉ làm nếu `needs_captcha` tích tụ nhiều. Nối với `ReviewSolver` đã có ở Phase 3: solver đẩy ảnh vào
`captcha_review(status='waiting')`, người duyệt trên UI, worker đọc `solved_text`.

> ⚠️ Vướng **I1/I2** ở đây: session captcha **không sống nổi** vài phút chờ người duyệt. Nên hàng đợi này
> chỉ hợp lý khi người duyệt **realtime** (như `CliReviewer` hiện nay). Duyệt lệch pha ⇒ phải bỏ phiên và
> làm captcha mới — tức là mã quay về `pending`, không phải "giải xong rồi POST".

### 4.7. (Sau) `PostgresStore`

Chỉ làm khi cần nhiều máy. Thêm `PostgresStore implements Store`, đổi claim sang `FOR UPDATE SKIP LOCKED`
(§7.6), chạy **cùng bộ test** của `store.test.ts` với `DB_URL` trỏ Postgres. Không sửa `worker.ts`.

---

## 5. Test plan (không chạm mạng)

| Test | Chứng minh |
|---|---|
| `ingest` cùng file 2 lần ⇒ `COUNT(*)` không đổi | DoD-1 / I7 |
| `upsertTaxpayers` cùng bản ghi 2 lần ⇒ 1 dòng, `fetched_at` mới | DoD-2 / I7 |
| 2 `claim()` liên tiếp ⇒ 2 `target` **khác nhau** | Không giẫm chân |
| `claim()` với `leased_until` quá khứ ⇒ nhặt lại được mã `in_progress` | DoD-3 (worker chết) |
| `NOT_FOUND` ⇒ lần chạy sau **không** claim lại mã đó | Không bắn lại vô ích lên server |
| `RATE_LIMITED` ⇒ `attempts` **không** tăng | §7.5 |
| `FakePipeline` trả `CAPTCHA_WRONG` × `MAX_ATTEMPTS` ⇒ kết thúc `needs_captcha`, không lặp vô hạn | Ngân sách retry |
| `reparse` trên fixture HTML có sẵn (`phase3/fixtures`) ⇒ đúng số bản ghi, **0** lần gọi HTTP | DoD-4 / I9 |

Dùng SQLite `:memory:` cho mọi test ⇒ nhanh, không rác. `FakePipeline` implement đúng chữ ký
`lookup()` — không mock mạng, không mock trang thật (giữ nguyên nguyên tắc "không fake website":
ta fake **ranh giới trong nhà**, không fake cổng thuế).

---

## 6. Vận hành — chuỗi lệnh đầy đủ

```bash
# Cửa sổ 1: OCR service (như Phase 3)
cd phase3 && npm run ocr

# Cửa sổ 2:
cd phase4
npm run ingest -- danh-sach-mst.csv       # nạp input (chạy lại bao nhiêu lần cũng được)
npm run stats                              # pending: 1203
RPM_LIMIT=20 MAX_ATTEMPTS=5 npm run work   # chạy — Ctrl+C bất cứ lúc nào
npm run stats                              # done: 812 | not_found: 44 | pending: 347
npm run work                               # CHẠY TIẾP đúng chỗ đang dở
npm run export -- --status=done            # → export.csv (mở bằng Excel)
```

---

## 7. Checklist Definition of Done

**Nền**
- [ ] `schema.sql` khớp §7.3; `foreign_keys=ON`, `journal_mode=WAL` đã bật
- [ ] Mọi SQL nằm trong `store.ts`/`schema.sql`; `worker.ts` không có chuỗi SQL nào
- [ ] `nowIso()` duy nhất, ISO-8601 UTC

**Hành vi**
- [ ] DoD-1..7 ở §1 xanh hết
- [ ] Kill -9 giữa batch ⇒ sau `LEASE_SEC` mã bị bỏ rơi tự quay lại `pending`
- [ ] Gặp 429 ⇒ toàn bộ worker dừng claim, backoff, `attempts` không tăng

**Bất biến**
- [ ] Không sửa một dòng nào trong `phase1/pipeline.ts` và `phase3/solvers/`
- [ ] `reparse.ts` chạy được khi **rút mạng** (bằng chứng cho I9)
- [ ] `export.ts` dùng lại `toCsv()` của Phase 3, không tự viết lại CSV

**Tài liệu**
- [ ] `HUONG-DAN-CHAY.md` thêm mục "chạy nhiều mã một lúc" trỏ về §6 file này
- [ ] `ARCHITECTURE.md` §6.3 đổi Phase 4 sang ✅ kèm kết quả đo

---

## 8. Rủi ro & cách chặn trước

| Rủi ro | Dấu hiệu | Chặn thế nào |
|---|---|---|
| **Vô tình DoS server thuế** — có DB rồi dễ "chạy cho hết 50k" | 429 liên tục, `paused` dồn | `RPM_LIMIT` toàn cục là **bắt buộc**, `CONCURRENCY=1` mặc định, đọc §0 trước khi tăng |
| **DB phình vì `raw_responses`** | file `.db` vài GB | `UNIQUE(target_id, attempt_no)` (§7.3) + job dọn `body` của bản ghi `done` cũ hơn N ngày |
| **`in_progress` kẹt vĩnh viễn** | `stats` đứng im, không ai chạy | lease + test "nhặt lại mã quá hạn" |
| **Ghi nửa vời khi crash** | `taxpayers` có, `lookup_hits` không | một transaction cho cả cụm ghi |
| **`not_found` bị coi là lỗi** | mỗi lần chạy lại đều bắn lại mã không tồn tại | test riêng ở §5 |
| **SQLite `database is locked`** | lỗi ngẫu nhiên khi `CONCURRENCY>1` | WAL + `busy_timeout`; cần nhiều writer thật ⇒ chuyển Postgres (§4.7) |

---

## 9. Kết quả thi công (2026-07-21) — đo, không đoán

### 9.1. Đã có gì

```
phase4/
  schema.sql  schema.pg.sql        # DDL SQLite + PostgreSQL (cùng mô hình dữ liệu)
  store.ts                         # interface Store + I7/I8/I9 + helper (nowIso, parentOf…)
  store-sqlite.ts  store-postgres.ts
  db.ts                            # factory theo .env — LUÔN in ra đang dùng CSDL nào
  env-init.ts                      # nạp phase4/.env rồi phase3/.env (không chép PROXY_URL 2 chỗ)
  ingest.ts  worker.ts  reparse.ts  export.ts  stats.ts
  test/ store.test.ts · ingest.test.ts · runner.test.ts · store-postgres.test.ts
  README.md  .env  .env.example
```

### 9.2. Kiểm chứng

| Việc | Lệnh | Kết quả |
|---|---|---|
| **Nghiệm thu DoD-1..5 bằng chính code sản xuất** (không test double, không mạng) | `npm run verify` | ✅ **7/7**, để lại `verify-out/verify.db` để tự soi |
| Toàn bộ hành vi store + batch | `npm test` | ✅ **48/48** |
| Type-check | `npm run typecheck` | ✅ EXIT=0 |
| SQL PostgreSQL chạy trên Postgres **thật** (bản WASM PGlite) | `npx vitest run test/store-postgres.test.ts` | ✅ 10/10 |
| Nạp input 2 lần | `npm run ingest -- mau.csv` ×2 | ✅ lần 1: `mới 2`; lần 2: `mới 0, đã có 2` |
| Parse lại không cần mạng (I9) | `npm run reparse` trên HTML thật của Phase 3 | ✅ `1 trang → 2 bản ghi (0 request mạng)` |
| Xuất CSV | `npm run export -- ket-qua.csv` | ✅ có BOM, tiếng Việt đúng trong Excel |

### 9.3. Hai điều học được khi làm (đã sửa, ghi lại kẻo quên)

1. **`npm run x -- --co=gia-tri` bị npm nuốt trên Windows** — args dạng `--flag=value` không tới
   được script. Vì vậy `export`/`reparse` dùng **tham số vị trí** (`npm run export -- ket-qua.csv`).
2. **PGlite bắt buộc `exec()` cho file DDL nhiều câu**, `pool.query` của node-postgres thì không.
   Khác biệt của *test harness*, nên xử lý trong adapter của test — **không** bẻ cong `store` cho vừa.

### 9.4. Còn lại (cần mạng / cần server thật)

- [ ] Chạy batch thật ≥200 mã, cố tình kill 2 lần (cần OCR service + mạng + thời gian) — nghiệm thu §1 ở quy mô.
- [ ] `SKIP LOCKED` với **nhiều kết nối đồng thời** trên PostgreSQL server thật (PGlite chỉ có 1 kết nối):
      `npm run pg:up && npm i pg`, đổi `DB_DRIVER=postgres`, chạy 2 worker song song.
- [ ] Hàng đợi `captcha_review` (§4.6) — chỉ làm khi `needs_captcha` tích tụ nhiều.
