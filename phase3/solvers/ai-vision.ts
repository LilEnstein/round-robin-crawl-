import type { CaptchaSolver } from './types';
import { normalize } from './types';

/**
 * Bề mặt tối thiểu của client Claude mà solver cần — đủ để TIÊM bản giả khi test,
 * và để không phải import cứng `@anthropic-ai/sdk` (nó được nạp *lazy* khi chạy thật).
 */
export interface VisionClient {
  messages: {
    create(args: unknown): Promise<{ content: Array<{ type: string; text?: string }> }>;
  };
}

export interface AiVisionOptions {
  /** Tiêm client giả khi test; mặc định tạo Anthropic thật (đọc ANTHROPIC_API_KEY). */
  client?: VisionClient;
  /** Mặc định 'claude-opus-4-8'. Dùng 'claude-haiku-4-5' cho quy mô lớn (rẻ hơn). */
  model?: string;
  /** Độ dài mã captcha kỳ vọng (đưa vào prompt). */
  len?: number;
}

/**
 * Fallback TRẢ PHÍ — vision LLM (Claude). Gọi HTTP native từ Node.
 *
 * Client được tạo *lazy* (chỉ khi thật sự solve) để: (1) test không cần cài SDK khi
 * đã tiêm `client`; (2) khởi tạo solver không đòi ANTHROPIC_API_KEY.
 */
export class AiVisionSolver implements CaptchaSolver {
  readonly name = 'claude-vision';
  private client?: VisionClient;
  private readonly model: string;
  private readonly len: number;

  constructor(opts: AiVisionOptions = {}) {
    this.client = opts.client;
    this.model = opts.model ?? 'claude-opus-4-8';
    this.len = opts.len ?? 5;
  }

  private async getClient(): Promise<VisionClient> {
    if (this.client) return this.client;
    const { default: Anthropic } = await import('@anthropic-ai/sdk'); // đọc ANTHROPIC_API_KEY
    this.client = new Anthropic() as unknown as VisionClient;
    return this.client;
  }

  async solve(image: Buffer): Promise<string> {
    const client = await this.getClient();
    const res = await client.messages.create({
      model: this.model,
      max_tokens: 16, // captcha rất ngắn → cap nhỏ cho rẻ/nhanh
      messages: [
        {
          role: 'user',
          content: [
            {
              type: 'image',
              source: { type: 'base64', media_type: 'image/png', data: image.toString('base64') },
            },
            {
              // HỢP ĐỒNG OUTPUT NGHIÊM NGẶT — captcha so chuỗi chính xác VÀ PHÂN BIỆT HOA/THƯỜNG
              type: 'text',
              text:
                `Đọc mã captcha trong ảnh. Chỉ trả về ĐÚNG ${this.len} ký tự, ` +
                `chỉ gồm chữ cái và chữ số. QUAN TRỌNG: giữ ĐÚNG kiểu chữ HOA/THƯỜNG như ` +
                `trong ảnh (mã này phân biệt hoa/thường — chữ thường phải trả về chữ thường). ` +
                `Không giải thích, không dấu ngoặc, không dấu cách, không xuống dòng, ` +
                `không thêm tiền tố.`,
            },
          ],
        },
      ],
    });
    const text = res.content.find((b) => b.type === 'text')?.text ?? '';
    return normalize(text);
  }
}
