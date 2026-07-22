import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadEnv } from '../phase3/env';

/**
 * Module CHỈ CÓ TÁC DỤNG PHỤ: nạp `.env` vào `process.env`.
 * PHẢI được `import` ĐẦU TIÊN trong mọi entry point (lý do: xem phase3/env-init.ts).
 *
 * Thứ tự: `phase4/.env` TRƯỚC (cấu hình CSDL/batch), rồi `phase3/.env` (PROXY_URL, SOLVER…).
 * `loadEnv` chỉ đặt biến khi CHƯA có ⇒ file nạp trước thắng, và env thật thắng cả hai.
 * Nhờ vậy không phải chép PROXY_URL sang hai chỗ — chép là sớm muộn cũng lệch nhau.
 */
const HERE = dirname(fileURLToPath(import.meta.url));

loadEnv(join(HERE, '.env'));
loadEnv(join(HERE, '..', 'phase3', '.env'));
