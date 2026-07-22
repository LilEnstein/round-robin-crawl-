import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { MstRecord } from '../phase3/result-parser';
import {
  nowIso,
  parentOf,
  type ExportRow,
  type FinishOptions,
  type RawResponse,
  type ResultKind,
  type Store,
  type Target,
  type TargetInput,
  type TargetStatus,
} from './store';

/**
 * PostgresStore — CÙNG hợp đồng `Store`, khác đúng ba thứ so với SQLite (§7.3):
 *   1. placeholder `$1` thay `?`
 *   2. kiểu `TIMESTAMPTZ` + `now()` thay chuỗi ISO tự sinh
 *   3. claim bằng `FOR UPDATE SKIP LOCKED` — nhiều worker thật sự, không giẫm chân nhau
 *
 * `worker.ts` KHÔNG BIẾT file này tồn tại. Đổi DB = đổi `DB_DRIVER` trong `.env`.
 */

const HERE = dirname(fileURLToPath(import.meta.url));

/** Chữ ký tối thiểu của `pg` — khai ở đây để dự án typecheck được khi CHƯA cài `pg`. */
export interface PgResult<T> {
  rows: T[];
  rowCount: number | null;
}
export interface PgClient {
  query<T = Record<string, unknown>>(text: string, params?: unknown[]): Promise<PgResult<T>>;
  release(): void;
}
export interface PgPool {
  query<T = Record<string, unknown>>(text: string, params?: unknown[]): Promise<PgResult<T>>;
  connect(): Promise<PgClient>;
  end(): Promise<void>;
}

const nz = (v: string | undefined | null): string | null => (v == null || v === '' ? null : v);

const asIso = (v: unknown): string =>
  v instanceof Date ? v.toISOString() : typeof v === 'string' ? v : '';

export class PostgresStore implements Store {
  private constructor(private readonly pool: PgPool) {}

  /**
   * Mở kết nối + tự tạo bảng. `pg` được nạp ĐỘNG qua biến chuỗi: nhờ vậy người chỉ dùng
   * SQLite không cần `npm i pg`, và TypeScript không đòi type của package chưa cài.
   */
  static async open(url: string, schema = 'public'): Promise<PostgresStore> {
    const pkg = 'pg';
    let Pool: new (cfg: { connectionString: string }) => PgPool;
    try {
      ({ Pool } = (await import(pkg)) as { Pool: typeof Pool });
    } catch {
      throw new Error("Chưa cài driver PostgreSQL. Chạy: npm i pg  (hoặc đặt DB_DRIVER=sqlite)");
    }
    return PostgresStore.fromPool(new Pool({ connectionString: url }), schema);
  }

  /**
   * Cắm vào một pool có sẵn — dùng để TEST đường Postgres bằng PGlite (Postgres bản WASM),
   * nhờ vậy toàn bộ SQL `$1`/`SKIP LOCKED`/`excluded` được chạy thật mà không cần dựng server.
   */
  static async fromPool(pool: PgPool, schema = 'public'): Promise<PostgresStore> {
    await pool.query(`SET search_path TO ${schema}`);
    await pool.query(readFileSync(join(HERE, 'schema.pg.sql'), 'utf8'));
    return new PostgresStore(pool);
  }

  private async tx<T>(fn: (c: PgClient) => Promise<T>): Promise<T> {
    const c = await this.pool.connect();
    try {
      await c.query('BEGIN');
      const out = await fn(c);
      await c.query('COMMIT');
      return out;
    } catch (e) {
      await c.query('ROLLBACK');
      throw e;
    } finally {
      c.release();
    }
  }

  async ingest(rows: TargetInput[]): Promise<number> {
    return this.tx(async (c) => {
      let added = 0;
      for (const r of rows) {
        const res = await c.query(
          `INSERT INTO targets (lookup_key, key_type, source, created_at, updated_at)
           VALUES ($1,$2,$3,now(),now())
           ON CONFLICT (lookup_key, key_type, source) DO NOTHING`,
          [r.lookupKey, r.keyType, r.source],
        );
        added += res.rowCount ?? 0;
      }
      return added;
    });
  }

  async claim(workerId: string, leaseSec: number): Promise<Target | null> {
    // SKIP LOCKED = worker khác đang khoá dòng nào thì bỏ qua dòng đó, không xếp hàng chờ.
    const res = await this.pool.query<{
      id: string;
      lookup_key: string;
      key_type: string;
      source: string;
      attempts: number;
    }>(
      `WITH c AS (
         SELECT id FROM targets
          WHERE status='pending'
             OR (status='in_progress' AND leased_until IS NOT NULL AND leased_until < now())
          ORDER BY id
          FOR UPDATE SKIP LOCKED
          LIMIT 1)
       UPDATE targets t
          SET status='in_progress', worker_id=$1, leased_until=now() + ($2 || ' seconds')::interval,
              attempts=t.attempts+1, updated_at=now()
         FROM c WHERE t.id=c.id
     RETURNING t.id, t.lookup_key, t.key_type, t.source, t.attempts`,
      [workerId, String(leaseSec)],
    );
    const r = res.rows[0];
    return r
      ? {
          id: Number(r.id),
          lookupKey: r.lookup_key,
          keyType: r.key_type as Target['keyType'],
          source: r.source,
          attempts: Number(r.attempts),
        }
      : null;
  }

  async release(targetId: number, opts: FinishOptions = {}): Promise<void> {
    await this.pool.query(
      `UPDATE targets SET status='pending', worker_id=NULL, leased_until=NULL,
              attempts=attempts-$1, last_error=$2, updated_at=now() WHERE id=$3`,
      [opts.undoAttempt ? 1 : 0, nz(opts.error), targetId],
    );
  }

  async saveRaw(
    targetId: number,
    attemptNo: number,
    kind: ResultKind,
    httpStatus: number | null,
    body: string,
  ): Promise<void> {
    await this.pool.query(
      `INSERT INTO raw_responses (target_id, attempt_no, http_status, result_kind, body, fetched_at)
       VALUES ($1,$2,$3,$4,$5,now())
       ON CONFLICT (target_id, attempt_no) DO UPDATE SET
         http_status=excluded.http_status, result_kind=excluded.result_kind,
         body=excluded.body, fetched_at=excluded.fetched_at`,
      [targetId, attemptNo, httpStatus, kind, body],
    );
  }

  async upsertTaxpayers(targetId: number, records: MstRecord[]): Promise<number> {
    const ordered = [...records]
      .filter((r) => r.mst.trim())
      .sort((a, b) => Number(parentOf(a.mst) !== null) - Number(parentOf(b.mst) !== null));

    return this.tx(async (c) => {
      let n = 0;
      for (const [i, r] of ordered.entries()) {
        const taxId = r.mst.trim();
        const parent = parentOf(taxId);

        if (parent) {
          const p = await c.query<{ id: string }>('SELECT id FROM taxpayers WHERE tax_id=$1', [
            parent,
          ]);
          await c.query(
            `INSERT INTO taxpayer_branches (parent_id, branch_tax_id, name, address, status, fetched_at)
             VALUES ($1,$2,$3,$4,$5,now())
             ON CONFLICT (branch_tax_id) DO UPDATE SET
               parent_id=COALESCE(excluded.parent_id, taxpayer_branches.parent_id),
               name=excluded.name, address=excluded.address,
               status=excluded.status, fetched_at=excluded.fetched_at`,
            [p.rows[0] ? Number(p.rows[0].id) : null, taxId, nz(r.name), nz(r.address), nz(r.status)],
          );
          n++;
          continue;
        }

        const up = await c.query<{ id: string }>(
          `INSERT INTO taxpayers (tax_id, name, address, tax_department, status, fetched_at, target_id)
           VALUES ($1,$2,$3,$4,$5,now(),$6)
           ON CONFLICT (tax_id) DO UPDATE SET
             name=excluded.name, address=excluded.address,
             tax_department=excluded.tax_department, status=excluded.status,
             fetched_at=excluded.fetched_at
           RETURNING id`,
          [taxId, nz(r.name), nz(r.address), nz(r.taxOffice), nz(r.status), targetId],
        );
        await c.query(
          `INSERT INTO lookup_hits (target_id, taxpayer_id, row_no, seen_at)
           VALUES ($1,$2,$3,now())
           ON CONFLICT (target_id, taxpayer_id) DO UPDATE SET
             row_no=excluded.row_no, seen_at=excluded.seen_at`,
          [targetId, Number(up.rows[0].id), i + 1],
        );
        n++;
      }
      return n;
    });
  }

  async finish(targetId: number, status: TargetStatus, opts: FinishOptions = {}): Promise<void> {
    await this.pool.query(
      `UPDATE targets SET status=$1, worker_id=NULL, leased_until=NULL,
              attempts=attempts-$2, last_error=$3, updated_at=now() WHERE id=$4`,
      [status, opts.undoAttempt ? 1 : 0, nz(opts.error), targetId],
    );
  }

  async resumePaused(): Promise<number> {
    const res = await this.pool.query(
      `UPDATE targets SET status='pending', worker_id=NULL, leased_until=NULL, updated_at=now()
        WHERE status='paused'`,
    );
    return res.rowCount ?? 0;
  }

  async counts(): Promise<Record<string, number>> {
    const res = await this.pool.query<{ status: string; n: string }>(
      'SELECT status, COUNT(*) AS n FROM targets GROUP BY status',
    );
    return Object.fromEntries(res.rows.map((r) => [r.status, Number(r.n)]));
  }

  async successRaws(): Promise<RawResponse[]> {
    const res = await this.pool.query<{ target_id: string; attempt_no: number; body: string }>(
      `SELECT target_id, attempt_no, body FROM raw_responses
        WHERE result_kind='SUCCESS' AND body IS NOT NULL ORDER BY target_id, attempt_no`,
    );
    return res.rows.map((r) => ({
      targetId: Number(r.target_id),
      attemptNo: Number(r.attempt_no),
      body: r.body,
    }));
  }

  async exportRows(filter: { source?: string } = {}): Promise<ExportRow[]> {
    const res = await this.pool.query<Record<string, unknown>>(
      `SELECT p.tax_id, p.name, p.address, p.tax_department, p.status, p.fetched_at,
              t.lookup_key, t.source
         FROM taxpayers p LEFT JOIN targets t ON t.id = p.target_id
        WHERE ($1::text IS NULL OR t.source = $1)
        ORDER BY p.tax_id`,
      [filter.source ?? null],
    );
    return res.rows.map((r) => ({
      taxId: String(r.tax_id ?? ''),
      name: String(r.name ?? ''),
      address: String(r.address ?? ''),
      taxDepartment: String(r.tax_department ?? ''),
      status: String(r.status ?? ''),
      lookupKey: String(r.lookup_key ?? ''),
      source: String(r.source ?? ''),
      fetchedAt: asIso(r.fetched_at),
    }));
  }

  async close(): Promise<void> {
    await this.pool.end();
  }
}

/** Dùng cho log khi mở kết nối — KHÔNG bao giờ in mật khẩu ra màn hình/CI. */
export const maskUrl = (url: string): string => url.replace(/\/\/[^@/]*@/, '//***@');

export { nowIso };
