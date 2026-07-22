import './env-init'; // ⬅ PHẢI ĐỨNG ĐẦU
import { MstLookupPipeline } from '../phase1/pipeline';
import { CliReviewer, DdddocrSolver, ReviewSolver, type CaptchaSolver, type Reviewer } from '../phase3/solvers';

/**
 * ĐO tuổi thọ của một phiên captcha — **đo, đừng đoán** (PHASE5_PLAN.md · M1).
 *
 * Vì sao phải đo? `REVIEW_TTL_SEC` quyết định lúc nào giao diện tự bỏ qua. Đặt quá ngắn ⇒ cướp
 * mất thời gian của người đang gõ; quá dài ⇒ người duyệt xong thì phiên đã chết, POST chắc chắn
 * `CAPTCHA_WRONG` mà không ai hiểu tại sao. `PHASE4_PLAN.md §4.6` mới chỉ nói định tính
 * "không sống nổi vài phút" — file này biến câu đó thành con số.
 *
 * CÁCH ĐO: người đọc ảnh và gõ mã **ngay lập tức** (nên mã là ĐÚNG), rồi script **cố tình chờ**
 * N giây mới POST. Nếu N nhỏ mà SUCCESS còn N lớn mà CAPTCHA_WRONG ⇒ phiên đã hết hạn giữa chừng.
 *
 * ⚠️ ĐỌC KỸ TRƯỚC KHI KẾT LUẬN: `CAPTCHA_WRONG` cũng có thể do đọc nhầm ký tự. Chạy mỗi mốc
 * **ít nhất 3 lần**; chỉ coi là hết hạn khi mốc đó sai LẶP LẠI trong khi mốc nhỏ hơn luôn đúng.
 *
 *   npx tsx measure-ttl.ts 0101248141              # mốc mặc định: 0,15,30,60,120 giây
 *   TTL_STEPS=45,60,75 npx tsx measure-ttl.ts      # thu hẹp quanh ngưỡng nghi ngờ
 */
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/** Bọc `CliReviewer`: người trả lời ngay, ta ngâm câu trả lời N giây rồi mới đưa cho pipeline. */
class DelayedReviewer implements Reviewer {
  constructor(
    private readonly inner: Reviewer,
    private readonly delayMs: number,
  ) {}

  async review(image: Buffer, guess: string, expectedLen: number): Promise<string> {
    const value = await this.inner.review(image, guess, expectedLen);
    if (this.delayMs > 0) {
      console.log(`   ⏳ giữ mã "${value}" trong ${this.delayMs / 1000}s rồi mới POST…`);
      await sleep(this.delayMs);
    }
    return value;
  }
}

/** OCR chỉ để gợi ý; dịch vụ chưa bật cũng không được làm hỏng phép đo. */
const suggestOnly = (inner: CaptchaSolver): CaptchaSolver => ({
  name: inner.name,
  solve: async (image) => {
    try {
      return await inner.solve(image);
    } catch {
      return '';
    }
  },
});

async function main(): Promise<void> {
  const mst = process.argv[2] ?? '0101248141';
  const steps = (process.env.TTL_STEPS ?? '0,15,30,60,120')
    .split(',')
    .map((s) => Number(s.trim()))
    .filter((n) => Number.isFinite(n) && n >= 0);

  const expectedLen = Number(process.env.CAPTCHA_LEN ?? '5');
  const rows: Array<{ delay: number; kind: string; tries: number }> = [];

  console.log(`Đo tuổi thọ phiên captcha · MST=${mst} · các mốc: ${steps.join(', ')}s`);
  console.log('Gõ mã NGAY khi thấy ảnh — độ trễ do script tạo ra, không phải do bạn.\n');

  for (const sec of steps) {
    const solver = new ReviewSolver(
      suggestOnly(new DdddocrSolver()),
      new DelayedReviewer(new CliReviewer(), sec * 1000),
      { mode: 'always', expectedLen },
    );
    // maxTries=20/delayMs=500 như mặc định: giữ nguyên điều kiện thật của Phase 1.
    const r = await new MstLookupPipeline(solver).lookup({ mst });
    rows.push({ delay: sec, kind: r.kind, tries: r.tries });
    console.log(`   → chờ ${sec}s: KIND=${r.kind} | node=${r.node} | POST tries=${r.tries}\n`);
    await sleep(3000); // nhẹ tay với server giữa hai lượt (ARCHITECTURE.md §0)
  }

  console.log('\n| chờ (giây) | KIND | POST tries |');
  console.log('|---|---|---|');
  for (const r of rows) console.log(`| ${r.delay} | ${r.kind} | ${r.tries} |`);
  console.log('\nChép bảng này vào PHASE5_PLAN.md §M1 rồi chốt REVIEW_TTL_SEC dưới ngưỡng hỏng.');
}

main().catch((e) => {
  console.error('LỖI:', e instanceof Error ? e.message : e);
  process.exit(1);
});
