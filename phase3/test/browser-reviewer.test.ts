import { describe, it, expect } from 'vitest';
import { BrowserReviewer } from '../solvers';

const IMG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

/** Lấy URL (kèm nonce) mà reviewer in ra console. */
function captureUrl(): { restore: () => void; url: () => string } {
  const original = console.log;
  let found = '';
  console.log = (...args: unknown[]) => {
    const m = String(args.join(' ')).match(/http:\/\/127\.0\.0\.1:\d+\/\?r=[a-f0-9-]+/);
    if (m) found = m[0];
  };
  return { restore: () => (console.log = original), url: () => found };
}

/**
 * HỒI QUY cho bug thật đã gặp: trang duyệt dùng URL cố định + KHÔNG có header chống cache
 * ⇒ trình duyệt phục vụ lại TRANG CŨ ⇒ người dùng duyệt mã của ẢNH CŨ cho ẢNH MỚI
 * (log thật: OCR đọc "R28BY" nhưng duyệt ra "CA2XE"). Kết quả: chắc chắn CAPTCHA_WRONG.
 */
describe('BrowserReviewer — chống trang cũ/tab cũ', () => {
  it('URL có nonce riêng mỗi lượt + header no-store; nonce SAI bị từ chối 409, nonce ĐÚNG được nhận', async () => {
    const cap = captureUrl();
    const reviewer = new BrowserReviewer(8791);
    const pending = reviewer.review(IMG, 'R28BY', 5);

    // chờ server sẵn sàng
    for (let i = 0; i < 40 && !cap.url(); i++) await new Promise((r) => setTimeout(r, 50));
    const url = cap.url();
    cap.restore();

    expect(url).toMatch(/\/\?r=[a-f0-9-]{36}$/); // có nonce dạng UUID
    const nonce = url.split('r=')[1];

    // 1) Trang phải cấm cache (nếu không, trình duyệt sẽ dùng lại trang của captcha trước)
    const pageRes = await fetch(url);
    expect(pageRes.headers.get('cache-control')).toContain('no-store');

    // 2) Bấm từ TAB CŨ (nonce sai) → 409, KHÔNG được tính
    const stale = await fetch(`http://127.0.0.1:8791/submit`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ value: 'CA2XE', nonce: 'nonce-cu' }),
    });
    expect(stale.status).toBe(409);

    // 3) Bấm từ tab ĐÚNG → được nhận, promise resolve đúng giá trị
    const ok = await fetch(`http://127.0.0.1:8791/submit`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ value: 'R28BY', nonce }),
    });
    expect(ok.status).toBe(200);
    await expect(pending).resolves.toBe('R28BY'); // KHÔNG phải "CA2XE" của tab cũ
  });

  it('mỗi lượt duyệt sinh nonce KHÁC nhau (không thể trùng URL)', async () => {
    const grab = async (port: number, guess: string) => {
      const cap = captureUrl();
      const r = new BrowserReviewer(port);
      const p = r.review(IMG, guess, 5);
      for (let i = 0; i < 40 && !cap.url(); i++) await new Promise((x) => setTimeout(x, 50));
      const u = cap.url();
      cap.restore();
      await fetch(`http://127.0.0.1:${port}/submit`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ value: guess, nonce: u.split('r=')[1] }),
      });
      await p;
      return u;
    };
    const a = await grab(8792, 'AAAAA');
    const b = await grab(8793, 'BBBBB');
    expect(a.split('r=')[1]).not.toBe(b.split('r=')[1]);
  });
});
