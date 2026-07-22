import './env-init'; // ⬅ PHẢI ĐỨNG ĐẦU: nạp .env trước khi phase1/pipeline đọc PROXY_URL
import { pathToFileURL } from 'node:url';
import { MstLookupPipeline } from '../phase1/pipeline';
import { makeSolver } from './config';
import { describeProxy, resolveProxyPlan } from './proxy';

/**
 * CÔNG CỤ KIỂM TRA: "mã captcha vừa nhập có ĐÚNG không?"
 *
 * Khác `run.ts` ở MỤC ĐÍCH, không phải ở cơ chế: `run.ts` để **tra cứu MST**, còn file này để
 * **nghiệm thu khâu đọc captcha**. Kết luận in ra tập trung vào một câu hỏi duy nhất:
 * mã đã gửi có được server chấp nhận hay không.
 *
 * VÌ SAO ĐỌC ĐƯỢC KẾT QUẢ? Bản thân trang thuế là "trọng tài" duy nhất đáng tin — không có
 * cách nào biết mã đúng nếu chưa gửi. Cách suy luận (dựa trên chữ ký HTML đã kiểm chứng):
 *
 *   SUCCESS   → mã ĐÚNG (qua được cửa captcha, có bảng dữ liệu)
 *   NOT_FOUND → mã ĐÚNG (qua được cửa captcha; chỉ là MST không tồn tại)
 *   CAPTCHA_WRONG → mã SAI (đã trúng đúng node giữ mã mà vẫn bị từ chối)
 *   RATE_LIMITED / UNKNOWN → KHÔNG KẾT LUẬN ĐƯỢC (bị chặn trước khi kịp chấm)
 *
 * Điểm mấu chốt: **NOT_FOUND vẫn là mã ĐÚNG.** Vì vậy nên kiểm bằng một MST **không tồn tại**
 * (mặc định `9999999999`) — vừa xác nhận được khâu captcha, vừa không kéo về dữ liệu thừa.
 *
 *   npx tsx check-captcha.ts              # dùng MST giả 9999999999
 *   npx tsx check-captcha.ts 0101248141   # hoặc chỉ định MST khác
 */
export async function checkCaptcha(mst = '9999999999'): Promise<boolean | null> {
  const solver = makeSolver();
  console.log('╭─ KIỂM TRA KHÂU NHẬP CAPTCHA ─────────────────────────────');
  console.log(`│ Solver      : ${solver.name}`);
  console.log(`│ ${describeProxy(resolveProxyPlan())}`);
  console.log(`│ MST dùng thử: ${mst}`);
  console.log('╰──────────────────────────────────────────────────────────');

  const maxTries = Number(process.env.MAX_TRIES ?? '20');
  const delayMs = Number(process.env.DELAY_MS ?? '500');
  const r = await new MstLookupPipeline(solver, maxTries, delayMs).lookup({ mst });

  console.log(`\nKIND=${r.kind} | node=${r.node} | POST tries=${r.tries}`);
  console.log('─'.repeat(58));

  switch (r.kind) {
    case 'SUCCESS':
    case 'NOT_FOUND':
      console.log('✅ MÃ CAPTCHA ĐÚNG — server đã chấp nhận.');
      if (r.kind === 'NOT_FOUND') console.log('   (MST không tồn tại — điều đó KHÔNG ảnh hưởng kết luận trên.)');
      return true;

    case 'CAPTCHA_WRONG':
      console.log('❌ MÃ CAPTCHA SAI — đã gửi đúng node giữ mã nhưng bị từ chối.');
      console.log('   Nguyên nhân: AI/người đọc nhầm ký tự. Chạy lại để lấy captcha mới.');
      return false;

    case 'RATE_LIMITED':
      console.log('⏸  KHÔNG KẾT LUẬN ĐƯỢC — bị F5 WAF chặn (429) trước khi server kịp chấm mã.');
      console.log('   Chờ vài phút, hoặc chạy qua proxy, hoặc MAX_TRIES=8 DELAY_MS=1500.');
      return null;

    default:
      console.log('❓ KHÔNG KẾT LUẬN ĐƯỢC — nhận trang lạ chưa nhận diện được.');
      return null;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  checkCaptcha(process.argv[2]).catch((e) => {
    console.error('LỖI:', e instanceof Error ? e.message : e);
    process.exit(1);
  });
}
