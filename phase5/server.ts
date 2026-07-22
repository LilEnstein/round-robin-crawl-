import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ServerEvent } from './events';
import { LookupSession, MST_RE, type PipelineLike } from './session';
import { ReviewHub, StaleReviewError } from './review-hub';
import type { BatchController } from './batch';
import type { KeyType } from '../phase4/store';

/**
 * PHASE 5 · M1 — xương sống của giao diện: phục vụ trang, đẩy sự kiện, nhận nút bấm.
 *
 * File này CHỈ dịch HTTP ↔ 3 interface đã có (`PipelineLike`, `Reviewer` qua `ReviewHub`,
 * và sau này là `Store`). Thấy câu SQL hay lệnh `got(` xuất hiện ở đây ⇒ đã sai tầng
 * (PHASE5_PLAN.md §5).
 *
 * An toàn (DoD-7): chỉ `listen` trên 127.0.0.1, từ chối request từ Origin/Host lạ — nếu không,
 * một trang web bất kỳ đang mở trong trình duyệt có thể bắn lệnh tra cứu vào máy bạn.
 */

const PUBLIC_DIR = fileURLToPath(new URL('./public/', import.meta.url));
const MAX_BODY = 64 * 1024;
/** Nạp danh sách mã: 4 MB ≈ vài trăm nghìn dòng — đủ rộng, vẫn chặn được payload rác. */
const MAX_INGEST = 4 * 1024 * 1024;

const NO_STORE = {
  'cache-control': 'no-store, no-cache, must-revalidate, max-age=0',
  pragma: 'no-cache',
  expires: '0',
} as const;

export interface ServerDeps {
  hub: ReviewHub;
  pipeline: PipelineLike;
  /** Tên solver thật (vd `review:always(ddddocr)`) — hiện lên dải cấu hình để không đoán mò. */
  solverName: string;
  /** Mô tả proxy đã che mật khẩu (I5 — luôn báo cáo, kể cả khi tắt). */
  proxyLabel?: string;
  publicDir?: string;
  /** Nơi lưu HTML gốc; `null` = không ghi (test). Mặc định `result.html` như Phase 3. */
  resultFile?: string | null;
  /** Không có ⇒ màn hình "chạy hàng loạt" tắt, các route batch trả 503 (không giả vờ chạy được). */
  batch?: BatchController | null;
}

/**
 * DANH SÁCH TRẮNG file tĩnh — cố ý không có "phục vụ cả thư mục".
 * Ghép đường dẫn từ URL là cách kinh điển để lộ `.env`/`phase3/.env` ra ngoài; ở đây URL chỉ
 * là **khoá tra bảng**, không bao giờ trở thành đường dẫn ⇒ không có gì để lách.
 */
const STATIC: Record<string, { file: string; type: string }> = {
  '/styles.css': { file: 'styles.css', type: 'text/css; charset=utf-8' },
  '/app.js': { file: 'app.js', type: 'text/javascript; charset=utf-8' },
};

export interface ServerHandle {
  server: Server;
  url: string;
  host: string;
  port: number;
  /** Đẩy một sự kiện tới mọi trang đang mở (batch dùng để báo tiến độ). */
  broadcast(e: ServerEvent): void;
  close(): Promise<void>;
}

export interface App {
  server: Server;
  broadcast(e: ServerEvent): void;
  closeClients(): void;
}

const LOCAL = new Set(['127.0.0.1', 'localhost', '::1']);
const isLocalHost = (value: string | undefined): boolean => {
  if (!value) return false;
  try {
    return LOCAL.has(new URL(`http://${value}`).hostname.replace(/^\[|\]$/g, ''));
  } catch {
    return false;
  }
};

export function createApp(deps: ServerDeps): App {
  const { hub } = deps;
  const clients = new Set<ServerResponse>();

  const frame = (ev: ServerEvent): string => `data: ${JSON.stringify(ev)}\n\n`;
  const broadcast = (ev: ServerEvent): void => {
    const text = frame(ev);
    for (const res of clients) res.write(text);
  };

  const session = new LookupSession(deps.pipeline, broadcast, { resultFile: deps.resultFile });
  const publicDir = deps.publicDir ?? PUBLIC_DIR;

  const toCaptchaEvent = (r: ReturnType<ReviewHub['pending']>[number]): ServerEvent => ({
    type: 'captcha',
    reviewId: r.reviewId,
    imageBase64: r.image.toString('base64'),
    guess: r.guess,
    expectedLen: r.expectedLen,
    openedAt: r.openedAt,
    expiresAt: r.expiresAt,
  });

  hub.onOpen((r) => broadcast(toCaptchaEvent(r)));
  hub.onClose((reviewId, reason) => broadcast({ type: 'review_closed', reviewId, reason }));

  const server = createServer((req, res) => {
    void handle(req, res).catch(() => json(res, 500, { ok: false, reason: 'internal' }));
  });

  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    // Chống DNS-rebinding: chỉ phục vụ khi trình duyệt gõ đúng địa chỉ cục bộ.
    if (!isLocalHost(req.headers.host)) return json(res, 403, { ok: false, reason: 'host' });
    // Chống CSRF: trang web khác không được sai khiến server này.
    if (req.headers.origin && !isLocalHost(new URL(req.headers.origin).host)) {
      return json(res, 403, { ok: false, reason: 'origin' });
    }

    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    const route = `${req.method} ${url.pathname}`;

    const asset = req.method === 'GET' ? STATIC[url.pathname] : undefined;
    if (asset) return sendFile(res, join(publicDir, asset.file), asset.type);

    switch (route) {
      case 'GET /':
        return sendFile(res, join(publicDir, 'index.html'), 'text/html; charset=utf-8');

      case 'GET /api/export.csv': {
        // Xuất từ BẢNG ĐÃ PARSE Ở SERVER — trang web không tự dựng CSV lần thứ hai.
        const csv = session.csv();
        if (!csv) return json(res, 409, { ok: false, reason: 'no_result' });
        res.writeHead(200, {
          'content-type': 'text/csv; charset=utf-8',
          'content-disposition': `attachment; filename="${csv.filename}"`,
          ...NO_STORE,
        });
        return void res.end(csv.body);
      }

      case 'GET /api/config':
        return json(res, 200, {
          solver: deps.solverName,
          proxy: deps.proxyLabel ?? 'Proxy: TẮT — đi thẳng từ IP máy bạn',
          maxTries: Number(process.env.MAX_TRIES ?? '20'),
          delayMs: Number(process.env.DELAY_MS ?? '500'),
          captchaLen: Number(process.env.CAPTCHA_LEN ?? '5'),
          rpmLimit: Number(process.env.RPM_LIMIT ?? '20'),
          reviewTtlSec: Number(process.env.REVIEW_TTL_SEC ?? '90'),
        });

      case 'GET /api/events':
        return openStream(req, res);

      case 'POST /api/lookup': {
        const body = await readJson(req, res);
        if (!body) return;
        const mst = String((body as { mst?: unknown }).mst ?? '').trim();
        if (!MST_RE.test(mst)) return json(res, 400, { ok: false, reason: 'mst', hint: '10 số, hoặc 10 số-3 số' });
        if (!session.start(mst)) return json(res, 409, { ok: false, reason: 'busy' });
        return json(res, 202, { ok: true });
      }

      case 'POST /api/ingest': {
        const batch = deps.batch;
        if (!batch) return json(res, 503, { ok: false, reason: 'no_db' });
        const body = await readJson(req, res, MAX_INGEST);
        if (!body) return;
        const { text, filename, keyType } = body as Record<string, unknown>;
        if (typeof text !== 'string' || !text.trim()) return json(res, 400, { ok: false, reason: 'empty' });
        const kt: KeyType = keyType === 'fullname' || keyType === 'cmt' ? keyType : 'mst';
        return json(res, 200, await batch.ingest(text, String(filename ?? 'tải-lên.txt'), kt));
      }

      case 'POST /api/batch/start': {
        const batch = deps.batch;
        if (!batch) return json(res, 503, { ok: false, reason: 'no_db' });
        // Đang nghỉ vì 429 mà cho bấm Chạy là đúng thứ ARCHITECTURE.md §0 cấm.
        if (batch.pausedUntil > Date.now()) return json(res, 409, { ok: false, reason: 'paused' });
        if (!batch.start()) return json(res, 409, { ok: false, reason: 'running' });
        return json(res, 202, { ok: true });
      }

      case 'POST /api/batch/stop': {
        const batch = deps.batch;
        if (!batch) return json(res, 503, { ok: false, reason: 'no_db' });
        batch.stop();
        return json(res, 200, { ok: true });
      }

      case 'GET /api/batch/stats': {
        const batch = deps.batch;
        if (!batch) return json(res, 503, { ok: false, reason: 'no_db' });
        const counts = await batch.counts();
        return json(res, 200, {
          counts,
          total: Object.values(counts).reduce((a, b) => a + b, 0),
          running: batch.running,
          pausedUntil: batch.pausedUntil,
        });
      }

      case 'GET /api/batch/export.csv': {
        const batch = deps.batch;
        if (!batch) return json(res, 503, { ok: false, reason: 'no_db' });
        const csv = await batch.exportCsv();
        res.writeHead(200, {
          'content-type': 'text/csv; charset=utf-8',
          'content-disposition': `attachment; filename="${csv.filename}"`,
          ...NO_STORE,
        });
        return void res.end(csv.body);
      }

      case 'POST /api/review': {
        const body = await readJson(req, res);
        if (!body) return;
        const { reviewId, value } = body as { reviewId?: unknown; value?: unknown };
        try {
          hub.submit(String(reviewId ?? ''), String(value ?? ''));
          return json(res, 200, { ok: true });
        } catch (e) {
          // Tab CŨ bấm nút: từ chối, KHÔNG cho mã của ảnh cũ lọt sang captcha mới.
          if (e instanceof StaleReviewError) return json(res, 409, { ok: false, reason: 'stale' });
          throw e;
        }
      }

      default:
        return json(res, 404, { ok: false, reason: 'not_found' });
    }
  }

  /** SSE. Trang mới mở / kết nối lại phải BẮT KỊP: gửi ngay trạng thái + lượt đang chờ. */
  function openStream(req: IncomingMessage, res: ServerResponse): void {
    res.writeHead(200, {
      'content-type': 'text/event-stream; charset=utf-8',
      connection: 'keep-alive',
      ...NO_STORE,
    });
    res.write(': mở luồng\n\n');
    clients.add(res);

    res.write(frame({ type: 'busy', busy: session.busy }));
    for (const r of hub.pending()) res.write(frame(toCaptchaEvent(r)));

    // Mở trang giữa chừng vẫn phải thấy ngay batch đang chạy tới đâu.
    const batch = deps.batch;
    if (batch) {
      res.write(frame({ type: 'batch_state', running: batch.running, pausedUntil: batch.pausedUntil, summary: null }));
      void batch.counts().then(
        (counts) => {
          if (!res.writableEnded) {
            res.write(frame({ type: 'batch_stats', counts, total: Object.values(counts).reduce((a, b) => a + b, 0) }));
          }
        },
        () => {},
      );
    }

    const ping = setInterval(() => res.write(': ping\n\n'), 15_000);
    ping.unref?.();
    const drop = (): void => {
      clearInterval(ping);
      clients.delete(res);
    };
    req.on('close', drop);
    res.on('close', drop);
  }

  async function readJson(req: IncomingMessage, res: ServerResponse, max = MAX_BODY): Promise<unknown | null> {
    let body = '';
    for await (const chunk of req) {
      body += chunk;
      if (body.length > max) {
        req.destroy();
        json(res, 413, { ok: false, reason: 'too_large' });
        return null;
      }
    }
    try {
      return JSON.parse(body || '{}');
    } catch {
      json(res, 400, { ok: false, reason: 'json' });
      return null;
    }
  }

  return {
    server,
    broadcast,
    closeClients: () => {
      for (const res of clients) res.end();
      clients.clear();
    },
  };
}

function json(res: ServerResponse, code: number, payload: unknown): void {
  res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', ...NO_STORE });
  res.end(JSON.stringify(payload));
}

async function sendFile(res: ServerResponse, path: string, type: string): Promise<void> {
  // Đọc lại từ đĩa mỗi lần: sửa giao diện chỉ cần F5, không phải khởi động lại server.
  const body = await readFile(path, 'utf8');
  res.writeHead(200, { 'content-type': type, ...NO_STORE });
  res.end(body);
}

export async function startServer(
  deps: ServerDeps,
  opts: { port?: number; host?: string } = {},
): Promise<ServerHandle> {
  const app = createApp(deps);
  const { server } = app;
  const host = opts.host ?? '127.0.0.1'; // ⬅ cố định: KHÔNG có cờ nào mở ra 0.0.0.0
  const port = opts.port ?? Number(process.env.UI_PORT ?? '8790');

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, resolve);
  });

  const addr = server.address();
  const actualPort = typeof addr === 'object' && addr ? addr.port : port;

  return {
    server,
    host,
    port: actualPort,
    url: `http://${host}:${actualPort}`,
    broadcast: app.broadcast,
    close: () =>
      new Promise<void>((resolve) => {
        app.closeClients();
        server.closeAllConnections?.(); // keep-alive còn sống ⇒ close() treo mãi
        server.close(() => resolve());
      }),
  };
}
