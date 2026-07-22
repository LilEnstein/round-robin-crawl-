import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { ReviewHub } from '../review-hub';
import { WebReviewer } from '../web-reviewer';
import { BatchController } from '../batch';
import { SqliteStore } from '../../phase4/store-sqlite';
import { startServer, type ServerHandle } from '../server';
import type { ServerEvent } from '../events';
import type { PipelineLike } from '../session';

/**
 * Test tầng HTTP với PIPELINE GIẢ — **0 request mạng**.
 * Ta fake ranh giới TRONG NHÀ (pipeline), không bao giờ fake cổng thuế.
 */
const IMG = Buffer.from([0x89, 0x50, 0x4e, 0x47]); // 4 byte đầu của PNG

/** Pipeline giả: đi đúng đường thật — lấy "ảnh" → hỏi người qua hub → phán xử theo mã. */
const fakePipeline = (hub: ReviewHub, truth = 'ab12c'): PipelineLike => ({
  async lookup() {
    const code = await new WebReviewer(hub).review(IMG, 'ab12c', 5);
    return code === truth
      ? { kind: 'SUCCESS' as const, tries: 3, node: 'node-x', html: '<table class="ta_border"></table>' }
      : { kind: 'CAPTCHA_WRONG' as const, tries: 1, node: 'node-x', html: '' };
  },
});

const handles: ServerHandle[] = [];
async function serve(pipeline: (hub: ReviewHub) => PipelineLike, ttlMs = 60_000) {
  const hub = new ReviewHub({ ttlMs });
  const h = await startServer(
    // resultFile: null ⇒ test KHÔNG rải file result.html ra thư mục làm việc
    { hub, pipeline: pipeline(hub), solverName: 'review:always(fake)', resultFile: null },
    { port: 0 },
  );
  handles.push(h);
  return { hub, h };
}

afterEach(async () => {
  while (handles.length) await handles.pop()!.close();
});

/** Đọc SSE thành mảng sự kiện; dừng khi `until` trả true. */
async function readEvents(url: string, until: (e: ServerEvent) => boolean, signal?: AbortSignal) {
  const res = await fetch(`${url}/api/events`, { signal });
  const reader = res.body!.getReader();
  const decoder = new TextDecoder();
  const out: ServerEvent[] = [];
  let buf = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true });
    const parts = buf.split('\n\n');
    buf = parts.pop() ?? '';
    for (const part of parts) {
      const line = part.split('\n').find((l) => l.startsWith('data:'));
      if (!line) continue; // dòng ": ping" — bỏ qua
      const ev = JSON.parse(line.slice(5).trim()) as ServerEvent;
      out.push(ev);
      if (until(ev)) {
        await reader.cancel();
        return out;
      }
    }
  }
  return out;
}

const post = (url: string, path: string, body: unknown, headers: Record<string, string> = {}) =>
  fetch(url + path, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });

describe('server — luồng duyệt captcha', () => {
  it('chỉ lắng nghe trên 127.0.0.1 (không hở ra mạng LAN)', async () => {
    const { h } = await serve(fakePipeline);
    expect(h.host).toBe('127.0.0.1');
    expect(h.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
  });

  it('GET /api/config trả cấu hình thật + no-store', async () => {
    const { h } = await serve(fakePipeline);
    const res = await fetch(`${h.url}/api/config`);
    expect(res.headers.get('cache-control')).toContain('no-store');
    const cfg = await res.json();
    expect(cfg.solver).toBe('review:always(fake)');
    expect(cfg.captchaLen).toBe(5);
    expect(typeof cfg.rpmLimit).toBe('number');
  });

  it('lookup → SSE captcha → review → SSE result (không POST gì trước khi người bấm)', async () => {
    const { hub, h } = await serve(fakePipeline);

    const events = readEvents(h.url, (e) => e.type === 'result');
    await new Promise((r) => setTimeout(r, 30)); // để SSE kịp kết nối

    const started = await post(h.url, '/api/lookup', { mst: '0101248141' });
    expect(started.status).toBe(202);

    // chờ captcha hiện lên rồi mới duyệt
    await vi_waitFor(() => hub.pending().length === 1);
    const review = hub.pending()[0];
    const ok = await post(h.url, '/api/review', { reviewId: review.reviewId, value: 'ab12c' });
    expect(ok.status).toBe(200);

    const got = await events;
    const captcha = got.find((e) => e.type === 'captcha');
    expect(captcha).toMatchObject({ guess: 'ab12c', expectedLen: 5, reviewId: review.reviewId });
    expect((captcha as { imageBase64: string }).imageBase64).toBe(IMG.toString('base64'));

    expect(got.find((e) => e.type === 'review_closed')).toMatchObject({ reason: 'submitted' });
    expect(got.find((e) => e.type === 'result')).toMatchObject({ kind: 'SUCCESS', node: 'node-x', tries: 3 });
  });

  it('POST /api/review với reviewId của TAB CŨ ⇒ 409 stale, lượt hiện tại vẫn chờ', async () => {
    const { hub, h } = await serve(fakePipeline);
    await post(h.url, '/api/lookup', { mst: '0101248141' });
    await vi_waitFor(() => hub.pending().length === 1);

    const res = await post(h.url, '/api/review', { reviewId: 'id-tab-cu', value: 'zzzzz' });
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ reason: 'stale' });
    expect(hub.pending()).toHaveLength(1);
  });

  it('SSE kết nối MUỘN / kết nối lại vẫn nhận được captcha đang chờ', async () => {
    const { hub, h } = await serve(fakePipeline);
    await post(h.url, '/api/lookup', { mst: '0101248141' });
    await vi_waitFor(() => hub.pending().length === 1);

    const got = await readEvents(h.url, (e) => e.type === 'captcha');
    expect(got.at(-1)).toMatchObject({ type: 'captcha', reviewId: hub.pending()[0].reviewId });
  });

  it('đang tra dở mà bấm tra tiếp ⇒ 409 busy (không mở phiên thứ hai lên cổng thuế)', async () => {
    const { hub, h } = await serve(fakePipeline);
    await post(h.url, '/api/lookup', { mst: '0101248141' });
    await vi_waitFor(() => hub.pending().length === 1);

    const res = await post(h.url, '/api/lookup', { mst: '0101248141' });
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ reason: 'busy' });
  });

  it('MST rác ⇒ 400, không đụng tới pipeline', async () => {
    const { hub, h } = await serve(fakePipeline);
    const res = await post(h.url, '/api/lookup', { mst: 'xin chào' });
    expect(res.status).toBe(400);
    expect(hub.pending()).toHaveLength(0);
  });

  it('POST từ TRANG WEB KHÁC (Origin lạ) ⇒ 403 — chặn CSRF vào máy người dùng', async () => {
    const { h } = await serve(fakePipeline);
    const res = await post(h.url, '/api/lookup', { mst: '0101248141' }, { origin: 'https://ke-gian.example' });
    expect(res.status).toBe(403);
  });

  it('hết TTL mà không ai bấm ⇒ tự bỏ qua, lượt kết thúc CAPTCHA_WRONG (không treo)', async () => {
    const { hub, h } = await serve(fakePipeline, 60); // TTL 60ms cho nhanh
    const events = readEvents(h.url, (e) => e.type === 'result');
    await new Promise((r) => setTimeout(r, 30));

    await post(h.url, '/api/lookup', { mst: '0101248141' });
    const got = await events;

    expect(got.find((e) => e.type === 'review_closed')).toMatchObject({ reason: 'expired' });
    expect(got.find((e) => e.type === 'result')).toMatchObject({ kind: 'CAPTCHA_WRONG' });
    expect(hub.pending()).toHaveLength(0);
  });

  it('GET / trả trang duyệt (có ô nhập MST)', async () => {
    const { h } = await serve(fakePipeline);
    const html = await (await fetch(h.url + '/')).text();
    expect(html).toContain('id="mst"');
  });
});

/**
 * M2 — kết quả thật: HTML của cổng thuế → bảng trên màn hình → CSV tải về.
 * Dùng HTML THẬT đã lưu ở `phase3/fixtures/result-sample.html` (không bịa dữ liệu, không mạng).
 */
const REAL_HTML = readFileSync(
  fileURLToPath(new URL('../../phase3/fixtures/result-sample.html', import.meta.url)),
  'utf8',
);

/** Pipeline giả trả HTML THẬT — không cần người duyệt (giả lập REVIEW=off). */
const straightPipeline = (html: string, kind = 'SUCCESS'): (() => PipelineLike) =>
  () => ({ async lookup() { return { kind: kind as 'SUCCESS', tries: 2, node: 'node-x', html }; } });

describe('server — kết quả & xuất CSV (M2)', () => {
  it('SUCCESS ⇒ sự kiện result kèm CÁC DÒNG đã parse từ HTML thật', async () => {
    const { h } = await serve(straightPipeline(REAL_HTML));
    const events = readEvents(h.url, (e) => e.type === 'result');
    await new Promise((r) => setTimeout(r, 30));

    await post(h.url, '/api/lookup', { mst: '0108438085' });
    const result = (await events).find((e) => e.type === 'result') as {
      kind: string;
      rows: Array<{ mst: string; name: string; status: string }>;
    };

    expect(result.kind).toBe('SUCCESS');
    expect(result.rows).toHaveLength(2);
    expect(result.rows[1]).toMatchObject({ mst: '0108438085', name: 'CÔNG TY CỔ PHẦN KALAPA' });
    expect(result.rows[0].mst).toBe('0108438085-001'); // chi nhánh
    expect(result.rows[0].status).toMatch(/hoạt động/i);
  });

  it('NOT_FOUND ⇒ result có rows rỗng, KHÔNG ném lỗi (không phải trạng thái hỏng)', async () => {
    const { h } = await serve(straightPipeline('<html>Không tìm thấy người nộp thuế</html>', 'NOT_FOUND'));
    const events = readEvents(h.url, (e) => e.type === 'result');
    await new Promise((r) => setTimeout(r, 30));

    await post(h.url, '/api/lookup', { mst: '0108438085' });
    const result = (await events).find((e) => e.type === 'result') as { kind: string; rows: unknown[] };

    expect(result).toMatchObject({ kind: 'NOT_FOUND' });
    expect(result.rows).toEqual([]);
  });

  it('GET /api/export.csv ⇒ CSV có BOM UTF-8, số dòng khớp bảng', async () => {
    const { h } = await serve(straightPipeline(REAL_HTML));
    const events = readEvents(h.url, (e) => e.type === 'result');
    await new Promise((r) => setTimeout(r, 30));
    await post(h.url, '/api/lookup', { mst: '0108438085' });
    await events;

    const res = await fetch(`${h.url}/api/export.csv`);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-disposition')).toContain('0108438085');
    // Kiểm Ở MỨC BYTE: `res.text()` của fetch tự NUỐT BOM theo chuẩn WHATWG, nhìn qua nó
    // thì file thiếu BOM vẫn "đạt" — mà Excel thì đọc byte, không đọc qua fetch.
    const bytes = new Uint8Array(await res.arrayBuffer());
    expect([...bytes.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]); // thiếu ⇒ Excel vỡ tiếng Việt
    const csv = new TextDecoder().decode(bytes);
    expect(csv.trimEnd().split('\r\n')).toHaveLength(3); // 1 tiêu đề + 2 dòng
    expect(csv).toContain('KALAPA');
  });

  it('chưa tra được gì mà đòi CSV ⇒ 409, không trả file rỗng đánh lừa', async () => {
    const { h } = await serve(fakePipeline);
    const res = await fetch(`${h.url}/api/export.csv`);
    expect(res.status).toBe(409);
  });

  it('phục vụ styles.css / app.js đúng kiểu nội dung', async () => {
    const { h } = await serve(fakePipeline);
    const css = await fetch(`${h.url}/styles.css`);
    const js = await fetch(`${h.url}/app.js`);
    expect(css.headers.get('content-type')).toContain('text/css');
    expect(js.headers.get('content-type')).toContain('javascript');
    expect(await js.text()).toContain('EventSource'); // đúng file app, không phải trang khác
  });

  it('đòi file ngoài danh sách trắng ⇒ 404 (không đọc trộm được file trong máy)', async () => {
    const { h } = await serve(fakePipeline);
    for (const path of ['/package.json', '/../.env', '/public/../../phase3/.env', '/main.ts']) {
      expect((await fetch(h.url + path)).status).toBe(404);
    }
  });
});

describe('server — chạy hàng loạt (M3)', () => {
  async function serveBatch() {
    const hub = new ReviewHub({ ttlMs: 60_000 });
    const store = new SqliteStore(':memory:');
    const pipeline = straightPipeline(REAL_HTML)();
    const batch = new BatchController({ store, pipeline, emit: () => {}, rpm: 0 });
    const h = await startServer(
      { hub, pipeline, solverName: 'fake', resultFile: null, batch },
      { port: 0 },
    );
    handles.push(h);
    return { h, store, batch };
  }

  it('không có CSDL ⇒ mọi route batch trả 503 (không giả vờ chạy được)', async () => {
    const { h } = await serve(fakePipeline); // dựng KHÔNG kèm batch
    for (const [method, path] of [
      ['POST', '/api/ingest'],
      ['POST', '/api/batch/start'],
      ['GET', '/api/batch/stats'],
      ['GET', '/api/batch/export.csv'],
    ] as const) {
      const res = await fetch(h.url + path, {
        method,
        headers: { 'content-type': 'application/json' },
        body: method === 'POST' ? '{}' : undefined,
      });
      expect(res.status, path).toBe(503);
    }
  });

  it('nạp file qua trình duyệt → bảng đếm đổi; nạp lại ⇒ 0 mã mới', async () => {
    const { h, store } = await serveBatch();
    const body = { text: '0101248141\n0108438085\n', filename: 'a.csv', keyType: 'mst' };

    expect(await (await post(h.url, '/api/ingest', body)).json()).toMatchObject({ total: 2, added: 2 });
    expect(await (await post(h.url, '/api/ingest', body)).json()).toMatchObject({ total: 2, added: 0, existed: 2 });

    const stats = await (await fetch(`${h.url}/api/batch/stats`)).json();
    expect(stats).toMatchObject({ total: 2, running: false, pausedUntil: 0 });
    expect(stats.counts.pending).toBe(2);
    await store.close();
  });

  it('file rỗng ⇒ 400, không tạo target rác', async () => {
    const { h, store } = await serveBatch();
    const res = await post(h.url, '/api/ingest', { text: '   ', filename: 'a.csv' });
    expect(res.status).toBe(400);
    await store.close();
  });

  it('Chạy → Dừng: đang chạy thì bấm Chạy lần nữa ⇒ 409', async () => {
    const { h, store, batch } = await serveBatch();
    await post(h.url, '/api/ingest', { text: '0101248141\n0108438085\n', filename: 'a.csv' });

    expect((await post(h.url, '/api/batch/start', {})).status).toBe(202);
    if (batch.running) expect((await post(h.url, '/api/batch/start', {})).status).toBe(409);

    expect((await post(h.url, '/api/batch/stop', {})).status).toBe(200);
    await batch.waitIdle();
    await store.close();
  });

  it('xuất CSV toàn bộ từ CSDL — BOM ở mức byte', async () => {
    const { h, store, batch } = await serveBatch();
    await post(h.url, '/api/ingest', { text: '0108438085\n', filename: 'a.csv' });
    await batch.runToEnd();

    const res = await fetch(`${h.url}/api/batch/export.csv`);
    expect(res.headers.get('content-disposition')).toMatch(/mst-export-\d{4}-\d{2}-\d{2}\.csv/);
    const bytes = new Uint8Array(await res.arrayBuffer());
    expect([...bytes.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    expect(new TextDecoder().decode(bytes)).toContain('KALAPA');
    await store.close();
  });
});

/** chờ điều kiện đúng, tối đa 2s — tránh phụ thuộc timing của vòng lặp sự kiện. */
async function vi_waitFor(cond: () => boolean, timeoutMs = 2000): Promise<void> {
  const t0 = Date.now();
  while (!cond()) {
    if (Date.now() - t0 > timeoutMs) throw new Error('hết giờ chờ điều kiện');
    await new Promise((r) => setTimeout(r, 5));
  }
}
