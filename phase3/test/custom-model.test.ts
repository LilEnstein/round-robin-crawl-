import { describe, it, expect } from 'vitest';
import { CustomModelSolver } from '../solvers';

describe('CustomModelSolver (khung cho tương lai)', () => {
  it('có tên đúng và solve() ném TODO (chưa hiện thực ở Giai đoạn 1)', async () => {
    const s = new CustomModelSolver();
    expect(s.name).toBe('custom-onnx');
    await expect(s.solve(Buffer.from('x'))).rejects.toThrow(/TODO/);
  });
});
