import { describe, it, expect, vi } from 'vitest';
import { DdddocrSolver } from '../solvers';

/** Tạo fetch giả trả về JSON `body`. */
function fakeFetch(body: unknown, ok = true, status = 200) {
  return vi.fn(async () => ({ ok, status, json: async () => body })) as unknown as typeof fetch;
}

describe('DdddocrSolver', () => {
  it('POST image_b64 tới endpoint và trả text đã normalize', async () => {
    const f = fakeFetch({ text: ' 7k9qf ' });
    const s = new DdddocrSolver('http://x/ocr', f);

    const out = await s.solve(Buffer.from('PNGDATA'));

    expect(out).toBe('7k9qf'); // GIỮ chữ thường
    expect(f).toHaveBeenCalledOnce();
    const [url, init] = (f as unknown as { mock: { calls: [string, RequestInit][] } }).mock.calls[0];
    expect(url).toBe('http://x/ocr');
    const sent = JSON.parse(init.body as string) as { image_b64: string };
    expect(sent.image_b64).toBe(Buffer.from('PNGDATA').toString('base64'));
  });

  it('ném lỗi khi service trả !ok', async () => {
    const s = new DdddocrSolver('http://x/ocr', fakeFetch({}, false, 500));
    await expect(s.solve(Buffer.from('x'))).rejects.toThrow(/OCR service/);
  });

  it('KHÔNG tự GET lại captcha — chỉ đúng 1 request (I2)', async () => {
    const f = fakeFetch({ text: 'abcde' });
    const s = new DdddocrSolver('http://x/ocr', f);
    await s.solve(Buffer.from('img'));
    expect(f).toHaveBeenCalledOnce(); // 1 call tới OCR service, không có GET captcha.png
  });

  it('text thiếu → trả rỗng (không crash)', async () => {
    const s = new DdddocrSolver('http://x/ocr', fakeFetch({}));
    expect(await s.solve(Buffer.from('x'))).toBe('');
  });
});
