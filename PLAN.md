# Kế hoạch triển khai — Pipeline Tra cứu MST

> Nguyên tắc gate: **Phải hoàn thành Phase 1 (giải thích được & nhập đúng captcha 100% với người thật) mới sang Phase 2, rồi Phase 3.**
> Không mock, không fake website — làm việc trực tiếp với `https://tracuunnt.gdt.gov.vn/tcnnt/mstdn.jsp`.

Xem [ARCHITECTURE.md](./ARCHITECTURE.md) cho cơ chế & sơ đồ. Tóm tắt nguyên nhân gốc đã xác minh:
- **R1**: `captcha.png` sinh mã mới & ghi đè session **mỗi lần tải** (đã chứng minh bằng 3 MD5 khác nhau).
- **R2**: node affinity — `JSESSIONID` chứa node id + WAF F5 (`TS...` cookie); POST sai node ⇒ session không có mã.
- **R3**: cookie jar không nhất quán giữa GET captcha và POST.

---

## PHASE 1 — Hiểu & nhập đúng captcha (BẮT BUỘC, ưu tiên tuyệt đối)

> 📘 **Các bước thực thi siêu chi tiết (scripts + code + nghiệm thu) nằm ở [PHASE1_RUNBOOK.md](./PHASE1_RUNBOOK.md).** Phần dưới đây là bản tóm tắt.

**Mục tiêu nghiệm thu:** với **người thật** ngồi nhập, tỷ lệ POST thành công ≥ 99% (loại trừ việc người đọc nhầm ký tự). Tức là loại bỏ hoàn toàn lỗi "nhập đúng vẫn sai" do R1/R2/R3.

### 1.1. Instrumentation — đo & log để chứng minh giả thuyết (ưu tiên #1)

Viết script theo dõi để trả lời 3 câu hỏi bạn nêu: (a) khi nào captcha reset, (b) lúc người bấm vào ô nhập thì captcha còn khớp không, (c) có cùng node không.

**Cách A — Snippet chèn vào DevTools Console / hoặc `page.addInitScript()` của Playwright** (`instrumentation/captcha-probe.js`):

```js
// Chèn TRƯỚC khi trang load. Log mọi lần captcha.png được tải + cookie/node tại mỗi mốc.
(() => {
  const t0 = performance.now();
  const log = (evt, extra = {}) =>
    console.log(JSON.stringify({ t_ms: Math.round(performance.now() - t0), evt, ...extra }));

  const nodeIdOf = () => {
    // JSESSIONID dạng "000073-XXforward:19ciqlppd" → lấy tiền tố + hậu tố làm node id
    const m = document.cookie.match(/JSESSIONID=([^;]+)/);
    if (!m) return null;
    const v = decodeURIComponent(m[1]);
    return { raw: v, prefix: v.split('-')[0], suffix: v.split(':')[1] ?? null };
  };
  const tsCookie = () => (document.cookie.match(/TS[0-9a-f]+=([^;]+)/) || [])[1] || null;

  // (1) Đếm số lần captcha.png bị tải — R1
  let captchaLoads = 0;
  const po = new PerformanceObserver((list) => {
    for (const e of list.getEntries()) {
      if (e.name.includes('/tcnnt/captcha.png')) {
        captchaLoads++;
        log('CAPTCHA_IMG_LOADED', { count: captchaLoads, url: e.name, node: nodeIdOf() });
        if (captchaLoads > 1) console.warn('⚠️ captcha.png tải >1 lần → R1 sẽ gây lỗi!');
      }
    }
  });
  po.observe({ entryTypes: ['resource'] });

  // (2) Mốc người bấm vào ô nhập captcha & lúc submit — so node/cookie
  window.addEventListener('DOMContentLoaded', () => {
    log('PAGE_READY', { node: nodeIdOf(), ts: tsCookie() });
    const cap = document.querySelector('#captcha');
    cap?.addEventListener('focus', () => log('CAPTCHA_FOCUS', { node: nodeIdOf(), ts: tsCookie(), captchaLoads }));
    const form = document.forms['myform'];
    form?.addEventListener('submit', () =>
      log('FORM_SUBMIT', { node: nodeIdOf(), ts: tsCookie(), captchaLoads, typed: cap?.value }));
  });
})();
```

**Cần chứng minh (ghi lại log làm bằng chứng):**
- [ ] `CAPTCHA_IMG_LOADED count` khi trang load bình thường là **1 hay >1**? (nếu >1 → R1 là thủ phạm chính, phải chặn tải lại)
- [ ] `node.prefix/suffix` ở `PAGE_READY`, `CAPTCHA_FOCUS`, `FORM_SUBMIT` có **giống nhau** không? (khác ⇒ R2)
- [ ] Cookie `TS...` có đổi giữa các mốc không? (đổi ⇒ WAF re-route ⇒ R2)
- [ ] Δt từ lúc ảnh load đến lúc submit — có mốc timeout nào server tự đổi mã không?

### 1.2. Xác minh cơ chế bằng HTTP thuần (curl/Node, một cookie jar)

Kịch bản kiểm chứng "đường đi đúng" — làm thủ công trước khi code pipeline:
- [ ] `GET mstdn.jsp` (lưu jar) → `GET captcha.png` **1 lần** (cùng jar, lưu ảnh) → người đọc ảnh → `POST` (cùng jar) → **phải thành công**.
- [ ] Kịch bản phá (chứng minh R1): `GET captcha.png` **2 lần**, người đọc ảnh #1, POST → **phải thất bại** → xác nhận R1.
- [ ] Kịch bản phá (chứng minh R2/R3): GET captcha bằng jar A, POST bỏ cookie `TS`/dùng jar B → **thất bại** → xác nhận R2/R3.

> Nếu subagent cần: giao đúng nhiệm vụ "chạy 3 kịch bản curl trên trang thật, thu log, xác nhận R1/R2/R3", **không** cho phép tạo mock/fake.

### 1.3. Cài đặt Tầng 1→5 + tầng giải captcha (Human) + SessionGuard

- [ ] `HttpClient` chung, mọi request tự đính kèm cookie jar + proxy của `SessionContext` (không nơi nào set cookie thủ công).
- [ ] **Tầng 1–2**: GET `mstdn.jsp`, nhận HTML + trích cookie `JSESSIONID`/`TS`/`SCOUTER` vào jar, đọc `nodeId` từ `JSESSIONID`.
- [ ] **Tầng 3**: GET `captcha.png?uid=` **cùng jar, đúng 1 lần**, tăng `captchaFetchCount`; nếu bị gọi lần 2 → ném lỗi (bảo vệ R1 ở tầng code).
- [ ] **Tầng giải captcha**: `HumanInLoopSolver` — hiển thị ảnh (lưu file/hiện CLI/UI) → nhận text người gõ.
- [ ] `SessionGuard.validate()`: chặn submit nếu `captchaFetchCount != 1`, `nodeId` đổi, cookie `TS`/`JSESSIONID` đổi, hoặc quá hạn Δt.
- [ ] **Tầng 4–5**: POST `mst + captcha + cm=cm` cùng jar; `ResultParser.classify(html)` → `SUCCESS | CAPTCHA_WRONG | NOT_FOUND`.
- [ ] Khi `CAPTCHA_WRONG`: **hủy session**, tạo phiên mới (không retry cùng ảnh).

### 1.4. Nghiệm thu Phase 1 (Definition of Done)

- [ ] Có **log/bằng chứng** giải thích rõ R1/R2/R3 trên trang thật (mục 1.1–1.2).
- [ ] Chạy 30 lượt với người nhập thật: tỷ lệ POST đúng ≥ 99% (sai còn lại chỉ do đọc nhầm ký tự).
- [ ] Chứng minh được: lặp lại lỗi cũ **chỉ** xảy ra khi cố tình vi phạm bất biến (tải captcha 2 lần / đổi node / mất cookie).
- [ ] Tài liệu hoá "hợp đồng bất biến" của session để Phase 2/3 kế thừa.

> 🚧 **GATE:** chưa đạt hết mục 1.4 thì **không** bắt đầu Phase 2.

---

## PHASE 2 — Tự động giải captcha qua dịch vụ bên thứ 3 (sau khi Phase 1 xong)

Chỉ thay `HumanInLoopSolver` bằng `ThirdPartySolver` — **không đụng** Tầng 1/2/4/5 nhờ Strategy pattern.

- [ ] `ThirdPartySolver implements CaptchaSolver`: gửi ảnh (bytes từ **đúng 1 lần** tải ở Tầng 2) tới dịch vụ (2captcha / anti-captcha / dịch vụ chuyên trang thuế), nhận text.
- [ ] Giữ nguyên bất biến R1/R2/R3: ảnh gửi cho dịch vụ là **cùng bytes** đã lưu, tuyệt đối không GET lại `captcha.png`.
- [ ] Timeout & chi phí: dịch vụ trả chậm → phải kiểm tra `SessionGuard` Δt trước khi POST; quá hạn thì hủy phiên, làm captcha mới.
- [ ] Fallback: dịch vụ fail/timeout → hủy session, thử phiên mới (giới hạn số lần).
- [ ] Đo: tỷ lệ giải đúng, độ trễ, chi phí/1000 lượt.
- [ ] Lưu ý pháp lý/ToS: xác nhận việc dùng dịch vụ giải captcha phù hợp mục đích truy cập dữ liệu công khai hợp pháp.

---

## PHASE 3 — OCR tự chủ (sau khi Phase 2 xong)

- [ ] `OcrSolver implements CaptchaSolver` — thử **ddddocr** (mạnh với captcha nhiễu kiểu này) trước, **Tesseract** sau.
- [ ] Tiền xử lý ảnh: khử lưới/đường nhiễu, nhị phân hóa, giãn/co nét (ảnh captcha ở đây có lưới ngang-dọc phức tạp).
- [ ] Benchmark trên tập ảnh **thu thập hợp lệ ở Phase 1** (kèm nhãn do người gõ) → đo accuracy theo từng bước tiền xử lý.
- [ ] Chiến lược lai: OCR trước, nếu độ tự tin thấp hoặc `CAPTCHA_WRONG` → fallback sang Phase 2 (dịch vụ) hoặc người.
- [ ] Ngưỡng chấp nhận: chỉ thay thế Phase 2 khi accuracy OCR đủ cao để rẻ hơn/nhanh hơn dịch vụ.

---

## Thứ tự & phụ thuộc

```mermaid
graph LR
    P1A["1.1 Instrumentation<br/>+ log bằng chứng"] --> P1B["1.2 Kiểm chứng curl<br/>R1/R2/R3"]
    P1B --> P1C["1.3 Tầng 1-2 + SessionGuard<br/>+ HumanSolver"]
    P1C --> P1D["1.4 Nghiệm thu ≥99%<br/>(GATE)"]
    P1D --> P2["Phase 2<br/>ThirdPartySolver"]
    P2 --> P3["Phase 3<br/>OcrSolver"]
    style P1D fill:#fbeaea,stroke:#c0392b,color:#000
```

## Nguyên tắc kỹ thuật xuyên suốt (clean như Crawlee)

- Đổi phase = đổi **1 dòng config** chọn `CaptchaSolver`, không sửa pipeline (Strategy).
- Mọi HTTP đi qua **một** `HttpClient` gắn sẵn cookie jar → không thể quên cookie (DRY, diệt R2/R3 tận gốc).
- `SessionGuard` là **một** nơi duy nhất chứa mọi bất biến → không rải if khắp nơi.
- Captcha sai ⇒ **hủy phiên**, không retry cùng ảnh (diệt R1). Trên Crawlee = ném `SessionError`.
- Rate limit + delay ngẫu nhiên + số luồng thấp: tôn trọng server chính phủ (xem mục 0 của ARCHITECTURE.md).
