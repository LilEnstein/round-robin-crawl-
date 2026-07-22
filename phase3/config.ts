import {
  DdddocrSolver,
  AiVisionSolver,
  HybridSolver,
  ReviewSolver,
  BrowserReviewer,
  CliReviewer,
  CaptureSolver,
  type CaptchaSolver,
  type Reviewer,
  type ReviewMode,
} from './solvers';

/** Solver nền theo env SOLVER: ddddocr (MẶC ĐỊNH) | claude | hybrid. */
function makeBaseSolver(): CaptchaSolver {
  switch (process.env.SOLVER) {
    case 'claude':
      return new AiVisionSolver({ model: process.env.CLAUDE_MODEL ?? 'claude-opus-4-8' });
    case 'hybrid':
      return new HybridSolver([new DdddocrSolver(), new AiVisionSolver()]);
    case 'ddddocr':
    case undefined:
    default:
      return new DdddocrSolver();
  }
}

/** Giao diện duyệt: browser (MẶC ĐỊNH, có nút bấm) | cli (dự phòng). */
function makeReviewer(): Reviewer {
  return process.env.REVIEW_UI === 'cli' ? new CliReviewer() : new BrowserReviewer();
}

/**
 * Chọn solver — "đổi 1 dòng" của Giai đoạn 1.
 *
 * ⚠️ MẶC ĐỊNH: **LUÔN hỏi người trước khi POST** (`REVIEW` không set → mode `always`).
 * Nguyên tắc: *không tự ý submit* — mọi mã đều phải qua mắt người, kèm ảnh để đối chiếu.
 *
 *   REVIEW không set / =always  → luôn hỏi (mặc định, an toàn nhất)
 *   REVIEW=mismatch             → chỉ hỏi khi độ dài != CAPTCHA_LEN
 *   REVIEW=off                  → chạy hoàn toàn tự động (dùng cho automation/benchmark)
 *
 * @param reviewer giao diện duyệt do bên gọi TỰ TIÊM. Phase 5 truyền `WebReviewer` (giao diện
 *   web sống lâu) vào đây — nhờ vậy quy tắc `REVIEW`/`CAPTCHA_LEN`/`CAPTURE` chỉ tồn tại ở
 *   MỘT chỗ này, không phải chép sang phase mới. Bỏ trống ⇒ giữ nguyên hành vi cũ (`REVIEW_UI`).
 */
export function makeSolver(reviewer?: Reviewer): CaptchaSolver {
  const base = makeBaseSolver();
  const mode = (process.env.REVIEW ?? 'always').toLowerCase();

  const withReview =
    mode === 'off'
      ? base
      : new ReviewSolver(base, reviewer ?? makeReviewer(), {
          mode: (mode === 'mismatch' ? 'mismatch' : 'always') as ReviewMode,
          expectedLen: Number(process.env.CAPTCHA_LEN ?? '5'),
        });

  // CAPTURE=1 → bọc ngoài cùng để lưu ẢNH + MÃ ĐÃ GỬI + Δt (chẩn đoán CAPTCHA_WRONG)
  return process.env.CAPTURE === '1' ? new CaptureSolver(withReview) : withReview;
}
