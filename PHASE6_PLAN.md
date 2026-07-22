# PHASE 6 — Trục D · Lookup Target: thêm tab "Người nộp thuế TNCN" (`mstcn.jsp`)

> **Mục tiêu:** tra cứu được thông tin người nộp thuế **TNCN (cá nhân)** — tab thứ hai của
> `tracuunnt.gdt.gov.vn` — bên cạnh tab doanh nghiệp/tổ chức đã chạy được.
>
> **Kết luận đi thẳng vào việc:** đây **KHÔNG** phải một trang mới có 2 form. Đó là **2 tab endpoint
> anh em**, **form giống hệt nhau**, khác **duy nhất** ở URL POST. Vì vậy Phase 6 mở ra **một trục
> mới rất mỏng — Trục D "Lookup Target"** — mà **không đụng** một dòng nào của lõi bất biến I1–I6.

Xem trước: [§1 Phát hiện](#1-phát-hiện-quyết-định-đo-không-đoán) → [§3 Thiết kế](#3-thiết-kế) →
[§4 Wiring theo phase](#4-wiring-theo-phase-làm-theo-thứ-tự) → [§6 Đo trước khi chốt](#6-đo-trước-khi-chốt-1-lượt-người-giải-captcha).

---

## 1. Phát hiện quyết định (đo, không đoán)

Khảo sát LIVE `GET mstcn.jsp` **và** `GET mstdn.jsp` (2026-07-21, chỉ GET, không submit captcha):

### 1.1. Hai trang là **2 TAB** của cùng một widget

```html
<!-- Trên mstdn.jsp -->  <li><a class="current">Thông tin về người nộp thuế</a></li>
                         <li><a href="/tcnnt/mstcn.jsp">Thông tin về người nộp thuế TNCN</a></li>
<!-- Trên mstcn.jsp -->  <li><a href="/tcnnt/mstdn.jsp">Thông tin về người nộp thuế</a></li>
                         <li><a class="current">Thông tin về người nộp thuế TNCN</a></li>
```

> ⇒ "2 phần" mà bạn thấy chính là **2 tab này**. Tab 1 = doanh nghiệp/tổ chức (`mstdn.jsp`,
> **đã làm xong**). Tab 2 = **cá nhân/TNCN** (`mstcn.jsp`, **việc của Phase 6**).

### 1.2. Form **giống hệt nhau** — chỉ khác URL

| | `mstdn.jsp` (đã có) | `mstcn.jsp` (thêm) |
|---|---|---|
| `<form>` | `action="" method="post" name="myform"` | **y hệt** |
| Hidden | `<input name="cm" value="cm">` | **y hệt** |
| Ô nhập | `mst, fullname, address, cmt, captcha` | **y hệt** (cùng thứ tự) |
| Captcha | `<img src="/tcnnt/captcha.png?uid=">` | **y hệt** (chung endpoint) |
| Submit | `onclick="search()"` → `document.myform.submit()` | **y hệt** |
| POST về | chính `mstdn.jsp` | chính `mstcn.jsp` ← **KHÁC BIỆT DUY NHẤT** |
| Nhãn hiển thị | "Tên tổ chức cá nhân nộp thuế" · "Địa chỉ trụ sở kinh doanh" · "…người đại diện" | "Họ và tên" · "Địa chỉ" · "Số CMND/Thẻ căn cước" |
| Hàng `cmt` | `style="display:none;"` | `style="display:none;"` (ẩn ở **cả hai**) |

**Hệ quả kiến trúc:** trang đổi, nhưng **hạ tầng không đổi** — cùng host, cùng F5/WAF, cùng
cơ chế captcha regenerate + node-affinity. Nghĩa là toàn bộ **R1/R2/R3 và bất biến I1–I6 áp dụng
y nguyên**. Ta **không** phải giải lại bài captcha; chỉ cần **trỏ đúng URL**.

### 1.3. Ghi chú đo được (quan trọng cho §6)

- `GET /robots.txt` → **404** (site không có robots.txt). §0 "dùng có trách nhiệm" **vẫn hiệu lực**:
  rate-limit, delay, ít luồng.
- Ô `cmt` (Số CMND/Thẻ căn cước) đang **`display:none` ở cả hai tab** ⇒ giao diện chính thức
  hiện chỉ cho tra theo **MST** (ô `Mã số thuế*` là bắt buộc, có dấu `*` đỏ). Việc POST kèm `cmt`
  còn ăn hay không là **ẩn số phải đo** (§6.2) — **chưa** xây UI quanh nó.
- **Chưa** đo được cấu trúc **bảng kết quả** của `mstcn.jsp` (phải POST + giải captcha 1 lần = việc
  của người, theo luật "không tự ý submit"). Parser thiết kế **dò theo tiêu đề cột** nên chịu được
  khác cột; phần bổ sung cột TNCN được **chốt sau khi đo** (§6.1).

---

## 2. Trục D "Lookup Target" — cái gì đổi, cái gì KHÔNG

Nối tiếp §6 của ARCHITECTURE.md (Trục A Solver · B Driver · C Store), Phase 6 thêm **Trục D — Target**.

| | Đổi ở Phase 6? | Ghi chú |
|---|---|---|
| Bất biến **I1–I6** (ghim node · tải ảnh 1 lần · POST lặp · Referer/throttle · proxy dính · giữ hoa/thường) | ❌ **KHÔNG** | Cùng hạ tầng ⇒ cùng luật |
| 5 tầng **T1–T5** | ❌ Không | Khung xử lý y nguyên |
| `CaptchaSolver`, Driver, Store (Trục A/B/C) | ❌ Không | Không liên quan |
| **URL trang + `Referer`** | ✅ **CÓ** | `mstdn.jsp` ⇄ `mstcn.jsp` — **đây là toàn bộ Trục D** |
| `classify()` | ❌ Không (dự kiến) | Cùng chữ ký CAPTCHA_WRONG/NOT_FOUND/SUCCESS — **xác nhận ở §6** |
| `ResultParser` (map cột) | ⚠️ **Mở rộng** | Thêm cột TNCN (CMND, Ghi chú…) **sau khi đo** — vẫn 1 parser chung |

> Nguyên tắc kiểm chứng: nếu để thêm TNCN mà bạn phải sửa I1–I6 hay T1–T5 thì **đang đi sai** — Trục D
> chỉ được phép là "đổi endpoint".

---

## 3. Thiết kế

### 3.1. Lõi — tham số hoá endpoint trong `MstLookupPipeline` (điểm hardcode URL DUY NHẤT)

`phase1/pipeline.ts` là chỗ **duy nhất** ghim `mstdn.jsp` (đã kiểm: `grep mstdn.jsp *.ts` chỉ ra 1 dòng).
Biến nó thành **điểm cấu hình duy nhất**.

**Phương án A (khuyến nghị) — target nằm trong `MstQuery` (per-lookup):** một pipeline chạy được
**cả hai** tab, không cần dựng 2 instance; phase5 giữ nguyên 1 pipeline dùng chung.

```ts
// phase1/pipeline.ts
const HOST = 'https://tracuunnt.gdt.gov.vn/tcnnt';
const PAGES = {
  mstdn: `${HOST}/mstdn.jsp`, // Doanh nghiệp/tổ chức (MẶC ĐỊNH — hành vi cũ)
  mstcn: `${HOST}/mstcn.jsp`, // Cá nhân/TNCN (Phase 6)
} as const;
export type LookupTarget = keyof typeof PAGES; // 'mstdn' | 'mstcn'
const CAPTCHA = `${HOST}/captcha.png?uid=`;     // chung — KHÔNG đổi

export interface MstQuery {
  mst: string; fullname?: string; address?: string; cmt?: string;
  target?: LookupTarget; // KHÔNG set ⇒ 'mstdn' → mọi caller cũ chạy y như trước
}
```

Trong `lookup()`: tính `page` một lần đầu, dùng xuyên suốt GET trang → GET captcha → mọi POST, và
đặt `Referer: page` **theo từng request** (I4). Bỏ `referer` cứng khỏi `makeClient` (chỉ giữ UA):

```ts
async lookup(q: MstQuery) {
  const page = PAGES[q.target ?? 'mstdn'];         // ← Trục D, dòng duy nhất "chọn tab"
  ...
  await http.get(page, { headers: { referer: page } });
  const cap = await http.get(CAPTCHA, { headers: { cookie: ..., referer: page }, responseType: 'buffer' });
  ...
  const res = await http.post(page, { headers: { cookie, referer: page, 'content-type': ... }, form: {
    mst: q.mst, fullname: q.fullname ?? '', address: q.address ?? '', cmt: q.cmt ?? '', captcha, cm: 'cm',
  }});
}
```

> **Vì sao A hơn B:** Phương án B (target ở constructor) buộc phase5 dựng **2 pipeline** và thêm
> nhánh chọn ở `LookupSession`. Phương án A thread `target` qua object `q` sẵn có ⇒ **0 đổi chữ ký
> hàm**, `phase4/store.ts:toQuery()` và phase5 chỉ việc **thêm 1 trường**. Giữ được lời hứa
> "đổi tab = đổi 1 dòng".

### 3.2. Parser — một `ResultParser`, dò theo TIÊU ĐỀ (đã sẵn tinh thần đúng)

`phase3/result-parser.ts` đã map cột **theo tiêu đề** (`KEY_OF` regex), thiếu cột ⇒ chuỗi rỗng — nên
bảng TNCN khác cột **không làm vỡ**. Sau khi đo tiêu đề thật (§6.1), **bổ sung** trường/regex:

```ts
export interface MstRecord {
  stt: string; mst: string; name: string; address: string; taxOffice: string; status: string;
  idNumber?: string; // Số CMND/CCCD — cột riêng của tab TNCN (nếu có)
  note?: string;     // Ghi chú — nếu có
}
const KEY_OF: [RegExp, keyof MstRecord][] = [
  [/^stt$/i, 'stt'], [/^mst$/i, 'mst'], [/tên/i, 'name'], [/địa chỉ/i, 'address'],
  [/cơ quan/i, 'taxOffice'], [/trạng thái/i, 'status'],
  [/ch[uứ]ng minh|c[aă]n c[uướ]?c|cccd|cmnd/i, 'idNumber'], // ← thêm sau khi đo §6.1
  [/ghi ch[uú]/i, 'note'],
];
```

> Vẫn là **một** parser cho cả hai tab (org để trống `idNumber/note`; TNCN để trống cột nào không có).
> `toCsv()` xuất theo `table.headers` thật nên **tự đúng** cho cả hai — không cần rẽ nhánh.

### 3.3. `classify()` — giữ nguyên, xác nhận bằng đo

Cùng host ⇒ cùng chữ ký, thứ tự **CAPTCHA_WRONG → NOT_FOUND → SUCCESS → UNKNOWN** giữ nguyên
(NOT_FOUND cũng có `ta_border` rỗng nên phải trước SUCCESS; giải HTML entity trước khi match tiếng
Việt). §6.1 chỉ để **xác nhận** 3 chữ ký này xuất hiện y hệt trên `mstcn.jsp`.

---

## 4. Wiring theo phase (làm theo thứ tự)

### GĐ A — Lõi + CLI (bắt buộc, nhỏ)
1. `phase1/pipeline.ts`: đổi `PAGE`→`PAGES` + `LookupTarget` + `MstQuery.target`, đặt `Referer` theo
   request (§3.1). Guard "chạy trực tiếp" nhận thêm tham số 2: `run <mst> [mstdn|mstcn]`.
2. `phase3/run.ts`: đọc target từ env/CLI, nhét vào `q`:
   ```ts
   const target: LookupTarget = process.env.TARGET === 'mstcn' ? 'mstcn' : 'mstdn';
   const q: MstQuery = { mst, target };
   ```
   → `TARGET=mstcn npx tsx run.ts 8012345678`.
3. `phase3/result-parser.ts`: mở rộng `MstRecord`/`KEY_OF` (§3.2) — **sau §6.1**.

### GĐ B — Web UI (phase5, "full luồng" bạn đang chạy)
1. `phase5/public/index.html` + `styles.css`: thêm **segmented control / 2 nút tab** ngay trên ô MST,
   phản chiếu đúng 2 tab của trang thật: **"Doanh nghiệp / Tổ chức"** ↔ **"Cá nhân (TNCN)"**.
2. `phase5/public/app.js`: gửi kèm `target` trong body `POST /api/lookup`.
3. `phase5/server.ts` (`case 'POST /api/lookup'`): đọc + kiểm `target`
   (`t === 'mstcn' ? 'mstcn' : 'mstdn'`), truyền `session.start(mst, target)`.
4. `phase5/session.ts`: `start(mst, target)` → `run(mst, target)` → `pipeline.lookup({ mst, target })`;
   mở rộng type `PipelineLike.lookup(q: { mst; fullname?; cmt?; target? })`. Tên file CSV kèm target
   (vd `mst-tncn-<mst>.csv`) cho khỏi lẫn.
5. `main.ts`: **không đổi** (target đi theo request, không theo instance).

> Kết quả UX: người dùng bấm tab như trên cổng thuế thật; mọi thứ còn lại (ghim node, review captcha,
> SSE, lưu `result.html`) dùng lại nguyên xi.

### GĐ C — Batch/CSDL (phase4, TUỲ CHỌN — chỉ khi cần chạy hàng loạt TNCN)
Thêm chiều `target` vào job:
- `phase4/schema.sql` + `schema.pg.sql`: cột `lookup_target TEXT NOT NULL DEFAULT 'mstdn'`, đưa vào
  `UNIQUE (lookup_key, key_type, source, lookup_target)`.
- `phase4/store.ts:toQuery()`: `{ ..., target: t.lookupTarget }`.
- `ingest.ts` + `POST /api/ingest`: nhận `target` khi nạp danh sách.
- **Đây là thay đổi có migration** ⇒ tách riêng, chỉ làm khi thực sự chạy batch cá nhân. Cốt lõi
  ask ("tra được TNCN") **không cần** GĐ C.

### (Tuỳ chọn) Chế độ "tra cả 2 tab"
Cho MST không rõ thuộc nhóm nào: thử `mstdn`, nếu `NOT_FOUND` thì thử `mstcn`. Tăng gấp đôi request
⇒ **mặc định TẮT**, chỉ bật khi người dùng chọn; đếm vào ngân sách §0.

---

## 5. Rủi ro & ràng buộc

| Rủi ro | Xử lý |
|---|---|
| Tưởng phải giải lại captcha/node cho trang mới | Không — cùng hạ tầng, I1–I6 giữ nguyên (§1.2) |
| Bảng kết quả TNCN khác cột ⇒ parser rơi dữ liệu | Parser dò theo tiêu đề; bổ sung cột **sau khi đo** (§3.2, §6.1) |
| `cmt` (CMND) `display:none` ⇒ POST kèm có thể bị bỏ qua / khoá vì quyền riêng tư | Không xây UI theo CMND đến khi đo (§6.2); mặc định tra theo MST |
| Bắn thêm request lên cổng chính phủ | §0: throttle, ít luồng; "tra cả 2 tab" mặc định tắt; không tự ý submit |
| `.toUpperCase/.toLowerCase` lẻn vào khi thêm code (I6) | Review giữ nguyên chữ captcha; không format ô nhập TNCN |

---

## 6. Đo trước khi chốt (1 lượt, người giải captcha)

Tôn trọng luật cứng **"không tự ý submit"**: **người** giải captcha đúng **1 lần** qua chính flow
người-trong-vòng-lặp sẵn có, để lấy **bằng chứng** rồi mới chốt parser.

### 6.1. Chốt cột bảng kết quả + chữ ký `classify()`
```bash
# cần 1 MST cá nhân đã biết để xem bảng thật
TARGET=mstcn REVIEW=always npx tsx phase3/run.ts <MST_TNCN>
# → mở result.html, đọc <table class="ta_border"> lấy đúng tiêu đề cột
```
Rồi cập nhật `KEY_OF` (§3.2) đúng tiêu đề đo được; xác nhận CAPTCHA_WRONG/NOT_FOUND/SUCCESS khớp.

### 6.2. (Phụ) Kiểm `cmt` còn tra được không
POST 1 lượt chỉ điền `cmt` (bỏ trống `mst`) trên `mstcn.jsp` → phân loại kết quả. NOT_FOUND/lỗi ⇒
xác nhận cổng đã **khoá tra theo CMND**; đừng làm UI cho nó.

---

## 7. Nghiệm thu (AC) & test

**AC (Definition of Done):**
- [ ] `TARGET=mstcn` (CLI) và tab "Cá nhân (TNCN)" (web) POST đúng `mstcn.jsp` (đo bằng log/`result.html`).
- [ ] Tab doanh nghiệp cũ **không đổi hành vi** (mặc định `mstdn`, mọi test cũ xanh).
- [ ] Một lượt TNCN thật ra SUCCESS/NOT_FOUND đúng phân loại; CSV cột khớp bảng thật.
- [ ] I1–I6 không bị sửa; `classify()` không đổi (hoặc đổi có bằng chứng §6.1).

**Test (không chạm mạng):**
- Unit: `lookup()` chọn đúng URL theo `q.target` (mock `HttpClient`, assert URL GET/POST + `Referer`).
- Parser: fixture `fixtures/result-tncn.html` (lưu từ §6.1) → `toRecords()`/`toCsv()` đúng cột.
- Wiring: `PipelineLike`/`session` truyền `target`; `tsc-check-tests` + `phase5` typecheck xanh.
- Hồi quy: mọi test `mstdn` hiện có vẫn pass (target mặc định).

---

## 8. Checklist thực hiện

- [ ] **GĐ A.1** `phase1/pipeline.ts`: `PAGES`/`LookupTarget`/`MstQuery.target` + `Referer` per-request.
- [ ] **GĐ A.2** `phase3/run.ts`: env/CLI `TARGET` → `q.target`.
- [ ] **§6.1** chạy 1 lượt người-giải-captcha lấy `result-tncn.html`.
- [ ] **GĐ A.3** `result-parser.ts`: bổ sung `MstRecord`/`KEY_OF` theo cột đo được.
- [ ] **GĐ B** phase5: tab UI + `app.js` + `server.ts` + `session.ts` (thread `target`).
- [ ] Viết test (§7) + `yarn tsc-check-tests`.
- [ ] **GĐ C** (tuỳ chọn) phase4 batch: cột `lookup_target` + migration.
- [ ] Cập nhật ARCHITECTURE.md §6 (thêm Trục D) + memory nếu đo được điều mới.
