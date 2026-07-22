# Phase 4 — CSDL + chạy hàng loạt + resume

> Kiến trúc & schema: [ARCHITECTURE.md §7](../ARCHITECTURE.md#7-tầng-lưu-trữ-trục-c--store-csdl-schema--idempotency) · Kế hoạch: [PHASE4_PLAN.md](../PHASE4_PLAN.md)

Phase 1/3 trả lời *"một mã thì sao"*. Phase 4 trả lời **"N mã thì sao"**: input nằm ở đâu, chạy tới
đâu rồi, cúp điện thì chạy tiếp thế nào, bàn giao ra cái gì.

**Không đụng gì tới captcha/cookie/node.** Nó dùng lại nguyên `MstLookupPipeline` (Phase 1, chứa
bất biến I1–I6) và solver Phase 3; phần thêm vào chỉ là *dữ liệu chạy đi đâu*.

---

## Chạy nhanh

```bash
# Cửa sổ 1 — OCR service (như Phase 3)
cd phase3 && npm run ocr

# Cửa sổ 2
cd phase4 && npm install
npm run ingest -- danh-sach.csv     # nạp input (chạy lại bao nhiêu lần cũng được)
npm run stats                        # pending: 1203
npm run work                         # chạy — Ctrl+C bất cứ lúc nào
npm run work                         # CHẠY TIẾP đúng chỗ đang dở
npm run export -- ket-qua.csv        # DB → CSV (mở bằng Excel)
```

`ingest` nhận CSV/TXT, lấy **cột đầu** mỗi dòng, bỏ dòng rỗng/tiêu đề/`#`, chuẩn hoá MST
(`0101 248 141` → `0101248141`) và khử trùng ngay trong file. Tra theo tên: `npm run ingest -- ten.txt fullname`.

> ⚠️ Tham số là **vị trí**, không phải `--co=gia-tri`: trên Windows `npm run x -- --a=b` bị npm nuốt mất.

---

## Cấu hình (`.env`)

Phase 4 nạp `phase4/.env` **trước**, rồi `phase3/.env` — nên `PROXY_URL`, `SOLVER`, `MAX_TRIES`
đã đặt ở Phase 3 thì **không phải chép lại**. Biến môi trường thật luôn thắng cả hai.

| Biến | Mặc định | Ý nghĩa |
|---|---|---|
| `DB_DRIVER` | `sqlite` | `sqlite` \| `postgres` |
| `DB_PATH` | `mst.db` | File SQLite |
| `DATABASE_URL` | — | Chuỗi kết nối Postgres |
| `RPM_LIMIT` | `20` | Trần request/phút của **cả hệ thống**, không phải mỗi worker |
| `CONCURRENCY` | `1` | >1 chỉ khi mỗi worker có lối ra mạng riêng (**I5**) |
| `MAX_ATTEMPTS` | `5` | Quá số này ⇒ `failed` / `needs_captcha` |
| `LEASE_SEC` | `120` | Worker chết ⇒ sau ngần này giây target tự về `pending` |
| `BATCH_LIMIT` | `0` | `0` = chạy hết; đặt `5` để chạy thử |

### Đổi sang PostgreSQL

```bash
npm run pg:up                 # Docker dựng postgres:16 (user/pass/db = mst)
npm i pg                      # driver, cài một lần
# sửa .env: DB_DRIVER=postgres
npm run stats                 # phải in "CSDL: PostgreSQL — postgres://***@..."
```

Bảng tự tạo khi mở kết nối (`schema.pg.sql`). Không có gì trong `worker.ts` phải sửa —
`Store` là interface, `PostgresStore` chỉ là một hiện thực khác.

---

## Các lệnh

| Lệnh | Làm gì |
|---|---|
| `npm run ingest -- <file> [mst\|fullname\|cmt]` | Nạp input → `targets` (idempotent) |
| `npm run work` | Vòng lặp: claim → tra → lưu → chốt trạng thái |
| `npm run stats` | Bảng đếm theo trạng thái + ETA (chạy song song lúc worker đang chạy được) |
| `npm run reparse -- dry-run` | Đếm thử: HTML đã lưu → bao nhiêu bản ghi |
| `npm run reparse` | Dựng lại `taxpayers` từ `raw_responses` — **0 request mạng** |
| `npm run export -- [file.csv] [nguồn]` | DB → CSV có BOM UTF-8 |
| `npm run verify` | Nghiệm thu DoD-1..5 trên DB tạm, in số đo được — **không cần mạng** |
| `npm test` | 48 test, không chạm mạng |

---

## Trạng thái của một target

```
pending → in_progress → done            (SUCCESS)
                      → not_found       (KẾT QUẢ, không phải lỗi — không tra lại)
                      → needs_captcha   (hết ngân sách đọc captcha)
                      → paused          (429 — cả batch nghỉ, sau đó tự về pending)
                      → failed          (hết MAX_ATTEMPTS)
                      → pending         (lease hết hạn: worker đã chết)
```

Xem `npm run stats` để biết batch đang ở đâu. `in_progress` đứng im lâu hơn `LEASE_SEC`
nghĩa là worker đã chết — lần chạy sau tự nhặt lại, không cần can thiệp.

---

## Làm sao biết nó chạy thật?

Ba mức, từ không cần mạng đến chạy thật trên trang thuế. Mức nào cũng in ra **con số đo được**,
bạn không phải tin lời ai.

### Mức 0 — không cần mạng, 10 giây

```bash
npm run verify      # chứng minh DoD-1..5 bằng CHÍNH code sản xuất, trên DB tạm
npm test            # 48 test (SQLite + Postgres WASM)
```

`verify` in ra từng lời hứa kèm số đo, ví dụ *"UPSERT 2 lần ⇒ taxpayers=1, không phải 2"*, rồi để
lại `verify-out/verify.db` để bạn **tự mở ra soi** (lệnh soi được in ở cuối). Nếu nghi script tự
khen mình, sửa `store-sqlite.ts` cho sai đi rồi chạy lại — phải thấy ❌.

### Mức 1 — tra thật MỘT mã (cần mạng + OCR service)

```bash
# Cửa sổ 1
cd phase3 && npm run ocr

# Cửa sổ 2
cd phase4
npm run ingest -- mot-ma.csv          # file chứa đúng 1 dòng: 0101248141
BATCH_LIMIT=1 npm run work
npm run stats
```

Bằng chứng phải thấy — thiếu bất kỳ dòng nào là **chưa** chạy thật:

| Dấu hiệu | Ý nghĩa |
|---|---|
| `Proxy: BẬT/TẮT …` và `CSDL: SQLite — …` | đã đọc `.env`, biết mình đi đường nào |
| `[1] 0101248141 (lần 1/5) KIND=SUCCESS node=l0q POST tries=3` | **`node=`** và **`tries=`** chỉ có khi đã thật sự đi qua F5 và ghim được node (I1/I3) |
| `→ done, 2 bản ghi` | đã parse HTML thật thành bản ghi |
| `stats` đổi từ `pending: 1` sang `done: 1` | trạng thái đã được ghi xuống đĩa |

Soi tận nơi HTML mà server trả về (không phải do ta bịa):

```bash
npx tsx -e "import {DatabaseSync} from 'node:sqlite'; const d=new DatabaseSync('mst.db');
const r=d.prepare('SELECT result_kind, length(body) AS n, fetched_at FROM raw_responses').all();
console.log(r)"
```

`length(body)` cỡ vài chục nghìn ký tự + `fetched_at` đúng giờ bạn vừa chạy = HTML thật vừa tải về.
Muốn xem tận mắt thì `npm run reparse -- dry-run` rồi mở `result.html` của Phase 3 để đối chiếu.

> ⚠️ **Chạy batch thì phải tắt màn hình duyệt.** Mặc định của Phase 3 là `REVIEW=always` — mỗi
> captcha mở trình duyệt chờ bạn bấm. Hợp lý khi tra 1 mã, **treo cứng** khi tra 200 mã.
> Đặt trong `.env`: `REVIEW=mismatch` (chỉ hỏi khi đọc được độ dài lạ) hoặc `REVIEW=off`.

### Mức 2 — chứng minh RESUME (thứ đắt giá nhất của Phase 4)

```bash
npm run ingest -- danh-sach.csv      # vd 20 mã
npm run work                          # chạy được 5–6 mã thì bấm Ctrl+C
npm run stats                         # done: 6 | pending: 14   ← không mất gì
npm run work                          # chạy TIẾP, không tra lại 6 mã đã xong
```

Muốn thử ca xấu nhất — **kill thẳng tay, không cho dọn dẹp** (giả lập mất điện):

```bash
npm run work                          # ở cửa sổ khác: taskkill /F /IM node.exe
npm run stats                         # sẽ thấy in_progress: 1  ← target đang kẹt
# chờ quá LEASE_SEC (mặc định 120s) rồi:
npm run work                          # target kẹt được nhặt lại, KHÔNG mất
```

Bằng chứng quyết định: `attempts` của mã đó tăng lên nhưng **không có mã nào bị tra hai lần** —
kiểm bằng `SELECT lookup_key, status, attempts FROM targets`.

---

## Ba thứ dễ làm sai (đã có test canh)

1. **`not_found` không phải lỗi.** Gộp vào `failed` ⇒ mỗi lần chạy lại bắn lại toàn bộ mã không
   tồn tại lên server Tổng cục Thuế.
2. **429 là lỗi của cả batch, không phải của mã đó.** Tính vào `attempts` sẽ đẩy mã hợp lệ sang
   `failed` oan ⇒ `RATE_LIMITED` được hoàn lại lần thử.
3. **Luôn lưu HTML thô trước khi parse.** Sửa parser xong thì chạy `reparse`, đừng bắn lại request.

---

## Ranh giới (đừng vượt)

- `worker.ts` **không** chứa SQL, **không** chứa HTTP. SQL chỉ ở `store-*.ts` + `schema*.sql`.
- `reparse.ts` **không** import gì từ `phase1/pipeline.ts` — nó phải chạy được khi rút mạng.
- Không sửa `phase1/pipeline.ts` hay `phase3/solvers/`. Phải sửa mới chạy được = sai thiết kế.

---

## Ghi chú kỹ thuật

- **`node:sqlite`** (có sẵn trong Node, không biên dịch native). Node 22 cần cờ
  `--experimental-sqlite` — đã nhét sẵn trong các npm script và `vitest.config.ts`.
  Node ≥24 thì không cần.
- **Test đường Postgres chạy trên PGlite** (Postgres bản WASM) nên `$1`, `FOR UPDATE SKIP LOCKED`,
  `excluded`, `TIMESTAMPTZ` đều được **Postgres thật** phân tích, không phải mock.
  Phần duy nhất còn phải kiểm trên server thật: hành vi đa kết nối của `SKIP LOCKED`.
