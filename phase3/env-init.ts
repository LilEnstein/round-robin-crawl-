import { loadEnv } from './env';

/**
 * Module CHỈ CÓ TÁC DỤNG PHỤ: nạp `.env` vào `process.env`.
 *
 * PHẢI được `import` **ĐẦU TIÊN** trong mọi entry point (`run.ts`, `check-captcha.ts`, ...).
 * Lý do: ESM đánh giá các module theo đúng thứ tự khai báo import, mà `phase1/pipeline.ts`
 * đọc `process.env.PROXY_URL` ngay ở cấp module (`const PROXIES = ...`). Nếu nạp `.env` sau,
 * proxy sẽ bị bỏ qua và lượt chạy âm thầm đi bằng IP thật.
 */
loadEnv();
