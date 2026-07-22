import { dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadEnv } from '../phase3/env';

/**
 * Module CHỈ CÓ TÁC DỤNG PHỤ: nạp `.env` vào `process.env`.
 * PHẢI được `import` ĐẦU TIÊN trong mọi entry point (lý do: xem `phase3/env-init.ts` —
 * `phase1/pipeline.ts` đọc `PROXY_URL` ngay ở cấp module).
 *
 * Thứ tự: `phase5/.env` (cổng UI, hạn duyệt) → `phase4/.env` (CSDL) → `phase3/.env` (solver, proxy).
 * `loadEnv` chỉ đặt biến khi CHƯA có ⇒ file nạp trước thắng, env thật thắng tất cả.
 * Nhờ vậy `PROXY_URL` vẫn chỉ khai báo ở MỘT chỗ.
 */
const HERE = dirname(fileURLToPath(import.meta.url));

loadEnv(join(HERE, '.env'));
loadEnv(join(HERE, '..', 'phase4', '.env'));
loadEnv(join(HERE, '..', 'phase3', '.env'));

/**
 * `DB_PATH=mst.db` trong `phase4/.env` là đường dẫn TƯƠNG ĐỐI — CLI của Phase 4 chạy từ
 * `phase4/` nên nó trỏ tới `phase4/mst.db`. Giao diện chạy từ `phase5/` thì cùng chuỗi đó lại
 * trỏ sang `phase5/mst.db`: một CSDL RỖNG KHÁC, mà nhìn màn hình không tài nào biết được —
 * "chạy batch bằng CLI xong mở UI thấy trống trơn".
 *
 * Vì vậy: đường dẫn tương đối luôn được neo vào `phase4/`, đúng nơi CLI đặt file. Muốn dùng
 * CSDL khác thì ghi đường dẫn TUYỆT ĐỐI. Đường dẫn thật được in ra lúc khởi động (`main.ts`).
 */
const dbPath = process.env.DB_PATH ?? 'mst.db';
if (dbPath !== ':memory:' && !isAbsolute(dbPath)) {
  process.env.DB_PATH = resolve(join(HERE, '..', 'phase4'), dbPath);
}
