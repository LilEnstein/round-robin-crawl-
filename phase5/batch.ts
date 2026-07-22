import { parseInput } from '../phase4/ingest';
import { toTable } from '../phase4/export';
import { BatchRunner, RateLimiter, type Summary } from '../phase4/worker';
import type { KeyType, Store } from '../phase4/store';
import { toCsv } from '../phase3/result-parser';
import type { ServerEvent } from './events';
import type { PipelineLike } from './session';

/**
 * Chạy hàng loạt, nhìn từ giao diện — **bọc** `BatchRunner` của Phase 4, không viết lại nó.
 *
 * Ba thứ CLI có mà giao diện thiếu, và cách lấy lại chúng **không sửa Phase 4**:
 *   1. *Nhìn thấy tiến độ*  → `opts.log` (đã là seam sẵn có) đổ thẳng vào SSE.
 *   2. *Biết đang nghỉ 429* → `opts.sleep` (cũng là seam sẵn có) bọc lại để phát mốc hết nghỉ.
 *   3. *Bấm Dừng ăn ngay*   → cùng chỗ bọc `sleep`: đánh thức sớm khi người bấm Dừng.
 *
 * Điểm (3) không phải tiểu tiết: backoff của 429 có thể tới **15 phút**. Không đánh thức được
 * thì người bấm Dừng sẽ ngồi nhìn màn hình bất động và kết luận là máy treo.
 *
 * TUYỆT ĐỐI không có SQL ở đây — mọi thứ đi qua interface `Store` của Phase 4.
 */
export interface BatchDeps {
  store: Store;
  pipeline: PipelineLike;
  emit: (e: ServerEvent) => void;
  /** Trần request/phút của CẢ hệ thống. `0` = không giới hạn (chỉ dùng khi test). */
  rpm?: number;
  concurrency?: number;
  maxAttempts?: number;
  leaseSec?: number;
  limit?: number;
  pauseBaseMs?: number;
  /**
   * Solver đang có bước người duyệt (`review:*`). Khi đó **ép `concurrency = 1`**: một người
   * không thể duyệt hai captcha cùng lúc, và mỗi lượt không được duyệt sẽ hết hạn rồi
   * huỷ phiên — tức là bắn thêm request lên cổng thuế mà chẳng được gì.
   */
  reviewActive?: boolean;
}

export class BatchController {
  private runners: BatchRunner[] = [];
  private current: Promise<void> | null = null;
  private stopping = false;
  private paused = 0;
  private lastSummary: Summary | null = null;
  private ticker: ReturnType<typeof setInterval> | null = null;
  private readonly wakers = new Set<() => void>();
  private readonly concurrency: number;

  constructor(private readonly deps: BatchDeps) {
    const wanted = Math.max(1, deps.concurrency ?? Number(process.env.CONCURRENCY ?? '1'));
    this.concurrency = deps.reviewActive ? 1 : wanted;
    if (wanted > 1 && deps.reviewActive) {
      this.log('warn', `Đang bật người duyệt captcha ⇒ ép CONCURRENCY=1 (bạn đặt ${wanted}).`);
    }
  }

  get running(): boolean {
    return this.current !== null;
  }

  /** Mốc thời gian hết nghỉ vì 429 (ms epoch); `0` = không nghỉ. */
  get pausedUntil(): number {
    return this.paused;
  }

  async ingest(text: string, source: string, keyType: KeyType): Promise<{ total: number; added: number; existed: number }> {
    // Dùng NGUYÊN bộ phân tích của `phase4/ingest.ts` (bỏ tiêu đề, bỏ comment, khử trùng,
    // chuẩn hoá MST) — chép lại ở đây là sớm muộn hai đường nạp sẽ hiểu file khác nhau.
    const rows = parseInput(text, keyType, source);
    const added = await this.deps.store.ingest(rows);
    const out = { total: rows.length, added, existed: rows.length - added };
    this.log('ok', `Đã nạp ${source}: ${out.total} dòng hợp lệ | mới: ${out.added} | đã có: ${out.existed}`);
    await this.pushStats();
    return out;
  }

  counts(): Promise<Record<string, number>> {
    return this.deps.store.counts();
  }

  async exportCsv(): Promise<{ filename: string; body: string }> {
    const rows = await this.deps.store.exportRows();
    const stamp = new Date().toISOString().slice(0, 10);
    return { filename: `mst-export-${stamp}.csv`, body: toCsv(toTable(rows)) };
  }

  /** `false` = đang chạy rồi. Kết quả đi về qua SSE. */
  start(): boolean {
    if (this.current) return false;
    this.stopping = false;
    this.current = this.run().finally(() => {
      this.current = null;
      this.emitState();
    });
    this.emitState();
    return true;
  }

  /** Dừng SAU khi xong mã đang chạy (không bỏ target treo ở `in_progress`). */
  stop(): void {
    this.stopping = true;
    for (const r of this.runners) r.stop();
    for (const wake of [...this.wakers]) wake(); // cắt ngang backoff 429 đang ngủ
    this.log('warn', '⏹ Đang dừng — chờ xong mã hiện tại rồi thoát.');
  }

  /** Chờ lượt chạy hiện tại kết thúc (dùng khi tắt server & trong test). */
  async waitIdle(): Promise<void> {
    await this.current;
  }

  /** Tiện cho test/CLI: chạy tới khi hết hàng đợi. */
  async runToEnd(): Promise<void> {
    this.start();
    await this.waitIdle();
  }

  private async run(): Promise<void> {
    const { store, pipeline, rpm } = this.deps;

    const resumed = await store.resumePaused();
    if (resumed) this.log('dim', `Khôi phục ${resumed} target đang 'paused' từ lần chạy trước.`);

    const limiter = new RateLimiter(rpm ?? Number(process.env.RPM_LIMIT ?? '20'));
    this.runners = Array.from({ length: this.concurrency }, (_, i) => {
      return new BatchRunner(store, pipeline, limiter, {
        workerId: `ui-${process.pid}-${i}`,
        leaseSec: this.deps.leaseSec ?? Number(process.env.LEASE_SEC ?? '120'),
        maxAttempts: this.deps.maxAttempts ?? Number(process.env.MAX_ATTEMPTS ?? '5'),
        limit: this.deps.limit ?? Number(process.env.BATCH_LIMIT ?? '0'),
        pauseBaseMs: this.deps.pauseBaseMs ?? Number(process.env.PAUSE_MS ?? '60000'),
        sleep: (ms) => this.pauseFor(ms),
        log: (msg) => this.log('dim', msg),
      });
    });

    await this.pushStats();
    this.startTicker();
    try {
      const all = await Promise.all(this.runners.map((r) => r.run()));
      this.lastSummary = all.reduce(
        (a, s) => ({
          processed: a.processed + s.processed,
          done: a.done + s.done,
          notFound: a.notFound + s.notFound,
          needsCaptcha: a.needsCaptcha + s.needsCaptcha,
          failed: a.failed + s.failed,
          rateLimited: a.rateLimited + s.rateLimited,
        }),
        { processed: 0, done: 0, notFound: 0, needsCaptcha: 0, failed: 0, rateLimited: 0 },
      );
      const s = this.lastSummary;
      this.log(
        this.stopping ? 'warn' : 'ok',
        `${this.stopping ? 'Đã dừng' : 'Xong hàng đợi'} — đã xử lý ${s.processed}: done ${s.done} · ` +
          `not_found ${s.notFound} · needs_captcha ${s.needsCaptcha} · failed ${s.failed}`,
      );
    } catch (e) {
      this.log('err', `LỖI batch: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      this.stopTicker();
      this.runners = [];
      this.paused = 0;
      await this.pushStats();
    }
  }

  /** Bọc backoff 429: cho giao diện biết nghỉ tới bao giờ, và cho phép bấm Dừng cắt ngang. */
  private async pauseFor(ms: number): Promise<void> {
    this.paused = Date.now() + ms;
    this.emitState();
    await this.sleepInterruptible(ms);
    this.paused = 0;
    this.emitState();
  }

  private sleepInterruptible(ms: number): Promise<void> {
    return new Promise<void>((resolve) => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const done = (): void => {
        clearTimeout(timer);
        this.wakers.delete(done);
        resolve();
      };
      timer = setTimeout(done, ms);
      this.wakers.add(done);
    });
  }

  /** Bảng đếm là ẢNH CHỤP: hỏi CSDL theo nhịp thay vì bám vào từng sự kiện của runner. */
  private startTicker(): void {
    this.stopTicker();
    this.ticker = setInterval(() => void this.pushStats(), 1000);
    this.ticker.unref?.();
  }

  private stopTicker(): void {
    if (this.ticker) clearInterval(this.ticker);
    this.ticker = null;
  }

  private async pushStats(): Promise<void> {
    try {
      const counts = await this.deps.store.counts();
      const total = Object.values(counts).reduce((a, b) => a + b, 0);
      this.deps.emit({ type: 'batch_stats', counts, total });
    } catch {
      /* CSDL vừa đóng lúc đang tắt server — không đáng để làm ồn */
    }
  }

  private emitState(): void {
    this.deps.emit({
      type: 'batch_state',
      running: this.running,
      pausedUntil: this.paused,
      summary: this.lastSummary,
    });
  }

  private log(level: 'ok' | 'warn' | 'err' | 'dim', msg: string): void {
    this.deps.emit({ type: 'log', level, msg, t: Date.now() });
  }
}
