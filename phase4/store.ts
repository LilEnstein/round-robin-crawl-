import type { MstRecord } from '../phase3/result-parser';

/**
 * TRỤC C — Store: hợp đồng lưu trữ, giống cách `CaptchaSolver` là hợp đồng giải captcha.
 *
 * `worker.ts` chỉ thấy interface này, KHÔNG thấy một câu SQL nào. Nhờ vậy đổi
 * SQLite ⇄ PostgreSQL là thêm một implementation, không sửa vòng lặp chạy batch.
 *
 * Mọi phương thức đều `async` — SQLite thực chất chạy đồng bộ, nhưng nếu để chữ ký đồng bộ
 * thì Postgres (bắt buộc async) sẽ không cắm vừa. Chọn mẫu số chung ngay từ đầu.
 *
 * Bất biến (ARCHITECTURE.md §7.4):
 *   I7 — mọi ghi là UPSERT trên UNIQUE key ⇒ chạy lại không nhân bản
 *   I8 — DB là nguồn chuẩn; CSV chỉ là bản xuất
 *   I9 — luôn `saveRaw()` HTML thô TRƯỚC khi parse
 */

export type TargetStatus =
  | 'pending'
  | 'in_progress'
  | 'done'
  | 'failed'
  | 'not_found'
  | 'needs_captcha'
  | 'skipped_by_robots'
  | 'paused';

/** Cùng bộ nhãn với `ResultKind` của phase1/pipeline.ts (chép lại để store không phụ thuộc mạng). */
export type ResultKind = 'SUCCESS' | 'CAPTCHA_WRONG' | 'NOT_FOUND' | 'RATE_LIMITED' | 'UNKNOWN';

/** Tra theo mã số thuế (thường dùng), theo tên, hoặc theo CMND/CCCD người đại diện. */
export type KeyType = 'mst' | 'fullname' | 'cmt';

export interface TargetInput {
  lookupKey: string;
  keyType: KeyType;
  source: string;
}

export interface Target extends TargetInput {
  id: number;
  attempts: number;
}

export interface FinishOptions {
  error?: string;
  /**
   * Trả lại 1 lần thử đã trừ khi claim. Dùng cho `RATE_LIMITED`: đó là lỗi của CẢ batch,
   * không phải của mã này — tính vào `attempts` sẽ đẩy mã hợp lệ sang `failed` oan (§7.5).
   */
  undoAttempt?: boolean;
}

export interface RawResponse {
  targetId: number;
  attemptNo: number;
  body: string;
}

export interface ExportRow {
  taxId: string;
  name: string;
  address: string;
  taxDepartment: string;
  status: string;
  lookupKey: string;
  source: string;
  fetchedAt: string;
}

export interface Store {
  /** Nạp input. Trả về số dòng MỚI (đã có ⇒ bỏ qua, KHÔNG reset status/attempts). */
  ingest(rows: TargetInput[]): Promise<number>;

  /** Nhận một việc: `pending`, hoặc `in_progress` đã hết lease (worker cũ chết). `null` = hết việc. */
  claim(workerId: string, leaseSec: number): Promise<Target | null>;

  /** Trả việc về hàng đợi (Ctrl+C, hoặc còn ngân sách retry). */
  release(targetId: number, opts?: FinishOptions): Promise<void>;

  /** I9 — lưu HTML thô TRƯỚC khi parse. Cùng `attemptNo` ⇒ ghi đè, không phình DB. */
  saveRaw(
    targetId: number,
    attemptNo: number,
    kind: ResultKind,
    httpStatus: number | null,
    body: string,
  ): Promise<void>;

  /** I7 — UPSERT theo `tax_id`. Trả về số bản ghi đã ghi (kể cả cập nhật). */
  upsertTaxpayers(targetId: number, records: MstRecord[]): Promise<number>;

  /** Kết thúc một target với trạng thái cuối. */
  finish(targetId: number, status: TargetStatus, opts?: FinishOptions): Promise<void>;

  /**
   * `paused` → `pending`. Gọi lúc khởi động và sau mỗi lần backoff vì 429.
   * Không có nó, worker bị kill đúng lúc đang `paused` sẽ để mã kẹt vĩnh viễn.
   */
  resumePaused(): Promise<number>;

  /** Bảng đếm theo status — thứ người vận hành nhìn nhiều nhất. */
  counts(): Promise<Record<string, number>>;

  /** Cho `reparse.ts`: mọi HTML đã lưu có `result_kind='SUCCESS'`. */
  successRaws(): Promise<RawResponse[]>;

  /** Cho `export.ts`: dữ liệu phẳng để xuất CSV. */
  exportRows(filter?: { source?: string }): Promise<ExportRow[]>;

  close(): Promise<void>;
}

/** Một hàm sinh thời gian DUY NHẤT: ISO-8601 UTC. Xem cảnh báo ở ARCHITECTURE.md §7.3. */
export const nowIso = (): string => new Date().toISOString();

export const isoPlusSec = (sec: number): string => new Date(Date.now() + sec * 1000).toISOString();

/** MST chi nhánh có dạng `0101248141-001` — phần trước dấu gạch là đơn vị chủ quản. */
const BRANCH_RE = /^(\d{10})-(\d{3})$/;

export const parentOf = (taxId: string): string | null => BRANCH_RE.exec(taxId)?.[1] ?? null;

/** Chuẩn hoá MST người dùng gõ tay: bỏ khoảng trắng, chấm, gạch dài. */
export const normalizeKey = (raw: string): string =>
  raw.trim().replace(/[.\s ]/g, '').replace(/[‐-―]/g, '-');

/** `MstQuery` cho pipeline Phase 1 — tra theo tên/CCCD vẫn phải có trường `mst` (rỗng). */
export const toQuery = (t: Target): { mst: string; fullname?: string; cmt?: string } =>
  t.keyType === 'mst'
    ? { mst: t.lookupKey }
    : t.keyType === 'fullname'
      ? { mst: '', fullname: t.lookupKey }
      : { mst: '', cmt: t.lookupKey };
