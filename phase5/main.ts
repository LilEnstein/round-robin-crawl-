import './env-init'; // ⬅ PHẢI ĐỨNG ĐẦU: nạp .env trước khi phase1/pipeline đọc PROXY_URL
import { MstLookupPipeline } from '../phase1/pipeline';
import { makeSolver } from '../phase3/config';
import { describeProxy, resolveProxyPlan } from '../phase3/proxy';
import { openInOs } from '../phase3/solvers/html-util';
import { openStore } from '../phase4/db';
import type { Store } from '../phase4/store';
import { BatchController } from './batch';
import { ReviewHub } from './review-hub';
import { WebReviewer } from './web-reviewer';
import { startServer } from './server';

/**
 * PHASE 5 — điểm chạy thật của giao diện.
 *
 * "Đổi một dòng" đúng nghĩa: pipeline vẫn là `MstLookupPipeline` của Phase 1, solver vẫn do
 * `makeSolver()` của Phase 3 dựng, batch vẫn là `BatchRunner` của Phase 4 — chỉ **tiêm
 * `WebReviewer`** thay cho `BrowserReviewer`. Không một dòng nào của Phase 1/3/4 bị sửa.
 *
 *   npm start                    # http://127.0.0.1:8790
 *   REVIEW=mismatch npm start    # chỉ hỏi khi OCR đọc lệch độ dài (hợp cho lô lớn)
 *   REVIEW=off npm start         # chạy tự động, giao diện chỉ để xem
 */
async function main(): Promise<void> {
  const hub = new ReviewHub();
  const solver = makeSolver(new WebReviewer(hub));
  const proxyLabel = describeProxy(resolveProxyPlan()); // I5 — luôn báo cáo, kể cả khi tắt

  const pipeline = new MstLookupPipeline(
    solver,
    Number(process.env.MAX_TRIES ?? '20'),
    Number(process.env.DELAY_MS ?? '500'),
  );

  // CSDL là TUỲ CHỌN: hỏng/thiếu thì màn hình "tra 1 mã" vẫn chạy, chỉ tắt phần hàng loạt.
  // Thà mất một màn hình còn hơn không mở nổi giao diện.
  let store: Store | null = null;
  let batch: BatchController | null = null;
  try {
    store = await openStore();
    batch = new BatchController({
      store,
      pipeline, // ⬅ CÙNG pipeline với màn hình tra 1 mã ⇒ captcha cũng hiện lên đúng chỗ đó
      emit: (e) => server.broadcast(e),
      reviewActive: solver.name.startsWith('review:'),
    });
  } catch (e) {
    console.error(`⚠️  Không mở được CSDL — tắt phần chạy hàng loạt: ${e instanceof Error ? e.message : e}`);
  }

  const server = await startServer({ hub, pipeline, solverName: solver.name, proxyLabel, batch });

  console.log(`Solver = ${solver.name}`);
  console.log(proxyLabel);
  console.log(`Hạn duyệt mỗi captcha: ${process.env.REVIEW_TTL_SEC ?? '90'}s (REVIEW_TTL_SEC)`);
  if (store) {
    console.log(`Batch: RPM_LIMIT=${process.env.RPM_LIMIT ?? '20'}/phút (trần của CẢ hệ thống)`);
  }
  console.log(`\n👉 MỞ TRÌNH DUYỆT: ${server.url}\n   (Ctrl+C ở đây để tắt)`);
  if (process.env.NO_OPEN !== '1') openInOs(server.url); // NO_OPEN=1: chạy nền/kiểm thử

  // Tắt tử tế: dừng batch, chờ xong mã đang chạy, đóng CSDL. Cắt ngang giữa chừng sẽ để lại
  // target treo `in_progress` cho tới khi hết lease — chạy lại phải chờ vô cớ.
  let closing = false;
  process.on('SIGINT', () => {
    if (closing) process.exit(1); // Ctrl+C lần hai = thoát ngay
    closing = true;
    console.log('\n⏹  Đang dừng — chờ xong mã hiện tại…');
    void (async () => {
      batch?.stop();
      await batch?.waitIdle();
      await server.close();
      await store?.close();
      process.exit(0);
    })();
  });
}

main().catch((e) => {
  console.error('LỖI:', e instanceof Error ? e.message : e);
  process.exit(1);
});
