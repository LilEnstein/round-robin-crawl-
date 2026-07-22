import { describe, it, expect } from 'vitest';
import { normalize } from '../solvers';

describe('normalize()', () => {
  /**
   * HỒI QUY cho bug thật (2026-07-21): bản cũ có `.toUpperCase()`.
   * Ảnh captcha là `76kpb` (chữ THƯỜNG), ddddocr đọc đúng, nhưng bị ép thành `76KPB`
   * ⇒ server từ chối CAPTCHA_WRONG dù đã trúng đúng node và chỉ mất ~4 giây.
   * Captcha trang thuế PHÂN BIỆT HOA/THƯỜNG — Phase 1 (≥99%) dùng `ans.trim()` giữ nguyên chữ.
   */
  it('GIỮ NGUYÊN chữ thường — KHÔNG được ép hoa', () => {
    expect(normalize('76kpb')).toBe('76kpb');
    expect(normalize('r5w7b')).toBe('r5w7b');
    expect(normalize('23dy8')).toBe('23dy8');
  });

  it('giữ nguyên chữ hoa nếu ảnh vốn là chữ hoa', () => {
    expect(normalize('ABC12')).toBe('ABC12');
  });

  it('giữ nguyên chữ hoa-thường lẫn lộn', () => {
    expect(normalize('aB3xY')).toBe('aB3xY');
  });

  it('bỏ khoảng trắng đầu/cuối', () => {
    expect(normalize('  7k9qf \n')).toBe('7k9qf');
  });

  it('bỏ ký tự ngoài chữ và số (gạch, gạch dưới, chấm than...)', () => {
    expect(normalize('a3-x_m2!')).toBe('a3xm2');
  });

  it('chuỗi rỗng / chỉ khoảng trắng → rỗng', () => {
    expect(normalize('   ')).toBe('');
  });

  it('KHÔNG bóc được prose (vì sao cần PROMPT nghiêm ngặt ở AiVisionSolver)', () => {
    expect(normalize('The answer is: 7k9qf.')).toBe('Theansweris7k9qf');
  });
});
