import { writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { stdin as input, stdout as output } from 'node:process';
import { createInterface } from 'node:readline/promises';
import type { Reviewer } from './review';
import { escapeHtml, openInOs } from './html-util';

/**
 * Reviewer DỰ PHÒNG — dùng khi không muốn/không mở được trình duyệt
 * (bật bằng `REVIEW_UI=cli`). Mặc định của dự án là `BrowserReviewer` (có nút bấm).
 *
 * Vẫn giữ nguyên tinh thần "không tự ý submit": mở trang đối chiếu ẢNH | KẾT QUẢ rồi
 * CHỜ người xác nhận ở terminal mới trả mã cho pipeline.
 */
export class CliReviewer implements Reviewer {
  constructor(private readonly htmlPath: string = join(tmpdir(), 'captcha-review.html')) {}

  async review(image: Buffer, guess: string, expectedLen: number): Promise<string> {
    writeFileSync(this.htmlPath, buildHtml(image, guess, expectedLen));
    openInOs(this.htmlPath);
    console.log(`\n⚠️  OCR đọc "${guess}" (${guess.length}/${expectedLen} ký tự). Đã mở trang đối chiếu.`);

    const rl = createInterface({ input, output });
    const answer = rl.question('Mã gửi đi (sửa rồi Enter, hoặc Enter để giữ, gõ "bo" để bỏ qua): ');
    // ĐIỀN SẴN guess để chỉ cần thêm ký tự thiếu — CHỈ khi là TTY: với stdin bị pipe,
    // rl.write() sẽ NỐI vào dòng pipe và cho ra chuỗi rác (đã kiểm chứng).
    if (input.isTTY) rl.write(guess);
    const result = await answer;
    rl.close();

    if (result.trim().toLowerCase() === 'bo') return ''; // bỏ qua → pipeline lấy captcha mới
    return result.trim() === '' ? guess : result;        // để trống ⇒ giữ nguyên guess
  }
}

/** Trang đối chiếu tĩnh: trái = ẢNH captcha, phải = KẾT QUẢ sẽ gửi. */
function buildHtml(image: Buffer, guess: string, len: number): string {
  const ok = guess.length === len;
  return `<!doctype html><meta charset="utf-8"><title>Đối chiếu captcha</title>
<style>
 body{font:16px system-ui,Segoe UI,Arial;margin:24px;background:#fafafa}
 .row{display:flex;gap:24px;align-items:center}
 .box{border:1px solid #ddd;border-radius:8px;padding:16px;background:#fff;text-align:center}
 img{image-rendering:pixelated;width:260px;height:100px;border:1px solid #eee;background:#fff}
 .g{font:700 40px ui-monospace,Consolas,monospace;letter-spacing:8px;margin:8px 0}
 .len{font-weight:700;color:${ok ? '#27ae60' : '#c0392b'}}
</style>
<h2>Đối chiếu trước khi gửi</h2>
<div class="row">
 <div class="box"><div>Ảnh captcha</div>
  <img src="data:image/png;base64,${image.toString('base64')}"></div>
 <div class="box"><div>OCR đọc (sẽ gửi)</div>
  <div class="g">${escapeHtml(guess) || '(rỗng)'}</div>
  <div class="len">${guess.length}/${len} ký tự</div></div>
</div>
<p style="color:#c0392b">Về terminal: sửa cho đủ ${len} ký tự rồi Enter, hoặc Enter để giữ nguyên.</p>`;
}
