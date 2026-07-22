import { randomUUID } from 'node:crypto';

/**
 * ReviewHub — NƠI DUY NHẤT giữ trạng thái "đang chờ người duyệt captcha".
 *
 * Vì sao cần? `BrowserReviewer` (Phase 3) *tự dựng* một web server cho MỖI lượt rồi tắt.
 * Với giao diện Phase 5, server sống suốt phiên làm việc, nên phải đảo ngược quyền sở hữu:
 * pipeline gọi `open()` rồi `await` một Promise; trang web đang mở nhận sự kiện, người bấm
 * nút, `submit()` đánh thức Promise đó.
 *
 * BA BÀI HỌC ĐÃ TRẢ GIÁ ở `phase3/solvers/browser-reviewer.ts` được giữ nguyên tại đây:
 *   1. Mỗi lượt một `reviewId` ⇒ tab CŨ bấm không giết được lượt MỚI (ném `StaleReviewError`).
 *   2. `resolve` đúng MỘT lần ⇒ double-click / Enter+click không tính hai lần.
 *   3. Chuỗi rỗng = "Bỏ qua" ⇒ pipeline huỷ phiên, lấy captcha mới (diệt R1) — KHÔNG POST mã sai.
 *
 * Thêm một điều `BrowserReviewer` không cần mà Phase 5 bắt buộc: **TTL**. Người đóng tab bỏ đi
 * thì worker phải tự đi tiếp, không đứng chờ vô hạn (PHASE5_PLAN.md DoD-6).
 *
 * Hub cố tình KHÔNG chuẩn hoá chuỗi người gõ: việc đó là của `ReviewSolver.normalize()` ở
 * Phase 3 — một nơi duy nhất, và nơi đó biết rằng captcha PHÂN BIỆT HOA/thường.
 */

export interface PendingReview {
  readonly reviewId: string;
  /** Đúng buffer ảnh mà solver nhận — I2: không tải lại `captcha.png` để hiện lên web. */
  readonly image: Buffer;
  /** Mã OCR đọc được, hiện sẵn trong ô nhập để người sửa. */
  readonly guess: string;
  readonly expectedLen: number;
  readonly openedAt: number;
  readonly expiresAt: number;
}

export type CloseReason = 'submitted' | 'skipped' | 'expired';

export class StaleReviewError extends Error {
  readonly reviewId: string;

  constructor(reviewId: string) {
    super(`Lượt duyệt "${reviewId}" không còn hiệu lực (tab cũ, đã bấm rồi, hoặc đã hết hạn)`);
    this.name = 'StaleReviewError';
    this.reviewId = reviewId;
  }
}

export interface ReviewHubOptions {
  /** Quá hạn này mà không ai bấm ⇒ tự Bỏ qua. Đo thật trước khi chốt — xem `measure-ttl.ts`. */
  ttlMs?: number;
  /** Trần số lượt chờ cùng lúc — chặn rò rỉ khi có gì đó gọi `open()` trong vòng lặp. */
  maxPending?: number;
}

interface Entry {
  review: PendingReview;
  resolve: (value: string) => void;
  timer: ReturnType<typeof setTimeout>;
}

export const DEFAULT_TTL_MS = Number(process.env.REVIEW_TTL_SEC ?? '90') * 1000;

export class ReviewHub {
  private readonly entries = new Map<string, Entry>();
  private readonly openListeners = new Set<(r: PendingReview) => void>();
  private readonly closeListeners = new Set<(reviewId: string, reason: CloseReason) => void>();
  private readonly ttlMs: number;
  private readonly maxPending: number;

  constructor(opts: ReviewHubOptions = {}) {
    this.ttlMs = opts.ttlMs ?? DEFAULT_TTL_MS;
    this.maxPending = opts.maxPending ?? 8;
  }

  /** Pipeline gọi (qua `WebReviewer`): đặt ảnh vào chỗ chờ, nhận Promise mã cuối cùng. */
  open(image: Buffer, guess: string, expectedLen: number): { review: PendingReview; answer: Promise<string> } {
    if (this.entries.size >= this.maxPending) {
      throw new Error(`Đang có quá nhiều lượt chờ duyệt (${this.entries.size}/${this.maxPending})`);
    }

    const openedAt = Date.now();
    const review: PendingReview = {
      reviewId: randomUUID(),
      image,
      guess,
      expectedLen,
      openedAt,
      expiresAt: openedAt + this.ttlMs,
    };

    const answer = new Promise<string>((resolve) => {
      const timer = setTimeout(() => this.settle(review.reviewId, '', 'expired'), this.ttlMs);
      timer.unref?.(); // lượt chờ không được giữ tiến trình sống
      this.entries.set(review.reviewId, { review, resolve, timer });
    });

    for (const cb of this.openListeners) cb(review);
    return { review, answer };
  }

  /**
   * Trang web gọi khi người bấm nút. `value` rỗng = BỎ QUA.
   * @throws {StaleReviewError} id không còn trong danh sách chờ (tab cũ / đã bấm / hết hạn).
   */
  submit(reviewId: string, value: string): void {
    if (!this.entries.has(reviewId)) throw new StaleReviewError(reviewId);
    this.settle(reviewId, value, value === '' ? 'skipped' : 'submitted');
  }

  /** Các lượt đang chờ, theo thứ tự mở (dùng để trang mới mở/kết nối lại bắt kịp). */
  pending(): PendingReview[] {
    return [...this.entries.values()].map((e) => e.review);
  }

  onOpen(cb: (r: PendingReview) => void): () => void {
    this.openListeners.add(cb);
    return () => this.openListeners.delete(cb);
  }

  onClose(cb: (reviewId: string, reason: CloseReason) => void): () => void {
    this.closeListeners.add(cb);
    return () => this.closeListeners.delete(cb);
  }

  /** Đường ra DUY NHẤT của một lượt ⇒ không thể resolve hai lần, không thể quên clear timer. */
  private settle(reviewId: string, value: string, reason: CloseReason): void {
    const entry = this.entries.get(reviewId);
    if (!entry) return;
    this.entries.delete(reviewId);
    clearTimeout(entry.timer);
    entry.resolve(value);
    for (const cb of this.closeListeners) cb(reviewId, reason);
  }
}
