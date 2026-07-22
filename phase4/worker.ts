import './env-init'; // ⬅ PHẢI ĐỨNG ĐẦU: nạp .env trước khi phase1/pipeline đọc PROXY_URL
import { pathToFileURL } from 'node:url';
import { parseResultTable, toRecords } from '../phase3/result-parser';
import { openStore } from './db';
import { toQuery, type ResultKind, type Store, type Target } from './store';

/**
 * BatchRunner — vòng lặp chạy hàng loạt.
 *
 * Nó chỉ GHÉP hai thứ có sẵn, không tự làm gì thêm:
 *   - `Store`      : việc gì cần chạy, kết quả lưu ở đâu (Trục C)
 *   - `PipelineLike`: một lượt tra thật, KÈM NGUYÊN bất biến I1–I6 (Phase 1 + solver Phase 3)
 *
 * ⚠️ File này KHÔNG chứa SQL và KHÔNG chứa HTTP. Nếu thấy mình sắp thêm một trong hai
 * vào đây thì đã đi sai tầng (xem PHASE4_PLAN.md §2).
 */

export interface LookupResultLike {
  kind: ResultKind;
  tries: number;
  node: string | null;
  html: string;
}

export interface PipelineLike {
  lookup(q: { mst: string; fullname?: string; cmt?: string }): Promise<LookupResultLike>;
}

export interface RunnerOptions {
  workerId: string;
  leaseSec: number;
  maxAttempts: number;
  /** 0 = chạy tới hết hàng đợi. */
  limit: number;
  /** Backoff đầu tiên khi dính 429; mỗi lần dính lại thì nhân đôi (trần 15 phút). */
  pauseBaseMs: number;
  sleep: (ms: number) => Promise<void>;
  log: (msg: string) => void;
}

export interface Summary {
  processed: number;
  done: number;
  notFound: number;
  needsCaptcha: number;
  failed: number;
  rateLimited: number;
}

const sleepReal = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

export const defaultOptions = (): RunnerOptions => ({
  workerId: `w-${process.pid}`,
  leaseSec: Number(process.env.LEASE_SEC ?? '120'),
  maxAttempts: Number(process.env.MAX_ATTEMPTS ?? '5'),
  limit: Number(process.env.BATCH_LIMIT ?? '0'),
  pauseBaseMs: Number(process.env.PAUSE_MS ?? '60000'),
  sleep: sleepReal,
  log: (m) => console.log(m),
});

/**
 * Trần request/phút của TOÀN hệ thống (không phải mỗi worker) — ARCHITECTURE.md §0.
 * Nhiều worker dùng CHUNG một Limiter, nếu không thì `CONCURRENCY=4` sẽ âm thầm bắn gấp 4.
 */
export class RateLimiter {
  private next = 0;

  constructor(
    private readonly rpm: number,
    private readonly sleep: (ms: number) => Promise<void> = sleepReal,
  ) {}

  async wait(): Promise<void> {
    if (this.rpm <= 0) return;
    const gap = 60_000 / this.rpm;
    const now = Date.now();
    const at = Math.max(now, this.next);
    this.next = at + gap;
    if (at > now) await this.sleep(at - now);
  }
}

export class BatchRunner {
  private stopping = false;
  private pauseMs: number;
  readonly summary: Summary = {
    processed: 0,
    done: 0,
    notFound: 0,
    needsCaptcha: 0,
    failed: 0,
    rateLimited: 0,
  };

  constructor(
    private readonly store: Store,
    private readonly pipeline: PipelineLike,
    private readonly limiter: RateLimiter,
    private readonly opts: RunnerOptions,
  ) {
    this.pauseMs = opts.pauseBaseMs;
  }

  /** Ctrl+C: dừng SAU khi xong mã đang chạy — không bỏ target treo ở `in_progress`. */
  stop(): void {
    this.stopping = true;
  }

  async run(): Promise<Summary> {
    while (!this.stopping && (this.opts.limit === 0 || this.summary.processed < this.opts.limit)) {
      const t = await this.store.claim(this.opts.workerId, this.opts.leaseSec);
      if (!t) break;
      await this.limiter.wait();
      if (this.stopping) {
        await this.store.release(t.id, { undoAttempt: true });
        break;
      }
      await this.handle(t);
      this.summary.processed++;
    }
    return this.summary;
  }

  private async handle(t: Target): Promise<void> {
    const label = `[${t.id}] ${t.lookupKey} (lần ${t.attempts}/${this.opts.maxAttempts})`;
    let r: LookupResultLike;

    try {
      r = await this.pipeline.lookup(toQuery(t));
    } catch (e) {
      // Lỗi mạng/proxy/solver — không có HTML để lưu. Còn ngân sách thì trả về hàng đợi.
      const msg = e instanceof Error ? e.message : String(e);
      this.opts.log(`${label} LỖI: ${msg}`);
      await this.outOfBudget(t, 'failed', msg);
      return;
    }

    // I9 — LƯU HTML THÔ TRƯỚC KHI PARSE, kể cả khi kết quả là lỗi. Sửa parser xong mới
    // biết mình cần đúng cái HTML lỗi đó; không lưu thì phải bắn lại lên server để có.
    await this.store.saveRaw(t.id, t.attempts, r.kind, null, r.html);
    this.opts.log(`${label} KIND=${r.kind} node=${r.node} POST tries=${r.tries}`);

    switch (r.kind) {
      case 'SUCCESS': {
        const n = await this.store.upsertTaxpayers(t.id, toRecords(parseResultTable(r.html)));
        await this.store.finish(t.id, 'done');
        this.summary.done++;
        this.opts.log(`   → done, ${n} bản ghi`);
        return;
      }

      // NOT_FOUND là CÂU TRẢ LỜI, không phải lỗi: trạng thái kết thúc, lần chạy sau
      // KHÔNG claim lại. Gộp vào 'failed' ⇒ mỗi lần chạy lại bắn lại toàn bộ mã không
      // tồn tại lên server chính phủ (§7.5).
      case 'NOT_FOUND':
        await this.store.finish(t.id, 'not_found');
        this.summary.notFound++;
        return;

      // AI/người đọc nhầm mã. Mỗi lần `lookup()` là PHIÊN MỚI + CAPTCHA MỚI (I2) nên
      // thử lại là hợp lệ — nhưng có ngân sách, hết thì đẩy sang hàng đợi người duyệt.
      case 'CAPTCHA_WRONG':
        await this.outOfBudget(t, 'needs_captcha', 'CAPTCHA_WRONG');
        return;

      // Lỗi của CẢ batch, không phải của mã này ⇒ hoàn lại lần thử đã trừ, rồi backoff.
      case 'RATE_LIMITED':
        this.summary.rateLimited++;
        await this.store.finish(t.id, 'paused', { undoAttempt: true, error: 'RATE_LIMITED' });
        await this.backoff();
        return;

      // Hết MAX_TRIES POST mà chưa trúng node giữ mã (I3) — chưa phải hỏng, thử phiên khác.
      case 'UNKNOWN':
        await this.outOfBudget(t, 'failed', 'UNKNOWN: không trúng node giữ mã');
        return;
    }
  }

  /** Còn ngân sách ⇒ trả về `pending` (phiên sau, captcha mới). Hết ⇒ chốt trạng thái cuối. */
  private async outOfBudget(t: Target, final: 'failed' | 'needs_captcha', error: string) {
    if (t.attempts >= this.opts.maxAttempts) {
      await this.store.finish(t.id, final, { error });
      if (final === 'failed') this.summary.failed++;
      else this.summary.needsCaptcha++;
      this.opts.log(`   → hết ngân sách (${this.opts.maxAttempts}) ⇒ ${final}`);
    } else {
      await this.store.release(t.id, { error });
    }
  }

  private async backoff(): Promise<void> {
    this.opts.log(`⏸  429 Too Many Requests — nghỉ ${Math.round(this.pauseMs / 1000)}s rồi chạy tiếp`);
    await this.opts.sleep(this.pauseMs);
    this.pauseMs = Math.min(this.pauseMs * 2, 15 * 60_000);
    await this.store.resumePaused(); // paused → pending (§7.5)
  }
}

/** Tạo pipeline thật: Phase 1 (driver + I1–I6) + solver Phase 3. Nạp động để test khỏi đụng mạng. */
async function makeRealPipeline(): Promise<PipelineLike> {
  const [{ MstLookupPipeline }, { makeSolver }] = await Promise.all([
    import('../phase1/pipeline'),
    import('../phase3/config'),
  ]);
  const solver = makeSolver();
  const maxTries = Number(process.env.MAX_TRIES ?? '20');
  const delayMs = Number(process.env.DELAY_MS ?? '500');
  console.log(`Solver = ${solver.name} | POST-retry: maxTries=${maxTries}, delayMs=${delayMs}`);
  return new MstLookupPipeline(solver, maxTries, delayMs);
}

export async function main(): Promise<void> {
  const store = await openStore();
  const concurrency = Math.max(1, Number(process.env.CONCURRENCY ?? '1'));
  const rpm = Number(process.env.RPM_LIMIT ?? '20');

  if (concurrency > 1 && !process.env.PROXY_URL) {
    // I5: nhiều worker chung một IP chỉ làm F5 WAF trả 429 sớm hơn, không nhanh hơn.
    console.log('⚠️  CONCURRENCY>1 mà không có PROXY_URL — mỗi worker cần lối ra mạng riêng (I5).');
  }
  console.log(`Batch: concurrency=${concurrency}, RPM_LIMIT=${rpm} (trần của CẢ hệ thống)`);

  const resumed = await store.resumePaused();
  if (resumed) console.log(`Khôi phục ${resumed} target đang 'paused' từ lần chạy trước.`);

  const limiter = new RateLimiter(rpm);
  const pipeline = await makeRealPipeline();
  const runners = Array.from({ length: concurrency }, (_, i) => {
    const opts = defaultOptions();
    opts.workerId = `w-${process.pid}-${i}`;
    return new BatchRunner(store, pipeline, limiter, opts);
  });

  const onSigint = () => {
    console.log('\n⏹  Ctrl+C — dừng sau khi xong mã đang chạy (không để target treo)...');
    for (const r of runners) r.stop();
  };
  process.on('SIGINT', onSigint);

  try {
    const all = await Promise.all(runners.map((r) => r.run()));
    const sum = all.reduce((a, s) => ({
      processed: a.processed + s.processed,
      done: a.done + s.done,
      notFound: a.notFound + s.notFound,
      needsCaptcha: a.needsCaptcha + s.needsCaptcha,
      failed: a.failed + s.failed,
      rateLimited: a.rateLimited + s.rateLimited,
    }));
    console.log('Kết thúc lượt chạy:', sum);
    console.log('Trạng thái hàng đợi:', await store.counts());
  } finally {
    process.off('SIGINT', onSigint);
    await store.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((e) => {
    console.error('LỖI:', e instanceof Error ? e.message : e);
    process.exit(1);
  });
}
