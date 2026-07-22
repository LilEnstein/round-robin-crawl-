import { describe, it, expect, vi } from 'vitest';
import { HybridSolver, type CaptchaSolver } from '../solvers';

const stub = (name: string, impl: () => Promise<string>): CaptchaSolver => ({
  name,
  solve: vi.fn(impl),
});

describe('HybridSolver (fallback chain)', () => {
  it('trả kết quả của solver ĐẦU TIÊN có chuỗi khác rỗng; không gọi solver sau', async () => {
    const a = stub('a', async () => ''); // rỗng → bỏ qua
    const b = stub('b', async () => 'ABCDE'); // trúng
    const c = stub('c', async () => 'ZZZZZ'); // không được gọi

    const out = await new HybridSolver([a, b, c]).solve(Buffer.from('x'));

    expect(out).toBe('ABCDE');
    expect(a.solve).toHaveBeenCalledOnce();
    expect(b.solve).toHaveBeenCalledOnce();
    expect(c.solve).not.toHaveBeenCalled();
  });

  it('solver ném lỗi → rơi sang solver kế', async () => {
    const a = stub('a', async () => {
      throw new Error('boom');
    });
    const b = stub('b', async () => 'OK123');
    expect(await new HybridSolver([a, b]).solve(Buffer.from('x'))).toBe('OK123');
  });

  it('tất cả rỗng → trả rỗng (để trọng tài submit + retry của pipeline xử lý)', async () => {
    const h = new HybridSolver([stub('a', async () => ''), stub('b', async () => '')]);
    expect(await h.solve(Buffer.from('x'))).toBe('');
  });

  it('chain rỗng → ném lỗi ngay ở constructor', () => {
    expect(() => new HybridSolver([])).toThrow();
  });
});
