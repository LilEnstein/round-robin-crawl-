import { defineConfig } from 'vitest/config';

/**
 * `node:sqlite` (dùng qua `phase4/store-sqlite.ts`) nằm sau cờ `--experimental-sqlite` trên
 * Node 22. Vitest chạy test trong tiến trình con ⇒ phải truyền cờ qua `execArgv`; đặt trong
 * npm script sẽ KHÔNG tới được tiến trình con. Giống hệt `phase4/vitest.config.ts`.
 */
export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    environment: 'node',
    pool: 'forks',
    poolOptions: { forks: { execArgv: ['--experimental-sqlite'] } },
  },
});
