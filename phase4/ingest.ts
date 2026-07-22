import './env-init'; // ⬅ PHẢI ĐỨNG ĐẦU
import { readFileSync } from 'node:fs';
import { basename } from 'node:path';
import { pathToFileURL } from 'node:url';
import { openStore } from './db';
import { normalizeKey, type KeyType, type TargetInput } from './store';

/**
 * Nạp input vào bảng `targets`.
 *
 * IDEMPOTENT (I7): nạp lại đúng file lần thứ hai ⇒ 0 dòng mới, và KHÔNG reset
 * `status`/`attempts` của mã đã chạy xong (`ON CONFLICT DO NOTHING` trong store).
 * Đó là lý do có thể "cứ nạp thêm file mới" mà không sợ chạy lại từ đầu.
 *
 *   npm run ingest -- danh-sach.csv
 *   npm run ingest -- ten-cong-ty.txt fullname
 */

const HEADER_RE = /^(mst|ma\s*so\s*thue|ten|lookup_key|key)$/i;

/** "Mã số thuế" → "ma so thue": bỏ dấu để một regex bắt được mọi kiểu gõ tiêu đề. */
const deaccent = (s: string): string =>
  s.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/gi, 'd');

/** File CSV/TXT → danh sách target. Lấy CỘT ĐẦU của mỗi dòng, bỏ dòng rỗng/tiêu đề/comment. */
export function parseInput(text: string, keyType: KeyType, source: string): TargetInput[] {
  const out: TargetInput[] = [];
  const seen = new Set<string>();

  for (const line of text.split(/\r?\n/)) {
    const raw = line.split(/[,;\t]/)[0]?.trim() ?? '';
    if (!raw || raw.startsWith('#') || HEADER_RE.test(deaccent(raw))) continue;

    const key = keyType === 'mst' ? normalizeKey(raw) : raw.trim();
    if (!key || seen.has(key)) continue; // khử trùng NGAY trong file, đỡ 1 vòng UPSERT
    seen.add(key);
    out.push({ lookupKey: key, keyType, source });
  }
  return out;
}

export async function main(file: string, keyType: KeyType = 'mst'): Promise<void> {
  const rows = parseInput(readFileSync(file, 'utf8'), keyType, basename(file));
  const store = await openStore();
  try {
    const added = await store.ingest(rows);
    console.log(
      `Đã nạp ${file}: ${rows.length} dòng hợp lệ | mới: ${added} | đã có: ${rows.length - added}`,
    );
    console.log('Trạng thái:', await store.counts());
  } finally {
    await store.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const file = process.argv[2];
  if (!file) {
    console.error('Thiếu tên file. Ví dụ: npm run ingest -- danh-sach.csv [mst|fullname|cmt]');
    process.exit(2);
  }
  main(file, (process.argv[3] as KeyType) ?? 'mst').catch((e) => {
    console.error('LỖI:', e instanceof Error ? e.message : e);
    process.exit(1);
  });
}
