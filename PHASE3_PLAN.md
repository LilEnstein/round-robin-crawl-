# PHASE 3 (đưa lên trước) — AI đọc captcha + Playwright tự động điền

> **Mục đích tài liệu:** kế hoạch chi tiết để làm **Phase 3 trước Phase 2**. Ở phiên bản này, Phase 3 = **một model AI tự đọc mã captcha** rồi **Playwright tự động điền & nộp form** trên trang thật `https://tracuunnt.gdt.gov.vn/tcnnt/mstdn.jsp`.
>
> **Đối tượng:** người mới (chưa cần biết trước về web scraping) nhưng vẫn muốn hiểu đúng kỹ thuật. Có code mẫu chạy được, sơ đồ Mermaid, và phần tổng hợp kiến thức ở cuối.
>
> **Đọc kèm:** [PLAN.md](./PLAN.md) (tổng quan 3 phase) · [ARCHITECTURE.md](./ARCHITECTURE.md) (cơ chế & 3 nguyên nhân gốc) · [PHASE1_RUNBOOK.md](./PHASE1_RUNBOOK.md) (nền tảng đã chứng minh) · [BAO-CAO-NGUOI-MOI.md](./BAO-CAO-NGUOI-MOI.md) (giải thích cho người mới).

---

## 0. TL;DR — điều gì thay đổi so với kế hoạch cũ

| | Trước (PLAN.md gốc) | Bây giờ (kế hoạch này) |
|---|---|---|
| **Thứ tự** | Phase 1 → Phase 2 (dịch vụ) → Phase 3 (OCR) | Phase 1 → **Phase 3 (AI + Playwright)** → Phase 2 (dịch vụ, tùy chọn) |
| **Phase 3 là gì** | OCR tự chủ (ddddocr/Tesseract) qua HTTP `got` | **Model AI đọc captcha** (2 lựa chọn) + **Playwright điều khiển trình duyệt thật để tự điền** |
| **Tầng giải captcha** | `OcrSolver` | **`DdddocrSolver` (OCR chuyên dụng) là MẶC ĐỊNH**; interface `CaptchaSolver` mở sẵn để cắm fallback `AiVisionSolver` (LLM trả phí) và `CustomModelSolver` (model **tự huấn luyện**, tương lai) — vẫn là **Strategy**, cắm nóng |
| **Tầng vận chuyển (driver)** | chỉ `got` (HTTP thuần) | thêm lựa chọn **Playwright** (trình duyệt thật) |

> ⚠️ **Điều KHÔNG thay đổi (rất quan trọng):** ba nguyên nhân gốc **R1 / R2 / R3 vẫn còn nguyên**. Dùng AI hay Playwright **không** tự khắc phục chúng — model AI chỉ giúp *đọc* mã, Playwright chỉ giúp *điền*; cả hai đều nằm **bên trên** cùng một "hợp đồng bất biến" I1–I4 mà Phase 1 đã chứng minh. Toàn bộ khó khăn thật nằm ở **session/node**, không nằm ở việc nhìn mã.

**Điều kiện tiên quyết:** vẫn phải hoàn thành **Phase 1** (hiểu & giữ vững I1–I4). Phase 3 kế thừa nguyên bộ bất biến đó; chỉ thay "người gõ mã" bằng "AI đọc mã".

**Lộ trình triển khai — chia làm 2 giai đoạn nhỏ** (chi tiết ở §5):
- **Giai đoạn 1 — Đổi solver, CHƯA cần Playwright:** dùng `ddddocr` ngay trong pipeline `got` của Phase 1 (đổi **1 dòng**). Đây là bước rẻ/nhanh/an toàn nhất và đã đủ để "tự động". §5.1 giải thích **vì sao tự điền được mà không cần trình duyệt**.
- **Giai đoạn 2 — Pipeline Playwright:** dựng driver trình duyệt thật (theo đúng yêu cầu). §5.2.

> Interface `CaptchaSolver` **giữ nguyên qua cả 2 giai đoạn**: hôm nay cắm `ddddocr`; khi cần thì bật `AiVisionSolver` (LLM trả phí) làm fallback; sau này cắm **model tự huấn luyện** — **không sửa pipeline** (nguyên tắc Open/Closed).

---

## 1. Nhắc lại nhanh: vì sao "nhập đúng vẫn sai" (và vì sao AI/Playwright không cứu được)

Ba nguyên nhân đã đo trên trang thật (chi tiết ở [ARCHITECTURE.md §2](./ARCHITECTURE.md)):

- **R1 — captcha đổi mỗi lần tải ảnh.** Mỗi `GET captcha.png` sinh mã mới, ghi đè mã cũ trong session. ⇒ **Không bao giờ được tải lại ảnh.**
- **R2 — F5 chia request NGẪU NHIÊN (~4 node), không dính session, không chia sẻ.** Mã lưu ở node đã phát ảnh (node X). POST rơi node khác ⇒ node đó không có mã ⇒ sai dù mã đúng.
- **R3 — cookie jar không nhất quán** giữa GET ảnh và POST ⇒ mất session giữ mã.

```mermaid
flowchart TD
    Q["Đổi 'người gõ' thành 'AI đọc'<br/>và dùng Playwright — có hết lỗi không?"] --> A{"Lỗi nằm ở đâu?"}
    A -->|"Ở việc ĐỌC mã"| N1["Nếu vậy AI/OCR sẽ cứu được"]
    A -->|"Ở SESSION/NODE (R1/R2/R3)"| N2["AI đọc đúng 100% vẫn SAI<br/>nếu POST rơi nhầm node"]
    N2 --> C["⇒ Phase 3 phải GIỮ NGUYÊN<br/>bất biến I1–I4 của Phase 1"]
    style N2 fill:#fbeaea,stroke:#c0392b,color:#000
    style C fill:#fdf2e0,stroke:#e67e22,color:#000
```

**Kết luận nền tảng:** dù model AI đọc mã chính xác tuyệt đối, nếu POST rơi vào node không giữ mã thì vẫn `CAPTCHA_WRONG`. Do đó phần "ghim node X + POST lặp tới khi trúng" của Phase 1 **bắt buộc giữ lại** trong Phase 3.

**Hợp đồng bất biến kế thừa từ Phase 1** (bản đầy đủ + bảng trách nhiệm: [ARCHITECTURE.md §3.0](./ARCHITECTURE.md)):
- **I1:** GET captcha và POST cùng thuộc **node X đã phát ảnh** (ghim `JSESSIONID` của X).
- **I2:** GET `captcha.png` **đúng 1 lần**; solver (AI) **không** được tải lại ảnh.
- **I3:** vì F5 không dính, **POST lặp với `JSESSIONID` cố định = X** tới khi trúng lại X (nhận biết: response **không** cấp `JSESSIONID` mới).
- **I4:** luôn gửi `Referer: mstdn.jsp` + cùng `User-Agent`; giữ cookie `TS`; throttle để tránh 429 của F5 WAF.
- **I5:** **một phiên = một proxy dính** (env `PROXY_URL`, dùng chung mọi phase/driver). Đổi lối ra mạng giữa chừng ⇒ mất session/node đang ghim. Áp dụng **kể cả khi tắt proxy** (lối ra = IP máy bạn, vẫn phải dính suốt phiên); mọi lượt chạy đều **in trạng thái proxy** để nghiệm thu.

---

## 2. Mục tiêu & Definition of Done (Phase 3)

**Mục tiêu:** thay tầng giải captcha thủ công bằng **AI**, và (theo yêu cầu) demo **Playwright tự động điền** — sao cho toàn bộ lượt tra cứu chạy **không cần người**, mà vẫn tôn trọng I1–I4.

**Nghiệm thu (DoD) — coi là xong khi đủ:**
- [ ] **(Giai đoạn 1)** `DdddocrSolver` (OCR chuyên dụng, mặc định) hiện thực `CaptchaSolver`, **chỉ nhận `Buffer` ảnh**, **không tự GET lại captcha** (giữ I2); chạy được ngay trên pipeline `got` Phase 1.
- [ ] Đổi solver = **đổi 1 dòng config**, không sửa các tầng còn lại (Strategy còn nguyên); interface mở sẵn cho `AiVisionSolver` (fallback) & `CustomModelSolver` (tương lai).
- [ ] **(Giai đoạn 2)** Bản Playwright chạy được: mở trang → lấy đúng bytes ảnh (không dính R1) → AI đọc **1 lần** → nộp theo cơ chế ghim node (I1–I3) → phân loại `SUCCESS | CAPTCHA_WRONG | NOT_FOUND | RATE_LIMITED`.
- [ ] Đo **accuracy** của từng solver trên tập ảnh có nhãn **thu ở Phase 1** (mục 6.4).
- [ ] Có **retry budget** + xử lý `429`/rate-limit + hủy phiên khi `CAPTCHA_WRONG` (không retry cùng ảnh).
- [ ] Ghi rõ chi phí/độ trễ/độ chính xác của mỗi solver để quyết định có cần Phase 2 (dịch vụ) hay không.

---

## 3. Kiến trúc: AI-solver & Playwright cắm vào đâu

Phase 3 tách bạch **2 trục nâng cấp độc lập** — hiểu điểm này là hiểu toàn bộ thiết kế:

1. **Trục SOLVER (ai đọc mã):** `HumanInLoopSolver` → `DdddocrSolver` / `AiVisionSolver`. Đây là **Strategy pattern**: đổi 1 dòng, chạy được ngay trên pipeline `got` của Phase 1.
2. **Trục DRIVER (ai đi lấy trang & nộp form):** `got` (HTTP thuần) → **Playwright** (trình duyệt thật). Đây là yêu cầu "dùng Playwright để tự động điền".

Hai trục **vuông góc**: bạn có thể chỉ đổi solver (đơn giản nhất), hoặc đổi cả driver sang Playwright.

```mermaid
graph TB
    subgraph SOLVERS["Trục 1 — CaptchaSolver (Strategy, cắm nóng)"]
        O["DdddocrSolver<br/><i>OCR chuyên dụng — MẶC ĐỊNH (Giai đoạn 1)</i>"]
        V["AiVisionSolver<br/><i>Vision LLM (Claude) — fallback trả phí</i>"]
        CM["CustomModelSolver<br/><i>model tự huấn luyện (tương lai)</i>"]
        H["HumanInLoopSolver<br/><i>người gõ (Phase 1, tuyến cuối)</i>"]
        TP["ThirdPartySolver<br/><i>2captcha/anti-captcha (Phase 2)</i>"]
    end

    subgraph CORE["Bất biến chung (I1–I4) — GIỮ NGUYÊN từ Phase 1"]
        G["SessionGuard: ghim node X · tải ảnh 1 lần · giữ cookie · throttle"]
    end

    subgraph DRIVERS["Trục 2 — Driver (đi lấy trang + nộp form)"]
        GOT["got (HTTP thuần) — Phase 1"]
        PW["Playwright (trình duyệt thật) — Phase 3 ⭐"]
    end

    SOLVERS -.->|"solve(imageBytes)"| CORE
    CORE --> DRIVERS
    style O fill:#eafbea,stroke:#27ae60,color:#000
    style V fill:#eafbea,stroke:#27ae60,color:#000
    style CM fill:#eef7ff,stroke:#2980b9,color:#000
    style PW fill:#fdf2e0,stroke:#e67e22,color:#000
    style G fill:#fbeaea,stroke:#c0392b,color:#000
```

**Thứ tự phase mới (Phase 3 chia 2 giai đoạn nhỏ):**

```mermaid
graph LR
    P1["Phase 1 ✅<br/>Người gõ + ghim node<br/>(GATE ≥99%, đã xong)"] --> G1["Phase 3 · Giai đoạn 1<br/>Đổi solver = ddddocr<br/>(pipeline got, KHÔNG Playwright)"]
    G1 --> G2["Phase 3 · Giai đoạn 2<br/>Pipeline Playwright<br/>(trình duyệt thật)"]
    G2 --> P2["Phase 2 (tùy chọn sau)<br/>Dịch vụ trả phí, chỉ khi AI chưa đủ"]
    style G1 fill:#eafbea,stroke:#27ae60,color:#000
    style G2 fill:#fdf2e0,stroke:#e67e22,color:#000
```

---

## 4. Phương pháp — 2 mảnh ghép

### 4A. "Model AI đọc captcha" — hai loại, đều là AI

Cả hai lựa chọn dưới đây đều là **model AI**, chỉ khác bản chất:

| | **OCR chuyên dụng — `ddddocr`** | **Vision LLM — Claude (`AiVisionSolver`)** |
|---|---|---|
| Bản chất | CNN + CTC, **huấn luyện riêng cho captcha** (chạy qua ONNX) | Mô hình ngôn ngữ-thị giác đa năng |
| Độ chính xác trên captcha nhiễu (lưới, méo) | **Cao** — được luyện đúng loại nhiễu này | Khá trên captcha *sạch*, **giảm mạnh** khi ký tự chồng/méo/nhiều đường nhiễu (VLM luyện cho ảnh/tài liệu tự nhiên, không phải nhiễu đối kháng, và hay "đoán" thành token giống từ điển) |

> ⚠️ **Không có con số accuracy cố định đáng tin.** Độ chính xác phụ thuộc hoàn toàn vào *thiết kế captcha cụ thể của trang thuế* — **phải tự đo** trên tập ảnh có nhãn (§6.4), đừng trích một con số % nào làm sự thật.
| Chi phí / lượt | ~**$0** (chạy local) | ~$0.001–$0.01 (token ảnh + output) |
| Độ trễ | ~10–50 ms (local) | ~1–5 giây (gọi API) |
| Chạy offline? | **Có** | Không (gọi API đám mây) |
| Rào cản kỹ thuật | Là **thư viện Python** → cần **cầu nối** cho Node/TS | Gọi **HTTP native từ Node** — không cần Python |

> **Khuyến nghị (đây là lý do Giai đoạn 1 chọn `ddddocr`):** với captcha **chữ méo đơn giản** của cổng thuế, **`ddddocr` là solver mặc định** — rẻ nhất, nhanh nhất, chạy offline, không gửi dữ liệu ra ngoài. `AiVisionSolver` (Claude) là **fallback trả phí** cho phần đuôi khó; về sau có thể thêm **model tự huấn luyện** (xem cuối §4A). Cả ba **dùng chung một interface `CaptchaSolver`** nên thêm/đổi cái nào cũng **không đụng pipeline**.

#### Loại 1 — `DdddocrSolver` qua microservice Python (khuyến nghị)

`ddddocr` là thư viện Python (dùng `onnxruntime` + `Pillow`). Cách sạch nhất để dùng từ Node/TS là chạy nó như một **microservice nhỏ** (nạp model **1 lần** lúc khởi động, mỗi lần giải chỉ ~10–50 ms). Đây là mẫu **Sidecar / microservice**.

`ocr-service/server.py` — khoảng 12 dòng:

```python
# Chạy: uvicorn server:app --port 8000   (nạp model 1 lần, KHÔNG new mỗi request)
import base64
import ddddocr
from fastapi import FastAPI, Body

app = FastAPI()
ocr = ddddocr.DdddOcr(show_ad=False)  # ⬅ nạp model 1 lần, giữ nóng

@app.post("/ocr")
def solve(image_b64: str = Body(..., embed=True)):
    img = base64.b64decode(image_b64)
    return {"text": ocr.classification(img)}   # ddddocr trả chuỗi ký tự
```

> 💡 **Không cần viết server:** `ddddocr` có sẵn API server — `python -m ddddocr api --host 127.0.0.1 --port 8000` cũng cho endpoint `/ocr`.

Solver phía Node/TS (đặt cạnh `pipeline.ts` của Phase 1):

```ts
// Chuẩn hóa: chỉ giữ A-Z0-9, in HOA (vì so khớp captcha là so chuỗi CHÍNH XÁC)
const normalize = (s: string): string => s.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');

export class DdddocrSolver implements CaptchaSolver {
  readonly name = 'ddddocr';
  constructor(private readonly endpoint = process.env.OCR_URL ?? 'http://127.0.0.1:8000/ocr') {}

  async solve(image: Buffer): Promise<string> {
    const res = await fetch(this.endpoint, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ image_b64: image.toString('base64') }),
    });
    if (!res.ok) throw new Error(`OCR service lỗi ${res.status}`);
    const { text } = (await res.json()) as { text: string };
    return normalize(text);
  }
}
```

> **Lựa chọn không cần Python:** có bản cộng đồng `ddddocr-node` (npm) chạy chính model ONNX đó qua `onnxruntime-node` — cài `npm i ddddocr-node` rồi `new DdddOcr().classification(buf)`. Ưu điểm: 1 tiến trình, không cần Python. Nhược: **không chính thức**, ghim `onnxruntime-node` bản cũ (có thể xung đột native trên Windows/ARM). Nên thẩm định trước khi dùng thật.

#### Loại 2 — `AiVisionSolver` với Claude (gọi HTTP native từ Node)

Cài SDK chính thức: `npm i @anthropic-ai/sdk`. SDK tự đọc khóa từ biến môi trường `ANTHROPIC_API_KEY`. Ảnh gửi dạng **base64** trong khối `image`. Đây là phần "model AI đọc" đúng nghĩa mà yêu cầu nêu.

```ts
import Anthropic from '@anthropic-ai/sdk';

// Options object → tiêm `client` giả khi test; mặc định tạo Anthropic thật.
export interface AiVisionOptions { client?: Anthropic; model?: string; len?: number; }

export class AiVisionSolver implements CaptchaSolver {
  readonly name = 'claude-vision';
  private readonly client: Anthropic;
  private readonly model: string;
  private readonly len: number;

  constructor(opts: AiVisionOptions = {}) {
    this.client = opts.client ?? new Anthropic();  // đọc ANTHROPIC_API_KEY từ môi trường
    this.model = opts.model ?? 'claude-opus-4-8';  // 'claude-haiku-4-5' cho quy mô lớn (rẻ hơn)
    this.len = opts.len ?? 5;
  }

  async solve(image: Buffer): Promise<string> {
    const res = await this.client.messages.create({
      model: this.model,
      max_tokens: 16,                              // captcha rất ngắn → cap nhỏ cho rẻ/nhanh
      messages: [{
        role: 'user',
        content: [
          {
            type: 'image',
            source: { type: 'base64', media_type: 'image/png', data: image.toString('base64') },
          },
          {
            // HỢP ĐỒNG OUTPUT NGHIÊM NGẶT — vì captcha so chuỗi chính xác
            type: 'text',
            text:
              `Đọc mã captcha trong ảnh. Chỉ trả về ĐÚNG ${this.len} ký tự, ` +
              `IN HOA, chỉ gồm A-Z và 0-9. Không giải thích, không dấu ngoặc, ` +
              `không dấu cách, không xuống dòng, không thêm tiền tố.`,
          },
        ],
      }],
    });
    const text = res.content.find((b): b is Anthropic.TextBlock => b.type === 'text')?.text ?? '';
    return normalize(text);                        // vệ sinh lần cuối dù đã ràng buộc prompt
  }
}
```

> 💡 Code thật (`phase3/solvers/ai-vision.ts`) còn *lazy import* `@anthropic-ai/sdk` (chỉ nạp khi solve) để test không cần cài SDK — interface & hành vi không đổi.

**ID model & giá (tham khảo, cần xác nhận lại giá hiện hành trước khi chạy quy mô):**

| Model | ID | Giá vào / ra ($/1 triệu token) | Khi nào dùng cho đọc captcha |
|---|---|---|---|
| Claude Opus 4.8 | `claude-opus-4-8` | $5 / $25 | Mặc định, chính xác nhất |
| Claude Sonnet 5 | `claude-sonnet-5` | $3 / $15 (giới thiệu $2 / $10) | Cân bằng |
| Claude Haiku 4.5 | `claude-haiku-4-5` | $1 / $5 | **Rẻ nhất — hợp tra cứu số lượng lớn** |

> Mỗi lần đọc captcha tốn rất ít token (1 ảnh nhỏ + ~5 ký tự trả về), nên chênh lệch giá tuyệt đối/lượt là nhỏ; nhưng ở quy mô lớn, `claude-haiku-4-5` tiết kiệm rõ. Bạn tự chọn model tùy ngân sách.

#### Xử lý "độ tự tin" — dùng chính website làm "trọng tài" (oracle)

Model AI **không** cho ra độ tự tin đáng tin (logprobs/số tự báo đều không hiệu chỉnh cho việc này). Cách thực tế:

```mermaid
flowchart TD
    A["Lấy ảnh captcha 1 lần (Buffer)"] --> B["Solver AI đọc → chuỗi text"]
    B --> C["Nộp form (POST) — dùng website làm trọng tài"]
    C --> D{"Kết quả?"}
    D -->|"SUCCESS / NOT_FOUND"| E["✅ Mã ĐÚNG (đã qua kiểm tra server)"]
    D -->|"CAPTCHA_WRONG (đã trúng node X)"| F["AI đọc nhầm → HỦY phiên,<br/>làm captcha MỚI (không retry cùng ảnh)"]
    F --> G{"Còn lượt trong retry budget?"}
    G -->|Còn| A
    G -->|Hết| H["Báo thất bại / fallback sang solver khác / người"]
    style E fill:#eafbea,stroke:#27ae60,color:#000
    style F fill:#fbeaea,stroke:#c0392b,color:#000
```

- **Trọng tài duy nhất đáng tin = kết quả submit.** `SUCCESS`/`NOT_FOUND` ⇒ mã đúng. `CAPTCHA_WRONG` *tại node X* ⇒ AI đọc nhầm.
- **Không retry trên cùng ảnh** (R1): mỗi lần fail phải lấy **captcha mới** (phiên mới).
- **Retry budget** (vd 3–5 lượt) chặn vòng lặp vô hạn.
- **Tự nhất quán (tùy chọn):** cho AI đọc 2–3 lần / hoặc ddddocr + Claude cùng đọc → lấy đa số trước khi tốn 1 lượt submit. Đổi thêm chi phí lấy độ chính xác.

#### Interface là "điểm cắm": ddddocr hôm nay, LLM trả phí & model tự build mai sau

Toàn bộ sức mạnh nằm ở **một interface duy nhất** (giữ nguyên từ Phase 1):

```ts
export interface CaptchaSolver { readonly name: string; solve(image: Buffer): Promise<string>; }
```

Mọi solver — hiện tại và tương lai — chỉ cần thỏa hợp đồng "nhận `Buffer` ảnh, trả chuỗi". Nhờ đó **Open/Closed**: thêm solver mới = thêm **class mới**, **không sửa** pipeline.

- **Hôm nay (Giai đoạn 1):** `DdddocrSolver` — mặc định (miễn phí, offline).
- **Fallback (bật khi cần):** `AiVisionSolver` (Claude, trả phí) cho ảnh khó.
- **Tương lai:** `CustomModelSolver` — model **tự huấn luyện** riêng cho captcha trang thuế (fine-tune bằng `dddd_trainer`, hoặc tự train CNN, rồi xuất **ONNX**). Chỉ cần bọc đúng interface — khung để sẵn:

```ts
// KHUNG cho tương lai — chưa cần làm ở Giai đoạn 1/2, nhưng interface đã mở sẵn.
export class CustomModelSolver implements CaptchaSolver {
  readonly name = 'custom-onnx';
  // Nạp model ONNX tự train (onnxruntime-node) 1 LẦN ở constructor để giữ nóng...
  async solve(image: Buffer): Promise<string> {
    // tiền xử lý (khử lưới/nhị phân hóa) → chạy model → CTC greedy decode → normalize()
    throw new Error('TODO: gắn model tự huấn luyện khi có');
  }
}
```

Gộp thứ tự ưu tiên thành `HybridSolver` (bản thân nó **cũng là** một `CaptchaSolver`), thử lần lượt tới khi ra chuỗi hợp lệ về **định dạng**:

```ts
export class HybridSolver implements CaptchaSolver {
  readonly name = 'hybrid';
  constructor(private readonly chain: CaptchaSolver[]) {}   // vd [new DdddocrSolver(), new AiVisionSolver()]
  async solve(image: Buffer): Promise<string> {
    let last = '';
    for (const s of this.chain) {
      try { last = await s.solve(image); if (last) return last; } catch { /* rơi sang solver kế */ }
    }
    return last;
  }
}
```

> ⚠️ **Ranh giới quan trọng:** `HybridSolver` chỉ chọn *ai đọc* và chỉ bắt được lỗi **"đọc ra rỗng/sai định dạng"**. Trường hợp **"đọc nhầm nhưng đúng định dạng"** thì `HybridSolver` không biết — chỉ **trọng tài submit** (mục trên) mới phát hiện. Muốn *tự động leo thang solver khi submit thất bại*, để pipeline đổi solver ở vòng retry tiếp theo (một nâng cấp tùy chọn của Giai đoạn 1) — đừng nhồi việc submit vào trong `solve()`.

#### Chốt người đối chiếu khi độ dài ≠ N (`ReviewSolver`) — ĐÃ TRIỂN KHAI

Chạy thật cho thấy ddddocr đọc `myrrh` → `myrh` (**rớt ký tự lặp**). Độ dài `4 ≠ 5` là **tín hiệu nghi ngờ rẻ tiền**: thay vì đốt một lượt submit rồi mới biết sai, ta **chốt người xem trước khi gửi**.

```mermaid
flowchart TD
    A["OCR đọc xong → guess"] --> B{"len(guess) == 5 ?"}
    B -- "Đúng" --> C["✅ TỰ ĐỘNG submit (không hỏi)"]
    B -- "Khác" --> D["Hiện đối chiếu:<br/>trái = ẢNH captcha · phải = KẾT QUẢ sẽ gửi"]
    D --> E{"Người quyết"}
    E -- "Thêm ký tự thiếu → Enter" --> F["Gửi chuỗi đã sửa"]
    E -- "Enter luôn (đồng ý)" --> G["Gửi nguyên guess"]
    F --> H["normalize() → pipeline submit"]
    G --> H
    style C fill:#eafbea,stroke:#27ae60,color:#000
    style D fill:#fdf2e0,stroke:#e67e22,color:#000
```

```ts
export interface Reviewer {                       // trừu tượng hoá "người xem"
  review(image: Buffer, guess: string, expectedLen: number): Promise<string>;
}

/** DECORATOR: bọc solver nền, BẢN THÂN cũng là CaptchaSolver ⇒ pipeline KHÔNG đổi. */
export class ReviewSolver implements CaptchaSolver {
  readonly name: string;
  constructor(
    private readonly base: CaptchaSolver,
    private readonly reviewer: Reviewer,
    private readonly expectedLen = 5,
  ) { this.name = `review(${base.name})`; }

  async solve(image: Buffer): Promise<string> {
    const guess = await this.base.solve(image);
    if (guess.length === this.expectedLen) return guess;      // đủ độ dài → tự động
    return normalize(await this.reviewer.review(image, guess, this.expectedLen));
  }
}
```

- **Chế độ (`REVIEW`):** *(không set)*/`always` = **LUÔN hỏi trước khi POST — MẶC ĐỊNH** · `mismatch` = chỉ hỏi khi lệch độ dài · `off` = tự động hoàn toàn. `CAPTCHA_LEN` đổi độ dài kỳ vọng.
- **Giao diện (`REVIEW_UI`):** `browser` *(mặc định — trang có **3 nút bấm**: ĐỒNG Ý / SỬA / BỎ QUA)* · `cli` *(dự phòng, hỏi ở terminal)*.
- **Giai đoạn 1** dùng `CliReviewer`: sinh trang HTML đối chiếu (ảnh nhúng base64) mở bằng trình xem của OS + dòng nhập **điền sẵn guess** ở terminal. **Giai đoạn 2** chỉ cần thay `Reviewer` bằng overlay ngay trong trình duyệt — **không đụng** solver hay pipeline.
- ⚠️ **Giới hạn có chủ đích:** guess **đủ 5 nhưng sai ký tự** vẫn tự gửi (không hỏi) — ca đó thuộc về **trọng tài submit** + retry budget, đúng phân vai.
- 🐛 **Bẫy đã gặp khi test thật:** `readline.write()` (điền sẵn guess) chỉ đúng khi stdin là **TTY**; khi bị pipe nó **nối** vào input (`"MYRH"+"MYRRH"`). Đã guard `input.isTTY` + quy ước **để trống = giữ nguyên guess**.

---

### 4B. Playwright tự động điền

Cài: `npm i playwright` rồi `npx playwright install chromium`.

**Ba việc Playwright làm:** (1) mở trang thật, (2) **lấy đúng bytes ảnh captcha mà không tải lại** (giữ R1), (3) điền & nộp form.

#### Lấy bytes captcha ĐÚNG cách (không dính R1)

Có **2 cách an toàn**, cả hai **không** phát request `captcha.png` lần thứ hai:

- **Cách ưu tiên — bắt body của response ảnh lúc trang tải lần đầu** (`page.on('response')` + `response.body()`): lấy **đúng bytes gốc** server gửi → chất lượng tốt nhất cho OCR.
- **Cách đơn giản — chụp phần tử ảnh** (`locator.screenshot()`): trả về `Buffer` các **pixel đang hiển thị** (đúng cái mắt người/OCR thấy), miễn nhiễm với captcha "dùng-một-lần".

> ⚠️ **Tuyệt đối không** `page.goto('.../captcha.png')` hay `img.getAttribute('src')` rồi fetch lại — làm vậy là **tải ảnh lần 2 = dính R1** (server sinh mã mới, mã bạn thấy hết hiệu lực).

```ts
import { chromium } from 'playwright';

const PAGE = 'https://tracuunnt.gdt.gov.vn/tcnnt/mstdn.jsp';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36';

// Bắt bytes ảnh + Set-Cookie (JSESSIONID node X, TS) ngay khi trang tải — 1 lần duy nhất.
const browser = await chromium.launch({ headless: true });
const context = await browser.newContext({
  userAgent: UA,
  extraHTTPHeaders: { referer: PAGE, 'accept-language': 'vi-VN,vi;q=0.9' },   // I4
});
const page = await context.newPage();

let captchaBytes: Buffer | null = null;
let jsX: string | null = null;      // JSESSIONID của node đã phát ảnh
let ts: string | null = null;       // cookie F5 WAF

page.on('response', async (resp) => {
  // Response mạng: headersArray() là ASYNC; Set-Cookie có thể lặp nhiều dòng.
  const headers = await resp.headersArray();
  for (const h of headers) {
    if (h.name.toLowerCase() !== 'set-cookie') continue;
    const mJs = h.value.match(/^JSESSIONID=([^;]+)/); if (mJs) jsX = mJs[1];
    const mTs = h.value.match(/^TS0151a243=([^;]+)/); if (mTs) ts = mTs[1];
  }
  if (resp.url().includes('/tcnnt/captcha.png')) {
    try { captchaBytes = await resp.body(); } catch { /* response có thể chưa sẵn */ }
  }
});

await page.goto(PAGE, { waitUntil: 'networkidle' });   // ảnh captcha nạp trong lần goto này

// (Phương án B) nếu không bắt được body, chụp phần tử ảnh — pixel hiển thị:
if (!captchaBytes) {
  captchaBytes = await page.locator('img[src*="captcha.png"]').screenshot();
}
```

---

### 4C. Dung hòa với R2 — mấu chốt của Phase 3 Playwright

R2 vẫn còn. Có **hai cách** cho vòng nộp form; hiểu trade-off để chọn.

#### Cách A — "reload mỗi lần thử" (dễ hiểu, nhưng tốn lượt AI)

Mỗi lần thử: tải trang → captcha mới → AI đọc → điền → nộp. Vì F5 ngẫu nhiên, xác suất thành công **mỗi lần thử ≈ (1/N node) × P(AI đọc đúng)** — với N≈4, **trần là ~25%** ngay cả khi AI đọc đúng 100%. Kỳ vọng ~N+ lần thử ⇒ **~N+ lần gọi AI**.

```ts
async function lookupReloadEachTime(page, solver, mst, maxTries = 12): Promise<Result> {
  for (let i = 1; i <= maxTries; i++) {
    await page.goto(PAGE, { waitUntil: 'networkidle' });   // captcha MỚI mỗi vòng
    const answer = await solver.solve(captchaBytes!);       // ⬅ AI đọc LẠI mỗi vòng (tốn kém)
    await page.fill('input[name="mst"]', mst);
    await page.fill('#captcha', answer);
    await Promise.all([
      page.waitForNavigation({ waitUntil: 'domcontentloaded' }).catch(() => {}),
      page.click('input.subBtn'),                            // onclick = search() → form submit
    ]);
    const kind = classify(await page.content());
    if (kind !== 'CAPTCHA_WRONG') return { kind, tries: i };  // SUCCESS/NOT_FOUND
    // CAPTCHA_WRONG: có thể do đọc nhầm HOẶC trượt node — vòng sau tự có captcha mới
  }
  return { kind: 'UNKNOWN', tries: maxTries };
}
```

- ✅ Đơn giản, "giống người dùng thật" nhất.
- ❌ **Gọi AI mỗi vòng** → trung bình ~4 lần AI/lượt tra cứu → tốn tiền/chậm (đặc biệt với vision LLM). Không phân biệt được "đọc nhầm" và "trượt node".

#### Cách B — "AI đọc 1 LẦN + ghim node + POST lặp" (khuyến nghị, hiệu quả)

Đây là thuật toán đã chứng minh ở Phase 1, chuyển vào Playwright: Playwright làm **mắt** (mở trang, bắt ảnh + `JSESSIONID` node X), AI đọc **đúng 1 lần**, rồi **lặp POST** với `JSESSIONID` cố định tới khi trúng lại X. POST nhanh (máy tự làm) nên chỉ đọc AI một lần.

`context.request` (APIRequestContext) của Playwright dùng **chung cookie jar** với trình duyệt và POST được **không cần điều hướng trang** — rất hợp để lặp nhanh.

> ⚠️ **Bẫy R3 (đã kiểm chứng):** vì `context.request` **chung jar** với page, mỗi `Set-Cookie` từ server sẽ **ghi đè** `JSESSIONID` bạn đã ghim → đúng lỗi R3. Muốn ghim cứng phải **kiểm soát cookie thủ công**. Cách chắc nhất: dùng **APIRequestContext CÔ LẬP** (`request.newContext()`), tự gửi header `Cookie` cố định và tự đọc `Set-Cookie` qua `headersArray()` — y hệt cách `got` ở Phase 1 (không dùng cookie jar tự động).

```ts
import { request as pwRequest } from 'playwright';

async function lookupPinNode(solver, mst, maxTries = 20, delayMs = 500): Promise<Result> {
  if (!jsX) throw new Error('Chưa ghim được JSESSIONID node captcha');

  const answer = await solver.solve(captchaBytes!);           // ⬅ AI đọc ĐÚNG 1 LẦN (I2)
  const cookie = `JSESSIONID=${jsX}${ts ? `; TS0151a243=${ts}` : ''}`;

  // Context CÔ LẬP: không auto-quản cookie, ta tự set header Cookie mỗi lần (chống R3)
  const api = await pwRequest.newContext({
    extraHTTPHeaders: { 'user-agent': UA, referer: PAGE },
  });
  try {
    for (let i = 1; i <= maxTries; i++) {
      if (i > 1) await new Promise((r) => setTimeout(r, delayMs + Math.random() * delayMs)); // I4 throttle
      const resp = await api.post(PAGE, {
        headers: { cookie, 'content-type': 'application/x-www-form-urlencoded' },
        // DÙNG `form` (tự set x-www-form-urlencoded). ĐỪNG dùng `data` với object
        // → nó serialize thành JSON và form của trang thuế sẽ từ chối.
        form: { mst, fullname: '', address: '', cmt: '', captcha: answer, cm: 'cm' },
      });
      const body = await resp.text();
      if (resp.status() === 429 || /Too Many Requests/i.test(body)) {
        return { kind: 'RATE_LIMITED', tries: i };            // F5 chặn → DỪNG ngay
      }
      // APIResponse: headersArray() là ĐỒNG BỘ. Trượt node ⇔ có Set-Cookie JSESSIONID mới.
      const gotNewJs = resp.headersArray()
        .some((h) => h.name.toLowerCase() === 'set-cookie' && /^JSESSIONID=/.test(h.value));
      if (gotNewJs) continue;                                 // trượt node → thử lại (mã ở X còn nguyên)
      return { kind: classify(body), tries: i };              // TRÚNG node X
    }
    return { kind: 'UNKNOWN', tries: maxTries };
  } finally {
    await api.dispose();
  }
}
```

- ✅ **AI chỉ đọc 1 lần** → rẻ/nhanh; phân biệt rõ "trượt node" (có `Set-Cookie` mới) với "đọc nhầm" (`CAPTCHA_WRONG` *tại* node X).
- ✅ Tái dùng đúng thuật toán Phase 1 đã ≥99%.
- ⚠️ Phần "điền vào ô" không còn diễn ra *trong trình duyệt* (POST bằng request API). Nếu bạn muốn "điền tận mắt trong trình duyệt" cho phần trình diễn, dùng Cách A; nếu muốn **hiệu quả**, dùng Cách B.

> 🔁 **Phương án lai chắc chắn nhất:** Playwright bắt ảnh + `JSESSIONID` (có fingerprint trình duyệt thật) → AI đọc 1 lần → **giao chuỗi + `jsX` + `ts` cho vòng POST-retry bằng `got` của Phase 1** (đã chứng minh, đã có throttle/RATE_LIMITED/giải entity). Ít rủi ro nhất vì tái dùng code đã ≥99%.

---

## 5. Lộ trình triển khai (2 giai đoạn nhỏ) & tích hợp

> **Giai đoạn 1** (§5.1) đạt "tự động" mà **không cần** Playwright — chỉ đổi solver. **Giai đoạn 2** (§5.2) mới dựng trình duyệt thật. Cả hai dùng chung interface `CaptchaSolver` và hàm `classify()`.

### 5.1. Giai đoạn 1 — Đổi solver (CHƯA cần Playwright)

**Không cần Playwright** để có "AI đọc tự động": chỉ cần đổi solver trong `pipeline.ts` của Phase 1. Đây là bằng chứng sống của Strategy pattern — **đổi 1 dòng**:

```ts
// Phase 1:
new MstLookupPipeline(new HumanInLoopSolver()).lookup({ mst });

// Phase 3 — chỉ đổi solver, mọi thứ khác (ghim node, POST-retry, classify) giữ nguyên:
new MstLookupPipeline(new DdddocrSolver()).lookup({ mst });     // OCR chuyên dụng
// hoặc:
new MstLookupPipeline(new AiVisionSolver('claude-haiku-4-5')).lookup({ mst });  // vision LLM
```

> Vì `MstLookupPipeline` của Phase 1 đã tự **ghim node + POST-retry + throttle + phân loại**, chỉ cần `solver.solve(image)` trả chuỗi là xong. Đây là cách rẻ và an toàn nhất để đạt "AI đọc captcha tự động".

#### Vì sao "tự động điền" được mà CHƯA cần Playwright? (giải thích cho người mới)

Câu hỏi rất tự nhiên: "điền form" nghe như phải có trình duyệt để *gõ vào ô*. Nhưng với máy tính thì không.

**Điều gì thực sự xảy ra khi bạn điền & bấm nút trên trình duyệt?** Trình duyệt chỉ gom các giá trị bạn gõ thành **một request HTTP** (POST) rồi gửi đi. "Gõ vào ô" là để **con người** thao tác; còn server **chỉ nhận được một request** dạng `mst=...&captcha=...&cm=cm`. Nó không biết (và không cần biết) bạn gõ tay hay chương trình tạo ra.

```mermaid
flowchart LR
    subgraph BROWSER["Cách con người (trình duyệt)"]
        direction TB
        T["Gõ vào ô + bấm nút"] --> P1["Trình duyệt tự đóng gói<br/>thành POST body"]
    end
    subgraph CODE["Cách chương trình (got — Giai đoạn 1)"]
        P2["Code tự tạo POST body<br/>mst=...&captcha=...&cm=cm"]
    end
    P1 --> S["Server chỉ thấy 1 request HTTP<br/>(không phân biệt được nguồn)"]
    P2 --> S
    style S fill:#eafbea,stroke:#27ae60,color:#000
```

Vậy nên, với máy tính, **"tự động điền" = "gửi HTTP POST với đúng các trường form"**. Pipeline `got` của Phase 1 đã làm đúng việc đó. Khi bạn đổi `HumanInLoopSolver` → `DdddocrSolver`, chuỗi trở thành: *AI đọc mã → code nhét mã vào POST body → gửi* — **hoàn toàn không cần trình duyệt**.

**Vậy khi nào MỚI cần trình duyệt thật (Playwright)?** Khi việc nộp form **phụ thuộc JavaScript chạy trong trình duyệt** — ví dụ JS tính một token ẩn, trang là SPA dựng bằng JS, hoặc có thử thách anti-bot bằng JS. **Trang thuế này KHÔNG như vậy:** form là HTML thuần (`<form method=post>`, nút `onclick="search()"` cuối cùng chỉ gọi `document.myform.submit()`), không có token động. Nên POST thẳng bằng `got` là đủ — đó là lý do **Giai đoạn 1 không cần Playwright** và rẻ hơn hẳn.

> 👉 Giai đoạn 2 (Playwright) vẫn hữu ích: fingerprint "giống trình duyệt thật" hơn, dễ thích nghi nếu trang đổi sang dùng JS, dễ debug bằng mắt, và đúng yêu cầu ban đầu của bạn. Nhưng **về mặt chức năng, Giai đoạn 1 đã tự động hoàn toàn.**

### 5.2. Giai đoạn 2 — Pipeline Playwright đầy đủ (theo yêu cầu "dùng Playwright để tự điền")

Gói toàn bộ mục 4B–4C thành một driver mới, **giữ nguyên interface `CaptchaSolver` và hàm `classify()`** của Phase 1:

```ts
export class PlaywrightMstPipeline {
  constructor(
    private readonly solver: CaptchaSolver,   // ⬅ tiêm solver (DI) — đổi phase = đổi tham số này
    private readonly maxTries = 20,
    private readonly delayMs = 500,
  ) {}

  async lookup(q: MstQuery): Promise<Result> {
    const browser = await chromium.launch({ headless: true });
    try {
      // (T1–T3) mở trang, bắt ảnh + JSESSIONID node X — như mục 4B
      // (Giải captcha) this.solver.solve(captchaBytes) — AI, 1 lần
      // (T4) ghim node + POST lặp — như Cách B mục 4C
      // (T5) classify(body) — DÙNG LẠI classify() của Phase 1
      return await lookupPinNode(this.solver, q.mst, this.maxTries, this.delayMs);
    } finally {
      await browser.close();
    }
  }
}

// classify(): DÙNG NGUYÊN từ Phase 1 — thứ tự CAPTCHA_WRONG → NOT_FOUND → SUCCESS,
// nhớ GIẢI MÃ HTML entity (&#NNN;) trước khi so text tiếng Việt (xem pipeline.ts Phase 1).
```

**Chọn phase bằng 1 dòng config** (Front-of-house):

```ts
// config.ts — chọn solver theo env; MẶC ĐỊNH = ddddocr (khớp phase3/config.ts)
function makeBaseSolver(): CaptchaSolver {
  switch (process.env.SOLVER) {
    case 'claude': return new AiVisionSolver({ model: 'claude-opus-4-8' });
    case 'hybrid': return new HybridSolver([new DdddocrSolver(), new AiVisionSolver()]);
    default:       return new DdddocrSolver();   // ddddocr = mặc định (Giai đoạn 1)
  }
}

export function makeSolver(): CaptchaSolver {
  const base = makeBaseSolver();
  const mode = (process.env.REVIEW ?? 'always').toLowerCase();
  if (mode === 'off') return base;                    // chỉ 'off' mới chạy tự động

  // MẶC ĐỊNH: LUÔN chốt người trước khi POST — "không tự ý submit"
  const reviewer = process.env.REVIEW_UI === 'cli' ? new CliReviewer() : new BrowserReviewer();
  return new ReviewSolver(base, reviewer, {
    mode: mode === 'mismatch' ? 'mismatch' : 'always',
    expectedLen: Number(process.env.CAPTCHA_LEN ?? '5'),
  });
}
```

### 5.3. Sơ đồ luồng end-to-end (Playwright, Cách B)

```mermaid
sequenceDiagram
    autonumber
    participant PL as PlaywrightMstPipeline
    participant BR as Trình duyệt (page)
    participant AI as CaptchaSolver (AI)
    participant API as request.newContext() (cô lập)
    participant SITE as tracuunnt.gdt.gov.vn

    PL->>BR: (T1) goto mstdn.jsp
    BR->>SITE: GET trang + GET captcha.png (1 lần)
    SITE-->>BR: HTML + ảnh + Set-Cookie JSESSIONID(:X)/TS
    Note over BR: page.on('response'): lưu captchaBytes + jsX + ts (KHÔNG tải lại ảnh)
    PL->>AI: (Giải) solve(captchaBytes) — ĐÚNG 1 LẦN
    AI-->>PL: "7K9QF"
    Note over PL: ghim cookie = JSESSIONID:X (+TS)
    loop (T4) POST tới khi trúng node X (throttle 500ms+)
        PL->>API: POST mst,captcha,cm=cm [Cookie CỐ ĐỊNH = :X]
        API->>SITE: (không điều hướng trang)
        alt trượt node (Set-Cookie JSESSIONID mới)
            SITE-->>API: sai → thử lại (mã ở X còn nguyên)
        else 429 / Too Many Requests
            SITE-->>API: ⏸ RATE_LIMITED → DỪNG, chờ vài phút
        else trúng node X (không Set-Cookie mới)
            SITE-->>PL: (T5) HTML: SUCCESS / NOT_FOUND ✅ hoặc CAPTCHA_WRONG (AI đọc nhầm)
        end
    end
    Note over PL: CAPTCHA_WRONG tại X ⇒ hủy phiên, làm captcha mới (retry budget)
```

### 5.4. Máy trạng thái một lượt tra cứu

```mermaid
stateDiagram-v2
    [*] --> MoTrang
    MoTrang --> LayAnh: goto + bắt bytes (1 lần)
    LayAnh --> AI_Doc: gửi Buffer cho solver
    AI_Doc --> GhimNode: có chuỗi text
    GhimNode --> POST_Lap: cookie = JSESSIONID:X
    POST_Lap --> POST_Lap: trượt node (Set-Cookie mới) → thử lại
    POST_Lap --> RateLimited: 429 / Too Many Requests
    POST_Lap --> Success: có bảng ta_border
    POST_Lap --> NotFound: "Không tìm thấy..."
    POST_Lap --> CaptchaWrong: "nhập đúng mã..." (trúng X, AI sai)
    CaptchaWrong --> HuyPhien: KHÔNG retry cùng ảnh
    HuyPhien --> MoTrang: còn retry budget → phiên mới
    HuyPhien --> [*]: hết budget → fallback/thất bại
    RateLimited --> [*]: chờ vài phút
    Success --> [*]
    NotFound --> [*]
```

---

## 6. Xử lý lỗi, vận hành & đo lường

### 6.1. Ngân sách thử lại & fallback nhiều tầng

```mermaid
flowchart LR
    S["ddddocr<br/>(tuyến 1 — Giai đoạn 1<br/>rẻ/nhanh/offline)"] -->|"đọc lỗi lặp lại"| V["Claude vision<br/>(tuyến 2 — fallback trả phí)"]
    V -->|"vẫn sai"| H["Người<br/>(tuyến cuối, hiếm)"]
    CM["CustomModelSolver<br/>(model tự huấn luyện — tương lai)"] -. "thay/chen vào chuỗi qua cùng interface" .-> S
    S -->|"SUCCESS/NOT_FOUND (trọng tài submit)"| OK["✅"]
    V -->|"SUCCESS/NOT_FOUND"| OK
    style S fill:#eafbea,stroke:#27ae60,color:#000
    style CM fill:#eef7ff,stroke:#2980b9,color:#000
    style OK fill:#eafbea,stroke:#27ae60,color:#000
```

- Bọc thành `HybridSolver` (code ở cuối §4A): thử `ddddocr` trước, nếu chuỗi trống/sai định dạng thì gọi Claude, rồi (tương lai) model tự train — vẫn hiện thực `CaptchaSolver`, **không đụng pipeline**.
- Nhớ ranh giới ở §4A: `HybridSolver` chỉ bắt lỗi *định dạng*; "đọc nhầm đúng định dạng" do **trọng tài submit** phát hiện và vòng retry của pipeline làm captcha mới.

### 6.2. Rate limit của F5 WAF (đã gặp thật)

- POST dồn dập ⇒ F5 trả **HTTP 429 / "Too Many Requests"** (~17 byte). Vòng POST-retry rất dễ trip.
- **Bắt buộc:** delay ~500 ms + jitter giữa các POST; phát hiện 429/"Too Many Requests" ⇒ **dừng ngay** (`RATE_LIMITED`), **chờ vài phút**. Chạy **1 luồng**, thưa.

### 6.3. `CAPTCHA_WRONG` ⇒ hủy phiên (không retry cùng ảnh)

- Trên Crawlee (nếu triển khai bằng Crawlee) = ném `SessionError` để tự retire session + thử phiên mới. Diệt R1 tận gốc.

### 6.4. Benchmark accuracy (dùng lại tài sản Phase 1)

- Lấy tập ảnh captcha **thu hợp lệ ở Phase 1 kèm nhãn người gõ** (dữ liệu THẬT đã lưu — được phép dùng làm fixture).
- Chạy từng solver trên tập đó, đo **accuracy toàn chuỗi** (tất cả ký tự đúng), độ trễ, chi phí/1000 lượt.
- Đây là chỗ **duy nhất** được test offline không đụng server thật.

```
[ ] Bảng: solver | #ảnh | accuracy | p50/p95 độ trễ | $/1000 | ghi chú
[ ] ddddocr có tiền xử lý (khử lưới/nhị phân hóa) so với không tiền xử lý
[ ] Claude: opus-4-8 vs sonnet-5 vs haiku-4-5
[ ] Ngưỡng: chỉ giữ AI làm tuyến 1 nếu accuracy đủ cao để rẻ/nhanh hơn dịch vụ (Phase 2)
```

### 6.5. Pháp lý / trách nhiệm (đọc trước khi chạy quy mô)

- Dữ liệu tra cứu là **công khai**, nhưng: kiểm tra `robots.txt` + Điều khoản; ưu tiên **API chính thức** nếu có; **concurrency thấp** (1–2), có throttle/backoff, tuyệt đối **không** biến thành DoS lên server chính phủ; chỉ dùng cho mục đích hợp pháp (vd xác thực MST trong KYC), **không** né tránh phát hiện để lạm dụng. Nhiều nhà cung cấp AI hạn chế việc dùng model để phá captcha — xác nhận AUP trước.

---

## 7. Checklist triển khai Phase 3 (Definition of Done)

### Giai đoạn 1 — Đổi solver (không Playwright)
- [ ] **G1.1** Dựng `ocr-service` (FastAPI hoặc `python -m ddddocr api`); `DdddocrSolver` gọi được, trả chuỗi đã `normalize`.
- [ ] **G1.2** Đổi **1 dòng** trong pipeline `got` Phase 1: `HumanInLoopSolver` → `DdddocrSolver`; chạy ra `SUCCESS/NOT_FOUND` với captcha do AI đọc, **không** người.
- [ ] **G1.3** *(tùy chọn — fallback)* `AiVisionSolver` (Claude) gọi được với `ANTHROPIC_API_KEY`, prompt hợp đồng nghiêm ngặt, `max_tokens` nhỏ; bọc `HybridSolver` `[ddddocr → claude]`.
- [ ] **G1.4** Interface `CaptchaSolver` giữ nguyên; để sẵn khung `CustomModelSolver` cho model tự huấn luyện (tương lai) — **chưa cần** hiện thực.
- [ ] **G1.5** **Không tự ý submit**: mặc định luôn hiện **ẢNH captcha + mã sẽ gửi** với **nút** ĐỒNG Ý / SỬA / BỎ QUA; chỉ POST sau khi người chốt (`REVIEW=off` mới chạy tự động).

### Giai đoạn 2 — Pipeline Playwright
- [ ] **G2.1** Bắt bytes ảnh **không dính R1** (I2) qua `page.on('response')`/`locator.screenshot()`.
- [ ] **G2.2** Ghim node + POST-retry qua `request.newContext()` **cô lập** (I1/I3); throttle + `RATE_LIMITED` (I4).
- [ ] **G2.3** `classify()` đủ 4 nhãn (thứ tự CAPTCHA_WRONG → NOT_FOUND → SUCCESS; giải HTML entity).

### Chung (cả 2 giai đoạn)
- [ ] **C.1** Benchmark accuracy trên tập ảnh Phase 1 (6.4); ghi bảng chi phí/độ trễ/độ chính xác.
- [ ] **C.2** Retry budget + `CAPTCHA_WRONG` ⇒ hủy phiên, captcha mới (không retry cùng ảnh).
- [ ] **C.3** Quyết định: `ddddocr` đã đủ tốt chưa? Nếu chưa ⇒ bật fallback LLM / cân nhắc Phase 2 (dịch vụ) / train model riêng.

---

## 8. Tổng hợp kiến thức (đọc xong Phase 3 bạn nắm được gì)

### 8.1. Kiến thức nền (khái niệm)

| Khái niệm | Nắm được điều gì |
|---|---|
| **Captcha regenerate (R1)** | Ảnh "dùng một lần"; tải lại = mã mới. ⇒ đọc/chụp **đúng bytes đã hiển thị**, không GET lần 2. |
| **Load balancer + node affinity (R2)** | Trang lớn có nhiều node; F5 chia **ngẫu nhiên, không dính**. State (captcha) nằm ở node cụ thể. |
| **Session & Cookie / `JSESSIONID`** | Server "nhớ bạn" qua cookie; captcha cất trong session của node phát ảnh. |
| **Cookie jar & bẫy ghi đè (R3)** | Jar tự động dễ bị `Set-Cookie` ghi đè giá trị ghim ⇒ mất node. Kiểm soát cookie thủ công khi cần ghim. |
| **Headless browser automation** | Điều khiển trình duyệt thật bằng code (mở trang, đọc DOM, điền, nộp, chặn/nghe response). |
| **OCR chuyên dụng vs Vision LLM** | Model luyện đúng bài (ddddocr) thắng model đa năng trên nhiễu đối kháng; đổi lại VLM tích hợp dễ, không cần Python. |
| **base64 & Buffer** | Cách nhúng ảnh nhị phân vào request JSON/API. |
| **ONNX / mô hình đã huấn luyện** | ddddocr chạy model ONNX offline; "AI" không nhất thiết là gọi API đám mây. |
| **Oracle-based confidence** | Không tin "độ tự tin" tự báo của model; dùng **kết quả thật** (submit) làm trọng tài. |
| **Idempotent read + retry budget** | Đọc ảnh 1 lần; fail thì làm ảnh mới; giới hạn số lần để không hammer server. |
| **Exact-string equality** | Captcha so khớp chính xác ⇒ cần **hợp đồng output** nghiêm ngặt (chỉ ký tự, in hoa, đúng độ dài). |
| **"Tự điền" = gửi HTTP POST** | Trình duyệt chỉ đóng gói form thành 1 request; máy tự tạo POST đó được. **Chỉ cần trình duyệt thật khi form phụ thuộc JS** (§5.1). |

### 8.2. Tech stack

| Lớp | Công nghệ |
|---|---|
| Ngôn ngữ / runtime | TypeScript trên Node.js (v22), `tsx` chạy trực tiếp |
| Driver trình duyệt | **Playwright** (Chromium headless): `page.on('response')`, `locator.screenshot()`, `context.request` / `request.newContext()`, `context.addCookies` |
| HTTP thuần (Phase 1, dùng lại) | `got` + `https-proxy-agent` |
| OCR chuyên dụng | **ddddocr** (Python, `onnxruntime` + `Pillow`) chạy qua **FastAPI + uvicorn**; hoặc `ddddocr-node` (không chính thức) |
| Vision LLM | **`@anthropic-ai/sdk`** (Claude `claude-opus-4-8` / `claude-sonnet-5` / `claude-haiku-4-5`), ảnh base64, `ANTHROPIC_API_KEY` |
| Cầu nối Node↔Python | HTTP microservice (Sidecar) |
| Môi trường | Windows; Git Bash cho script `.sh`; PowerShell không có `&&`, `curl` là alias → dùng `curl.exe` |

### 8.3. Design pattern

| Pattern | Áp dụng ở đâu |
|---|---|
| **Strategy** | `CaptchaSolver` với 4 hiện thực (Human/Ddddocr/AiVision/ThirdParty) — đổi phase = đổi 1 dòng. |
| **Template Method** | `MstLookupPipeline.lookup()` cố định khung 5 bước; chỉ solver thay đổi. |
| **Adapter / Bridge** | Cùng "hình dạng pipeline" chạy trên 2 driver khác nhau (`got` ↔ Playwright); che khác biệt API. |
| **Dependency Injection** | Pipeline nhận `solver` qua constructor → test được, không global state. |
| **Guard / Invariant object** | `SessionGuard` gom I1–I4 vào một chỗ (ghim node, tải 1 lần, giữ cookie, throttle). |
| **Object-per-attempt** | Một phiên = một danh tính; hỏng thì retire, không tái dùng (diệt R1). |
| **Circuit breaker** | Gặp 429/"Too Many Requests" ⇒ mở cầu dao (`RATE_LIMITED`), dừng, chờ. |
| **Retry-until-condition** | POST lặp tới khi "trúng node X" (điều kiện: không có `Set-Cookie` JSESSIONID mới). |
| **Sidecar / microservice** | ddddocr Python chạy tách, Node gọi qua HTTP. |
| **Open/Closed** | Thêm solver mới = thêm class hiện thực `CaptchaSolver`, **không sửa** pipeline (mở cho mở rộng, đóng cho sửa đổi). |
| **Fallback chain** | `HybridSolver`: ddddocr → vision LLM (trả phí) → (tương lai) model tự huấn luyện → người. |
| **Decorator** | `ReviewSolver` bọc solver nền để chèn bước người đối chiếu **có điều kiện** (len ≠ N) mà không sửa solver lẫn pipeline. |

### 8.4. Kỹ thuật code đáng nhớ

- **Interface TypeScript** (`CaptchaSolver`) để hoán đổi hiện thực an toàn kiểu.
- **`Buffer` & `.toString('base64')`** để chuyển ảnh nhị phân sang JSON/API.
- **Playwright — nghe & chặn mạng:** `page.on('response')` + `await response.body()` để lấy bytes mà không phát request mới; `await response.headersArray()` (network Response — **async**) vs `apiResponse.headersArray()` (APIResponse — **đồng bộ**) để đọc `Set-Cookie` đa dòng.
- **Chụp phần tử** `locator.screenshot()` trả `Buffer` (không cần `path`).
- **Kiểm soát cookie thủ công** trong `request.newContext()` cô lập (gửi header `Cookie` cố định) để chống R3.
- **Nhận biết trúng/trượt node** qua **sự vắng mặt** của `Set-Cookie: JSESSIONID` — không đoán, dựa vào tín hiệu server.
- **Giải HTML entity** (`&#273;` → `đ`) trước khi so khớp text tiếng Việt trong `classify()`.
- **Thứ tự phân loại** bắt buộc: `CAPTCHA_WRONG → NOT_FOUND → SUCCESS → UNKNOWN` (NOT_FOUND cũng có `ta_border` rỗng).
- **Hợp đồng output cho LLM:** ràng buộc "chỉ ký tự / in hoa / đúng độ dài / A-Z0-9" + `normalize()` phòng hờ.
- **`max_tokens` nhỏ** cho tác vụ đọc captcha (rẻ & nhanh).
- **Throttle + jitter** (`delayMs + random`) và **dừng khi 429**.
- **Guard "chạy trực tiếp" trên Windows:** dùng `pathToFileURL(process.argv[1]).href`, **không** so `file://${argv[1]}`.
- **`try/finally` để `dispose()`/`close()`** context & browser — tránh rò tài nguyên.

---

> **Tóm một câu:** Phase 3 chỉ đổi **ai đọc mã** (người → AI) và **ai điền form** (tay → Playwright); phần lõi khó — **ghim node + tải ảnh 1 lần + giữ cookie + throttle** — là bất biến từ Phase 1 và **không được đụng tới**. Model AI càng giỏi cũng vô ích nếu vi phạm I1–I4.
