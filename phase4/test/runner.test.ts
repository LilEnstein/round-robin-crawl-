import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SqliteStore } from '../store-sqlite';
import { BatchRunner, RateLimiter, type LookupResultLike, type PipelineLike, type RunnerOptions } from '../worker';
import type { ResultKind, TargetInput } from '../store';

/**
 * Test vòng lặp batch KHÔNG chạm mạng.
 *
 * Ta fake ranh giới TRONG NHÀ (`PipelineLike`), tuyệt đối không fake website — pipeline thật
 * vẫn luôn chạy trên trang thật. Ở đây chỉ kiểm: nhận `kind` này thì DB phải ra trạng thái kia.
 */

const HERE = dirname(fileURLToPath(import.meta.url));
const SUCCESS_HTML = readFileSync(
  join(HERE, '..', '..', 'phase3', 'fixtures', 'result-sample.html'),
  'utf8',
);

class FakePipeline implements PipelineLike {
  readonly calls: string[] = [];

  /** `script`: kind trả về theo từng lượt (hết thì lặp lại phần tử cuối). `throws`: mô phỏng lỗi mạng. */
  constructor(
    private readonly script: ResultKind[],
    private readonly throws?: string,
  ) {}

  async lookup(q: { mst: string }): Promise<LookupResultLike> {
    this.calls.push(q.mst);
    if (this.throws) throw new Error(this.throws);
    const kind = this.script[Math.min(this.calls.length - 1, this.script.length - 1)];
    return {
      kind,
      tries: 1,
      node: 'l0q',
      html: kind === 'SUCCESS' ? SUCCESS_HTML : `<html>${kind}</html>`,
    };
  }
}

const target = (key: string): TargetInput => ({ lookupKey: key, keyType: 'mst', source: 't.csv' });

const opts = (over: Partial<RunnerOptions> = {}): RunnerOptions => ({
  workerId: 'w1',
  leaseSec: 60,
  maxAttempts: 2,
  limit: 0,
  pauseBaseMs: 1000,
  sleep: async () => {}, // không ngủ thật trong test
  log: () => {},
  ...over,
});

const setup = async (keys: string[], pipeline: PipelineLike, over: Partial<RunnerOptions> = {}) => {
  const store = new SqliteStore(':memory:');
  await store.ingest(keys.map(target));
  const runner = new BatchRunner(store, pipeline, new RateLimiter(0), opts(over));
  return { store, runner };
};

const statusOf = (store: SqliteStore, id: number) =>
  (store.db.prepare('SELECT status, attempts FROM targets WHERE id=?').get(id) as {
    status: string;
    attempts: number;
  });

describe('BatchRunner', () => {
  it('SUCCESS ⇒ done + ghi taxpayers từ HTML thật', async () => {
    const { store, runner } = await setup(['0108438085'], new FakePipeline(['SUCCESS']));
    const s = await runner.run();

    expect(s).toMatchObject({ processed: 1, done: 1 });
    expect(statusOf(store, 1).status).toBe('done');
    expect(await store.exportRows()).toHaveLength(1); // công ty mẹ (chi nhánh ở bảng riêng)
  });

  it('lưu HTML thô TRƯỚC khi parse — kể cả lượt lỗi (I9)', async () => {
    const { store, runner } = await setup(['1'], new FakePipeline(['CAPTCHA_WRONG']), {
      maxAttempts: 1,
    });
    await runner.run();

    const raws = store.db
      .prepare('SELECT attempt_no, result_kind FROM raw_responses')
      .all() as { attempt_no: number; result_kind: string }[];
    expect(raws).toEqual([{ attempt_no: 1, result_kind: 'CAPTCHA_WRONG' }]);
  });

  it('mỗi lần thử là một dòng raw riêng (giữ đủ vết để soi lại)', async () => {
    const { store, runner } = await setup(['1'], new FakePipeline(['CAPTCHA_WRONG']), {
      maxAttempts: 3,
    });
    await runner.run();

    const n = store.db.prepare('SELECT COUNT(*) AS n FROM raw_responses').get() as { n: number };
    expect(Number(n.n)).toBe(3);
  });

  it('NOT_FOUND là trạng thái KẾT THÚC — lần chạy sau không tra lại', async () => {
    const pipe = new FakePipeline(['NOT_FOUND']);
    const { store, runner } = await setup(['1'], pipe);
    await runner.run();
    expect(statusOf(store, 1).status).toBe('not_found');

    const again = new BatchRunner(store, pipe, new RateLimiter(0), opts());
    expect((await again.run()).processed).toBe(0);
    expect(pipe.calls).toHaveLength(1); // KHÔNG bắn thêm request nào lên server
  });

  it('CAPTCHA_WRONG thử lại đúng ngân sách rồi chuyển needs_captcha', async () => {
    const pipe = new FakePipeline(['CAPTCHA_WRONG']);
    const { store, runner } = await setup(['1'], pipe, { maxAttempts: 2 });
    const s = await runner.run();

    expect(pipe.calls).toHaveLength(2); // đúng MAX_ATTEMPTS, không lặp vô hạn
    expect(s.needsCaptcha).toBe(1);
    expect(statusOf(store, 1).status).toBe('needs_captcha');
  });

  it('CAPTCHA_WRONG rồi SUCCESS ⇒ done (mỗi lượt là captcha MỚI, I2)', async () => {
    const pipe = new FakePipeline(['CAPTCHA_WRONG', 'SUCCESS']);
    const { store, runner } = await setup(['0108438085'], pipe, { maxAttempts: 3 });
    await runner.run();

    expect(statusOf(store, 1).status).toBe('done');
    expect(statusOf(store, 1).attempts).toBe(2);
  });

  it('RATE_LIMITED không tính vào attempts và không bắn tiếp ngay', async () => {
    const pipe = new FakePipeline(['RATE_LIMITED']);
    const { store, runner } = await setup(['1'], pipe, { limit: 1 });
    const s = await runner.run();

    expect(s.rateLimited).toBe(1);
    expect(statusOf(store, 1).attempts).toBe(0); // lỗi của CẢ batch, không phải của mã này
    expect(statusOf(store, 1).status).toBe('pending'); // backoff xong ⇒ trả lại hàng đợi
  });

  it('UNKNOWN (không trúng node giữ mã) ⇒ thử lại, hết ngân sách mới failed', async () => {
    const pipe = new FakePipeline(['UNKNOWN']);
    const { store, runner } = await setup(['1'], pipe, { maxAttempts: 2 });
    const s = await runner.run();

    expect(pipe.calls).toHaveLength(2);
    expect(s.failed).toBe(1);
    expect(statusOf(store, 1).status).toBe('failed');
  });

  it('pipeline ném lỗi (mạng/proxy) ⇒ trả về hàng đợi, hết ngân sách thì failed + ghi last_error', async () => {
    const pipe = new FakePipeline([], 'socket hang up');
    const { store, runner } = await setup(['1'], pipe, { maxAttempts: 2 });
    await runner.run();

    const r = store.db.prepare('SELECT status, last_error FROM targets WHERE id=1').get() as {
      status: string;
      last_error: string;
    };
    expect(r.status).toBe('failed');
    expect(r.last_error).toContain('socket hang up');
  });

  it('BATCH_LIMIT dừng đúng số mã', async () => {
    const { runner } = await setup(['1', '2', '3'], new FakePipeline(['NOT_FOUND']), { limit: 2 });
    expect((await runner.run()).processed).toBe(2);
  });

  it('stop() không để target treo ở in_progress', async () => {
    const { store, runner } = await setup(['1'], new FakePipeline(['SUCCESS']));
    runner.stop();
    await runner.run();
    expect(statusOf(store, 1)).toEqual({ status: 'pending', attempts: 0 });
  });

  it('nhiều runner dùng chung store thì không giẫm chân nhau', async () => {
    const pipe = new FakePipeline(['NOT_FOUND']);
    const store = new SqliteStore(':memory:');
    await store.ingest(['1', '2', '3', '4'].map(target));
    const limiter = new RateLimiter(0);
    const rs = [0, 1].map((i) => new BatchRunner(store, pipe, limiter, opts({ workerId: `w${i}` })));

    const out = await Promise.all(rs.map((r) => r.run()));
    expect(out[0].processed + out[1].processed).toBe(4);
    expect(new Set(pipe.calls).size).toBe(4); // không mã nào bị tra hai lần
  });
});

describe('RateLimiter', () => {
  it('giãn các lượt theo trần request/phút — trần dùng CHUNG cho mọi worker', async () => {
    const waits: number[] = [];
    const lim = new RateLimiter(60, async (ms) => void waits.push(ms)); // 60/phút ⇒ 1s/lượt
    await lim.wait();
    await lim.wait();
    await lim.wait();

    expect(waits).toHaveLength(2); // lượt đầu đi ngay
    expect(waits[0]).toBeGreaterThan(900);
  });

  it('rpm=0 ⇒ không giới hạn (dùng trong test)', async () => {
    let called = false;
    const lim = new RateLimiter(0, async () => void (called = true));
    await lim.wait();
    expect(called).toBe(false);
  });
});
