import type { Store } from './store';
import { SqliteStore } from './store-sqlite';
import { maskUrl, PostgresStore } from './store-postgres';

/**
 * Factory chọn CSDL theo `.env` — "đổi 1 dòng" của Trục C (ARCHITECTURE.md §7.1).
 *
 *   DB_DRIVER=sqlite    (mặc định)  → DB_PATH=mst.db
 *   DB_DRIVER=postgres              → DATABASE_URL=postgres://user:pass@host:5432/db
 *
 * LUÔN in ra đang dùng CSDL nào (mật khẩu bị che) — cùng tinh thần với báo cáo proxy ở
 * `phase3/proxy.ts`: *đo, đừng đoán*. Log nghiệm thu phải tự nói được dữ liệu nằm ở đâu.
 */
export async function openStore(): Promise<Store> {
  const driver = (process.env.DB_DRIVER ?? 'sqlite').toLowerCase();

  if (driver === 'postgres' || driver === 'postgresql' || driver === 'pg') {
    const url = process.env.DATABASE_URL;
    if (!url) throw new Error('DB_DRIVER=postgres nhưng thiếu DATABASE_URL trong .env');
    console.log(`CSDL: PostgreSQL — ${maskUrl(url)}`);
    return PostgresStore.open(url, process.env.DB_SCHEMA ?? 'public');
  }

  const path = process.env.DB_PATH ?? 'mst.db';
  console.log(`CSDL: SQLite — ${path}`);
  return new SqliteStore(path);
}
