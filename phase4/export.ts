import './env-init'; // ⬅ PHẢI ĐỨNG ĐẦU
import { writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { toCsv, type ResultTable } from '../phase3/result-parser';
import { openStore } from './db';
import type { ExportRow } from './store';

/**
 * DB → CSV (I8: DB là nguồn chuẩn, CSV chỉ là BẢN CHỤP để bàn giao).
 *
 * Dùng lại `toCsv()` của Phase 3 — hàm đó đã có BOM UTF-8, thiếu BOM là Excel trên Windows
 * hiển thị vỡ tiếng Việt. Viết lại CSV ở đây = sớm muộn cũng quên BOM.
 *
 *   npm run export                                  → export.csv (tất cả)
 *   npm run export -- ket-qua.csv                   → đổi tên file ra
 *   npm run export -- ket-qua.csv danh-sach.csv     → chỉ lấy dữ liệu từ input `danh-sach.csv`
 *
 * ⚠️ Tham số ở đây là VỊ TRÍ, không phải `--co=gia-tri`: trên Windows `npm run x -- --a=b`
 * bị npm nuốt mất (nó tưởng là cấu hình của chính npm). Đã đo, không phải phỏng đoán.
 */

const HEADERS = ['MST', 'Tên người nộp thuế', 'Địa chỉ', 'Cơ quan thuế', 'Trạng thái', 'Khoá tra', 'Nguồn', 'Thời điểm lấy'];

export const toTable = (rows: ExportRow[]): ResultTable => ({
  headers: HEADERS,
  rows: rows.map((r) => [
    r.taxId,
    r.name,
    r.address,
    r.taxDepartment,
    r.status,
    r.lookupKey,
    r.source,
    r.fetchedAt,
  ]),
});

export async function main(out: string, source?: string): Promise<void> {
  const store = await openStore();
  try {
    const rows = await store.exportRows({ source });
    writeFileSync(out, toCsv(toTable(rows)));
    console.log(`✅ ${rows.length} bản ghi → ${out} (mở bằng Excel)`);
  } finally {
    await store.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv[2] ?? 'export.csv', process.argv[3]).catch((e) => {
    console.error('LỖI:', e instanceof Error ? e.message : e);
    process.exit(1);
  });
}
