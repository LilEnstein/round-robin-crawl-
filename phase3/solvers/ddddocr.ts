import type { CaptchaSolver } from './types';
import { normalize } from './types';

type FetchImpl = typeof globalThis.fetch;

/**
 * Giai đoạn 1 — solver MẶC ĐỊNH.
 *
 * Gọi microservice `ddddocr` (Python, xem `ocr-service/`) qua HTTP. Model ONNX chạy
 * local, miễn phí, ~10–50ms. KHÔNG tự GET lại captcha (giữ I2): chỉ nhận Buffer ảnh.
 *
 * `fetchImpl` được tiêm để test (mặc định = global fetch của Node ≥ 18).
 */
export class DdddocrSolver implements CaptchaSolver {
  readonly name = 'ddddocr';

  constructor(
    private readonly endpoint: string = process.env.OCR_URL ?? 'http://127.0.0.1:8000/ocr',
    private readonly fetchImpl: FetchImpl = globalThis.fetch,
  ) {}

  async solve(image: Buffer): Promise<string> {
    const res = await this.fetchImpl(this.endpoint, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ image_b64: image.toString('base64') }),
    });
    if (!res.ok) throw new Error(`OCR service lỗi ${res.status}`);
    const data = (await res.json()) as { text?: string };
    return normalize(data.text ?? '');
  }
}
