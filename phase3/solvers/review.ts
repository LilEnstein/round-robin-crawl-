import type { CaptchaSolver } from './types';
import { normalize } from './types';

/**
 * Bộ "duyệt" (human-in-the-loop): hiển thị ẢNH captcha + mã OCR đọc được cho người xem,
 * trả về chuỗi CUỐI CÙNG sẽ được gửi đi (đã sửa, hoặc giữ nguyên, hoặc rỗng = bỏ lượt).
 *
 * Là interface ⇒ thay giao diện mà không đụng solver/pipeline:
 *   - `BrowserReviewer` — trang web có NÚT BẤM (mặc định)
 *   - `CliReviewer`     — hỏi ngay ở terminal (dự phòng khi không có trình duyệt)
 */
export interface Reviewer {
  review(image: Buffer, guess: string, expectedLen: number): Promise<string>;
}

/**
 * `always`   — LUÔN hỏi người trước khi POST (MẶC ĐỊNH; "không tự ý submit").
 * `mismatch` — chỉ hỏi khi độ dài đọc được khác `expectedLen` (nhanh hơn, nhưng mã đọc
 *              sai mà vẫn đủ độ dài sẽ bị gửi đi mà không hỏi).
 */
export type ReviewMode = 'always' | 'mismatch';

export interface ReviewOptions {
  mode?: ReviewMode;
  expectedLen?: number;
}

/**
 * Decorator: bọc solver nền và chèn bước NGƯỜI XÁC NHẬN trước khi trả mã cho pipeline.
 * Bản thân cũng là `CaptchaSolver` ⇒ pipeline Phase 1 KHÔNG đổi một dòng nào.
 *
 * Vì `solve()` là thứ duy nhất pipeline gọi TRƯỚC khi POST, chặn ở đây đồng nghĩa
 * **không có mã nào được gửi đi mà chưa qua mắt người** (khi mode = 'always').
 *
 * Người bấm "Bỏ qua" ⇒ trả chuỗi rỗng ⇒ pipeline coi như sai ⇒ huỷ phiên, lấy captcha mới.
 */
export class ReviewSolver implements CaptchaSolver {
  readonly name: string;
  private readonly mode: ReviewMode;
  private readonly expectedLen: number;

  constructor(
    private readonly base: CaptchaSolver,
    private readonly reviewer: Reviewer,
    opts: ReviewOptions = {},
  ) {
    this.mode = opts.mode ?? 'always';
    this.expectedLen = opts.expectedLen ?? 5;
    this.name = `review:${this.mode}(${base.name})`;
  }

  async solve(image: Buffer): Promise<string> {
    const guess = await this.base.solve(image);
    if (this.mode === 'mismatch' && guess.length === this.expectedLen) return guess;
    return normalize(await this.reviewer.review(image, guess, this.expectedLen));
  }
}
