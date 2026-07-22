import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { parseResultTable, toRecords, toCsv } from '../result-parser';

// Bản chép của một `result.html` THẬT (SUCCESS, MST 0108438085). Dùng bản trong `fixtures/`
// chứ KHÔNG dùng `phase3/result.html` — file đó bị .gitignore nên máy mới sẽ không có.
const here = dirname(fileURLToPath(import.meta.url));
const realHtml = readFileSync(resolve(here, '../fixtures/result-sample.html'), 'utf8');

describe('parseResultTable() trên HTML THẬT (fixtures/result-sample.html)', () => {
  const table = parseResultTable(realHtml);

  it('đọc đúng 6 cột và giải mã HTML entity ở tiêu đề', () => {
    expect(table.headers).toEqual([
      'STT',
      'MST',
      'Tên người nộp thuế', // nguồn là `T&#234;n ng&#432;&#7901;i n&#7897;p thu&#7871;`
      'Địa chỉ trụ sở/địa chỉ kinh doanh',
      'Cơ quan thuế quản lý',
      'Trạng thái MST',
    ]);
  });

  it('đọc đủ số dòng dữ liệu, KHÔNG lẫn dòng tiêu đề', () => {
    expect(table.rows).toHaveLength(2);
  });

  it('bóc sạch thẻ lồng (<div><b>) và khoảng trắng thừa trong ô', () => {
    const [r1, r2] = toRecords(table);
    expect(r1.mst).toBe('0108438085-001');
    expect(r1.name).toBe(
      'VĂN PHÒNG ĐẠI DIỆN TẠI THÀNH PHỐ HỒ CHÍ MINH – CÔNG TY CỔ PHẦN KALAPA',
    );
    // ô địa chỉ trong HTML có khoảng trắng đầu: `<td> Tầng 8, ...`
    expect(r1.address).toBe(
      'Tầng 8, 99 Nguyễn Thị Minh Khai, Phường Bến Thành, TP Hồ Chí Minh',
    );
    expect(r1.taxOffice).toBe('Thuế Thành phố Hồ Chí Minh');
    expect(r1.status).toBe('NNT đang hoạt động');
    expect(r2.mst).toBe('0108438085');
    expect(r2.name).toBe('CÔNG TY CỔ PHẦN KALAPA');
  });
});

describe('parseResultTable() các ca biên', () => {
  it('NOT_FOUND / không có bảng → 0 dòng, không ném lỗi', () => {
    const t = parseResultTable('<html><body>Không tìm thấy người nộp thuế</body></html>');
    expect(t.headers).toEqual([]);
    expect(t.rows).toEqual([]);
  });

  it('chỉ lấy bảng ta_border, không nuốt bảng form phía trên', () => {
    const html = `
      <table class="search_form"><tr><td>Mã số thuế</td></tr></table>
      <table class="ta_border">
        <tr><th>STT</th><th>MST</th></tr>
        <tr><td>1</td><td>123</td></tr>
      </table>`;
    const t = parseResultTable(html);
    expect(t.headers).toEqual(['STT', 'MST']);
    expect(t.rows).toEqual([['1', '123']]);
  });

  it('giải mã entity tên (&nbsp; &amp; &#39;) lẫn entity số', () => {
    const html = `<table class="ta_border">
      <tr><th>MST</th></tr>
      <tr><td>A&nbsp;&amp;&nbsp;B &#272;&#7841;i</td></tr>
    </table>`;
    expect(parseResultTable(html).rows[0][0]).toBe('A & B Đại');
  });
});

describe('toCsv()', () => {
  it('bọc nháy kép ô có dấu phẩy và nhân đôi nháy kép bên trong', () => {
    const csv = toCsv({
      headers: ['MST', 'Địa chỉ'],
      rows: [['123', 'Số 1, Hà Nội']],
    });
    expect(csv.split('\r\n')[1]).toBe('123,"Số 1, Hà Nội"');

    const quoted = toCsv({ headers: ['A'], rows: [['nói "xin chào"']] });
    expect(quoted.split('\r\n')[1]).toBe('"nói ""xin chào"""');
  });

  it('mở đầu bằng BOM UTF-8 để Excel không vỡ tiếng Việt', () => {
    expect(toCsv({ headers: ['MST'], rows: [] }).startsWith('﻿')).toBe(true);
  });

  it('kết thúc bằng xuống dòng, dùng CRLF', () => {
    const csv = toCsv({ headers: ['A', 'B'], rows: [['1', '2']] });
    expect(csv).toBe('﻿A,B\r\n1,2\r\n');
  });
});
