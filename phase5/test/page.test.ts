import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * Trang là HTML/JS thuần, không build step ⇒ không có trình biên dịch nào bắt lỗi "gõ nhầm id".
 * Hai bài kiểm rẻ tiền dưới đây thay cho việc đó, và canh đúng hai lỗi dễ xảy ra nhất khi bê
 * giao diện từ `mst-captcha-ui-demo.html` sang bản thật:
 *   1. `$('abc')` trỏ vào id không tồn tại ⇒ trang chết lặng, không báo gì.
 *   2. Sót lại mã MÔ PHỎNG của demo ⇒ giao diện "chạy được" bằng dữ liệu bịa (tệ hơn hỏng hẳn).
 */
const read = (f: string): string =>
  readFileSync(fileURLToPath(new URL(`../public/${f}`, import.meta.url)), 'utf8');

/**
 * Bỏ chú thích trước khi soi: các file này CỐ Ý nhắc tên `fakeOCR`/`drawCaptcha` trong phần
 * ghi chú "đã thay bằng gì". Không bóc ra thì test bắt nhầm văn xuôi thay vì bắt mã.
 */
const code = (s: string): string => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/<!--[\s\S]*?-->/g, '');

const html = code(read('index.html'));
const js = code(read('app.js'));
const css = code(read('styles.css'));

describe('trang web', () => {
  it('mọi id mà app.js dùng đều có thật trong index.html', () => {
    const used = [...js.matchAll(/\$\('([^']+)'\)/g)].map((m) => m[1]);
    const declared = new Set([...html.matchAll(/id="([^"]+)"/g)].map((m) => m[1]));

    expect(used.length).toBeGreaterThan(10); // chắc chắn đang quét đúng file
    expect([...new Set(used)].filter((id) => !declared.has(id))).toEqual([]);
  });

  it('mọi class app.js gán đều có định nghĩa trong styles.css', () => {
    for (const cls of ['conn on', 'conn off', 'clock hot', 'clock dead', 'cbox risky', 'cbox empty']) {
      expect(css).toContain('.' + cls.replace(' ', '.'));
    }
  });

  it('KHÔNG còn dấu vết mô phỏng của bản demo', () => {
    // state.truth / đáp án captcha: ngoài đời chỉ server thuế biết ⇒ mọi thứ dựa vào nó là bịa.
    for (const banned of ['fakeOCR', 'drawCaptcha', 'genCaptcha', 'state.truth', 'Xem đáp án', 'buildRows']) {
      expect(js + html).not.toContain(banned);
    }
    expect(html).not.toContain('<canvas'); // ảnh captcha phải là ảnh THẬT
    expect(html).not.toContain('BẢN DEMO');
  });

  it('ảnh captcha lấy từ sự kiện SSE, không tự gọi captcha.png (bất biến I2)', () => {
    expect(js).toContain('imageBase64');
    expect(js + html).not.toContain('captcha.png');
  });

  it('CSV do server dựng — trang KHÔNG tự ghép chuỗi CSV lần thứ hai', () => {
    expect(js).toContain('/api/export.csv');
    expect(js).not.toContain('\\uFEFF'); // demo tự chèn BOM trong JS; giờ là việc của toCsv()
  });

  it('giao diện KHÔNG chứa emoji/icon (giữ giao diện chuyên nghiệp)', () => {
    // Emoji đọc được ở mọi HĐH — quét cả phần tử pictographic lẫn variation-selector + vài ký
    // hiệu trang trí đã bỏ (● ○ ⏱ ⏸ ▶ ⏹ ⤓ ↺). Dấu typography (· — … ›) vẫn được phép.
    const EMOJI = /[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}⬅-⬇⤴⤵️⏱⏸⏺▶●○⤓↺]/u;
    for (const [name, src] of [['index.html', html], ['app.js', js]] as const) {
      const hit = src.match(EMOJI);
      expect(hit, `${name} còn icon: ${hit?.[0]}`).toBeNull();
    }
  });

  it('ô nhập mã KHÔNG ép hoa (captcha phân biệt HOA/thường)', () => {
    expect(css).not.toMatch(/\.code-input[^}]*text-transform\s*:\s*uppercase/);
    expect(js).not.toMatch(/codeInput'\)\.value[^;]*toUpperCase/);
  });
});
