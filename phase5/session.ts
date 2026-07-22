import { writeFileSync } from 'node:fs';
import {
  parseResultTable,
  toCsv,
  toRecords,
  type MstRecord,
  type ResultTable,
} from '../phase3/result-parser';
import type { ServerEvent } from './events';

/**
 * Một lượt tra 1 mã, nhìn từ phía giao diện.
 *
 * `PipelineLike` cố ý là **cấu trúc**, không import `phase1/pipeline.ts`: nhờ vậy test chạy
 * với pipeline giả mà không kéo theo `got`/mạng — đúng cách `phase4/worker.ts:25` đã làm.
 * Ngược lại, việc *hiểu* HTML thì dùng lại nguyên `phase3/result-parser.ts` (hàm thuần trên
 * chuỗi, không mạng) — tuyệt đối không parse lại lần thứ hai trong JS của trình duyệt.
 */
export type ResultKind = 'SUCCESS' | 'CAPTCHA_WRONG' | 'NOT_FOUND' | 'RATE_LIMITED' | 'UNKNOWN';

export interface LookupResultLike {
  kind: ResultKind;
  tries: number;
  node: string | null;
  html: string;
}

export interface PipelineLike {
  lookup(q: { mst: string; fullname?: string; cmt?: string }): Promise<LookupResultLike>;
}

/** MST: 10 số, hoặc 10 số + "-" + 3 số (chi nhánh). Bắt ở cổng vào để rác không tới cổng thuế. */
export const MST_RE = /^\d{10}(-\d{3})?$/;

/** Lời giải thích cho người dùng — CLI in ra terminal, ở đây phải hiện lên màn hình. */
const EXPLAIN: Record<ResultKind, { level: 'ok' | 'warn' | 'err'; msg: string }> = {
  SUCCESS: { level: 'ok', msg: 'Tìm thấy — xem bảng kết quả bên dưới.' },
  NOT_FOUND: { level: 'warn', msg: 'Cổng thuế trả lời: không tìm thấy người nộp thuế. Đây KHÔNG phải lỗi.' },
  CAPTCHA_WRONG: { level: 'err', msg: 'Mã xác nhận sai — phiên đã bị huỷ, hãy bấm tra lại để lấy captcha mới.' },
  RATE_LIMITED: { level: 'err', msg: '⏸ Bị chặn vì gọi quá dày (429). CHỜ vài phút rồi thử lại, chạy thưa ra.' },
  UNKNOWN: { level: 'err', msg: 'Không nhận dạng được trang trả về — xem lại HTML gốc đã lưu.' },
};

export interface LookupSessionOptions {
  /** Nơi lưu HTML gốc (bằng chứng, mở lại bằng trình duyệt). `null` = không ghi (test). */
  resultFile?: string | null;
}

/**
 * Cổng vào duy nhất của "tra 1 mã".
 *
 * Chỉ cho **một** lượt chạy tại một thời điểm: người sốt ruột bấm hai lần không được phép
 * mở hai phiên song song lên cổng thuế (mỗi phiên = 1 GET trang + 1 GET captcha + N POST).
 */
export class LookupSession {
  private running = false;
  private last: { mst: string; table: ResultTable } | null = null;
  private readonly resultFile: string | null;

  constructor(
    private readonly pipeline: PipelineLike,
    private readonly emit: (e: ServerEvent) => void,
    opts: LookupSessionOptions = {},
  ) {
    this.resultFile = opts.resultFile === undefined ? 'result.html' : opts.resultFile;
  }

  get busy(): boolean {
    return this.running;
  }

  /** Trả `false` nếu đang bận. Kết quả đi về qua sự kiện SSE, không qua HTTP response. */
  start(mst: string): boolean {
    if (this.running) return false;
    this.running = true;
    this.emit({ type: 'busy', busy: true });
    void this.run(mst);
    return true;
  }

  /** CSV của lượt tra gần nhất CÓ dữ liệu — `toCsv()` của Phase 3, không viết lại lần hai. */
  csv(): { filename: string; body: string } | null {
    if (!this.last) return null;
    return { filename: `mst-${this.last.mst}.csv`, body: toCsv(this.last.table) };
  }

  private log(level: 'info' | 'ok' | 'warn' | 'err' | 'dim', msg: string): void {
    this.emit({ type: 'log', level, msg, t: Date.now() });
  }

  private async run(mst: string): Promise<void> {
    this.log('info', `› Tra cứu MST ${mst} …`);
    try {
      const r = await this.pipeline.lookup({ mst });

      // GHI TRƯỚC, PHÁT SAU: SSE chỉ là bản sao để nhìn. Người đóng tab giữa chừng vẫn còn
      // bằng chứng trên đĩa — kể cả khi kind là lỗi (đúng tinh thần I9 của Phase 4).
      if (r.html && this.resultFile) {
        writeFileSync(this.resultFile, r.html);
      }

      const table = parseResultTable(r.html);
      const rows: MstRecord[] = toRecords(table);
      if (table.rows.length) this.last = { mst, table };

      this.emit({ type: 'result', mst, kind: r.kind, node: r.node, tries: r.tries, rows });
      this.log('info', `KIND=${r.kind} | node=${r.node} | POST tries=${r.tries}`);
      if (r.html && this.resultFile) this.log('dim', `   → đã lưu ${this.resultFile}`);
      const e = EXPLAIN[r.kind] ?? EXPLAIN.UNKNOWN;
      this.log(e.level, e.msg);
    } catch (err) {
      // Lỗi mạng/proxy/OCR — người dùng phải thấy, đừng chỉ ném vào terminal.
      this.log('err', `LỖI: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      this.running = false;
      this.emit({ type: 'busy', busy: false });
    }
  }
}
