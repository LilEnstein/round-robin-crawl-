import { beforeEach, describe, expect, it } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { PostgresStore, type PgPool } from '../store-postgres';
import type { MstRecord } from '../../phase3/result-parser';
import type { TargetInput } from '../store';

/**
 * Đường PostgreSQL chạy trên **PGlite** — chính engine Postgres biên dịch sang WASM.
 *
 * Vì sao không mock: SQL của Postgres khác SQLite thật sự (`$1`, `FOR UPDATE SKIP LOCKED`,
 * `now() + interval`, `excluded`, ép kiểu `$1::text`). Mock thì mọi câu SQL sai vẫn "xanh".
 * Ở đây SQL được **Postgres thật** phân tích và thực thi, chỉ khác chỗ chạy trong tiến trình.
 *
 * Còn lại phải kiểm trên server thật: hành vi ĐA KẾT NỐI của `SKIP LOCKED` (PGlite 1 kết nối).
 */

/** Một câu SQL, hay cả file DDL nhiều câu ngăn bằng `;`? */
const isMultiStatement = (sql: string) => /;[\s\S]*\S/.test(sql.trim().replace(/;\s*$/, ''));

/** PGlite → hợp đồng `PgPool` tối thiểu mà PostgresStore cần. */
const poolOf = (db: PGlite): PgPool => {
  const query = async (text: string, params?: unknown[]) => {
    // `pool.query` của node-postgres nuốt được cả file DDL nhiều câu (simple query protocol);
    // PGlite thì bắt buộc dùng `exec` cho trường hợp đó. Khác biệt của TEST HARNESS, không
    // phải của SQL — nên xử lý ở đây thay vì bẻ cong store cho vừa PGlite.
    if (isMultiStatement(text)) {
      await db.exec(text);
      return { rows: [] as never[], rowCount: 0 };
    }
    const r = await db.query(text, params as never[]);
    // node-postgres trả `rowCount`; PGlite gọi tên khác.
    return { rows: r.rows as never[], rowCount: r.affectedRows ?? r.rows.length };
  };
  return {
    query: query as PgPool['query'],
    connect: async () => ({ query: query as PgPool['query'], release: () => {} }),
    end: () => db.close(),
  };
};

const input = (key: string, source = 'a.csv'): TargetInput => ({
  lookupKey: key,
  keyType: 'mst',
  source,
});
const rec = (over: Partial<MstRecord> = {}): MstRecord => ({
  stt: '1',
  mst: '0101248141',
  name: 'CÔNG TY A',
  address: 'Hà Nội',
  taxOffice: 'Thuế Hà Nội',
  status: 'NNT đang hoạt động',
  ...over,
});

let db: PGlite;
let store: PostgresStore;
let pool: PgPool;

beforeEach(async () => {
  db = new PGlite();
  pool = poolOf(db);
  store = await PostgresStore.fromPool(pool);
});

const targetRow = async (id: number) =>
  (await pool.query<{ status: string; attempts: number }>(
    'SELECT status, attempts FROM targets WHERE id=$1',
    [id],
  )).rows[0];

const countOf = async (table: string) =>
  Number((await pool.query<{ n: string }>(`SELECT COUNT(*) AS n FROM ${table}`)).rows[0].n);

describe('PostgresStore (chạy trên Postgres WASM)', () => {
  it('schema.pg.sql tạo đủ bảng', async () => {
    const r = await pool.query<{ table_name: string }>(
      "SELECT table_name FROM information_schema.tables WHERE table_schema='public' ORDER BY 1",
    );
    expect(r.rows.map((x) => x.table_name)).toEqual([
      'captcha_review',
      'lookup_hits',
      'raw_responses',
      'robots_cache',
      'targets',
      'taxpayer_branches',
      'taxpayers',
    ]);
  });

  it('ingest idempotent (I7)', async () => {
    expect(await store.ingest([input('1'), input('2')])).toBe(2);
    expect(await store.ingest([input('1'), input('2')])).toBe(0);
    expect(await countOf('targets')).toBe(2);
  });

  it('claim (SKIP LOCKED + interval) lấy từng target một và tăng attempts', async () => {
    await store.ingest([input('1'), input('2')]);
    const a = await store.claim('w1', 60);
    const b = await store.claim('w2', 60);

    expect(a!.attempts).toBe(1);
    expect(a!.id).not.toBe(b!.id);
    expect(await store.claim('w3', 60)).toBeNull();
  });

  it('lease hết hạn ⇒ nhặt lại target của worker đã chết', async () => {
    await store.ingest([input('1')]);
    const a = await store.claim('w-chet', -1);
    expect(await store.claim('w-song', 60)).toMatchObject({ id: a!.id });
  });

  it('finish/release + undoAttempt và resumePaused', async () => {
    await store.ingest([input('1')]);
    const t = await store.claim('w', 60);
    await store.finish(t!.id, 'paused', { undoAttempt: true, error: 'RATE_LIMITED' });
    expect(await targetRow(t!.id)).toMatchObject({ status: 'paused', attempts: 0 });

    expect(await store.resumePaused()).toBe(1);
    expect((await targetRow(t!.id)).status).toBe('pending');
  });

  it('saveRaw cùng attempt_no ⇒ ĐÈ', async () => {
    await store.ingest([input('1')]);
    await store.saveRaw(1, 1, 'CAPTCHA_WRONG', null, 'a');
    await store.saveRaw(1, 1, 'SUCCESS', 200, 'b');

    expect(await countOf('raw_responses')).toBe(1);
    expect(await store.successRaws()).toEqual([{ targetId: 1, attemptNo: 1, body: 'b' }]);
  });

  it('upsertTaxpayers: 1 dòng/tax_id, giữ target_id đầu tiên, ghi lookup_hits', async () => {
    await store.ingest([input('a'), input('b')]);
    await store.upsertTaxpayers(1, [rec()]);
    await store.upsertTaxpayers(2, [rec({ name: 'TÊN MỚI' })]);

    expect(await countOf('taxpayers')).toBe(1);
    expect(await countOf('lookup_hits')).toBe(2);
    const [row] = await store.exportRows();
    expect(row).toMatchObject({ name: 'TÊN MỚI', lookupKey: 'a' });
  });

  it('MST `…-001` vào taxpayer_branches và nối đúng parent', async () => {
    await store.ingest([input('0108438085')]);
    await store.upsertTaxpayers(1, [
      rec({ mst: '0108438085-001', name: 'VPĐD' }),
      rec({ mst: '0108438085', name: 'KALAPA' }),
    ]);

    expect(await countOf('taxpayers')).toBe(1);
    const b = await pool.query<{ parent_id: string; branch_tax_id: string }>(
      'SELECT parent_id, branch_tax_id FROM taxpayer_branches',
    );
    expect(b.rows[0].branch_tax_id).toBe('0108438085-001');
    expect(Number(b.rows[0].parent_id)).toBe(1);
  });

  it('counts và exportRows lọc theo source ($1::text)', async () => {
    await store.ingest([input('1', 'a.csv'), input('2', 'b.csv')]);
    await store.finish((await store.claim('w', 60))!.id, 'done');
    expect(await store.counts()).toEqual({ done: 1, pending: 1 });

    await store.upsertTaxpayers(1, [rec({ mst: '111' })]);
    await store.upsertTaxpayers(2, [rec({ mst: '222' })]);
    expect(await store.exportRows()).toHaveLength(2);
    expect((await store.exportRows({ source: 'b.csv' })).map((r) => r.taxId)).toEqual(['222']);
  });

  it('fetched_at là TIMESTAMPTZ, xuất ra chuỗi ISO cho CSV', async () => {
    await store.ingest([input('1')]);
    await store.upsertTaxpayers(1, [rec()]);
    const [row] = await store.exportRows();
    expect(row.fetchedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
  });
});
