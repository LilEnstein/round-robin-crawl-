import { describe, it, expect, vi } from 'vitest';
import { ReviewSolver, type CaptchaSolver, type Reviewer } from '../solvers';

const baseReturning = (text: string): CaptchaSolver => ({
  name: 'base',
  solve: vi.fn(async () => text),
});

const reviewerReturning = (text: string): Reviewer => ({
  review: vi.fn(async () => text),
});

const IMG = Buffer.from('IMG');

describe('ReviewSolver — mode "always" (MẶC ĐỊNH: không tự ý submit)', () => {
  it('LUÔN hỏi người, kể cả khi OCR đọc ĐỦ 5 ký tự', async () => {
    const base = baseReturning('B7HYD'); // đủ 5, vẫn phải hỏi
    const reviewer = reviewerReturning('B7HYD');

    const out = await new ReviewSolver(base, reviewer).solve(IMG);

    expect(out).toBe('B7HYD');
    expect(reviewer.review).toHaveBeenCalledOnce(); // ⬅ điểm khác cốt lõi so với 'mismatch'
    expect(reviewer.review).toHaveBeenCalledWith(IMG, 'B7HYD', 5);
  });

  it('người SỬA mã → gửi mã đã sửa (không phải mã OCR)', async () => {
    const out = await new ReviewSolver(baseReturning('MYRH'), reviewerReturning('MYRRH')).solve(IMG);
    expect(out).toBe('MYRRH');
  });

  it('người BỎ QUA (trả rỗng) → trả rỗng để pipeline lấy captcha mới', async () => {
    const out = await new ReviewSolver(baseReturning('MYRH'), reviewerReturning('')).solve(IMG);
    expect(out).toBe('');
  });

  it('normalize những gì người nhập (bỏ khoảng trắng, GIỮ NGUYÊN hoa/thường)', async () => {
    const out = await new ReviewSolver(baseReturning('X'), reviewerReturning('  myrrh \n')).solve(IMG);
    expect(out).toBe('myrrh'); // GIỮ chữ thường
  });

  it('name thể hiện rõ chế độ đang chạy', () => {
    const s = new ReviewSolver(baseReturning('X'), reviewerReturning('X'));
    expect(s.name).toBe('review:always(base)');
  });
});

describe('ReviewSolver — mode "mismatch" (chỉ hỏi khi lệch độ dài)', () => {
  const opts = { mode: 'mismatch' as const };

  it('đủ 5 ký tự → KHÔNG hỏi, tự động', async () => {
    const reviewer = reviewerReturning('KHONGDUNG');
    const out = await new ReviewSolver(baseReturning('B7HYD'), reviewer, opts).solve(IMG);
    expect(out).toBe('B7HYD');
    expect(reviewer.review).not.toHaveBeenCalled();
  });

  it('thiếu ký tự (MYRH) → có hỏi', async () => {
    const reviewer = reviewerReturning('MYRRH');
    const out = await new ReviewSolver(baseReturning('MYRH'), reviewer, opts).solve(IMG);
    expect(out).toBe('MYRRH');
    expect(reviewer.review).toHaveBeenCalledOnce();
  });

  it('thừa ký tự → có hỏi', async () => {
    const reviewer = reviewerReturning('ABCDE');
    await new ReviewSolver(baseReturning('ABCDEF'), reviewer, opts).solve(IMG);
    expect(reviewer.review).toHaveBeenCalledOnce();
  });

  it('OCR rỗng → có hỏi', async () => {
    const reviewer = reviewerReturning('B7HYD');
    expect(await new ReviewSolver(baseReturning(''), reviewer, opts).solve(IMG)).toBe('B7HYD');
  });

  it('độ dài kỳ vọng cấu hình được (vd 6)', async () => {
    const reviewer = reviewerReturning('ZZZZZZ');
    const s = new ReviewSolver(baseReturning('ABCDE'), reviewer, { mode: 'mismatch', expectedLen: 6 });
    expect(await s.solve(IMG)).toBe('ZZZZZZ'); // 5 != 6 → hỏi
  });

  it('name thể hiện mode mismatch', () => {
    expect(new ReviewSolver(baseReturning('X'), reviewerReturning('X'), opts).name)
      .toBe('review:mismatch(base)');
  });
});
