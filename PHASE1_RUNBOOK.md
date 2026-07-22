# PHASE 1 — Runbook siêu chi tiết: NHẬP ĐÚNG MÃ XÁC THỰC

> Mục tiêu duy nhất của Phase 1: **POST form thành công với captcha do người nhập** — loại bỏ hoàn toàn lỗi "nhập đúng vẫn sai".
> Làm trực tiếp trên `https://tracuunnt.gdt.gov.vn/tcnnt/mstdn.jsp`. Không mock, không fake.
> Xem cơ chế & sơ đồ ở [ARCHITECTURE.md](./ARCHITECTURE.md); tổng quan phase ở [PLAN.md](./PLAN.md).

---

## 0. Định nghĩa "thành công" của Phase 1

Phase 1 coi là XONG khi đủ cả 3:
1. **Giải thích được** bằng log/bằng chứng thật vì sao lỗi cũ xảy ra (R1/R2/R3).
2. **Chạy 30 lượt người nhập thật → ≥ 99% POST đúng** (sai còn lại chỉ do người đọc nhầm ký tự, không phải do hệ thống).
3. Tái hiện được lỗi cũ **chỉ khi** cố tình vi phạm bất biến (tải captcha 2 lần / đổi node / mất cookie).

---

## 1. Hằng số đã XÁC MINH trên trang thật (dùng trực tiếp, khỏi đoán)

| Hạng mục | Giá trị thật |
|---|---|
| URL trang | `https://tracuunnt.gdt.gov.vn/tcnnt/mstdn.jsp` |
| URL captcha | `https://tracuunnt.gdt.gov.vn/tcnnt/captcha.png?uid=` (`uid` để rỗng) |
| POST tới | chính `mstdn.jsp`, `method=post`, `Content-Type: application/x-www-form-urlencoded` |
| Field form | `mst` (bắt buộc), `fullname`, `address`, `cmt`, `captcha` (bắt buộc), `cm=cm` (hidden) |
| Cookie phải giữ | `JSESSIONID` (chứa node id, vd `...:19ciqll0q`), `TS0151a243` (F5 WAF), `SCOUTER` |
| **Referer bắt buộc** | GET captcha phải kèm `Referer: .../mstdn.jsp` — thiếu Referer ảnh chỉ ~245B (rỗng/nhiễu); có Referer + cùng session ra ảnh thật ~1.1KB |
| **Chữ ký SAI captcha** (CAPTCHA_WRONG) | HTML **vẫn là trang form** (~8KB) + có `<p style='color:red;'>Vui lòng nhập đúng mã xác nhận!</p>` (entity: `Vui l&#242;ng nh&#7853;p &#273;&#250;ng m&#227; x&#225;c nh&#7853;n!`) |
| **Chữ ký THÀNH CÔNG** (SUCCESS) — ĐÃ XÁC MINH | HTML ~26KB có bảng `<table class="ta_border">` với cột STT / MST / Tên người nộp thuế / Địa chỉ / Cơ quan thuế quản lý / Trạng thái MST |
| **Chữ ký KHÔNG THẤY** (NOT_FOUND) — ĐÃ XÁC MINH | HTML ~9KB có câu `Không tìm thấy người nộp thuế nào phù hợp.` ⚠️ **cũng chứa `<table class="ta_border">` rỗng** → phải kiểm NOT_FOUND **trước** SUCCESS |
| **Routing (R2)** | ~4 node (`ppd`/`rd2`/`l0q`/`o0c`), F5 route **ngẫu nhiên, không dính, không replicate**. Nhận biết trúng node: response POST **không** có `Set-Cookie: JSESSIONID` |

**Bất biến sống còn** (vi phạm ⇒ "nhập đúng vẫn sai"):
- **I1**: GET captcha và POST phải cùng thuộc về **node X đã phục vụ ảnh** — ghim `JSESSIONID` của X.
- **I2**: GET `captcha.png` **đúng 1 lần**; solver không được tải lại ảnh.
- **I3 (cốt lõi)**: vì F5 **không dính**, phải **POST lặp với JSESSIONID cố định = X tới khi trúng lại X** (response không cấp JSESSIONID mới). KHÔNG để cookie jar tự ghi đè JSESSIONID giữa các lần POST.
- **I4**: mọi request gửi kèm `Referer: mstdn.jsp` + cùng `User-Agent`; giữ cookie `TS` để không bị WAF chặn.

---

## 2. Chuẩn bị môi trường

> ⚠️ **Windows/PowerShell — bẫy `curl`:** trong PowerShell, `curl` là **alias của `Invoke-WebRequest`**, KHÔNG phải curl thật (`curl --version` sẽ báo lỗi "remote name could not be resolved"). Các script `.sh` bên dưới dùng cú pháp bash (`read -rp`, `md5sum`, heredoc) nên **phải chạy bằng Git Bash**, không chạy trong PowerShell.
>
> - **Cách khuyến nghị:** mở **Git Bash** rồi `bash A_happy_path.sh`. Ở đây `curl` (8.12.x), `grep`, `md5sum`, `read` đều chạy đúng.
> - **Nếu buộc phải ở PowerShell:** gọi curl thật bằng `curl.exe` (Windows 10+ có sẵn `curl.exe` 8.21.x). Nhưng phần logic script (biến, `read`, `grep`) vẫn cần viết lại kiểu PowerShell — nên vẫn nên dùng Git Bash cho các script này.
> - **`pipeline.ts` (Bước E) chạy ở CẢ HAI shell** vì là Node thuần (`npx tsx pipeline.ts`). Đã xác nhận Node v22 có mặt.

```bash
# Cần: Node.js ≥ 20 (đã có v22) và curl thật (Git Bash: curl; PowerShell: curl.exe).
node -v            # ≥ 20
curl --version     # trong Git Bash; PowerShell dùng: curl.exe --version

# Thư mục làm việc (chạy trong Git Bash)
mkdir -p mst-lookup-pipeline/phase1 && cd mst-lookup-pipeline/phase1

# (cho code TS) cài 2 lib idiomatic như Crawlee dùng
npm init -y
npm i got tough-cookie
npm i -D typescript tsx @types/node
```

---

## 3. BƯỚC A — Kiểm chứng luồng ĐÚNG bằng curl (bắt buộc làm trước khi code)

Đây là "happy path" thủ công: chứng minh rằng nếu tôn trọng I1–I4 thì người nhập đúng sẽ POST thành công. Lưu script `A_happy_path.sh`:

```bash
#!/usr/bin/env bash
set -euo pipefail
UA="Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36"
PAGE="https://tracuunnt.gdt.gov.vn/tcnnt/mstdn.jsp"
CAP="https://tracuunnt.gdt.gov.vn/tcnnt/captcha.png?uid="
JAR="jar.txt"; rm -f "$JAR" captcha.png resp.html

# (I1) một cookie jar cho cả phiên
echo "[T1+T2] GET trang, nhận cookie..."
curl -s -c "$JAR" -A "$UA" "$PAGE" -o /dev/null
NODE1=$(grep JSESSIONID "$JAR" | awk '{print $7}' | cut -d: -f2)
echo "        nodeId = $NODE1"

# (I2)(I4) GET captcha ĐÚNG 1 LẦN, có Referer
echo "[T3] GET captcha (1 lần, có Referer)..."
curl -s -b "$JAR" -c "$JAR" -A "$UA" -e "$PAGE" "$CAP" -o captcha.png
echo "        đã lưu captcha.png ($(wc -c < captcha.png) bytes) — MỞ FILE NÀY VÀ ĐỌC MÃ"

# con người đọc ảnh và gõ vào
read -rp "[Giải captcha] Nhập mã bạn nhìn thấy: " CAPTCHA

# (I3) kiểm tra node chưa đổi
NODE2=$(grep JSESSIONID "$JAR" | awk '{print $7}' | cut -d: -f2)
[ "$NODE1" = "$NODE2" ] || { echo "❌ node đổi ($NODE1→$NODE2) = R2"; exit 1; }

# (T4) POST cùng jar
echo "[T4] POST form..."
curl -s -b "$JAR" -c "$JAR" -A "$UA" -e "$PAGE" \
  --data-urlencode "mst=0101248141" \
  --data-urlencode "fullname=" --data-urlencode "address=" --data-urlencode "cmt=" \
  --data-urlencode "captcha=$CAPTCHA" --data-urlencode "cm=cm" \
  "$PAGE" -o resp.html

# (T5) phân loại
echo "[T5] Kết quả:"
if grep -qiE "nh&#7853;p &#273;&#250;ng m|nhập đúng mã xác nhận" resp.html; then
  echo "   ❌ CAPTCHA_WRONG — xem lại bất biến hoặc đọc nhầm ký tự"
elif grep -qiE "Kh[oô]ng t[iì]m th|kh&#244;ng t" resp.html; then
  echo "   ⚠️  NOT_FOUND — captcha ĐÚNG (đã qua kiểm tra) nhưng MST không tồn tại"
else
  echo "   ✅ SUCCESS (nghi ngờ) — kiểm tra resp.html có bảng thông tin NNT"
fi
```

Chạy: `bash A_happy_path.sh` → mở `captcha.png` → gõ mã → xem kết quả.
> Nếu người đọc đúng mà vẫn `CAPTCHA_WRONG` ở đây thì script đã vi phạm bất biến — sang Bước B/C để tìm ra vi phạm nào.

---

## 4. BƯỚC B — Chứng minh R1 (captcha đổi mỗi lần tải)

Lưu `B_prove_R1.sh` — cố tình tải captcha 2 lần, người đọc ảnh #1, POST → phải THẤT BẠI:

```bash
#!/usr/bin/env bash
set -euo pipefail
UA="Mozilla/5.0"; PAGE="https://tracuunnt.gdt.gov.vn/tcnnt/mstdn.jsp"
CAP="https://tracuunnt.gdt.gov.vn/tcnnt/captcha.png?uid="; JAR="jarB.txt"; rm -f "$JAR"
curl -s -c "$JAR" -A "$UA" "$PAGE" -o /dev/null
curl -s -b "$JAR" -c "$JAR" -A "$UA" -e "$PAGE" "$CAP" -o cap_seen.png     # ảnh người NHÌN
read -rp "Mở cap_seen.png, nhập mã: " CAPTCHA
curl -s -b "$JAR" -c "$JAR" -A "$UA" -e "$PAGE" "$CAP" -o cap_after.png    # tải LẦN 2 → ghi đè session
echo "MD5 khác nhau? $(md5sum cap_seen.png cap_after.png 2>/dev/null | awk '{print $1}' | tr '\n' ' ')"
curl -s -b "$JAR" -A "$UA" -e "$PAGE" --data-urlencode "mst=0101248141" \
  --data-urlencode "captcha=$CAPTCHA" --data-urlencode "cm=cm" "$PAGE" -o respB.html
grep -qiE "nh&#7853;p &#273;&#250;ng|nhập đúng mã" respB.html \
  && echo "✅ ĐÃ CHỨNG MINH R1: tải lại captcha ⇒ mã người xem hết hiệu lực ⇒ SAI" \
  || echo "?? không tái hiện, xem respB.html"
```

**Kết luận rút ra:** solver (kể cả OCR/dịch vụ ở Phase 2/3) **không được** tự GET lại `captcha.png` — luôn dùng lại buffer đã lấy ở Tầng 3.

---

## 5. BƯỚC C — Chứng minh R2/R3 (node affinity / mất cookie)

Lưu `C_prove_R2R3.sh` — lấy captcha bằng jar A, POST nhưng **bỏ cookie** (hoặc dùng jar rỗng) → phải THẤT BẠI:

```bash
#!/usr/bin/env bash
set -euo pipefail
UA="Mozilla/5.0"; PAGE="https://tracuunnt.gdt.gov.vn/tcnnt/mstdn.jsp"
CAP="https://tracuunnt.gdt.gov.vn/tcnnt/captcha.png?uid="; JAR="jarC.txt"; rm -f "$JAR"
curl -s -c "$JAR" -A "$UA" "$PAGE" -o /dev/null
curl -s -b "$JAR" -c "$JAR" -A "$UA" -e "$PAGE" "$CAP" -o capC.png
read -rp "Mở capC.png, nhập mã: " CAPTCHA
# POST KHÔNG kèm cookie jar (mô phỏng mất JSESSIONID/TS ⇒ node/phiên khác)
curl -s -A "$UA" -e "$PAGE" --data-urlencode "mst=0101248141" \
  --data-urlencode "captcha=$CAPTCHA" --data-urlencode "cm=cm" "$PAGE" -o respC.html
grep -qiE "nh&#7853;p &#273;&#250;ng|nhập đúng mã" respC.html \
  && echo "✅ ĐÃ CHỨNG MINH R2/R3: mất cookie/đổi node ⇒ session không có mã ⇒ SAI" \
  || echo "?? xem respC.html"
```

---

## 6. BƯỚC D — Instrumentation trình duyệt (đo thời gian + node, theo yêu cầu)

Trả lời: (a) captcha reset khi nào, (b) lúc người bấm/submit captcha còn khớp không, (c) có cùng node không.
Lưu `D_probe.js`, dán vào **DevTools Console** của trang (hoặc `page.addInitScript()` nếu chạy Playwright):

```js
(() => {
  const t0 = performance.now();
  const log = (evt, x = {}) => console.log(JSON.stringify({ t_ms: Math.round(performance.now()-t0), evt, ...x }));
  const node = () => (document.cookie.match(/JSESSIONID=([^;]+)/)?.[1] || '').split(':')[1] || null;
  const ts   = () => (document.cookie.match(/TS[0-9a-f]+=([^;]+)/) || [])[1] || null;

  let loads = 0;
  new PerformanceObserver(l => l.getEntries().forEach(e => {
    if (e.name.includes('/tcnnt/captcha.png')) {
      loads++; log('CAPTCHA_LOADED', { count: loads, node: node() });
      if (loads > 1) console.warn('⚠️ captcha.png tải >1 lần → R1!');
    }
  })).observe({ entryTypes: ['resource'] });

  addEventListener('DOMContentLoaded', () => {
    log('READY', { node: node(), ts: ts() });
    document.querySelector('#captcha')?.addEventListener('focus', () => log('FOCUS', { node: node(), loads }));
    document.forms['myform']?.addEventListener('submit', () => log('SUBMIT', { node: node(), loads, typed: document.querySelector('#captcha')?.value }));
  });
})();
```

**Ghi lại bằng chứng:** `CAPTCHA_LOADED.count` khi load thường = ? (kỳ vọng 1); `node` ở READY/FOCUS/SUBMIT có giống nhau không; `loads` tại SUBMIT phải = 1.

---

## 7. BƯỚC E — Pipeline tối thiểu (ghim-node + POST retry)

Lưu `pipeline.ts`. **KHÔNG dùng cookie jar tự động** cho vòng POST: ta phải **ghim cứng** `JSESSIONID` của node captcha và tự phát hiện "trúng/trượt node" qua `Set-Cookie`. Chỉ cần `got` (bỏ `tough-cookie`).

```ts
import got from 'got';
import { writeFileSync } from 'node:fs';
import { createInterface } from 'node:readline/promises';
import { stdin as input, stdout as output } from 'node:process';
import { pathToFileURL } from 'node:url';   // để guard "chạy trực tiếp" đúng trên Windows

const PAGE = 'https://tracuunnt.gdt.gov.vn/tcnnt/mstdn.jsp';
const CAPTCHA = 'https://tracuunnt.gdt.gov.vn/tcnnt/captcha.png?uid=';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36';

/** Strategy — Phase 2/3 chỉ thêm class mới, KHÔNG sửa pipeline. Chỉ nhận buffer, KHÔNG tải lại captcha (I2). */
export interface CaptchaSolver { readonly name: string; solve(image: Buffer): Promise<string>; }

export class HumanInLoopSolver implements CaptchaSolver {
  readonly name = 'human';
  async solve(image: Buffer): Promise<string> {
    writeFileSync('captcha-current.png', image);
    const rl = createInterface({ input, output });
    const ans = await rl.question('Mở captcha-current.png, nhập mã: ');
    rl.close();
    return ans.trim();
  }
}

export type ResultKind = 'SUCCESS' | 'CAPTCHA_WRONG' | 'NOT_FOUND' | 'UNKNOWN';
export interface MstQuery { mst: string; fullname?: string; address?: string; cmt?: string; }

const http = got.extend({
  headers: { 'user-agent': UA, referer: PAGE },   // I4
  throwHttpErrors: false,
  retry: { limit: 0 },
  // KHÔNG cookieJar: tự quản cookie để GHIM JSESSIONID (I1/I3)
});

const readCookie = (sc: string[] | undefined, name: string): string | null => {
  for (const c of sc ?? []) { const m = c.match(new RegExp(`^${name}=([^;]+)`)); if (m) return m[1]; }
  return null;
};
const nodeOf = (js: string | null) => (js ? js.split(':')[1] ?? null : null);

export class MstLookupPipeline {
  constructor(private readonly solver: CaptchaSolver, private readonly maxTries = 30) {}

  async lookup(q: MstQuery): Promise<{ kind: ResultKind; tries: number; node: string | null; html: string }> {
    // Lấy TS (F5) — giữ để không bị WAF chặn
    let ts = readCookie((await http.get(PAGE)).headers['set-cookie'], 'TS0151a243');

    // Tầng 3: GET captcha 1 LẦN, GHIM JSESSIONID node X (I2)
    const cap = await http.get(CAPTCHA, {
      headers: { cookie: ts ? `TS0151a243=${ts}` : '' }, responseType: 'buffer',
    });
    const jsX = readCookie(cap.headers['set-cookie'], 'JSESSIONID');
    ts = readCookie(cap.headers['set-cookie'], 'TS0151a243') ?? ts;
    if (!jsX) throw new Error('Không ghim được JSESSIONID captcha');
    const node = nodeOf(jsX);

    // Tầng giải captcha (1 lần)
    const captcha = await this.solver.solve(cap.body as Buffer);

    // Tầng 4: POST lặp với JSESSIONID CỐ ĐỊNH = jsX tới khi TRÚNG node X (I3)
    const cookie = `JSESSIONID=${jsX}${ts ? `; TS0151a243=${ts}` : ''}`;
    for (let i = 1; i <= this.maxTries; i++) {
      const res = await http.post(PAGE, {
        headers: { cookie, 'content-type': 'application/x-www-form-urlencoded' },
        form: { mst: q.mst, fullname: q.fullname ?? '', address: q.address ?? '',
                cmt: q.cmt ?? '', captcha, cm: 'cm' },
      });
      // TRƯỢT node ⇔ node lạ cấp JSESSIONID mới → thử lại (mã ở X còn nguyên)
      if (readCookie(res.headers['set-cookie'], 'JSESSIONID')) continue;
      // TRÚNG node X ⇔ không có Set-Cookie JSESSIONID
      return { kind: this.classify(res.body), tries: i, node, html: res.body };
    }
    return { kind: 'UNKNOWN', tries: this.maxTries, node, html: '' }; // chưa trúng X trong maxTries
  }

  private classify(html: string): ResultKind {
    // THỨ TỰ QUAN TRỌNG: trang NOT_FOUND cũng chứa <table class="ta_border"> (bảng rỗng),
    // nên phải kiểm NOT_FOUND TRƯỚC SUCCESS, nếu không sẽ nhận nhầm NOT_FOUND thành SUCCESS.
    if (/nh[aậ]p\s+.?[đd][uú]ng\s+m[aã]\s+x[aá]c\s+nh[aậ]n/i.test(html)) return 'CAPTCHA_WRONG';       // ĐÃ xác minh
    if (/Kh[oô]ng\s+t[iì]m\s+th[aấ]y\s+ng[uư][oờ]i\s+n[oộ]p\s+thu[eế]/i.test(html)) return 'NOT_FOUND'; // ĐÃ xác minh
    if (/class="ta_border"/i.test(html)) return 'SUCCESS';                                             // ĐÃ xác minh
    return 'UNKNOWN';
  }
}

// Runner — guard so sánh an toàn trên Windows lẫn *nix (KHÔNG dùng `file://${argv[1]}`)
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const mst = process.argv[2] ?? '0101248141';
  new MstLookupPipeline(new HumanInLoopSolver())
    .lookup({ mst })
    .then(r => { console.log(`KIND=${r.kind} | node=${r.node} | POST tries=${r.tries}`);
                 writeFileSync('result.html', r.html); })
    .catch(e => { console.error('LỖI:', e.message); process.exit(1); });
}
```

Chạy: `npx tsx pipeline.ts 0101248141` → mở `captcha-current.png` → gõ mã → xem `KIND` + số lần POST.
> Đây chính là thuật toán đã chứng minh ở `phase1/A_happy_path.sh` (bản bash), viết lại kiểu OOP/Strategy để Phase 2/3 kế thừa. Solver Phase 2/3 chỉ thay `HumanInLoopSolver`, phần ghim-node + retry giữ nguyên.

**Xử lý khi `CAPTCHA_WRONG`:** không retry trên cùng ảnh; tạo `MstLookupPipeline` mới (jar mới = phiên mới = captcha mới). Trên Crawlee: ném `SessionError` để tự retire session.

---

## 8. BƯỚC F — Hoàn thiện `classify()` với 3 nhãn

- **CAPTCHA_WRONG** — ĐÃ có: `Vui lòng nhập đúng mã xác nhận!`.
- **SUCCESS** / **NOT_FOUND** — chưa bắt được vì cần captcha đúng. Ở lần chạy đúng đầu tiên (Bước G), lưu `result.html` cho cả 2 tình huống:
  - MST có thật (vd `0101248141`) → lưu HTML **SUCCESS**, tìm class bảng/tiêu đề đặc trưng → thêm regex.
  - MST không tồn tại (vd `9999999999`) nhưng captcha đúng → lưu HTML **NOT_FOUND**, tìm câu thông báo → thêm regex.
- Viết 3 unit test khẳng định `classify()` map đúng 3 file HTML mẫu (đây là chỗ **được phép** dùng fixture — vì là dữ liệu THẬT đã lưu, không phải mock trang web).

---

## 9. BƯỚC G — Nghiệm thu (30 lượt, ≥ 99%)

```
[ ] Chạy pipeline.ts 30 lần với MST có thật + người đọc captcha cẩn thận.
[ ] Ghi bảng: lần | nodeId | captchaFetches | KIND | (nếu WRONG) người có chắc đọc đúng?
[ ] Tỷ lệ (SUCCESS + NOT_FOUND) / 30 ≥ 99%.
[ ] Lưu 1 result.html SUCCESS + 1 NOT_FOUND → hoàn thiện classify() (Bước F).
[ ] Chạy B_prove_R1.sh và C_prove_R2R3.sh: cả hai PHẢI cho CAPTCHA_WRONG (chứng minh nguyên nhân).
```

> **Công cụ đo trung bình POST/lượt** (ARCHITECTURE.md §2.3): dùng `phase1/bench.ts`
> (`npx tsx bench.ts <mst> [N]`) thay vì chỉ đếm bằng mắt trên bảng ghi tay ở trên — script tự tổng
> hợp trung bình POST, tách theo có/không qua proxy, ghi log vào `bench-log.jsonl`. Chạy 1 lượt
> không `PROXY_URL` và 1 lượt có `PROXY_URL` (sau khi vá `keepAlive:true`) để so sánh.
>
> **Kết quả đo thật** (điền sau khi chạy — chưa có số liệu tại thời điểm viết mục này):
> - Trung bình POST/lượt, không proxy: `___`
> - Trung bình POST/lượt, qua proxy (đã vá keepAlive): `___`
> - Kết luận: `___` (keepAlive có giảm rõ rệt hay F5 vẫn re-chọn backend mỗi request?)

---

## 10. Bảng khắc phục sự cố

| Triệu chứng | Nguyên nhân khả dĩ | Cách sửa |
|---|---|---|
| Người đọc đúng nhưng luôn `CAPTCHA_WRONG` | Vi phạm I2 (tải captcha 2 lần) hoặc I1 (cookie jar khác nhau) | Đảm bảo GET captcha 1 lần; dùng duy nhất 1 `CookieJar`/`-c -b` cùng file |
| Ảnh captcha ~245B, mờ/rỗng | Thiếu `Referer` (I4) | Luôn `-e mstdn.jsp` / `headers.referer` |
| `KIND=UNKNOWN` | HTML là dạng chưa gặp | Lưu `result.html`, thêm nhánh vào `classify()` |
| Lúc lúc sai dù code đúng | `nodeId` đổi giữa GET captcha và POST (R2) | Bật kiểm tra I3; nếu vẫn đổi → cần proxy/route ổn định (sticky) |
| Kết quả toàn `UNKNOWN`, `result.html` chỉ ~17B ghi `Too Many Requests` | **F5 WAF rate-limit** (đã gặp thật) — do POST-retry bắn quá dồn | **CHỜ vài phút** cho WAF nguội; code phải throttle (delay ~500ms giữa POST) + phát hiện 429/"Too Many Requests" → dừng ngay (kind `RATE_LIMITED`), không hammer thêm. Chạy 1 luồng, thưa. |
| Bản `pipeline.ts` trong tài liệu vs file chạy | Tài liệu là bản rút gọn | **File chạy chuẩn = `phase1/pipeline.ts`** (đã có throttle, RATE_LIMITED, giải entity, guard Windows) |

---

## 11. Definition of Done (checklist tổng)

- [ ] Bước A: happy path curl cho SUCCESS/NOT_FOUND với người nhập đúng.
- [ ] Bước B: tái hiện & giải thích R1.
- [ ] Bước C: tái hiện & giải thích R2/R3.
- [ ] Bước D: có log timing/node chứng minh captcha chỉ tải 1 lần và cùng node.
- [ ] Bước E: `pipeline.ts` chạy được, tôn trọng I1–I4, có SessionGuard.
- [ ] Bước F: `classify()` đủ 3 nhãn, có test trên HTML thật đã lưu.
- [ ] Bước G: 30 lượt ≥ 99%.
- [ ] Viết "hợp đồng bất biến I1–I4" để Phase 2 (dịch vụ) & Phase 3 (OCR) kế thừa — solver mới **chỉ** nhận buffer, không tải lại captcha.

> ✅ Hoàn tất checklist này = mục tiêu "nhập đúng mã xác thực" đạt được và ổn định. **Chỉ khi đó** mới mở Phase 2.
