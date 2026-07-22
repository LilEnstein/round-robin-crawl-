import type { Reviewer } from '../phase3/solvers';
import type { ReviewHub } from './review-hub';

/**
 * `Reviewer` bản web — cầu nối DUY NHẤT giữa giao diện Phase 5 và lõi Phase 1/3.
 *
 * Ngắn đến mức này là có chủ đích: mọi trạng thái nằm ở `ReviewHub`, mọi quyết định
 * (chuẩn hoá chuỗi, `mode`, `expectedLen`) đã nằm ở `ReviewSolver` của Phase 3.
 * Thêm logic vào đây = bắt đầu chép lại Phase 3 lần thứ hai.
 *
 * Cắm vào bằng đúng "một dòng": `makeSolver(new WebReviewer(hub))` — xem `server.ts`.
 */
export class WebReviewer implements Reviewer {
  constructor(private readonly hub: ReviewHub) {}

  review(image: Buffer, guess: string, expectedLen: number): Promise<string> {
    return this.hub.open(image, guess, expectedLen).answer;
  }
}
