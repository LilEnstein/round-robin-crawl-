import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { CaptchaSolver } from './types';

/**
 * Decorator CHẨN ĐOÁN: lưu lại **bằng chứng** của mỗi lượt giải captcha.
 *
 * Vì sao cần? Khi liên tục nhận `CAPTCHA_WRONG` **dù đã trúng đúng node**, có 2 khả năng mà
 * nhìn log KHÔNG phân biệt được:
 *   (a) Mã đọc SAI thật (OCR nhầm, hoặc người bấm ĐỒNG Ý mà chưa đối chiếu kỹ).
 *   (b) Mã đọc ĐÚNG nhưng captcha đã **hết hạn** do khoảng thời gian từ lúc tải ảnh đến lúc
 *       POST quá lâu (người xem/bấm chậm).
 *
 * Cách phân biệt: lưu **ảnh** + **mã đã gửi** + **thời gian giữ ảnh (Δt)**. Sau đó mở ảnh ra
 * đối chiếu bằng mắt:
 *   - Ảnh khác mã đã gửi  ⇒ (a) đọc sai.
 *   - Ảnh khớp mã đã gửi mà vẫn bị từ chối, và Δt lớn ⇒ (b) hết hạn ⇒ phải bấm nhanh hơn.
 *
 * Bật bằng `CAPTURE=1`. File nằm ở `phase3/debug/`.
 */
export class CaptureSolver implements CaptchaSolver {
  readonly name: string;
  private seq = 0;

  constructor(
    private readonly base: CaptchaSolver,
    private readonly dir = 'debug',
  ) {
    this.name = `capture(${base.name})`;
    mkdirSync(this.dir, { recursive: true });
  }

  async solve(image: Buffer): Promise<string> {
    const n = String(++this.seq).padStart(3, '0');
    const t0 = Date.now();

    const answer = await this.base.solve(image); // gồm cả thời gian người duyệt
    const heldMs = Date.now() - t0;

    const png = join(this.dir, `${n}-${answer || 'BOQUA'}.png`);
    writeFileSync(png, image);
    appendFileSync(
      join(this.dir, 'log.txt'),
      `#${n}\tma_gui=${answer || '(bo qua)'}\tgiu_anh=${(heldMs / 1000).toFixed(1)}s\tfile=${png}\n`,
    );
    console.log(`   📸 Đã lưu bằng chứng: ${png} (giữ ảnh ${(heldMs / 1000).toFixed(1)}s)`);

    return answer;
  }
}
