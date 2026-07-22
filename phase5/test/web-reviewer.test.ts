import { describe, expect, it } from 'vitest';
import { ReviewHub } from '../review-hub';
import { WebReviewer } from '../web-reviewer';
import { ReviewSolver, type CaptchaSolver } from '../../phase3/solvers';

/**
 * Kiểm HỢP ĐỒNG: `WebReviewer` cắm vừa `ReviewSolver` của Phase 3 mà không sửa Phase 3.
 * Đây là bằng chứng "UI không đụng lõi" — thứ duy nhất mới là cầu nối.
 */
const IMG = Buffer.from('fake-png-bytes');
const fakeBase = (guess: string): CaptchaSolver => ({ name: 'fake', solve: async () => guess });

describe('WebReviewer ⇄ ReviewSolver', () => {
  it('mã người SỬA trên web là mã pipeline nhận được', async () => {
    const hub = new ReviewHub({ ttlMs: 60_000 });
    const solver = new ReviewSolver(fakeBase('ab12c'), new WebReviewer(hub), {
      mode: 'always',
      expectedLen: 5,
    });

    const solving = solver.solve(IMG);
    await Promise.resolve(); // để solve() kịp gọi review()

    const [review] = hub.pending();
    expect(review.guess).toBe('ab12c'); // OCR đọc gì thì hiện đúng cái đó
    hub.submit(review.reviewId, 'Xy9Zk');

    await expect(solving).resolves.toBe('Xy9Zk'); // ⬅ KHÔNG bị ép hoa (types.ts:18)
  });

  it('người bấm BỎ QUA ⇒ solver trả rỗng ⇒ pipeline coi như sai, lấy captcha mới', async () => {
    const hub = new ReviewHub({ ttlMs: 60_000 });
    const solver = new ReviewSolver(fakeBase('ab12c'), new WebReviewer(hub), { expectedLen: 5 });

    const solving = solver.solve(IMG);
    await Promise.resolve();
    hub.submit(hub.pending()[0].reviewId, '');

    await expect(solving).resolves.toBe('');
  });

  it('mode=mismatch: đọc đủ độ dài ⇒ KHÔNG hỏi người (không có gì hiện lên web)', async () => {
    const hub = new ReviewHub({ ttlMs: 60_000 });
    const solver = new ReviewSolver(fakeBase('ab12c'), new WebReviewer(hub), {
      mode: 'mismatch',
      expectedLen: 5,
    });

    await expect(solver.solve(IMG)).resolves.toBe('ab12c');
    expect(hub.pending()).toHaveLength(0);
  });

  it('ảnh đưa lên web là ĐÚNG buffer solver nhận (I2 — không tải lại captcha)', async () => {
    const hub = new ReviewHub({ ttlMs: 60_000 });
    const reviewer = new WebReviewer(hub);

    void reviewer.review(IMG, 'ab12c', 5);
    expect(hub.pending()[0].image).toBe(IMG); // cùng tham chiếu, không sao chép/tải lại
  });
});
