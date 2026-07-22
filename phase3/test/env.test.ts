import { describe, it, expect, afterEach } from 'vitest';
import { writeFileSync, rmSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadEnv } from '../env';

const dir = mkdtempSync(join(tmpdir(), 'envtest-'));
const file = join(dir, '.env');
const KEYS = ['T_PROXY', 'T_QUOTED', 'T_SQ', 'T_WIN', 'T_EQ', 'T_EMPTY'];

afterEach(() => {
  for (const k of KEYS) delete process.env[k];
});

const write = (content: string) => writeFileSync(file, content);

describe('loadEnv() — nạp .env để cấu hình áp dụng XUYÊN SUỐT mọi lượt chạy', () => {
  it('nạp KEY=value cơ bản', () => {
    write('T_PROXY=http://host:8080\n');
    loadEnv(file);
    expect(process.env.T_PROXY).toBe('http://host:8080');
  });

  it('bóc nháy kép và nháy đơn bao ngoài', () => {
    write('T_QUOTED="http://a:1"\nT_SQ=\'http://b:2\'\n');
    loadEnv(file);
    expect(process.env.T_QUOTED).toBe('http://a:1');
    expect(process.env.T_SQ).toBe('http://b:2');
  });

  it('bỏ qua dòng trống và dòng chú thích #', () => {
    write('# đây là chú thích\n\n   \nT_WIN=ok\n');
    loadEnv(file);
    expect(process.env.T_WIN).toBe('ok');
  });

  it('giữ nguyên dấu = nằm trong value (vd mật khẩu có =)', () => {
    write('T_EQ=http://user:pa=ss@host:1\n');
    loadEnv(file);
    expect(process.env.T_EQ).toBe('http://user:pa=ss@host:1');
  });

  it('BIẾN MÔI TRƯỜNG THẬT LUÔN THẮNG .env (để ghi đè khi cần)', () => {
    process.env.T_PROXY = 'http://tu-dong-lenh:9';
    write('T_PROXY=http://tu-file:8080\n');
    loadEnv(file);
    expect(process.env.T_PROXY).toBe('http://tu-dong-lenh:9');
  });

  it('không có file .env → không lỗi, không đặt gì', () => {
    expect(() => loadEnv(join(dir, 'khong-ton-tai.env'))).not.toThrow();
    expect(process.env.T_EMPTY).toBeUndefined();
  });

  it('bỏ qua dòng sai định dạng (không có dấu =)', () => {
    write('DONG_RAC_KHONG_CO_DAU_BANG\nT_WIN=ok\n');
    loadEnv(file);
    expect(process.env.T_WIN).toBe('ok');
  });
});

// dọn thư mục tạm khi cả file test chạy xong
process.on('exit', () => {
  try {
    rmSync(dir, { recursive: true, force: true });
  } catch {
    /* bỏ qua */
  }
});
