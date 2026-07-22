import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));

/**
 * Nạp cấu hình từ file `.env` cạnh thư mục `phase3/`.
 *
 * Vì sao cần? Cấu hình như `PROXY_URL` phải áp dụng **xuyên suốt mọi lượt test** (bất biến I5).
 * Bắt người dùng gõ lại `$env:PROXY_URL=...` mỗi lần mở terminal mới rất dễ quên — quên là
 * lượt đó âm thầm chạy bằng IP thật. Đặt vào `.env` một lần là mọi lượt đều dùng.
 *
 * Quy tắc: **biến môi trường thật LUÔN thắng `.env`** — để `$env:X=...` hoặc `X=... npx ...`
 * vẫn ghi đè được khi cần chạy một lượt khác cấu hình.
 *
 * Định dạng: mỗi dòng `KEY=value`; bỏ qua dòng trống và dòng bắt đầu bằng `#`;
 * tự bóc cặp nháy bao ngoài nếu có.
 */
export function loadEnv(file = join(HERE, '.env')): void {
  if (!existsSync(file)) return;

  for (const rawLine of readFileSync(file, 'utf8').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;

    const eq = line.indexOf('=');
    if (eq <= 0) continue;

    const key = line.slice(0, eq).trim();
    let value = line.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }

    if (process.env[key] === undefined) process.env[key] = value; // env thật thắng
  }
}
