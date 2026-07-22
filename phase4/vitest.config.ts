import { defineConfig } from 'vitest/config';

/**
 * `node:sqlite` trên Node 22 nằm sau cờ `--experimental-sqlite` (Node ≥24 thì không cần).
 * Vitest chạy test trong tiến trình con nên phải truyền cờ qua `execArgv` — đặt trong
 * npm script sẽ KHÔNG tới được tiến trình con.
 */
export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    environment: 'node',
    pool: 'forks',
    poolOptions: { forks: { execArgv: ['--experimental-sqlite'] } },
  },
});
