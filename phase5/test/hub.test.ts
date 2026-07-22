import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ReviewHub, StaleReviewError } from '../review-hub';

/**
 * `ReviewHub` là NƠI DUY NHẤT giữ trạng thái "đang chờ người duyệt".
 * Mọi bài học đã trả giá ở `phase3/solvers/browser-reviewer.ts` được kiểm ở đây:
 * tab cũ không giết được lượt mới, double-click không tính hai lần, người biến mất
 * không treo worker.
 */
const IMG = Buffer.from('fake-png-bytes');

describe('ReviewHub', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('open() trả reviewId duy nhất + promise chờ người bấm', async () => {
    const hub = new ReviewHub({ ttlMs: 60_000 });
    const a = hub.open(IMG, 'ab12c', 5);
    const b = hub.open(IMG, 'xy99z', 5);

    expect(a.review.reviewId).not.toBe(b.review.reviewId);
    expect(hub.pending().map((p) => p.reviewId)).toEqual([a.review.reviewId, b.review.reviewId]);
    expect(a.review.guess).toBe('ab12c');
    expect(a.review.expiresAt).toBe(a.review.openedAt + 60_000);
  });

  it('submit() đúng id ⇒ promise nhận ĐÚNG chuỗi người gõ (giữ nguyên HOA/thường)', async () => {
    const hub = new ReviewHub({ ttlMs: 60_000 });
    const { review, answer } = hub.open(IMG, 'ABCDE', 5);

    hub.submit(review.reviewId, 'aB3dE');

    await expect(answer).resolves.toBe('aB3dE');
    expect(hub.pending()).toHaveLength(0);
  });

  it('submit() với id LẠ ⇒ StaleReviewError, lượt đang chờ KHÔNG bị ảnh hưởng', async () => {
    const hub = new ReviewHub({ ttlMs: 60_000 });
    const { review, answer } = hub.open(IMG, 'ab12c', 5);
    let settled = false;
    void answer.then(() => (settled = true));

    expect(() => hub.submit('id-cua-tab-cu', 'zzzzz')).toThrow(StaleReviewError);

    await vi.advanceTimersByTimeAsync(0);
    expect(settled).toBe(false); // ⬅ tab cũ bấm không được tính, vẫn chờ tab đúng
    expect(hub.pending().map((p) => p.reviewId)).toEqual([review.reviewId]);
  });

  it('submit() hai lần cùng id (double-click) ⇒ lần 2 bị từ chối, resolve đúng MỘT lần', async () => {
    const hub = new ReviewHub({ ttlMs: 60_000 });
    const { review, answer } = hub.open(IMG, 'ab12c', 5);
    const seen: string[] = [];
    void answer.then((v) => seen.push(v));

    hub.submit(review.reviewId, 'lan1x');
    expect(() => hub.submit(review.reviewId, 'lan2x')).toThrow(StaleReviewError);

    await vi.advanceTimersByTimeAsync(0);
    expect(seen).toEqual(['lan1x']);
  });

  it('submit("") = BỎ QUA ⇒ trả rỗng ⇒ pipeline huỷ phiên, lấy captcha mới', async () => {
    const hub = new ReviewHub({ ttlMs: 60_000 });
    const closed: Array<{ reviewId: string; reason: string }> = [];
    hub.onClose((reviewId, reason) => closed.push({ reviewId, reason }));

    const { review, answer } = hub.open(IMG, 'ab12c', 5);
    hub.submit(review.reviewId, '');

    await expect(answer).resolves.toBe('');
    expect(closed).toEqual([{ reviewId: review.reviewId, reason: 'skipped' }]);
  });

  it('không ai bấm trong TTL ⇒ tự trả rỗng (worker KHÔNG đứng chờ vô hạn)', async () => {
    const hub = new ReviewHub({ ttlMs: 30_000 });
    const closed: string[] = [];
    hub.onClose((_id, reason) => closed.push(reason));
    const { answer } = hub.open(IMG, 'ab12c', 5);

    await vi.advanceTimersByTimeAsync(29_999);
    expect(hub.pending()).toHaveLength(1);

    await vi.advanceTimersByTimeAsync(1);
    await expect(answer).resolves.toBe('');
    expect(closed).toEqual(['expired']);
    expect(hub.pending()).toHaveLength(0);
  });

  it('đã submit rồi thì TTL hết hạn KHÔNG resolve lần nữa', async () => {
    const hub = new ReviewHub({ ttlMs: 10_000 });
    const closed: string[] = [];
    hub.onClose((_id, reason) => closed.push(reason));
    const { review, answer } = hub.open(IMG, 'ab12c', 5);

    hub.submit(review.reviewId, 'ab12c');
    await vi.advanceTimersByTimeAsync(20_000);

    await expect(answer).resolves.toBe('ab12c');
    expect(closed).toEqual(['submitted']); // ⬅ không có 'expired' đi kèm
  });

  it('onOpen/onClose báo cho SSE, huỷ đăng ký thì im', async () => {
    const hub = new ReviewHub({ ttlMs: 60_000 });
    const opened: string[] = [];
    const off = hub.onOpen((r) => opened.push(r.reviewId));

    const a = hub.open(IMG, 'ab12c', 5);
    off();
    hub.open(IMG, 'xy99z', 5);

    expect(opened).toEqual([a.review.reviewId]);
  });

  it('vượt trần maxPending ⇒ open() ném lỗi, không âm thầm nuốt phiên', () => {
    const hub = new ReviewHub({ ttlMs: 60_000, maxPending: 2 });
    hub.open(IMG, 'a', 5);
    hub.open(IMG, 'b', 5);
    expect(() => hub.open(IMG, 'c', 5)).toThrow(/quá nhiều/i);
  });
});
