import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import tls from 'node:tls';

/**
 * Bù các INTERMEDIATE CA mà server gửi thiếu.
 *
 * tracuunnt.gdt.gov.vn chỉ gửi leaf cert, KHÔNG kèm intermediate "GlobalSign RSA OV SSL CA
 * 2018". Trình duyệt tự lấy intermediate qua AIA nên vẫn xanh; Node KHÔNG làm AIA fetching ⇒
 * gãy chuỗi với "unable to verify the first certificate". Bù đúng cái thiếu là ĐỦ và verify
 * vẫn bật đầy đủ — chi tiết ở `certs/gdt-chain.pem`.
 *
 * Thả thêm file `*.pem` vào `certs/` là tự động được nạp (không phải sửa code) — hữu ích nếu
 * sau này gặp thêm site khác cũng thiếu chuỗi.
 */
const CERT_DIR = fileURLToPath(new URL('./certs/', import.meta.url));
const PEM_BLOCK = /-----BEGIN CERTIFICATE-----[\s\S]*?-----END CERTIFICATE-----/g;

/** Các cert đi kèm trong `certs/` (đã bóc mọi dòng chú thích ngoài khối PEM). */
export function bundledCAs(): string[] {
  let files: string[];
  try {
    files = readdirSync(CERT_DIR).filter((f) => f.toLowerCase().endsWith('.pem'));
  } catch {
    return []; // không có thư mục certs ⇒ không thêm gì
  }
  const out: string[] = [];
  for (const f of files) {
    for (const block of readFileSync(join(CERT_DIR, f), 'utf8').match(PEM_BLOCK) ?? []) {
      out.push(`${block}\n`);
    }
  }
  return out;
}

/**
 * Danh sách CA để nạp vào TLS: TOÀN BỘ root mặc định của Node + các cert đi kèm.
 * `undefined` khi không có gì để thêm ⇒ KHÔNG đụng `certificateAuthority`, giữ verify mặc định.
 *
 * ⚠️ BẮT BUỘC kèm `...tls.rootCertificates`: đặt `ca` trong got/Node là THAY THẾ danh sách root
 * mặc định chứ không phải cộng thêm. Quên dòng này = mọi HTTPS khác gãy vì mất sạch root.
 */
export function trustedCAs(): string[] | undefined {
  const extra = bundledCAs();
  return extra.length ? [...tls.rootCertificates, ...extra] : undefined;
}
