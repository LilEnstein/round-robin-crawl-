import './env-init'; // ⬅ PHẢI ĐỨNG ĐẦU: nạp .env trước khi phase1/pipeline đọc PROXY_URL
import { writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { MstLookupPipeline, type MstQuery } from '../phase1/pipeline';
import { makeSolver } from './config';
import { describeProxy, resolveProxyPlan } from './proxy';

/**
 * GIAI ĐOẠN 1 — điểm chạy thật.
 *
 * Tái dùng NGUYÊN `MstLookupPipeline` của Phase 1 (ghim node + POST-retry + throttle +
 * classify), chỉ TIÊM solver AI vào constructor. Đây chính là "đổi 1 dòng" — không cần
 * Playwright vì "tự điền" = gửi HTTP POST đúng các trường form (xem PHASE3_PLAN.md §5.1).
 *
 * BIẾN MÔI TRƯỜNG (một chỗ duy nhất — dùng chung mọi phase):
 *   SOLVER      ddddocr (mặc định) | claude | hybrid
 *   REVIEW      =1 → chốt người đối chiếu khi độ dài đọc được != CAPTCHA_LEN
 *   CAPTCHA_LEN độ dài mã kỳ vọng (mặc định 5)
 *   PROXY_URL   proxy, nhiều cái ngăn bằng dấu phẩy — bất biến I5 (xem ./proxy.ts)
 *   MAX_TRIES   số POST tối đa/lượt (mặc định 20) — giảm để nhẹ tay với server
 *   DELAY_MS    giãn cách giữa các POST (mặc định 500) — tăng để tránh 429
 *
 *   SOLVER=ddddocr npx tsx run.ts 0101248141
 *   MAX_TRIES=8 DELAY_MS=1500 npx tsx run.ts 0101248141
 */
/** Nơi lưu HTML kết quả để người dùng mở bằng trình duyệt. */
const RESULT_FILE = 'result.html';

export async function main(mst: string, maxCaptchaRetries = 3): Promise<void> {
  const solver = makeSolver();
  console.log(`Solver = ${solver.name}`);

  // I5 — LUÔN báo cáo trạng thái proxy, kể cả khi tắt, để mọi log nghiệm thu đều nói rõ
  // lượt đó đi thẳng hay qua proxy. Việc ÁP DỤNG proxy do phase1/pipeline.ts làm
  // (HttpsProxyAgent, sticky 1 proxy cho cả lượt) — cùng đọc chung env PROXY_URL.
  const proxyPlan = resolveProxyPlan();
  console.log(describeProxy(proxyPlan));

  // Núm vặn để chạy NHẸ TAY với server (mặc định = cấu hình đã chứng minh ở Phase 1).
  // Bị 429 nhiều → giảm MAX_TRIES, tăng DELAY_MS. Vd: MAX_TRIES=8 DELAY_MS=1500
  const maxTries = Number(process.env.MAX_TRIES ?? '20');
  const delayMs = Number(process.env.DELAY_MS ?? '500');
  console.log(`Cấu hình POST-retry: maxTries=${maxTries}, delayMs=${delayMs}`);

  const pipeline = new MstLookupPipeline(solver, maxTries, delayMs);
  const q: MstQuery = { mst };

  // Retry budget (C.2): mỗi lookup() tạo PHIÊN MỚI + captcha MỚI ⇒ không bao giờ retry
  // cùng một ảnh (diệt R1). CAPTCHA_WRONG = AI đọc nhầm → bỏ phiên, thử phiên khác.
  for (let attempt = 1; attempt <= maxCaptchaRetries; attempt++) {
    const r = await pipeline.lookup(q);
    console.log(`[lần ${attempt}] KIND=${r.kind} | node=${r.node} | POST tries=${r.tries}`);

    // LƯU HTML trả về để người dùng MỞ RA XEM dữ liệu thật (SUCCESS) hoặc soi khi lỗi.
    if (r.html) {
      writeFileSync(RESULT_FILE, r.html);
      console.log(`   → đã lưu ${RESULT_FILE} (mở bằng trình duyệt để xem)`);
    }

    if (r.kind === 'RATE_LIMITED') {
      console.log('⏸  F5 WAF chặn (Too Many Requests). Chờ vài phút rồi chạy thưa hơn.');
      return;
    }
    // Phân biệt "trang lạ" với "hết lượt thử mà chưa trúng node X" — hai thứ RẤT khác nhau.
    // Ghim node là cơ chế XÁC SUẤT: mỗi POST chỉ ~1/N cơ hội trúng node giữ mã.
    if (r.kind === 'UNKNOWN' && r.tries >= maxTries && !r.html) {
      const pct = (Math.pow(1 - 1 / 4, maxTries) * 100).toFixed(1);
      console.log(
        `   ⚠️  Không phải mã sai — mà là ${maxTries} lần POST đều KHÔNG trúng node giữ mã ` +
          `(xác suất ~${pct}% với ~4 node). Tăng MAX_TRIES (vd 15–20) để giảm ca này.`,
      );
      return;
    }
    if (r.kind !== 'CAPTCHA_WRONG') return; // SUCCESS / NOT_FOUND / UNKNOWN → dừng
    console.log('   AI đọc nhầm → hủy phiên, làm captcha MỚI (retry budget).');
  }
  console.log(`Hết retry budget (${maxCaptchaRetries}) mà vẫn CAPTCHA_WRONG.`);
}

// Guard "chạy trực tiếp" an toàn trên Windows lẫn *nix.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv[2] ?? '0101248141').catch((e) => {
    console.error('LỖI:', e instanceof Error ? e.message : e);
    process.exit(1);
  });
}
