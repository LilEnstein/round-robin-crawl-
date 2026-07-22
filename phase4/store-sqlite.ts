import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { MstRecord } from '../phase3/result-parser';
import {
  isoPlusSec,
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
 * SqliteStore — implementation mặc định (ARCHITECTURE.md §7.1).
 *
 * Dùng `node:sqlite` (có sẵn trong Node, không phải biên dịch native trên Windows).
 * Node 22 cần cờ `--experimental-sqlite`; Node ≥24 thì không.
 *
 * ĐÂY là một trong hai nơi duy nhất được phép chứa SQL (nơi kia: schema.sql).
 */

const HERE = dirname(fileURLToPath(import.meta.url));

/** Kiểu giá trị mà node:sqlite nhận. `undefined` KHÔNG hợp lệ ⇒ luôn đổi thành `null`. */
type SqlValue = string | number | bigint | null | Uint8Array;

const nz = (v: string | undefined | null): string | null => (v == null || v === '' ? null : v);

export class SqliteStore implements Store {
  readonly db: DatabaseSync;

  constructor(path = 'mst.db') {
    this.db = new DatabaseSync(path);
    // WAL: đọc không chặn ghi. foreign_keys MẶC ĐỊNH TẮT — không bật thì mọi REFERENCES
    // bị SQLite lặng lẽ bỏ qua. busy_timeout: chờ thay vì ném "database is locked" ngay.
    this.db.exec('PRAGMA journal_mode = WAL');
    this.db.exec('PRAGMA foreign_keys = ON');
    this.db.exec('PRAGMA busy_timeout = 5000');
    this.db.exec(readFileSync(join(HERE, 'schema.sql'), 'utf8'));
  }

  private run(sql: string, ...params: SqlValue[]) {
    return this.db.prepare(sql).run(...params);
  }

  private all<T>(sql: string, ...params: SqlValue[]): T[] {
    return this.db.prepare(sql).all(...params) as T[];
  }

  /** Giao dịch bao quanh một cụm ghi: crash giữa chừng ⇒ rollback, không để dữ liệu nửa vời. */
  private tx<T>(fn: () => T): T {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const out = fn();
      this.db.exec('COMMIT');
      return out;
    } catch (e) {
      this.db.exec('ROLLBACK');
      throw e;
    }
  }

  async ingest(rows: TargetInput[]): Promise<number> {
    const at = nowIso();
    return this.tx(() => {
      let added = 0;
      for (const r of rows) {
        // DO NOTHING (không phải DO UPDATE): nạp lại file KHÔNG được reset status/attempts
        // của mã đã chạy xong — đó chính là DoD-1.
        const res = this.run(
          `INSERT INTO targets (lookup_key, key_type, source, created_at, updated_at)
           VALUES (?,?,?,?,?)
           ON CONFLICT (lookup_key, key_type, source) DO NOTHING`,
          r.lookupKey,
          r.keyType,
          r.source,
          at,
          at,
        );
        added += Number(res.changes);
      }
      return added;
    });
  }

  async claim(workerId: string, leaseSec: number): Promise<Target | null> {
    const at = nowIso();
    // Hai nguồn việc: (1) pending, (2) in_progress mà lease đã hết hạn ⇒ worker cũ đã chết.
    // Không có nhánh (2) thì một lần kill -9 sẽ khoá mã đó vĩnh viễn (§7.5).
    const rows = this.all<{
      id: number;
      lookup_key: string;
      key_type: string;
      source: string;
      attempts: number;
    }>(
      `UPDATE targets
          SET status='in_progress', worker_id=?, leased_until=?, attempts=attempts+1, updated_at=?
        WHERE id = (SELECT id FROM targets
                     WHERE status='pending'
                        OR (status='in_progress' AND leased_until IS NOT NULL AND leased_until < ?)
                     ORDER BY id LIMIT 1)
        RETURNING id, lookup_key, key_type, source, attempts`,
      workerId,
      isoPlusSec(leaseSec),
      at,
      at,
    );
    const r = rows[0];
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
    this.run(
      `UPDATE targets SET status='pending', worker_id=NULL, leased_until=NULL,
              attempts = attempts - ?, last_error = ?, updated_at = ?
        WHERE id = ?`,
      opts.undoAttempt ? 1 : 0,
      nz(opts.error),
      nowIso(),
      targetId,
    );
  }

  async saveRaw(
    targetId: number,
    attemptNo: number,
    kind: ResultKind,
    httpStatus: number | null,
    body: string,
  ): Promise<void> {
    this.run(
      `INSERT INTO raw_responses (target_id, attempt_no, http_status, result_kind, body, fetched_at)
       VALUES (?,?,?,?,?,?)
       ON CONFLICT (target_id, attempt_no) DO UPDATE SET
         http_status=excluded.http_status, result_kind=excluded.result_kind,
         body=excluded.body, fetched_at=excluded.fetched_at`,
      targetId,
      attemptNo,
      httpStatus,
      kind,
      body,
      nowIso(),
    );
  }

  async upsertTaxpayers(targetId: number, records: MstRecord[]): Promise<number> {
    const at = nowIso();
    // Đơn vị chủ quản TRƯỚC, chi nhánh SAU — để chi nhánh tìm được parent_id ngay trong
    // cùng một bảng kết quả (trang trả cả công ty mẹ lẫn các chi nhánh của nó).
    const ordered = [...records]
      .filter((r) => r.mst.trim())
      .sort((a, b) => Number(parentOf(a.mst) !== null) - Number(parentOf(b.mst) !== null));

    return this.tx(() => {
      let n = 0;
      for (const [i, r] of ordered.entries()) {
        const taxId = r.mst.trim();
        const parent = parentOf(taxId);

        if (parent) {
          const p = this.all<{ id: number }>('SELECT id FROM taxpayers WHERE tax_id = ?', parent)[0];
          this.run(
            `INSERT INTO taxpayer_branches (parent_id, branch_tax_id, name, address, status, fetched_at)
             VALUES (?,?,?,?,?,?)
             ON CONFLICT (branch_tax_id) DO UPDATE SET
               parent_id=COALESCE(excluded.parent_id, taxpayer_branches.parent_id),
               name=excluded.name, address=excluded.address,
               status=excluded.status, fetched_at=excluded.fetched_at`,
            p ? Number(p.id) : null,
            taxId,
            nz(r.name),
            nz(r.address),
            nz(r.status),
            at,
          );
          n++;
          continue;
        }

        // KHÔNG đè target_id: giữ nguyên lượt tra ĐẦU TIÊN tìm ra NNT này (vết lịch sử).
        const up = this.all<{ id: number }>(
          `INSERT INTO taxpayers (tax_id, name, address, tax_department, status, fetched_at, target_id)
           VALUES (?,?,?,?,?,?,?)
           ON CONFLICT (tax_id) DO UPDATE SET
             name=excluded.name, address=excluded.address,
             tax_department=excluded.tax_department, status=excluded.status,
             fetched_at=excluded.fetched_at
           RETURNING id`,
          taxId,
          nz(r.name),
          nz(r.address),
          nz(r.taxOffice),
          nz(r.status),
          at,
          targetId,
        );
        this.run(
          `INSERT INTO lookup_hits (target_id, taxpayer_id, row_no, seen_at)
           VALUES (?,?,?,?)
           ON CONFLICT (target_id, taxpayer_id) DO UPDATE SET
             row_no=excluded.row_no, seen_at=excluded.seen_at`,
          targetId,
          Number(up[0].id),
          i + 1,
          at,
        );
        n++;
      }
      return n;
    });
  }

  async finish(targetId: number, status: TargetStatus, opts: FinishOptions = {}): Promise<void> {
    this.run(
      `UPDATE targets SET status=?, worker_id=NULL, leased_until=NULL,
              attempts = attempts - ?, last_error=?, updated_at=?
        WHERE id=?`,
      status,
      opts.undoAttempt ? 1 : 0,
      nz(opts.error),
      nowIso(),
      targetId,
    );
  }

  async resumePaused(): Promise<number> {
    const res = this.run(
      `UPDATE targets SET status='pending', worker_id=NULL, leased_until=NULL, updated_at=?
        WHERE status='paused'`,
      nowIso(),
    );
    return Number(res.changes);
  }

  async counts(): Promise<Record<string, number>> {
    const rows = this.all<{ status: string; n: number }>(
      'SELECT status, COUNT(*) AS n FROM targets GROUP BY status',
    );
    return Object.fromEntries(rows.map((r) => [r.status, Number(r.n)]));
  }

  async successRaws(): Promise<RawResponse[]> {
    return this.all<{ target_id: number; attempt_no: number; body: string }>(
      `SELECT target_id, attempt_no, body FROM raw_responses
        WHERE result_kind='SUCCESS' AND body IS NOT NULL ORDER BY target_id, attempt_no`,
    ).map((r) => ({ targetId: Number(r.target_id), attemptNo: Number(r.attempt_no), body: r.body }));
  }

  async exportRows(filter: { source?: string } = {}): Promise<ExportRow[]> {
    const rows = this.all<Record<string, string | null>>(
      `SELECT p.tax_id, p.name, p.address, p.tax_department, p.status, p.fetched_at,
              t.lookup_key, t.source
         FROM taxpayers p LEFT JOIN targets t ON t.id = p.target_id
        WHERE (? IS NULL OR t.source = ?)
        ORDER BY p.tax_id`,
      filter.source ?? null,
      filter.source ?? null,
    );
    return rows.map((r) => ({
      taxId: r.tax_id ?? '',
      name: r.name ?? '',
      address: r.address ?? '',
      taxDepartment: r.tax_department ?? '',
      status: r.status ?? '',
      lookupKey: r.lookup_key ?? '',
      source: r.source ?? '',
      fetchedAt: r.fetched_at ?? '',
    }));
  }

  async close(): Promise<void> {
    this.db.close();
  }
}
