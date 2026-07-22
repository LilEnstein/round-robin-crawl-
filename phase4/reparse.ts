import './env-init'; // ⬅ PHẢI ĐỨNG ĐẦU
import { pathToFileURL } from 'node:url';
import { parseResultTable, toRecords } from '../phase3/result-parser';
import { openStore } from './db';
import type { Store } from './store';

/**
 * Dựng lại `taxpayers` từ HTML đã lưu trong `raw_responses` — **0 request mạng** (I9).
 *
 * Đây là lý do tồn tại của bảng `raw_responses`: sửa `toRecords()` xong thì chạy file này,
 * KHÔNG phải bắn lại 50k request lên server Tổng cục Thuế (ARCHITECTURE.md §0).
 *
 * ⚠️ Bất biến của chính file này: TUYỆT ĐỐI không import gì từ `phase1/pipeline.ts`.
 * Nó phải chạy được khi đã rút mạng — đó cũng là cách nghiệm thu I9.
 *
 *   npm run reparse -- dry-run     → chỉ đếm, KHÔNG ghi
 *   npm run reparse                → ghi thật
 *
 * ⚠️ Dùng `dry-run` (không có `--`): trên Windows `npm run x -- --co-gach` bị npm nuốt mất.
 */

export async function reparse(store: Store, dryRun: boolean): Promise<{ pages: number; records: number }> {
  const raws = await store.successRaws();
  let records = 0;

  for (const raw of raws) {
    const recs = toRecords(parseResultTable(raw.body));
    records += recs.length;
    if (!dryRun && recs.length) await store.upsertTaxpayers(raw.targetId, recs);
  }
  return { pages: raws.length, records };
}

export async function main(dryRun: boolean): Promise<void> {
  const store = await openStore();
  try {
    const { pages, records } = await reparse(store, dryRun);
    console.log(
      dryRun
        ? `[dry-run] ${pages} trang HTML → ${records} bản ghi (CHƯA ghi gì vào DB)`
        : `✅ ${pages} trang HTML → ${records} bản ghi đã UPSERT (0 request mạng)`,
    );
  } finally {
    await store.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.includes('dry-run') || process.argv.includes('--dry-run')).catch((e) => {
    console.error('LỖI:', e instanceof Error ? e.message : e);
    process.exit(1);
  });
}
