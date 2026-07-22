import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

/**
 * TẦNG 5 — ResultParser: HTML kết quả → bảng → CSV.
 *
 * Chỉ là hàm thuần trên chuỗi HTML (không mạng, không cookie) nên KHÔNG chạm bất biến
 * I1–I6: có thể chạy lại bao nhiêu lần cũng được trên file đã lưu.
 *
 *   npx tsx result-parser.ts                    # result.html → result.csv
 *   npx tsx result-parser.ts vao.html ra.csv
 */

/** Bảng thô: tiêu đề + các dòng, giữ đúng thứ tự cột của trang. */
export interface ResultTable {
  headers: string[];
  rows: string[][];
}

/** Một người nộp thuế (ánh xạ theo TIÊU ĐỀ cột, không theo vị trí — trang đổi cột vẫn đúng). */
export interface MstRecord {
  stt: string;
  mst: string;
  name: string;
  address: string;
  taxOffice: string;
  status: string;
}

const NAMED: Record<string, string> = {
  nbsp: ' ', amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", '#39': "'",
};

/** Trang mã hoá tiếng Việt bằng entity SỐ (`T&#234;n`), tiêu đề khác lại để nguyên UTF-8. */
export const decodeEntities = (s: string): string =>
  s
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&([a-z]+);/gi, (m, n) => NAMED[n.toLowerCase()] ?? m);

/** Ô có thể lồng `<div id="nntName1"><b>…</b></div>` → bóc thẻ, gộp khoảng trắng. */
const cellText = (html: string): string =>
  decodeEntities(html.replace(/<[^>]*>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim();

const CELL_RE = /<t([dh])\b[^>]*>([\s\S]*?)<\/t\1>/gi;

/**
 * Lấy bảng `class="ta_border"` (bảng kết quả) — KHÔNG lấy `class="search_form"` (bảng ô nhập
 * ở trên). Dòng đầu dùng `<th>` là tiêu đề, các dòng `<td>` là dữ liệu.
 * Không tìm thấy bảng (NOT_FOUND / CAPTCHA_WRONG) ⇒ trả bảng rỗng, không ném lỗi.
 */
export function parseResultTable(html: string): ResultTable {
  const table = html.match(/<table[^>]*class="ta_border"[^>]*>([\s\S]*?)<\/table>/i);
  if (!table) return { headers: [], rows: [] };

  const headers: string[] = [];
  const rows: string[][] = [];

  for (const tr of table[1].match(/<tr\b[^>]*>[\s\S]*?<\/tr>/gi) ?? []) {
    const cells: string[] = [];
    let isHeader = false;
    for (const [, tag, inner] of tr.matchAll(CELL_RE)) {
      if (tag.toLowerCase() === 'h') isHeader = true;
      cells.push(cellText(inner));
    }
    if (!cells.length) continue;
    if (isHeader) headers.push(...cells);
    else rows.push(cells);
  }
  return { headers, rows };
}

const KEY_OF: [RegExp, keyof MstRecord][] = [
  [/^stt$/i, 'stt'],
  [/^mst$/i, 'mst'],
  [/tên/i, 'name'],
  [/địa chỉ/i, 'address'],
  [/cơ quan/i, 'taxOffice'],
  [/trạng thái/i, 'status'],
];

/** Bảng thô → bản ghi có tên trường, dò cột theo tiêu đề (thiếu cột ⇒ chuỗi rỗng). */
export function toRecords(table: ResultTable): MstRecord[] {
  const idx = {} as Record<keyof MstRecord, number>;
  table.headers.forEach((h, i) => {
    const hit = KEY_OF.find(([re]) => re.test(h));
    if (hit && idx[hit[1]] === undefined) idx[hit[1]] = i;
  });
  const at = (row: string[], k: keyof MstRecord) =>
    idx[k] === undefined ? '' : row[idx[k]] ?? '';

  return table.rows.map((row) => ({
    stt: at(row, 'stt'),
    mst: at(row, 'mst'),
    name: at(row, 'name'),
    address: at(row, 'address'),
    taxOffice: at(row, 'taxOffice'),
    status: at(row, 'status'),
  }));
}

const esc = (v: string): string => (/[",\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);

/** CSV chuẩn RFC 4180 + BOM UTF-8 (thiếu BOM ⇒ Excel trên Windows hiển thị vỡ tiếng Việt). */
export function toCsv(table: ResultTable): string {
  const lines = [table.headers, ...table.rows].map((r) => r.map(esc).join(','));
  return `﻿${lines.join('\r\n')}\r\n`;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const input = process.argv[2] ?? 'result.html';
  const output = process.argv[3] ?? input.replace(/\.html?$/i, '') + '.csv';
  const table = parseResultTable(readFileSync(input, 'utf8'));
  if (!table.rows.length) {
    console.error(
      `⚠️  ${input}: không thấy bảng kết quả (ta_border). ` +
        'HTML này có thể là NOT_FOUND / CAPTCHA_WRONG — kiểm tra lại lượt chạy.',
    );
    process.exit(2);
  }
  writeFileSync(output, toCsv(table));
  console.log(`✅ ${input} → ${output} (${table.rows.length} dòng, ${table.headers.length} cột)`);
  for (const r of toRecords(table)) console.log(`   ${r.mst}  ${r.name}  [${r.status}]`);
}
