import { describe, it, expect } from 'vitest';
import {
  DdddocrSolver,
  AiVisionSolver,
  HybridSolver,
  CustomModelSolver,
  type CaptchaSolver,
} from '../solvers';
import { makeSolver } from '../config';

/**
 * Contract test — mọi solver thỏa hợp đồng `CaptchaSolver` (name + solve(Buffer)).
 *
 * Việc solver GẮN được vào `MstLookupPipeline` của Phase 1 (structural typing) được bảo
 * chứng ở tầng BIÊN DỊCH: `npm run typecheck` (tsc) typecheck `run.ts` — file này import
 * `../phase1/pipeline` và construct pipeline với `makeSolver()`; và nghiệm thu LIVE qua
 * `run.ts` (README §AC2). Ở đây KHÔNG import phase1 tại runtime để bộ test không phụ thuộc
 * cấu hình tsconfig của monorepo Crawlee.
 */
const solvers: CaptchaSolver[] = [
  new DdddocrSolver(),
  new AiVisionSolver(),
  new HybridSolver([new DdddocrSolver()]),
  new CustomModelSolver(),
];

describe('Contract — CaptchaSolver', () => {
  it('mỗi solver có name:string và solve nhận 1 tham số (image: Buffer)', () => {
    for (const s of solvers) {
      expect(typeof s.name).toBe('string');
      expect(typeof s.solve).toBe('function');
      expect(s.solve.length).toBe(1);
    }
  });

  /** Chạy fn với REVIEW=<value> rồi khôi phục env. */
  const withReview = (value: string | undefined, fn: () => void) => {
    const prev = process.env.REVIEW;
    if (value === undefined) delete process.env.REVIEW;
    else process.env.REVIEW = value;
    try {
      fn();
    } finally {
      if (prev === undefined) delete process.env.REVIEW;
      else process.env.REVIEW = prev;
    }
  };

  it('MẶC ĐỊNH (REVIEW chưa set) → LUÔN hỏi người trước khi submit', () => {
    withReview(undefined, () => {
      const s = makeSolver();
      expect(typeof s.solve).toBe('function');
      expect(s.name).toBe('review:always(ddddocr)'); // ⬅ không tự ý submit
    });
  });

  it('REVIEW=mismatch → chỉ hỏi khi lệch độ dài', () => {
    withReview('mismatch', () => expect(makeSolver().name).toBe('review:mismatch(ddddocr)'));
  });

  it('REVIEW=off → chạy tự động hoàn toàn (dùng cho automation)', () => {
    withReview('off', () => expect(makeSolver().name).toBe('ddddocr'));
  });
});
