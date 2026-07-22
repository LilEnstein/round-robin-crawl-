# HƯỚNG DẪN CHỈNH THÔNG SỐ — dành cho người mới

> Đọc file này nếu bạn đã chạy được chương trình (xem [HUONG-DAN-CHAY.md](./HUONG-DAN-CHAY.md)) và
> giờ muốn **hiểu 5 thông số hay gặp nhất** (proxy, số lần thử lại, độ dài captcha, hạn duyệt, tốc độ
> gửi) để chỉnh cho hợp lý — thay vì chỉnh mò rồi bị chặn.
>
> Muốn hiểu **vì sao** những con số này tồn tại: đọc
> [LUONG-CHAY-VA-DANH-GIA-SCALE.md](./LUONG-CHAY-VA-DANH-GIA-SCALE.md).

---

## 0. Việc đầu tiên: hiểu chỉnh Ở ĐÂU

Dự án có **3 file `.env`** (mỗi file là một tệp văn bản đơn giản, mỗi dòng một dòng `TÊN=giá_trị`),
nằm ở 3 thư mục khác nhau. Chương trình đọc **cả 3** khi khởi động, theo đúng thứ tự này:

```
phase5/.env  (giao diện: cổng web, hạn duyệt)
     ↓ (nếu chưa có biến này, đọc tiếp)
phase4/.env  (CSDL + chạy hàng loạt: RPM_LIMIT, CONCURRENCY, ...)
     ↓ (nếu chưa có biến này, đọc tiếp)
phase3/.env  (mạng + AI đọc mã: PROXY_URL, MAX_TRIES, DELAY_MS, CAPTCHA_LEN, SOLVER, REVIEW)
```

**Quy tắc duy nhất cần nhớ:** mỗi thông số chỉ đặt ở **một** file — file nào đã liệt kê trong bảng ở
mục 1 bên dưới. Không cần chép cùng một biến ra nhiều nơi.

> ⚠️ **Bẫy hay gặp nhất:** sửa file `.env` xong mà **quên khởi động lại chương trình**. Các thông số
> chỉ được đọc **một lần** lúc bật máy (`npm start`) — sửa file khi chương trình đang chạy **không có
> tác dụng gì** cho tới khi bạn bấm `Ctrl+C` rồi chạy `npm start` lại.
>
> 💡 Nếu file `.env` chưa tồn tại (chỉ có `.env.example`): copy file `.env.example` thành `.env`
> (cùng thư mục), rồi sửa file `.env` đó. Đây là loại file **không bị commit lên git** vì có thể
> chứa mật khẩu proxy.

---

## 1. Bảng tra nhanh — 5 thông số

| Thông số | Chỉnh ở file | Mặc định | Nó làm gì |
|---|---|---|---|
| `PROXY_URL` | `phase3/.env` | *(trống — đi thẳng)* | Đường đi mạng: qua proxy hay từ IP máy bạn |
| `MAX_TRIES` | `phase3/.env` | `20` | Số lần **gửi lại (POST)** tối đa cho 1 lượt tra, trước khi bỏ cuộc |
| `DELAY_MS` | `phase3/.env` | `500` | Khoảng nghỉ **giữa 2 lần gửi lại** (mili giây) |
| `CAPTCHA_LEN` | `phase3/.env` | `5` | Độ dài mã captcha thật (chỉ dùng khi `REVIEW=mismatch`) |
| `REVIEW_TTL_SEC` | `phase5/.env` | `90` | Hạn (giây) để người bấm duyệt captcha trước khi tự bỏ qua |
| `RPM_LIMIT` | `phase4/.env` | `20` | Trần **số lượt tra MỚI bắt đầu mỗi phút**, tính cho **cả hệ thống** |

Đọc kỹ từng cái ở các mục dưới — vì **"chỉnh cho hợp lý"** phụ thuộc bạn đang làm gì (tự tay duyệt vài
mã, hay chạy tự động hàng trăm mã).

---

## 2. `PROXY_URL` — đi thẳng hay qua trung gian?

**Là gì:** nếu để trống, máy bạn tự kết nối thẳng tới trang thuế (IP của bạn hiện ra). Nếu điền, mọi
request sẽ đi qua "máy trung gian" đó (IP của proxy hiện ra thay cho IP bạn).

**Định dạng:**
```
PROXY_URL=http://user:pass@host:port
```
Nếu nhà cung cấp đưa dạng `host:port:user:pass` (ví dụ Bright Data), phải **tự đổi** sang dạng trên:
`brd.superproxy.io:33335:brd-customer-abc:matkhau` → `http://brd-customer-abc:matkhau@brd.superproxy.io:33335`

**Nhiều proxy cùng lúc** (ngăn bằng dấu phẩy): `PROXY_URL=http://...:1,http://...:2` — chương trình sẽ
xoay vòng, **mỗi LƯỢT TRA dùng đúng 1 proxy** (không đổi proxy giữa chừng 1 lượt — đây là quy tắc bắt
buộc, không phải tuỳ chọn, vì đổi IP giữa chừng sẽ làm mất kết nối đang giữ đúng máy chủ captcha).

**Chỉnh sao cho hợp lý:**

| Tình huống | Nên làm |
|---|---|
| Chạy thử vài mã, học cách dùng | Để trống — không cần proxy |
| Máy bạn hay bị chặn / muốn tách IP cá nhân | Dùng 1 proxy ổn định, uy tín |
| Muốn chạy nhiều **process song song** để tăng tốc (xem mục 6) | Mỗi process 1 proxy **riêng** — không dùng chung 1 proxy cho nhiều process |
| Muốn "né" bị chặn bằng cách đổi liên tục nhiều proxy | ❌ **Đừng làm vậy** — proxy không phải công cụ né chặn; bị chặn (429) thì phải nghỉ, không phải đổi IP để bắn tiếp |

---

## 3. `MAX_TRIES` và `DELAY_MS` — gửi lại bao nhiêu lần, cách nhau bao lâu?

**Vì sao cần gửi lại nhiều lần?** Trang thuế có ~4-5 máy chủ đứng sau, mã captcha chỉ được **1 máy cụ
thể** ghi nhớ (máy đã hiện ảnh cho bạn). Gửi lần đầu có thể "trượt" sang máy khác — chương trình phải
gửi lại vài lần cho tới khi "trúng" đúng máy đó. Đây là chuyện bình thường, **không phải mã sai**.

- **`MAX_TRIES`** = số lần gửi lại tối đa trước khi bỏ cuộc (kết quả `UNKNOWN`).
- **`DELAY_MS`** = khoảng nghỉ cơ bản giữa 2 lần gửi (chương trình tự thêm chút ngẫu nhiên nữa cho
  "thưa tay" hơn, không gửi đúng nhịp như máy).

**Đánh đổi:**

| Chỉnh | Được gì | Mất gì |
|---|---|---|
| Tăng `MAX_TRIES` | Ít bị `UNKNOWN` oan (chưa trúng máy giữ mã) hơn | Nếu đang trượt liên tục, gửi thêm nhiều request → dễ bị chặn (429) hơn |
| Giảm `MAX_TRIES` | Nhẹ tay hơn với server | Dễ bỏ cuộc (`UNKNOWN`) dù thật ra chỉ cần thử thêm vài lần |
| Tăng `DELAY_MS` | Nhẹ tay hơn, đỡ bị chặn | Lượt tra chậm hơn khi cần thử lại nhiều lần |
| Giảm `DELAY_MS` | Lượt tra nhanh hơn | Dễ bị 429 hơn nếu server đang nhạy cảm |

**Gợi ý cụ thể** (đã dùng thật trong dự án):

| Tình huống | `MAX_TRIES` | `DELAY_MS` |
|---|---|---|
| Mặc định / chạy thử bình thường | `20` | `500` |
| Vừa bị `RATE_LIMITED` (429), muốn nhẹ tay hơn | `8` | `1500` |
| Chạy hàng loạt tự động (xem mục 6) | `10–15` | `800–1500` |

---

## 4. `CAPTCHA_LEN` — độ dài mã thật

**Là gì:** mã captcha trên trang thuế luôn dài **5 ký tự** (chữ thường + số, ví dụ `76kpb`, `myrrh`).
Thông số này chỉ có tác dụng khi bạn bật `REVIEW=mismatch` (chỉ hỏi người khi AI đọc **lệch độ dài**
so với con số này) — nếu bạn dùng `REVIEW=always` (mặc định, luôn hỏi) hoặc `REVIEW=off` (không hỏi
bao giờ) thì đổi số này **không có tác dụng gì**.

**Chỉnh sao cho hợp lý:** cứ để nguyên `5`, trừ khi trang thuế **đổi độ dài mã** trong tương lai (khi
đó cần cập nhật lại, và cũng cần sửa cả code đọc `CAPTCHA_LEN` cùng lúc — báo lại nếu gặp trường hợp
này, đừng tự đoán số).

---

## 5. `REVIEW_TTL_SEC` — hạn để người bấm duyệt

**Là gì:** khi màn hình xác nhận hiện ảnh captcha (mục 4 của `HUONG-DAN-CHAY.md`), nếu **quá hạn này
mà không ai bấm nút**, chương trình tự huỷ lượt đó và lấy captcha mới cho lượt sau.

**Vì sao con số này quan trọng hơn bạn tưởng:** thời gian bạn ngồi nhìn ảnh rồi mới bấm **chính là**
khoảng trễ làm "nguội" kết nối đang giữ đúng máy chủ có mã (xem mục 3 ở trên). Càng chờ lâu, khả năng
phải gửi lại **nhiều lần hơn** khi cuối cùng cũng bấm — đây là nguyên nhân trực tiếp của việc "duyệt
xong vẫn phải thử vài lần mới trúng" (đã đo thật, xem `LUONG-CHAY-VA-DANH-GIA-SCALE.md` §3).

**Đánh đổi:**

| Chỉnh | Được gì | Mất gì |
|---|---|---|
| Tăng | Người có nhiều thời gian đọc ảnh, gõ lại mã | Kết nối "nguội" nhiều hơn → tốn nhiều lần gửi lại hơn khi bấm xong |
| Giảm | Kết nối còn "ấm", trúng máy chủ giữ mã nhanh hơn | Người bị hối, dễ bấm nhầm hoặc bị hết hạn oan giữa chừng |

**Chỉnh sao cho hợp lý:** dự án **đã có sẵn công cụ đo con số này thật**, đừng đoán:
```powershell
cd phase5
npm run measure
```
Kết quả đo được nên chép vào bảng ở `PHASE5_PLAN.md §M1` rồi chốt `REVIEW_TTL_SEC` **thấp hơn** ngưỡng
đo được (an toàn hơn số mặc định `90` hiện tại, vốn chỉ là số tạm chưa được đo).

---

## 6. `RPM_LIMIT` — tốc độ gửi tổng thể

**Là gì:** số lượt tra **mới** được phép bắt đầu **mỗi phút**, tính cho **TOÀN hệ thống** — kể cả khi
bạn chạy nhiều worker song song (`CONCURRENCY` > 1), tổng số lượt bắt đầu mỗi phút vẫn bị giới hạn bởi
đúng 1 con số này (không phải mỗi worker có 1 hạn mức riêng).

Đây là thông số **quan trọng nhất** để tránh bị `RATE_LIMITED` (429) — trang thuế có tường lửa đếm số
request gần đây từ IP của bạn, gửi càng dày càng dễ bị chặn tạm thời.

**Chỉnh sao cho hợp lý:**

| Tình huống | `RPM_LIMIT` gợi ý |
|---|---|
| Mặc định (chưa từng bị chặn) | `20` |
| Vừa bị 429 gần đây | Hạ xuống `10`, thậm chí `5` nếu vẫn bị chặn tiếp |
| Chạy hàng trăm/nghìn mã không người canh (`REVIEW=off`) | `10` là điểm khởi đầu an toàn — đo thử một lô nhỏ (10–20 mã) trước khi tin số này, xem có bị 429 không rồi mới tăng dần |
| Nhiều proxy/nhiều process chạy song song | Mỗi PROCESS vẫn nên giữ `RPM_LIMIT` khiêm tốn cho riêng nó — tổng cả hệ thống (cộng dồn qua các proxy khác nhau) mới là thứ cần để mắt, không phải chỉ nhìn 1 con số |

> ⚠️ Bị 429 rồi thì **đừng** chỉnh `RPM_LIMIT` lên cao hơn để "gỡ lại thời gian đã mất" — làm vậy chỉ
> khiến lần chặn sau tới sớm hơn và có thể lâu hơn. Đúng cách là: dừng, chờ vài phút tới vài chục
> phút, rồi chạy lại với `RPM_LIMIT` **thấp hơn** trước đó.

---

## 7. Bộ cấu hình gợi ý theo tình huống (chép nhanh)

### 7.1. Mới học dùng, tự tay duyệt từng mã (giống `HUONG-DAN-CHAY.md`)

Không cần sửa gì — dùng nguyên mặc định. Chỉ cần nhớ: **đừng ngồi nhìn ảnh captcha quá lâu** trước khi
bấm duyệt (mục 5) để đỡ tốn lần thử lại.

### 7.2. Vừa bị `RATE_LIMITED`, muốn chạy lại nhẹ tay hơn

`phase3/.env`:
```
MAX_TRIES=8
DELAY_MS=1500
```
`phase4/.env`:
```
RPM_LIMIT=10
```
Và quan trọng nhất: **chờ ít nhất vài phút tới vài chục phút** trước khi chạy lại, không riêng gì đổi số.

### 7.3. Chạy tự động hàng trăm/nghìn mã, không người ngồi canh

`phase3/.env`:
```
REVIEW=off
MAX_TRIES=10
DELAY_MS=1000
```
`phase4/.env`:
```
RPM_LIMIT=10
CONCURRENCY=1
```
Sau đó chạy thử **10–20 mã** trước, xem tỉ lệ trúng/bị-chặn thế nào rồi mới tăng dần `RPM_LIMIT` hoặc
mở thêm process (mỗi process 1 proxy riêng) nếu cần nhanh hơn — đừng nhảy thẳng lên chạy hết cả nghìn
mã cùng lúc lần đầu tiên.

---

## 8. Từ điển nhanh

| Từ | Nghĩa đơn giản |
|---|---|
| **`.env`** | File cấu hình dạng chữ, mỗi dòng `TÊN=giá_trị`, không commit lên git |
| **RPM** | "Requests Per Minute" — số lượt mỗi phút |
| **TTL** | "Time To Live" — thời gian sống/hạn dùng trước khi tự huỷ |
| **429 / RATE_LIMITED** | Server từ chối vì thấy bạn gửi quá dày |
| **Retry / gửi lại** | Gửi lại request khi lần trước chưa thành công |
| **Jitter** | Độ ngẫu nhiên thêm vào khoảng nghỉ, để không gửi đúng nhịp đều như máy |
| **Process** | Một tiến trình chạy chương trình độc lập (mở thêm cửa sổ terminal = process mới) |

---

## 9. Nhắc lại điều quan trọng nhất

Đây là máy chủ của cơ quan nhà nước, phục vụ tra cứu công khai — **không phải hạ tầng để thử tải**.
Chỉnh các thông số ở trên để chạy **ổn định và lịch sự**, không phải để "gửi càng nhiều càng nhanh
càng tốt". Gặp `RATE_LIMITED` là tín hiệu phải **chậm lại**, không phải tín hiệu để đổi proxy/tăng tốc
độ nhằm né tránh.
