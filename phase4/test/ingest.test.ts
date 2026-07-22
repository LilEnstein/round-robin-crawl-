import { describe, expect, it } from 'vitest';
import { parseInput } from '../ingest';
import { normalizeKey } from '../store';

describe('parseInput', () => {
  const keys = (text: string, type: 'mst' | 'fullname' = 'mst') =>
    parseInput(text, type, 'f.csv').map((r) => r.lookupKey);

  it('lấy cột đầu của CSV, bỏ dòng rỗng và comment', () => {
    expect(keys('0101248141,CÔNG TY A\n\n# ghi chú\n0108438085;X')).toEqual([
      '0101248141',
      '0108438085',
    ]);
  });

  it('bỏ dòng tiêu đề', () => {
    expect(keys('MST,Tên\n0101248141')).toEqual(['0101248141']);
    expect(keys('Mã số thuế\n0101248141')).toEqual(['0101248141']);
  });

  it('chuẩn hoá MST người gõ tay (khoảng trắng, dấu chấm)', () => {
    expect(keys('0101 248 141\n0101.248.142')).toEqual(['0101248141', '0101248142']);
  });

  it('khử trùng ngay trong file', () => {
    expect(keys('0101248141\n0101248141\n0101 248 141')).toEqual(['0101248141']);
  });

  it('giữ nguyên khoảng trắng bên trong khi tra theo TÊN', () => {
    expect(keys('CÔNG TY CỔ PHẦN KALAPA', 'fullname')).toEqual(['CÔNG TY CỔ PHẦN KALAPA']);
  });

  it('gắn source và keyType cho mọi dòng', () => {
    expect(parseInput('1\n2', 'cmt', 'x.txt')).toEqual([
      { lookupKey: '1', keyType: 'cmt', source: 'x.txt' },
      { lookupKey: '2', keyType: 'cmt', source: 'x.txt' },
    ]);
  });
});

describe('normalizeKey', () => {
  it('giữ dấu gạch của MST chi nhánh', () => {
    expect(normalizeKey(' 0108438085-001 ')).toBe('0108438085-001');
  });
});
