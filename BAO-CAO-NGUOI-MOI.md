# Báo cáo: Xử lý bài toán "nhập đúng mã captcha vẫn báo sai"

> **Dành cho người mới.** Bạn không cần biết trước về web scraping. Báo cáo này kể lại **toàn bộ hành trình**: từ lúc phát hiện lỗi lạ, cách điều tra, tại sao lỗi xảy ra, lời giải, đến cách tự tay chạy lại.
> Trang mục tiêu: cổng tra cứu mã số thuế của Tổng cục Thuế — `https://tracuunnt.gdt.gov.vn/tcnnt/mstdn.jsp` (dữ liệu công khai).

---

## Mục lục
1. [Vấn đề là gì](#1-vấn-đề-là-gì)
2. [Một vài khái niệm vỡ lòng](#2-một-vài-khái-niệm-vỡ-lòng)
3. [Hành trình điều tra (phần hay nhất)](#3-hành-trình-điều-tra)
4. [Vì sao nhập đúng mã vẫn sai — giải thích bằng ví dụ](#4-vì-sao-nhập-đúng-mã-vẫn-sai)
5. [Lời giải: ghim node + POST lặp lại](#5-lời-giải)
6. [Chuyện số vòng lặp — đặt bao nhiêu là đủ](#6-chuyện-số-vòng-lặp)
7. [Kiến trúc logic của pipeline](#7-kiến-trúc-logic)
8. [Những cái bẫy kỹ thuật đã gặp & cách sửa](#8-những-cái-bẫy-kỹ-thuật)
9. [Thực hành: tự chạy từng bước](#9-thực-hành)
10. [Bảng thuật ngữ](#10-bảng-thuật-ngữ)

---

## 1. Vấn đề là gì

Người dùng vào trang tra cứu, gõ mã số thuế, và nhập **mã xác nhận (captcha)** hiện trên ảnh. Mã nhập **đúng y hệt** ảnh, nhưng trang vẫn báo:

> *"Vui lòng nhập đúng mã xác nhận!"*

Thử lại nhiều lần, đọc kỹ từng ký tự — vẫn sai. Rất ức chế, vì rõ ràng mắt người đọc đúng. Đây **không phải** lỗi đọc nhầm; nó là lỗi ẩn ở tầng kỹ thuật. Nhiệm vụ: tìm cho ra **tại sao**, rồi làm cho việc nhập đúng thực sự được chấp nhận.

---

## 2. Một vài khái niệm vỡ lòng

Đọc nhanh 5 khái niệm này là đủ hiểu cả báo cáo:

- **Server**: máy chủ của trang web, nơi xử lý yêu cầu của bạn.
- **Request / Response**: bạn *gửi yêu cầu* (request) → server *trả lời* (response). Mở 1 trang = nhiều request (HTML, ảnh, ...).
- **Cookie**: mẩu dữ liệu server đưa cho trình duyệt để "nhớ bạn là ai" giữa các request. Trình duyệt gửi lại cookie ở request sau.
- **Session (phiên)**: "bộ nhớ tạm" server dành riêng cho bạn, được nhận diện qua một cookie tên **`JSESSIONID`**. Captcha bạn thấy được server cất trong session này.
- **Load balancer + node**: trang lớn không chạy trên 1 máy mà nhiều máy giống nhau (gọi là **node**). Một thiết bị **cân bằng tải** (ở đây là **F5**) đứng trước, chia request cho các node.

Giữ trong đầu một câu: **captcha được server cất trong session, mà session nằm trên một node cụ thể.** Cả bài toán xoay quanh câu này.

---

## 3. Hành trình điều tra

Cách làm của một kỹ sư: **không đoán, mà đo**. Dưới đây là các bước đã thực sự chạy trên trang thật.

```mermaid
flowchart TD
    A["Triệu chứng: nhập đúng mã vẫn sai"] --> B["Bước 1: Xem cookie server gửi"]
    B --> C["Thấy JSESSIONID có 'đuôi node' + cookie F5 (WAF)<br/>→ nghi có nhiều máy chủ"]
    C --> D["Bước 2: Tải ảnh captcha 3 lần"]
    D --> E["3 ảnh KHÁC nhau (MD5 khác)<br/>→ mỗi lần tải là 1 mã mới (R1)"]
    E --> F["Bước 3: Gọi trang 5 lần, xem 'đuôi node'"]
    F --> G["Node nhảy mỗi lần: o0c→l0q→o0c→l0q→rd2<br/>→ server chia ngẫu nhiên, KHÔNG dính (R2)"]
    G --> H["Bước 4: Ghim cứng 1 JSESSIONID, gửi lại nhiều lần"]
    H --> I["Chỉ thỉnh thoảng trúng đúng node<br/>→ các node KHÔNG chia sẻ session"]
    I --> J["Bước 5: Thử POST lặp tới khi trúng node giữ mã"]
    J --> K["✅ SUCCESS — tìm ra lời giải"]

    style A fill:#fbeaea,stroke:#c0392b,color:#000
    style K fill:#eafbea,stroke:#27ae60,color:#000
```

**Bằng chứng thật thu được:**

| Bước | Quan sát | Kết luận |
|---|---|---|
| Xem cookie | `JSESSIONID=...:19ciqlrd2` (có đuôi node) + `TS0151a243` (cookie của tường lửa F5) | Có nhiều node sau F5 |
| Tải captcha 3 lần | 3 ảnh MD5 khác nhau hoàn toàn | Mỗi lần tải ảnh, server **đổi mã mới** (đặt tên là **R1**) |
| Gọi trang 5 lần | Đuôi node đổi liên tục (`o0c`, `l0q`, `rd2`, `ppd`) | ~4 node, F5 chia **ngẫu nhiên** (đặt tên là **R2**) |
| Ghim cứng 1 session | Chỉ ~1/4 số lần được node nhận | Các node **không chia sẻ** session cho nhau |

---

## 4. Vì sao nhập đúng mã vẫn sai

Hãy tưởng tượng một **quầy giữ đồ có 4 nhân viên** (4 node), và một **bảo vệ đứng cửa** (F5) chỉ bạn tới nhân viên nào **hoàn toàn ngẫu nhiên**.

```mermaid
sequenceDiagram
    participant Ban as Bạn
    participant BV as Bảo vệ (F5) - chỉ ngẫu nhiên
    participant NV_A as Nhân viên A
    participant NV_B as Nhân viên B

    Ban->>BV: "Cho tôi lấy phiếu giữ đồ" (xin captcha)
    BV->>NV_A: đưa bạn tới A
    NV_A-->>Ban: đưa phiếu số "myrrh", A GHI vào sổ RIÊNG của A
    Note over Ban: bạn cầm đúng phiếu "myrrh"
    Ban->>BV: "Tôi trả phiếu myrrh, cho nhận đồ" (POST captcha)
    BV->>NV_B: lần này bảo vệ chỉ bạn tới B (ngẫu nhiên!)
    NV_B-->>Ban: "Sổ của tôi không có phiếu myrrh" ❌
    Note over Ban,NV_B: Phiếu đúng, nhưng hỏi nhầm người → bị từ chối
```

Vấn đề **không nằm ở mã captcha** — mã hoàn toàn đúng. Vấn đề là:
- Mã được **nhân viên A** ghi vào **sổ riêng** của A (captcha cất trong session trên node A).
- Khi bạn nộp lại, bảo vệ (F5) lại **chỉ bạn sang nhân viên B** một cách ngẫu nhiên.
- B không có mã đó trong sổ của mình (các node không chia sẻ session) → **báo sai**.

Vì có ~4 nhân viên và việc chỉ định là ngẫu nhiên, **mỗi lần nộp chỉ ~1/4 khả năng gặp lại đúng nhân viên A**. Nên phần lớn thời gian bạn nhập đúng vẫn bị từ chối. Đúng như triệu chứng ban đầu.

> Có thêm một cái bẫy phụ (**R1**): mỗi lần **tải lại ảnh** captcha, server phát một mã mới đè lên mã cũ. Nên nếu chương trình lỡ tải ảnh 2 lần, mã bạn thấy đã hết hiệu lực. ⇒ Quy tắc: **chỉ tải ảnh đúng 1 lần**.

---

## 5. Lời giải

Ý tưởng rất đời thường: **"bám lấy đúng nhân viên đã giữ phiếu của mình, cứ hỏi lại tới khi gặp đúng người đó."**

Về mặt kỹ thuật:
1. Khi **xin captcha**, ghi nhớ **`JSESSIONID` của node đã phát ảnh** (gọi là node X).
2. Khi **nộp form**, luôn gửi **cùng `JSESSIONID` = X đó**, và **lặp lại việc nộp** tới khi request rơi trúng node X.
3. Làm sao biết đã trúng X? — **Nếu trúng X**, node nhận ra session của mình → **không cấp `JSESSIONID` mới**. **Nếu trượt** (node lạ), nó không biết bạn → **cấp `JSESSIONID` mới**. Chỉ cần nhìn response có "phát cookie mới" hay không là biết.

```mermaid
flowchart TD
    S["Xin captcha 1 lần → ghi nhớ JSESSIONID node X"] --> T["Người/máy đọc mã (1 lần)"]
    T --> U["Nộp form với JSESSIONID = X (cố định)"]
    U --> V{"Response có cấp<br/>JSESSIONID MỚI không?"}
    V -- "Có (trượt node lạ)" --> W["Chờ một chút → nộp lại"]
    W --> U
    V -- "Không (TRÚNG node X)" --> Y{"Đọc nội dung trả về"}
    Y -- "có bảng dữ liệu" --> Z1["✅ SUCCESS"]
    Y -- "'Không tìm thấy...'" --> Z2["⚠️ NOT_FOUND (mã vẫn ĐÚNG)"]
    Y -- "'nhập đúng mã...'" --> Z3["❌ CAPTCHA_WRONG (đọc nhầm) → làm captcha mới"]

    style Z1 fill:#eafbea,stroke:#27ae60,color:#000
    style Z2 fill:#fef7e0,stroke:#f39c12,color:#000
    style Z3 fill:#fbeaea,stroke:#c0392b,color:#000
```

Điểm hay: **con người chỉ nhập captcha một lần**. Việc "nộp lại nhiều lần cho trúng node" là máy tự làm, rất nhanh (mỗi lần nộp < 1 giây).

---

## 6. Chuyện số vòng lặp

Câu hỏi tự nhiên: *"nộp lại tối đa bao nhiêu lần thì đủ?"* Đây là bài toán xác suất đơn giản.

- Có khoảng **N = 4 node**, mỗi lần nộp có xác suất trúng node X là **1/N = 25%**, trượt là **75%**.
- Xác suất **trượt liên tiếp `k` lần** = `0.75^k`. Vậy xác suất **thành công trong vòng `k` lần** = `1 − 0.75^k`.

| Số lần nộp tối đa (`k`) | Xác suất thành công |
|---|---|
| 4 | ~68% |
| 10 | ~94% |
| **20** | **~99.7%** |
| 30 | ~99.98% |

**Vì sao chọn `maxTries = 20`?** Vì 20 lần đã cho ~99.7% cơ hội trúng — quá đủ — mà không nộp thừa gây nặng cho server. Ban đầu để 30 (an toàn hơn) nhưng thấy dư, hạ xuống 20 cho gọn và nhẹ tay hơn với máy chủ nhà nước.

> **Thực tế quan sát:** có lượt trúng ngay lần 1, có lượt tới lần 13 mới trúng (số lần dao động vì mỗi lần là ngẫu nhiên). Trung bình quanh ~4 lần — khớp lý thuyết.

**Hai điều chỉnh quan trọng đi kèm số vòng lặp:**
1. **Delay giữa các lần nộp** (~500ms): không "bắn" dồn dập, tránh làm nặng server và tránh bị tường lửa chặn.
2. **Dừng ngay khi bị chặn**: nếu server trả `Too Many Requests` (tường lửa F5 chặn vì quá nhiều request), pipeline **dừng lại** thay vì cố nộp tiếp — vừa lịch sự vừa tránh bị chặn nặng hơn.

---

## 7. Kiến trúc logic

Toàn bộ chia thành **5 tầng tuần tự** + một **tầng giải captcha** cắm ở giữa (thay được: người / OCR / dịch vụ).

```mermaid
flowchart LR
    subgraph PIPE["Pipeline tra cứu MST"]
        direction LR
        T1["Tầng 1<br/>GET trang"] --> T2["Tầng 2<br/>Nhận HTML + cookie<br/>(JSESSIONID)"]
        T2 --> T3["Tầng 3<br/>GET ảnh captcha<br/>(cùng cookie, 1 lần)"]
        T3 --> SOLVE["★ Tầng giải captcha<br/>(người / OCR / dịch vụ)"]
        SOLVE --> T4["Tầng 4<br/>POST form + retry<br/>ghim node X"]
        T4 --> T5["Tầng 5<br/>Nhận & đọc HTML<br/>kết quả"]
    end

    style SOLVE fill:#fdf2e0,stroke:#e67e22,color:#000
```

Vì sao tách tầng giải captcha ra riêng? Để sau này **nâng cấp không phải sửa phần còn lại**:
- **Giai đoạn 1 (hiện tại):** người nhìn ảnh và gõ.
- **Giai đoạn 2:** gọi dịch vụ giải captcha (2captcha / anti-captcha).
- **Giai đoạn 3:** tự nhận dạng bằng OCR (Tesseract / ddddocr).

Cả 3 chỉ khác nhau ở "ai đọc ảnh", còn phần **ghim node + POST retry** giữ nguyên. Đây gọi là **Strategy pattern** — một cách viết code để "cắm/thay" thuật toán mà không đụng khung chính.

**Luồng đúng đầy đủ (có proxy):**

```mermaid
sequenceDiagram
    autonumber
    participant P as Pipeline
    participant PX as Proxy (tuỳ chọn)
    participant SV as Server thuế
    P->>PX: GET trang
    PX->>SV: (đổi IP nếu dùng proxy)
    SV-->>P: HTML + cookie (JSESSIONID, TS)
    P->>SV: GET captcha (cùng cookie, 1 LẦN)
    SV-->>P: ảnh + ghi nhớ node X
    Note over P: người/máy đọc mã (1 lần)
    loop tới khi trúng node X (tối đa 20)
        P->>SV: POST (JSESSIONID = X cố định) + delay
        alt trượt (cấp cookie mới)
            SV-->>P: sai → nộp lại
        else trúng X
            SV-->>P: ✅ HTML kết quả
        end
    end
```

---

## 8. Những cái bẫy kỹ thuật

Đây là các lỗi thật đã gặp khi làm — người mới rất dễ vấp, nên ghi lại:

| Bẫy | Biểu hiện | Cách sửa |
|---|---|---|
| **PowerShell không có `&&`** | `The token '&&' is not a valid statement separator` | Dùng **Git Bash** cho script `.sh`; hoặc trong PowerShell tách lệnh bằng `;` |
| **`curl` trong PowerShell là đồ giả** | `curl --version` báo lỗi lạ | PowerShell: dùng `curl.exe`; hoặc dùng Git Bash (có `curl` thật) |
| **Thiếu `Referer` khi xin captcha** | Ảnh chỉ ~245 byte, rỗng/nhiễu | Luôn gửi header `Referer: .../mstdn.jsp` → ảnh thật ~1.1KB |
| **Chương trình "không in gì cả"** | Chạy Node trên Windows không ra output | Lỗi so sánh đường dẫn `file://`; sửa bằng `pathToFileURL()` |
| **Kết quả toàn `UNKNOWN`** | Không nhận ra trang lỗi/kết quả | Trang mã hoá tiếng Việt kiểu `&#273;` (HTML entity) → phải **giải mã entity** trước khi so khớp chữ |
| **Nhầm NOT_FOUND thành SUCCESS** | Cả hai đều có bảng `ta_border` | Kiểm **NOT_FOUND trước** (tìm câu "Không tìm thấy...") rồi mới tới SUCCESS |
| **`Too Many Requests`** | `result.html` chỉ 17 byte | Tường lửa chặn vì quá nhiều request → chạy **thưa, 1 luồng, có delay**; đổi IP bằng proxy (proxy của bạn, được phép dùng) |

**3 chữ ký để đọc kết quả (đã kiểm chứng thật):**
- ❌ **CAPTCHA_WRONG**: trang có câu *"Vui lòng nhập đúng mã xác nhận!"*
- ⚠️ **NOT_FOUND**: trang có câu *"Không tìm thấy người nộp thuế nào phù hợp."*
- ✅ **SUCCESS**: trang có bảng `<table class="ta_border">` chứa dữ liệu.

---

## 9. Thực hành

### 9.1. Chuẩn bị (một lần)
```bash
# Mở Git Bash, vào thư mục phase1
cd /e/Personal_Project/crawlee/mst-lookup-pipeline/phase1
npm install          # cài got, tsx, https-proxy-agent...
```

### 9.2. Cách A — script bash (dễ nhìn nhất)
```bash
bash A_happy_path.sh 0101248141
```
→ Ảnh captcha bật lên → nhập mã → xem `POST i: TRÚNG node X` và kết quả cuối.

### 9.3. Cách B — chương trình OOP (nền cho giai đoạn sau)
```bash
# chạy thẳng từ máy
npx tsx pipeline.ts 0101248141

# hoặc đi qua proxy (dùng proxy BẠN được phép dùng)
PROXY_URL="http://user:pass@host:port" npx tsx pipeline.ts 0101248141
```
Kết quả in ra: `KIND=SUCCESS | node=... | POST tries=N`, và lưu `result.html`.

### 9.4. Tự kiểm proxy có chạy không (không đụng server thuế)
```bash
curl -s https://api.ipify.org; echo                 # IP máy bạn
curl -s -x "http://user:pass@host:port" https://api.ipify.org; echo   # IP qua proxy
```
Hai IP khác nhau = proxy ổn.

### 9.5. Bài tập cho người mới
1. Chạy với một MST thật → quan sát `POST tries` (số lần nộp tới khi trúng).
2. Chạy với MST giả `9999999999` → thấy `NOT_FOUND` (mã vẫn đúng!).
3. Cố ý nhập sai captcha → thấy `CAPTCHA_WRONG`.
4. Chạy 5 lần, ghi lại số `POST tries` mỗi lần → tự thấy nó dao động quanh ~4.

---

## 10. Bảng thuật ngữ

| Từ | Nghĩa đơn giản |
|---|---|
| **Captcha** | Mã chữ/số trên ảnh, để phân biệt người với máy |
| **Cookie** | Mẩu dữ liệu server đưa để "nhớ bạn"; trình duyệt gửi lại ở lần sau |
| **JSESSIONID** | Cookie định danh **phiên (session)** của bạn trên server |
| **Session (phiên)** | Bộ nhớ tạm server dành riêng cho bạn; captcha được cất ở đây |
| **Node** | Một máy chủ trong nhóm nhiều máy giống nhau |
| **Load balancer / F5** | Thiết bị chia request cho các node; ở đây chia **ngẫu nhiên** |
| **WAF** | Tường lửa ứng dụng web; có thể chặn khi bạn gửi quá nhiều (`Too Many Requests`) |
| **Proxy** | Máy trung gian; server thấy IP của proxy thay vì IP của bạn |
| **Request / Response** | Yêu cầu gửi đi / trả lời nhận về |
| **Strategy pattern** | Cách viết code để thay "một phần thuật toán" mà không sửa phần còn lại |
| **maxTries** | Số lần nộp form tối đa trước khi bỏ cuộc |

---

## Tổng kết

- Lỗi "nhập đúng mã vẫn sai" **không phải do captcha**, mà do server có nhiều node chia ngẫu nhiên và **không chia sẻ session**: mã cất ở node này nhưng bạn lại bị đẩy sang node khác.
- Lời giải: **ghim đúng node đã phát captcha, nộp lại tới khi trúng node đó** (nhận biết qua việc server có cấp cookie mới hay không).
- Số vòng lặp `maxTries = 20` cho ~99.7% thành công; kèm delay và biết dừng khi bị chặn.
- Kiến trúc 5 tầng + tầng giải captcha thay được (người → dịch vụ → OCR) giúp nâng cấp về sau mà không phải viết lại.

> **Bài học lớn nhất cho người mới:** khi gặp lỗi "vô lý", đừng đoán — hãy **đo từng bước** (xem cookie, so ảnh, đếm node). Nguyên nhân thật thường nằm ở một tầng bạn chưa nhìn tới.
