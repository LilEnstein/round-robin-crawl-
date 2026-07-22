import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { SqliteStore } from '../../phase4/store-sqlite';
import type { Store } from '../../phase4/store';
import { BatchController } from '../batch';
import type { ServerEvent } from '../events';
import type { PipelineLike, ResultKind } from '../session';

/**
 * Chạy hàng loạt, nhìn từ giao diện — **CSDL thật** (SQLite `:memory:`) + pipeline GIẢ.
 * Ta fake ranh giới trong nhà (pipeline), không fake CSDL: chính hành vi claim/lease/UPSERT
 * mới là thứ đáng kiểm ở đây.
 */
const REAL_HTML = readFileSync(
  fileURLToPath(new URL('../../phase3/fixtures/result-sample.html', import.meta.url)),
  'utf8',
);

/** Pipeline giả theo kịch bản: phần tử cuối được lặp lại cho các lượt sau. */
function scripted(kinds: ResultKind[]): PipelineLike & { calls: number } {
  let i = 0;
  return {
    get calls() {
      return i;
    },
    async lookup() {
      const kind = kinds[Math.min(i++, kinds.length - 1)];
      return { kind, tries: 1, node: 'n', html: kind === 'SUCCESS' ? REAL_HTML : '' };
    },
  };
}

async function setup(pipeline: PipelineLike, opts: { pauseBaseMs?: number } = {}) {
  const store: Store = new SqliteStore(':memory:');
  const events: ServerEvent[] = [];
  const batch = new BatchController({
    store,
    pipeline,
    emit: (e) => events.push(e),
    rpm: 0, // 0 = không giới hạn: test không được ngồi chờ 3 giây/mã
    pauseBaseMs: opts.pauseBaseMs,
  });
  return { store, batch, events };
}

const CSV = '0101248141\n0108438085\n0100109106\n';

describe('BatchController', () => {
  it('nạp cùng nội dung hai lần ⇒ lần hai 0 dòng mới (I7 — nạp lại không nhân bản)', async () => {
    const { batch, store } = await setup(scripted(['SUCCESS']));

    expect(await batch.ingest(CSV, 'a.csv', 'mst')).toMatchObject({ total: 3, added: 3, existed: 0 });
    expect(await batch.ingest(CSV, 'a.csv', 'mst')).toMatchObject({ total: 3, added: 0, existed: 3 });
    expect((await batch.counts()).pending).toBe(3);
    await store.close();
  });

  it('chạy hết hàng đợi ⇒ done, và đẩy bảng đếm qua SSE', async () => {
    const { batch, events, store } = await setup(scripted(['SUCCESS']));
    await batch.ingest(CSV, 'a.csv', 'mst');

    await batch.runToEnd();

    expect((await batch.counts()).done).toBe(3);
    expect(events.some((e) => e.type === 'batch_stats')).toBe(true);
    expect(events.some((e) => e.type === 'batch_state' && e.running === false)).toBe(true);
    await store.close();
  });

  it('NOT_FOUND là KẾT QUẢ: chạy lại KHÔNG bắn lại lên cổng thuế', async () => {
    const pipeline = scripted(['NOT_FOUND']);
    const { batch, store } = await setup(pipeline);
    await batch.ingest(CSV, 'a.csv', 'mst');

    await batch.runToEnd();
    expect((await batch.counts()).not_found).toBe(3);
    expect(pipeline.calls).toBe(3);

    await batch.runToEnd(); // lượt chạy thứ hai
    expect(pipeline.calls).toBe(3); // ⬅ không thêm request nào
    await store.close();
  });

  it('bấm Dừng ⇒ dừng SAU khi xong mã đang chạy, không để target treo in_progress', async () => {
    const { batch, store } = await setup(scripted(['SUCCESS']));
    await batch.ingest(CSV, 'a.csv', 'mst');

    batch.start();
    batch.stop();
    await batch.waitIdle();

    const c = await batch.counts();
    expect(c.in_progress ?? 0).toBe(0); // ⬅ điều kiện để chạy tiếp được
    expect((c.done ?? 0) + (c.pending ?? 0)).toBe(3);
    await store.close();
  });

  it('chạy tiếp sau khi dừng ⇒ làm nốt phần còn lại, không làm lại phần đã xong', async () => {
    const pipeline = scripted(['SUCCESS']);
    const { batch, store } = await setup(pipeline);
    await batch.ingest(CSV, 'a.csv', 'mst');

    batch.start();
    batch.stop();
    await batch.waitIdle();
    const doneAfterStop = (await batch.counts()).done ?? 0;

    await batch.runToEnd();

    expect((await batch.counts()).done).toBe(3);
    expect(pipeline.calls).toBe(3); // mỗi mã đúng MỘT lượt lên cổng thuế
    expect(doneAfterStop).toBeLessThanOrEqual(3);
    await store.close();
  });

  it('RATE_LIMITED ⇒ báo cả batch đang nghỉ, và Dừng cắt ngang được backoff', async () => {
    const { batch, events, store } = await setup(scripted(['RATE_LIMITED']), { pauseBaseMs: 60_000 });
    await batch.ingest(CSV, 'a.csv', 'mst');

    batch.start();
    await waitFor(() => batch.pausedUntil > 0);
    expect(events.some((e) => e.type === 'batch_state' && e.pausedUntil > 0)).toBe(true);

    const t0 = Date.now();
    batch.stop();
    await batch.waitIdle();

    // Không cắt được backoff thì chỗ này chờ 60 giây — người bấm Dừng sẽ tưởng máy treo.
    expect(Date.now() - t0).toBeLessThan(3000);
    expect(batch.pausedUntil).toBe(0);
    await store.close();
  });

  it('xuất CSV từ CSDL: có BOM, số dòng khớp số bản ghi', async () => {
    const { batch, store } = await setup(scripted(['SUCCESS']));
    await batch.ingest('0108438085\n', 'a.csv', 'mst');
    await batch.runToEnd();

    const csv = await batch.exportCsv();
    expect(csv.body.charCodeAt(0)).toBe(0xfeff);
    expect(csv.body).toContain('KALAPA');

    // ⚠️ KHÁC với CSV của màn hình "tra 1 mã": bản xuất từ CSDL lấy bảng `taxpayers`, còn
    // dòng CHI NHÁNH (`…-001`) được Phase 4 cất sang `taxpayer_branches` (store-sqlite.ts:179).
    // Fixture có 1 trụ sở + 1 chi nhánh ⇒ ở đây là 1 tiêu đề + 1 dòng. Ghi lại bằng test để
    // sau này ai đổi cách lưu chi nhánh thì biết ngay là đang đổi cả đầu ra bàn giao.
    expect(csv.body.trimEnd().split('\r\n')).toHaveLength(2);
    expect(csv.body).not.toContain('0108438085-001');
    await store.close();
  });

  it('đang chạy thì bấm Chạy lần nữa ⇒ bị từ chối (không nhân đôi tải lên server)', async () => {
    const { batch, store } = await setup(scripted(['SUCCESS']));
    await batch.ingest(CSV, 'a.csv', 'mst');

    expect(batch.start()).toBe(true);
    expect(batch.start()).toBe(false);
    batch.stop();
    await batch.waitIdle();
    await store.close();
  });
});

async function waitFor(cond: () => boolean, timeoutMs = 3000): Promise<void> {
  const t0 = Date.now();
  while (!cond()) {
    if (Date.now() - t0 > timeoutMs) throw new Error('hết giờ chờ điều kiện');
    await new Promise((r) => setTimeout(r, 5));
  }
}
