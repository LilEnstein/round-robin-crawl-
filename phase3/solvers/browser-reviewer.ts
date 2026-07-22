import { randomUUID } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { Reviewer } from './review';
import { escapeHtml, openInOs } from './html-util';

/**
 * Màn hình XÁC NHẬN TRƯỚC KHI GỬI, có NÚT BẤM thật, chạy trong trình duyệt.
 *
 * Cách hoạt động: dựng một web server nhỏ **tạm thời** ở localhost, mở trình duyệt tới đó,
 * người dùng nhìn ảnh rồi bấm nút; trang gửi lựa chọn về server; server tắt và trả kết quả
 * cho pipeline. Không có mã nào được POST lên trang thuế trước bước này.
 *
 * 3 lựa chọn trên màn hình:
 *   ✅ ĐỒNG Ý  → gửi đúng nội dung trong ô (mặc định = mã OCR đọc; sửa được trực tiếp)
 *   ✏️ SỬA     → chỉ đưa con trỏ vào ô để tự nhập lại (rồi bấm ĐỒNG Ý)
 *   🔄 BỎ QUA  → trả rỗng ⇒ pipeline huỷ phiên, lấy captcha MỚI (không POST mã sai)
 */
export class BrowserReviewer implements Reviewer {
  constructor(private readonly port = Number(process.env.REVIEW_PORT ?? '8787')) {}

  review(image: Buffer, guess: string, expectedLen: number): Promise<string> {
    // NONCE cho MỖI lượt duyệt. Giải quyết 2 lỗi thật đã gặp:
    //  (1) URL cố định + không có header chống cache ⇒ trình duyệt phục vụ lại TRANG CŨ,
    //      người dùng duyệt mã của ẢNH CŨ cho ẢNH MỚI (chắc chắn sai).
    //  (2) Tab cũ còn mở ⇒ bấm nhầm ở đó sẽ gửi mã cũ sang server mới.
    // URL khác nhau ⇒ không dính cache; POST phải kèm đúng nonce ⇒ tab cũ bị TỪ CHỐI.
    const nonce = randomUUID();

    return new Promise<string>((resolve, reject) => {
      let done = false;
      const finish = (server: Server, value: string) => {
        if (done) return; // POST trùng (double-click / Enter + click) → bỏ qua lần sau
        done = true;
        console.log(value ? `   ✅ Bạn đã duyệt: "${value}"` : '   🔄 Bạn chọn BỎ QUA — lấy captcha mới');
        // Đóng cả kết nối keep-alive; nếu không, server cũ còn sống và có thể in log
        // rớt sang lượt sau (đã gặp: lượt 2 in lại mã của lượt 1).
        server.closeAllConnections?.();
        server.close();
        resolve(value);
      };

      const noStore = {
        'cache-control': 'no-store, no-cache, must-revalidate, max-age=0',
        pragma: 'no-cache',
        expires: '0',
      };

      const server = createServer((req, res) => {
        if (req.method === 'GET' && req.url?.startsWith('/')) {
          res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', ...noStore });
          res.end(page(image, guess, expectedLen, nonce));
          return;
        }
        if (req.method === 'POST' && req.url === '/submit') {
          let body = '';
          req.on('data', (c) => {
            body += c;
            if (body.length > 10_000) req.destroy(); // chặn payload rác
          });
          req.on('end', () => {
            let value = '';
            let sent = '';
            try {
              const p = JSON.parse(body) as { value?: string; nonce?: string };
              value = String(p.value ?? '');
              sent = String(p.nonce ?? '');
            } catch {
              /* body hỏng → coi như nonce sai */
            }

            // TAB CŨ / TRANG CACHE: từ chối, KHÔNG cho mã cũ lọt sang captcha mới.
            if (sent !== nonce) {
              res.writeHead(409, { 'content-type': 'application/json', ...noStore });
              res.end('{"ok":false,"reason":"stale"}');
              console.log('   ⚠️  Bỏ qua một lượt bấm từ TAB CŨ (mã không khớp captcha hiện tại).');
              return; // vẫn chờ người bấm ở tab đúng
            }

            res.writeHead(200, { 'content-type': 'application/json', ...noStore });
            res.end('{"ok":true}');
            finish(server, value); // log nằm trong finish() → không in trùng
          });
          return;
        }
        res.writeHead(404).end();
      });

      server.on('error', reject);
      server.listen(this.port, '127.0.0.1', () => {
        // nonce nằm trong URL ⇒ mỗi lượt là một địa chỉ khác ⇒ trình duyệt buộc phải tải mới
        const url = `http://127.0.0.1:${this.port}/?r=${nonce}`;
        console.log(`\n👉 MỞ TRÌNH DUYỆT ĐỂ DUYỆT MÃ: ${url}`);
        console.log(`   OCR đọc được: "${guess}" (${guess.length}/${expectedLen} ký tự) — chờ bạn bấm nút...`);
        openInOs(url);
      });
    });
  }
}

function page(image: Buffer, guess: string, expectedLen: number, nonce: string): string {
  const ok = guess.length === expectedLen;
  return `<!doctype html><html lang="vi"><meta charset="utf-8">
<title>Duyệt mã captcha trước khi gửi</title>
<style>
 *{box-sizing:border-box} body{font:16px system-ui,Segoe UI,Arial;margin:0;padding:28px;background:#f5f6f8;color:#222}
 .wrap{max-width:860px;margin:0 auto}
 h1{font-size:22px;margin:0 0 4px} .sub{color:#666;margin:0 0 20px}
 .row{display:flex;gap:20px;flex-wrap:wrap}
 .card{flex:1 1 320px;background:#fff;border:1px solid #e2e5ea;border-radius:12px;padding:18px;text-align:center}
 .card h2{font-size:13px;text-transform:uppercase;letter-spacing:.08em;color:#777;margin:0 0 12px}
 img{width:100%;max-width:320px;height:auto;image-rendering:pixelated;border:1px solid #eee;border-radius:8px;background:#fff}
 /* KHÔNG text-transform:uppercase — captcha phân biệt hoa/thường, phải hiện đúng như gõ */
 input{width:100%;font:700 38px ui-monospace,Consolas,monospace;letter-spacing:10px;text-align:center;
       padding:10px;border:2px solid #cfd4dc;border-radius:8px}
 input:focus{outline:none;border-color:#2563eb}
 .len{margin-top:8px;font-weight:700;color:${ok ? '#16a34a' : '#dc2626'}}
 .btns{display:flex;gap:12px;margin-top:22px;flex-wrap:wrap}
 button{flex:1 1 150px;padding:16px;font-size:16px;font-weight:700;border:0;border-radius:10px;cursor:pointer}
 .yes{background:#16a34a;color:#fff} .edit{background:#e5e7eb;color:#111} .skip{background:#fee2e2;color:#b91c1c}
 button:hover{filter:brightness(.94)}
 .done{display:none;text-align:center;padding:44px;background:#fff;border-radius:12px;border:1px solid #e2e5ea}
 .hint{margin-top:14px;color:#666;font-size:14px;text-align:center}
</style>
<div class="wrap" id="app">
  <h1>Duyệt mã trước khi gửi</h1>
  <p class="sub">Chưa có gì được gửi lên trang thuế. Đối chiếu ảnh với mã bên phải rồi chọn.</p>
  <div class="row">
    <div class="card"><h2>Ảnh captcha</h2>
      <img src="data:image/png;base64,${image.toString('base64')}" alt="captcha"></div>
    <div class="card"><h2>Mã sẽ gửi</h2>
      <input id="v" value="${escapeHtml(guess)}" autocomplete="off" spellcheck="false">
      <div class="len" id="len"></div></div>
  </div>
  <div class="btns">
    <button class="yes"  onclick="send()">✅ ĐỒNG Ý — GỬI</button>
    <button class="edit" onclick="focusInput()">✏️ SỬA — tôi tự nhập</button>
    <button class="skip" onclick="skip()">🔄 BỎ QUA — lấy captcha mới</button>
  </div>
  <p class="hint">Mẹo: sửa trực tiếp trong ô rồi nhấn <b>Enter</b> để gửi nhanh.</p>
</div>
<div class="done" id="done"><h1>✅ Đã nhận</h1><p>Quay lại cửa sổ terminal để xem kết quả. Có thể đóng tab này.</p></div>
<script>
 const inp = document.getElementById('v');
 const lenEl = document.getElementById('len');
 const EXPECT = ${expectedLen};
 function refresh(){
   const n = inp.value.trim().length;
   lenEl.textContent = n + '/' + EXPECT + ' ký tự';
   lenEl.style.color = (n === EXPECT) ? '#16a34a' : '#dc2626';
 }
 inp.addEventListener('input', refresh); refresh();
 inp.focus(); inp.select();
 inp.addEventListener('keydown', e => { if (e.key === 'Enter') send(); });
 function focusInput(){ inp.focus(); inp.select(); }
 function skip(){ post(''); }
 function send(){ post(inp.value.trim()); }   // GIỮ NGUYÊN hoa/thường — captcha phân biệt!
 const NONCE = ${JSON.stringify(nonce)};
 function post(value){
   fetch('/submit', {method:'POST', headers:{'content-type':'application/json'},
     body: JSON.stringify({value, nonce: NONCE})})
     .then(r => {
       if (r.status === 409) {           // trang cũ / tab cũ — không được tính
         alert('Tab này đã CŨ (thuộc captcha trước). Hãy dùng tab mới nhất mà chương trình vừa mở.');
         return;
       }
       document.getElementById('app').style.display='none';
       document.getElementById('done').style.display='block';
     })
     .catch(() => { document.getElementById('app').style.display='none';
                    document.getElementById('done').style.display='block'; });
 }
</script></html>`;
}
