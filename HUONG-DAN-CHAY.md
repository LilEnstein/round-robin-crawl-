# HƯỚNG DẪN CHẠY — dành cho người mới hoàn toàn

> Đọc file này nếu bạn **chỉ muốn chạy được chương trình**, chưa cần hiểu sâu kỹ thuật.
> Không cần biết trước lập trình. Cứ làm tuần tự từ trên xuống.
>
> Muốn hiểu **vì sao** lại làm vậy: đọc [BAO-CAO-NGUOI-MOI.md](./BAO-CAO-NGUOI-MOI.md).
> Muốn hiểu **kiến trúc**: đọc [ARCHITECTURE.md](./ARCHITECTURE.md).

---

## 0. Bạn sắp chạy cái gì?

Một chương trình **tra cứu mã số thuế tự động** trên cổng Tổng cục Thuế
(`tracuunnt.gdt.gov.vn` — dữ liệu công khai).

Bình thường bạn phải tự nhìn ảnh captcha rồi gõ mã. Chương trình này để **AI đọc captcha
thay bạn**, rồi tự điền và gửi.

Nó gồm **2 phần phải chạy cùng lúc**:

| Phần | Là gì | Chạy ở đâu |
|---|---|---|
| **OCR service** | "Bộ não" đọc ảnh captcha (chương trình Python) | Cửa sổ terminal **số 1** — bật rồi để yên |
| **Chương trình tra cứu** | Gọi OCR đọc mã → gửi lên trang thuế → lấy kết quả | Cửa sổ terminal **số 2** |

> 💡 **Terminal là gì?** Là cửa sổ đen để gõ lệnh. Trên Windows: bấm phím `Windows`, gõ
> `powershell`, nhấn Enter. Bạn sẽ cần mở **2 cửa sổ như vậy**.

---

## 1. CHUẨN BỊ — chỉ làm **một lần duy nhất**

> Nếu bạn đã làm bước này rồi thì **nhảy thẳng xuống mục 2**.

### 1.1. Kiểm tra đã có Node.js chưa

Mở PowerShell, gõ:

```powershell
node -v
```

- ✅ Hiện ra kiểu `v22.13.0` (số đầu **≥ 18**) → tốt, đi tiếp.
- ❌ Báo `not recognized` → tải Node.js bản LTS ở https://nodejs.org rồi cài, **mở lại PowerShell**.

### 1.2. Kiểm tra đã có Python chưa

```powershell
python --version
```

- ✅ Hiện `Python 3.11.0` (hoặc 3.10 trở lên) → tốt.
- ❌ Báo lỗi → tải ở https://python.org, khi cài **nhớ tick ô “Add Python to PATH”**.

### 1.3. Cài thư viện cho phần tra cứu (Node)

```powershell
cd E:\Personal_Project\crawlee\mst-lookup-pipeline\phase3
npm install
```
Chờ ~15 giây, thấy dòng kiểu `added 62 packages` là xong.

### 1.4. Cài thư viện cho phần OCR (Python)

```powershell
cd E:\Personal_Project\crawlee\mst-lookup-pipeline\phase3\ocr-service
python -m venv .venv
.\.venv\Scripts\python -m pip install -r requirements.txt
```

Lần này lâu hơn (**vài phút**) vì phải tải mô hình AI. Không thấy chữ `ERROR` đỏ là ổn.

> 💡 **`.venv` là gì?** Là một "hộp riêng" chứa thư viện Python của dự án này, để không
> làm lộn xộn Python chung của máy bạn.

**Xong phần chuẩn bị.** Từ giờ mỗi lần dùng chỉ cần làm mục 2.

---

## 2. CHẠY — làm mỗi lần muốn tra cứu

### 2.1. Cửa sổ 1 — bật OCR service

Mở PowerShell, gõ:

```powershell
cd E:\Personal_Project\crawlee\mst-lookup-pipeline\phase3
npm run ocr
```

Chờ tới khi thấy:

```
INFO:     Application startup complete.
INFO:     Uvicorn running on http://127.0.0.1:8000 (Press CTRL+C to quit)
```

✅ **Được rồi. GIỮ NGUYÊN cửa sổ này, đừng tắt, đừng bấm gì nữa.**

> ⚠️ Nếu bạn mở trình duyệt vào `http://127.0.0.1:8000` sẽ thấy **404 Not Found** — **đó là
> bình thường**, không phải lỗi. Muốn kiểm tra thì vào đúng địa chỉ này:
> **http://127.0.0.1:8000/health** → phải hiện `{"ok":true}`

### 2.2. Cửa sổ 2 — chạy tra cứu

Mở **PowerShell mới** (cửa sổ thứ 2), gõ từng dòng:

```powershell
cd E:\Personal_Project\crawlee\mst-lookup-pipeline\phase3
npx tsx run.ts 0101248141
```

Trong đó `0101248141` là **mã số thuế bạn muốn tra** — đổi thành mã khác tuỳ ý.

> 🔒 **Chương trình sẽ KHÔNG tự gửi gì cả.** Nó dừng lại, mở trình duyệt cho bạn xem ảnh
> captcha và bấm nút xác nhận — xem **mục 4**. Đây là mặc định, không cần bật gì thêm.

> ⚠️ **Bẫy hay gặp nhất:** nếu cần đặt tuỳ chọn (mục 5), trên PowerShell **phải** viết
> `$env:TÊN='giá trị'` trên dòng riêng. Viết kiểu `TÊN=x npx tsx ...` (kiểu Linux/Mac)
> sẽ **không chạy**.

---

## 3. ĐỌC KẾT QUẢ

Chương trình in ra 3 dòng đầu cho biết nó đang chạy với cấu hình gì:

```
Solver = review(ddddocr)                                     ← ai đang đọc captcha
Proxy: TẮT — đi thẳng từ IP máy bạn (set PROXY_URL để bật)   ← có qua proxy không
Cấu hình POST-retry: maxTries=20, delayMs=500                ← gửi tối đa mấy lần
```

Rồi dòng kết quả:

```
[lần 1] KIND=SUCCESS | node=19ciqll0q | POST tries=3
   → đã lưu result.html (mở bằng trình duyệt để xem)
```

**Xem dữ liệu tra được:** mở file `result.html` trong thư mục `phase3`. Cách nhanh nhất — gõ ở cửa sổ 2:

```powershell
start result.html
```

### Xuất ra file Excel (CSV) — mục 3b

`result.html` là **trang web**, khó copy vào Excel. Muốn có bảng mở được bằng Excel/Google Sheets,
gõ thêm **một lệnh** ở cửa sổ 2 (sau khi đã có `result.html`):

```powershell
npm run csv
```

Kết quả:

```
✅ result.html → result.csv (2 dòng, 6 cột)
   0108438085-001  VĂN PHÒNG ĐẠI DIỆN TẠI THÀNH PHỐ HỒ CHÍ MINH – CÔNG TY CỔ PHẦN KALAPA  [NNT đang hoạt động]
   0108438085  CÔNG TY CỔ PHẦN KALAPA  [NNT đang hoạt động]
```

Mở file bằng Excel: `start result.csv`

File `result.csv` có đủ 6 cột đúng như bảng trên trang: **STT · MST · Tên người nộp thuế ·
Địa chỉ trụ sở/địa chỉ kinh doanh · Cơ quan thuế quản lý · Trạng thái MST**.

> 💡 **Lệnh này KHÔNG gửi gì lên trang thuế** — nó chỉ đọc file `result.html` đã có sẵn trên máy.
> Chạy lại bao nhiêu lần cũng được, không tốn lượt, không sợ bị chặn.
>
> 💡 Tiếng Việt **không bị vỡ** khi mở bằng Excel (file đã có sẵn dấu nhận diện UTF-8).

Muốn đổi tên file vào/ra:

```powershell
npx tsx result-parser.ts ket-qua-cu.html bang-cua-toi.csv
```

Nếu thấy báo `⚠️ ... không thấy bảng kết quả (ta_border)` thì `result.html` đó **không phải lượt
thành công** (là `NOT_FOUND` hoặc `CAPTCHA_WRONG`) — chạy lại mục 2.2 cho tới khi được `SUCCESS`.

Ý nghĩa của `KIND`:

| `KIND` | Nghĩa | Bạn cần làm gì |
|---|---|---|
| **SUCCESS** ✅ | Tra cứu thành công, có dữ liệu | Xong! Mở `result.html` để xem, hoặc `npm run csv` để xuất Excel (mục 3b) |
| **NOT_FOUND** ⚠️ | Mã captcha **đúng**, nhưng **không có** mã số thuế này | Kiểm tra lại số MST bạn nhập |
| **CAPTCHA_WRONG** ❌ | AI đọc nhầm mã | Chương trình tự thử lại (tối đa 3 lần) |
| **RATE_LIMITED** ⏸ | Server chặn vì gửi quá nhiều | **Dừng lại, chờ 5–10 phút** (xem mục 7) |
| **UNKNOWN** ❓ | Thường là **hết lượt POST mà chưa "trúng" đúng máy chủ giữ mã** (không phải mã sai) | Tăng `MAX_TRIES` (xem mục 7) |

Còn `POST tries=3` nghĩa là chương trình phải gửi 3 lần mới "trúng" đúng máy chủ đang giữ mã
captcha (chuyện này bình thường — trung bình khoảng 4 lần).

---

## 4. MÀN HÌNH XÁC NHẬN — bạn bấm nút thì mới gửi

**Mặc định chương trình KHÔNG BAO GIỜ tự gửi.** Mỗi lần AI đọc xong captcha, nó dừng lại và:

1. **Terminal hiện:**
   ```
   👉 MỞ TRÌNH DUYỆT ĐỂ DUYỆT MÃ: http://127.0.0.1:8787/
      OCR đọc được: "MYRH" (4/5 ký tự) — chờ bạn bấm nút...
   ```

2. **Trình duyệt tự mở** một trang chia 2 bên:

   | Bên trái | Bên phải |
   |---|---|
   | 🖼️ **Ảnh captcha thật** | ✏️ **Ô chứa mã sẽ gửi** (điền sẵn mã AI đọc, **sửa được**) + đếm `4/5 ký tự` (đỏ = chưa đủ, xanh = đủ) |

3. **Bạn nhìn ảnh, đối chiếu với ô bên phải, rồi bấm 1 trong 3 nút:**

   | Nút | Nghĩa | Chuyện gì xảy ra |
   |---|---|---|
   | ✅ **ĐỒNG Ý — GỬI** | Mã trong ô là đúng | Gửi mã đó lên trang thuế |
   | ✏️ **SỬA — tôi tự nhập** | AI đọc sai | Con trỏ nhảy vào ô, bạn gõ lại → rồi bấm **ĐỒNG Ý** |
   | 🔄 **BỎ QUA — lấy captcha mới** | Ảnh khó đọc quá | **Không gửi gì cả**, chương trình lấy ảnh captcha khác |

   > 💡 Mẹo nhanh: sửa xong trong ô rồi nhấn phím `Enter` là gửi luôn, khỏi bấm nút.

4. Trang báo **"✅ Đã nhận"** → quay lại terminal xem kết quả. Đóng tab đó được rồi.

**Ví dụ thật:** ảnh là `myrrh`, AI đọc thiếu 1 chữ R thành `MYRH` → bạn sửa ô thành `MYRRH`
→ bấm **ĐỒNG Ý**.

> Muốn bớt bị hỏi hoặc chạy tự động hoàn toàn → xem mục 5.

---

## 5. CÁC TUỲ CHỌN

Gõ **trước** dòng `npx tsx run.ts ...`:

| Muốn gì | Gõ lệnh này |
|---|---|
| **Luôn hỏi trước khi gửi** | *(mặc định — không cần làm gì)* |
| Chỉ hỏi khi AI đọc **lệch 5 ký tự** | `$env:REVIEW='mismatch'` |
| ⚠️ Chạy **tự động hoàn toàn**, không hỏi | `$env:REVIEW='off'` |
| Xác nhận ngay ở terminal (không mở trình duyệt) | `$env:REVIEW_UI='cli'` |
| Đổi cổng trang xác nhận (nếu 8787 bị chiếm) | `$env:REVIEW_PORT='8899'` |
| Chạy **nhẹ tay** hơn (đỡ bị chặn) | `$env:MAX_TRIES='8'; $env:DELAY_MS='1500'` |
| Dùng AI Claude thay OCR (tốn phí) | `$env:SOLVER='claude'; $env:ANTHROPIC_API_KEY='sk-...'` |
| Dùng OCR trước, Claude đỡ khi OCR hỏng | `$env:SOLVER='hybrid'; $env:ANTHROPIC_API_KEY='sk-...'` |
| Mã captcha dài khác 5 ký tự | `$env:CAPTCHA_LEN='6'` |

Xoá một tuỳ chọn đã đặt: `Remove-Item Env:TÊN_BIẾN` (ví dụ `Remove-Item Env:SOLVER`).

> Các tuỳ chọn này chỉ có tác dụng **trong cửa sổ PowerShell hiện tại**. Đóng cửa sổ là mất.

---

## 6. CHẠY QUA PROXY *(tuỳ chọn — bỏ qua nếu bạn không có proxy)*

### Cách tốt nhất: ghi vào file `.env` (đặt **một lần**, dùng mãi)

Vấn đề của cách gõ `$env:PROXY_URL=...`: **chỉ có tác dụng trong đúng cửa sổ đó**. Mở cửa sổ
mới là mất, và bạn sẽ vô tình chạy bằng IP thật mà không biết. Cách chắc chắn hơn:

1. Vào thư mục `phase3`, tạo file tên `.env` (có dấu chấm đầu).
2. Nội dung — đổi thành proxy của bạn:
   ```
   PROXY_URL=http://user:pass@host:port
   MAX_TRIES=8
   DELAY_MS=1500
   ```
3. Xong. Từ giờ **mọi lần chạy đều tự dùng proxy**, không cần gõ gì thêm.

> 📄 Có sẵn file mẫu `.env.example` — chép thành `.env` rồi sửa.
> 🔒 File `.env` **không bị commit lên git** (đã cấu hình sẵn) vì chứa mật khẩu.
>
> 💡 **Định dạng proxy:** nếu nhà cung cấp đưa dạng `host:port:user:pass`, bạn phải đổi thành
> `http://user:pass@host:port`.
> Ví dụ `brd.superproxy.io:33335:brd-customer-abc:matkhau`
> → `http://brd-customer-abc:matkhau@brd.superproxy.io:33335`

### Kiểm tra proxy có sống không (nên làm trước, khỏi phí lượt lên trang thuế)

```powershell
curl.exe -s https://api.ipify.org; echo ""
curl.exe -s -x "http://user:pass@host:port" https://api.ipify.org; echo ""
```
Hai dòng ra **2 IP khác nhau** = proxy tốt. (Nhớ dùng `curl.exe`, không phải `curl`.)

### Xác nhận chương trình thật sự đang dùng proxy

Nhìn **dòng thứ 2** của output mỗi lần chạy:

| Thấy dòng này | Nghĩa |
|---|---|
| `Proxy: BẬT (1) → http://***@host:port [sticky...]` | ✅ Đang đi qua proxy |
| `Proxy: TẮT — đi thẳng từ IP máy bạn` | ❌ **Chưa** dùng proxy — kiểm tra lại file `.env` |

*(Mật khẩu luôn bị che thành `***` nên log không lộ.)*

> Muốn tạm tắt proxy cho một lượt: `$env:PROXY_URL=''` rồi chạy — biến trong cửa sổ **luôn
> thắng** file `.env`.

> ⚠️ Chỉ dùng proxy **bạn được phép dùng**. Proxy **không phải** cách để né lỗi bị chặn
> (`RATE_LIMITED`) — bị chặn thì phải **chờ**, xem mục 7.
> Lưu ý kỹ thuật: chỉ hỗ trợ proxy `http://` và `https://`, **không hỗ trợ `socks5://`**.

---

## 7. GẶP LỖI? TRA BẢNG NÀY

| Hiện tượng | Nguyên nhân | Cách sửa |
|---|---|---|
| `LỖI: unable to verify the first certificate` | **Không phải lỗi máy bạn.** Trang thuế gia hạn chứng chỉ (11/2025) nhưng gửi thiếu "intermediate"; trình duyệt tự bù nên vẫn vào được, còn Node thì không | Đã sửa: bù sẵn cert thiếu ở `phase1/certs/gdt-chain.pem`, verify vẫn bật đầy đủ. Chỉ cần `git pull` bản mới. **Đừng** tắt kiểm tra chứng chỉ. |
| `KIND=RATE_LIMITED` | Tường lửa của trang thuế chặn vì nhận quá nhiều request | **Dừng, chờ 5–10 phút**, hoặc chạy qua proxy (mục 6). Đừng chạy liên tục. |
| `KIND=UNKNOWN` kèm `POST tries` = `MAX_TRIES` | **Không phải mã sai.** Trang thuế có ~4 máy chủ, mã captcha chỉ nằm ở **1 máy**; chương trình phải gửi lặp tới khi "trúng" đúng máy đó. Hết lượt mà chưa trúng → bỏ cuộc | Tăng `MAX_TRIES`. Xác suất bỏ cuộc: **8 lượt ≈ 10%** · **15 lượt ≈ 1.3%** · **20 lượt ≈ 0.3%** |
| Duyệt mã **đúng y hệt ảnh** mà vẫn `CAPTCHA_WRONG` | Mã captcha **phân biệt chữ HOA/thường**. Ảnh là `76kpb` thì phải gửi `76kpb`, gửi `76KPB` sẽ SAI | Đã sửa trong code (không tự ép hoa nữa). Khi tự gõ, **gõ đúng hoa/thường như ảnh** |
| Duyệt mã xong vẫn `CAPTCHA_WRONG` liên tục, mã bạn duyệt **khác** mã OCR vừa đọc | Bạn bấm nhầm ở **tab cũ** của lượt trước | Đã có bảo vệ: tab cũ bị từ chối kèm cảnh báo. Luôn dùng **tab mới nhất** chương trình vừa mở |
| `OCR service lỗi ...` hoặc `fetch failed` | Cửa sổ 1 chưa bật, hoặc đã bị tắt | Quay lại **mục 2.1** bật OCR service. Kiểm tra http://127.0.0.1:8000/health |
| `not recognized as ... command` | Chưa cài Node/Python, hoặc chưa mở lại PowerShell sau khi cài | Cài lại theo **mục 1**, rồi **mở PowerShell mới** |
| Vào `http://127.0.0.1:8000` thấy **404** | Bình thường, không phải lỗi | Vào đúng `/health` |
| Đặt `$env:...` mà không thấy tác dụng | Đặt ở **cửa sổ khác** với cửa sổ chạy lệnh | Đặt biến và chạy lệnh **trong cùng một cửa sổ** |
| Trình duyệt không tự mở trang xác nhận | Máy chặn tự mở ứng dụng | **Tự copy link** in ở terminal (`http://127.0.0.1:8787/`) dán vào trình duyệt |
| Chương trình "đứng im" không chạy tiếp | Đang **chờ bạn bấm nút** ở trang xác nhận | Mở trang đó và bấm nút (mục 4) |
| `Port 8000 already in use` | OCR service đã chạy sẵn ở cửa sổ khác | Dùng luôn cái đang chạy, hoặc tắt bằng `Ctrl + C` rồi bật lại |
| `EADDRINUSE` cổng `8787` | Cổng trang xác nhận bị chiếm | `$env:REVIEW_PORT='8899'` rồi chạy lại |
| Kết quả toàn `UNKNOWN`, `result.html` rất nhỏ | Thường là đang bị chặn | Xử lý như `RATE_LIMITED` |
| `npm run csv` báo `⚠️ không thấy bảng kết quả (ta_border)` | `result.html` là lượt **không thành công** (`NOT_FOUND`/`CAPTCHA_WRONG`), không có bảng để xuất | Chạy lại mục 2.2 tới khi được `SUCCESS` rồi mới xuất CSV |
| Mở `result.csv` bằng Excel thấy tiếng Việt vỡ | Bạn mở bằng "Import data" và chọn sai bảng mã | Mở bằng cách **bấm đúp** vào file (`start result.csv`) — file đã sẵn dấu nhận diện UTF-8 |

**Cách tắt chương trình:** bấm `Ctrl + C` trong cửa sổ tương ứng.

---

## 8. LỆNH KIỂM TRA (khi nghi ngờ có gì đó hỏng)

```powershell
cd E:\Personal_Project\crawlee\mst-lookup-pipeline\phase3

npm test           # chạy 63 bài kiểm thử — phải thấy "63 passed"
npm run typecheck  # kiểm tra code hợp lệ — không in lỗi là tốt
npm run bench      # đo AI đọc captcha đúng bao nhiêu % (cần OCR service đang bật)
npm run csv        # xuất result.html ra result.csv (mục 3b)
```

Các lệnh này **không** gửi gì lên trang thuế nên chạy thoải mái.

### Kiểm tra riêng: "mã captcha tôi nhập có ĐÚNG không?"

```powershell
npm run check          # dùng MST giả 9999999999
```

Lệnh này **có** gửi lên trang thuế (1 lượt), nhưng chỉ để trả lời **một câu hỏi duy nhất**:
mã bạn/AI nhập có được server chấp nhận không. Kết luận in ra rõ ràng:

| Kết luận | Nghĩa |
|---|---|
| ✅ **MÃ CAPTCHA ĐÚNG** | Server chấp nhận (kể cả khi báo không tìm thấy MST — vẫn là mã đúng) |
| ❌ **MÃ CAPTCHA SAI** | Đọc nhầm ký tự → chạy lại lấy captcha mới |
| ⏸ **KHÔNG KẾT LUẬN ĐƯỢC** | Bị chặn (429) trước khi server kịp chấm — chờ hoặc dùng proxy |

> 💡 Vì sao dùng MST giả `9999999999`? Vì **qua được cửa captcha** mới là điều cần kiểm; MST có
> tồn tại hay không **không** ảnh hưởng kết luận. Dùng MST giả để khỏi kéo về dữ liệu thừa.

---

## 8b. LUÔN BÁO SAI MÃ? — bật chế độ CHỤP BẰNG CHỨNG

Nếu bạn duyệt mã mà vẫn liên tục `CAPTCHA_WRONG`, chạy lại với:

```powershell
$env:CAPTURE='1'
npx tsx run.ts 0101248141
```

Mỗi lượt sẽ lưu vào thư mục `phase3\debug\`:
- **ảnh captcha thật** (tên file chính là **mã đã gửi**, vd `001-KXX83.png`)
- `log.txt` ghi thêm **thời gian bạn giữ ảnh** trước khi bấm

**Mở ảnh ra so với tên file** để biết nguyên nhân:

| Bạn thấy | Nghĩa | Cách sửa |
|---|---|---|
| Ảnh **khác** tên file (vd ảnh là `KXK83` mà tên `KXX83`) | AI đọc sai — và lúc bấm ĐỒNG Ý bạn chưa soi kỹ | Soi kỹ hơn trước khi bấm; hoặc **sửa mã trong ô** rồi mới ĐỒNG Ý |
| Ảnh **khớp** tên file nhưng vẫn bị từ chối, và `giu_anh` lớn (vd 40s) | Có thể mã đã **hết hạn** vì bạn xem quá lâu | Bấm nhanh hơn (dưới ~20 giây) |
| Ảnh khớp, `giu_anh` nhỏ mà vẫn sai | Vấn đề khác — gửi `debug/log.txt` + ảnh để phân tích tiếp | |

> Thư mục `debug/` không bị commit lên git.

---

## 9. TỪ ĐIỂN NHANH

| Từ | Nghĩa đơn giản |
|---|---|
| **Terminal / PowerShell** | Cửa sổ gõ lệnh |
| **Captcha** | Mã chữ-số trên ảnh để phân biệt người với máy |
| **OCR** | Công nghệ đọc chữ từ ảnh |
| **ddddocr** | Mô hình AI chuyên đọc captcha, chạy ngay trên máy bạn, miễn phí |
| **Claude** | AI đám mây, đọc ảnh giỏi nhưng **tốn phí** |
| **Service** | Chương trình chạy nền, chờ được gọi (ở đây là bộ đọc ảnh) |
| **Proxy** | Máy trung gian; trang web sẽ thấy IP của proxy thay vì IP của bạn |
| **MST** | Mã số thuế |
| **CSV** | File bảng dạng chữ, mở được bằng Excel / Google Sheets |
| **Rate limit** | Giới hạn số lần gửi; vượt quá sẽ bị chặn tạm thời |
| **`$env:X='y'`** | Cách đặt "tuỳ chọn" cho chương trình trên PowerShell |

---

## 10. TÓM TẮT — dán vào nhớ

```powershell
# ===== Cửa sổ 1 (bật rồi để yên) =====
cd E:\Personal_Project\crawlee\mst-lookup-pipeline\phase3
npm run ocr

# ===== Cửa sổ 2 (mỗi lần tra cứu) =====
cd E:\Personal_Project\crawlee\mst-lookup-pipeline\phase3
npx tsx run.ts 0101248141
# → trình duyệt tự mở, xem ảnh, bấm ✅ ĐỒNG Ý (hoặc sửa mã rồi bấm) thì mới gửi

# ===== Muốn bảng mở bằng Excel? (không gửi gì lên trang thuế) =====
npm run csv
start result.csv
```

> 🙏 **Chạy có trách nhiệm:** đây là máy chủ của cơ quan nhà nước. Chạy **thưa tay**, mỗi lần
> vài lượt rồi nghỉ; gặp `RATE_LIMITED` thì dừng chờ. Chỉ tra dữ liệu công khai cho mục đích
> hợp pháp.
