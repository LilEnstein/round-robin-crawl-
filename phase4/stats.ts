import './env-init'; // ⬅ PHẢI ĐỨNG ĐẦU
import { pathToFileURL } from 'node:url';
import { openStore } from './db';
import type { TargetStatus } from './store';

/**
 * Bảng đếm theo trạng thái — thứ người vận hành nhìn nhiều nhất khi batch đang chạy.
 * Chạy được ở cửa sổ khác trong lúc worker vẫn chạy (SQLite bật WAL: đọc không chặn ghi).
 */

const ORDER: TargetStatus[] = [
  'pending',
  'in_progress',
  'done',
  'not_found',
  'needs_captcha',
  'paused',
  'failed',
  'skipped_by_robots',
];

const NOTE: Partial<Record<TargetStatus, string>> = {
  not_found: 'không tìm thấy NNT — đây là KẾT QUẢ, không phải lỗi',
  needs_captcha: 'hết ngân sách đọc captcha — cần người duyệt',
  paused: 'đang nghỉ vì 429 — lần chạy sau tự về pending',
  in_progress: 'đang chạy (hoặc worker chết, sẽ tự về pending khi hết lease)',
};

export async function main(): Promise<void> {
  const store = await openStore();
  try {
    const counts = await store.counts();
    const total = Object.values(counts).reduce((a, b) => a + b, 0);
    const keys = [...new Set([...ORDER, ...Object.keys(counts)])] as TargetStatus[];

    console.log(`\nTổng: ${total} target`);
    for (const k of keys) {
      const n = counts[k] ?? 0;
      if (!n) continue;
      const pct = ((n / total) * 100).toFixed(1).padStart(5);
      console.log(`  ${k.padEnd(18)} ${String(n).padStart(7)}  ${pct}%  ${NOTE[k] ?? ''}`);
    }
    const left = (counts.pending ?? 0) + (counts.in_progress ?? 0) + (counts.paused ?? 0);
    if (left) {
      const rpm = Number(process.env.RPM_LIMIT ?? '20');
      console.log(`\nCòn ${left} target — với RPM_LIMIT=${rpm} thì tối thiểu ~${Math.ceil(left / rpm)} phút.`);
    }
  } finally {
    await store.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((e) => {
    console.error('LỖI:', e instanceof Error ? e.message : e);
    process.exit(1);
  });
}
