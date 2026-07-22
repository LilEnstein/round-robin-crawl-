import type { CaptchaSolver } from './types';

/**
 * Fallback chain — bản thân nó CŨNG là một `CaptchaSolver`.
 *
 * Thử lần lượt các solver, trả chuỗi hợp lệ (khác rỗng) ĐẦU TIÊN.
 *
 * ⚠️ RANH GIỚI: HybridSolver chỉ bắt được lỗi "đọc ra rỗng / sai định dạng" (solver ném
 * lỗi, hoặc trả rỗng). Trường hợp "đọc nhầm NHƯNG đúng định dạng" thì nó KHÔNG biết —
 * chỉ có TRỌNG TÀI SUBMIT (kết quả POST) mới phát hiện, và vòng retry của pipeline sẽ
 * làm captcha mới. Đừng nhồi việc submit vào trong `solve()`.
 */
export class HybridSolver implements CaptchaSolver {
  readonly name = 'hybrid';

  constructor(private readonly chain: CaptchaSolver[]) {
    if (chain.length === 0) throw new Error('HybridSolver cần ít nhất 1 solver');
  }

  async solve(image: Buffer): Promise<string> {
    let last = '';
    for (const s of this.chain) {
      try {
        last = await s.solve(image);
        if (last) return last;
      } catch {
        /* rơi sang solver kế tiếp */
      }
    }
    return last;
  }
}
