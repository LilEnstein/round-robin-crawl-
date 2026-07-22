import got, { type Got } from 'got';
import { writeFileSync } from 'node:fs';
import { createInterface } from 'node:readline/promises';
import { stdin as input, stdout as output } from 'node:process';
import { pathToFileURL } from 'node:url';
import { HttpsProxyAgent } from 'https-proxy-agent';
import { trustedCAs } from './tls';

const PAGE = 'https://tracuunnt.gdt.gov.vn/tcnnt/mstdn.jsp';
const CAPTCHA = 'https://tracuunnt.gdt.gov.vn/tcnnt/captcha.png?uid=';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36';

/** Strategy — Phase 2/3 chỉ thêm class mới, KHÔNG sửa pipeline. Chỉ nhận buffer, KHÔNG tải lại captcha. */
export interface CaptchaSolver { readonly name: string; solve(image: Buffer): Promise<string>; }

export class HumanInLoopSolver implements CaptchaSolver {
    readonly name = 'human';
    async solve(image: Buffer): Promise<string> {
        writeFileSync('captcha-current.png', image);
        // tự mở ảnh trên Windows
        const { spawn } = await import('node:child_process');
        spawn('cmd', ['/c', 'start', '', 'captcha-current.png'], { stdio: 'ignore' }).unref();
        const rl = createInterface({ input, output });
        const ans = await rl.question('Nhập mã trong captcha-current.png: ');
        rl.close();
        return ans.trim();
    }
}

export type ResultKind = 'SUCCESS' | 'CAPTCHA_WRONG' | 'NOT_FOUND' | 'RATE_LIMITED' | 'UNKNOWN';
export interface MstQuery { mst: string; fullname?: string; address?: string; cmt?: string; }

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Danh sách proxy (tuỳ chọn) đọc từ env PROXY_URL, ngăn cách bằng dấu phẩy.
 * Ví dụ: PROXY_URL="http://user:pass@host:8080,http://host2:8080"
 * Để trống => đi thẳng từ máy bạn (như cũ). DÙNG proxy BẠN ĐƯỢC PHÉP dùng.
 */
const PROXIES = (process.env.PROXY_URL ?? '').split(',').map((s) => s.trim()).filter(Boolean);
let proxyCursor = 0;
const nextProxy = (): string | undefined =>
    PROXIES.length ? PROXIES[proxyCursor++ % PROXIES.length] : undefined;

// Bù intermediate CA server gửi thiếu (xem ./tls.ts). Tính MỘT LẦN ở cấp module — đọc đĩa,
// không phải mỗi request. `undefined` ⇒ giữ nguyên verify mặc định của Node.
const CA = trustedCAs();

/**
 * Tạo got client; nếu có proxyUrl thì mọi request của client này đi qua proxy đó.
 *
 * Không proxy ⇒ KHÔNG set `agent` → got rơi thẳng xuống `https.globalAgent` của Node, mà từ
 * Node 19+ agent này đã mặc định `keepAlive: true` — 1 kết nối TCP được tái dùng xuyên suốt
 * GET captcha → POST. Có proxy ⇒ `HttpsProxyAgent` KHÔNG tự kế thừa mặc định đó (Agent gốc của
 * nó là `keepAlive: false`) nên phải set tường minh, nếu không sẽ mất tái sử dụng connection dù
 * nhánh trực tiếp vẫn có — xem ARCHITECTURE.md §2.3.
 */
export const makeClient = (proxyUrl?: string): Got =>
    got.extend({
        headers: { 'user-agent': UA, referer: PAGE },
        throwHttpErrors: false,
        retry: { limit: 0 },
        // `certificateAuthority` đi vào ca của request ⇒ dùng cho CẢ lượt trực tiếp LẪN lượt
        // qua HttpsProxyAgent (agent spread ...opts vào tls.connect tới đích). Verify VẪN bật.
        ...(CA ? { https: { certificateAuthority: CA } } : {}),
        // KHÔNG cookieJar: tự quản cookie để GHIM JSESSIONID node captcha
        ...(proxyUrl ? { agent: { https: new HttpsProxyAgent(proxyUrl, { keepAlive: true }) } } : {}),
    });

const readCookie = (sc: string[] | undefined, name: string): string | null => {
    for (const c of sc ?? []) { const m = c.match(new RegExp(`^${name}=([^;]+)`)); if (m) return m[1]; }
    return null;
};
const nodeOf = (js: string | null) => (js ? js.split(':')[1] ?? null : null);

export class MstLookupPipeline {
    constructor(
        private readonly solver: CaptchaSolver,
        private readonly maxTries = 20,
        private readonly delayMs = 500,
    ) {}

    async lookup(
        q: MstQuery,
    ): Promise<{ kind: ResultKind; tries: number; node: string | null; html: string; proxyUsed: boolean }> {
        // Sticky 1 proxy cho CẢ lượt (giống proxy-per-session của Crawlee) để cookie/pin nhất quán.
        const proxy = nextProxy();
        const proxyUsed = Boolean(proxy);
        const http = makeClient(proxy);
        if (proxy) console.log(`   (đi qua proxy: ${proxy.replace(/\/\/[^@]*@/, '//***@')})`);

        let ts = readCookie((await http.get(PAGE)).headers['set-cookie'], 'TS0151a243');

        // Tầng 3: GET captcha 1 LẦN, GHIM JSESSIONID node X
        const cap = await http.get(CAPTCHA, {
            headers: { cookie: ts ? `TS0151a243=${ts}` : '' }, responseType: 'buffer',
        });
        const jsX = readCookie(cap.headers['set-cookie'], 'JSESSIONID');
        ts = readCookie(cap.headers['set-cookie'], 'TS0151a243') ?? ts;
        if (!jsX) throw new Error('Không ghim được JSESSIONID captcha');
        const node = nodeOf(jsX);

        // Tầng giải captcha (1 lần)
        const captcha = await this.solver.solve(cap.body as Buffer);

        // Tầng 4: POST lặp với JSESSIONID CỐ ĐỊNH tới khi TRÚNG node X.
        // THROTTLE: có delay giữa các lần để không làm sập/không bị F5 WAF chặn (429).
        const cookie = `JSESSIONID=${jsX}${ts ? `; TS0151a243=${ts}` : ''}`;
        for (let i = 1; i <= this.maxTries; i++) {
            if (i > 1) await sleep(this.delayMs + Math.floor(Math.random() * this.delayMs));
            const res = await http.post(PAGE, {
                headers: { cookie, 'content-type': 'application/x-www-form-urlencoded' },
                form: {
                    mst: q.mst, fullname: q.fullname ?? '', address: q.address ?? '',
                    cmt: q.cmt ?? '', captcha, cm: 'cm',
                },
            });
            // Bị WAF chặn → DỪNG ngay, không hammer thêm.
            if (res.statusCode === 429 || /Too Many Requests/i.test(res.body)) {
                return { kind: 'RATE_LIMITED', tries: i, node, html: res.body, proxyUsed };
            }
            if (readCookie(res.headers['set-cookie'], 'JSESSIONID')) continue; // trượt node → thử lại
            return { kind: this.classify(res.body), tries: i, node, html: res.body, proxyUsed };
        }
        return { kind: 'UNKNOWN', tries: this.maxTries, node, html: '', proxyUsed };
    }

    /**
     * THỨ TỰ QUAN TRỌNG: NOT_FOUND cũng có ta_border rỗng → phải kiểm trước SUCCESS.
     * Trang mã hoá thông báo bằng HTML entity (vd `nh&#7853;p &#273;&#250;ng`), nên GIẢI MÃ
     * entity trước khi so khớp text tiếng Việt.
     */
    private classify(html: string): ResultKind {
        const t = html.replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)));
        if (/nh[aậ]p\s+[đd][uú]ng\s+m[aã]\s+x[aá]c\s+nh[aậ]n/i.test(t)) return 'CAPTCHA_WRONG';
        if (/Kh[oô]ng\s+t[iì]m\s+th[aấ]y\s+ng[uư][oờ]i\s+n[oộ]p\s+thu[eế]/i.test(t)) return 'NOT_FOUND';
        if (/class="ta_border"/i.test(html)) return 'SUCCESS';
        return 'UNKNOWN';
    }
}

// chạy trực tiếp? (so sánh an toàn trên Windows lẫn *nix)
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    const mst = process.argv[2] ?? '0101248141';
    new MstLookupPipeline(new HumanInLoopSolver())
        .lookup({ mst })
        .then((r) => {
            console.log(`KIND=${r.kind} | node=${r.node} | POST tries=${r.tries}`);
            writeFileSync('result.html', r.html);
            if (r.kind === 'RATE_LIMITED')
                console.log('⏸  Bị F5 WAF chặn (Too Many Requests). CHỜ vài phút rồi thử lại, và chạy thưa ra.');
        })
        .catch((e) => { console.error('LỖI:', e.message); process.exit(1); });
}
