import { X509Certificate } from 'node:crypto';
import tls from 'node:tls';
import { describe, expect, it } from 'vitest';
import { bundledCAs, trustedCAs } from '../../phase1/tls';

/**
 * Bảo hiểm cho bản vá chuỗi TLS của cổng thuế (xem `phase1/certs/gdt-chain.pem`).
 * File cert mất/hỏng là pipeline gãy "unable to verify the first certificate" mà chỉ lộ ra khi
 * chạy thật trên mạng — muộn. Test này bắt lỗi đó ngay, không cần mạng.
 *
 * Import từ `phase1/tls.ts` là AN TOÀN cho test không-mạng: module đó chỉ dùng node builtins
 * (fs/path/tls), không kéo `got` cũng không mở kết nối nào.
 */
describe('bù intermediate CA cho cổng thuế', () => {
  it('certs/ chứa đúng intermediate "GlobalSign RSA OV SSL CA 2018"', () => {
    const certs = bundledCAs();
    expect(certs.length).toBeGreaterThanOrEqual(1);

    const subjects = certs.map((pem) => new X509Certificate(pem).subject);
    expect(subjects.some((s) => s.includes('GlobalSign RSA OV SSL CA 2018'))).toBe(true);
  });

  it('intermediate còn hạn (leaf gia hạn hằng năm nhưng cái này phải sống)', () => {
    const x = new X509Certificate(bundledCAs()[0]);
    expect(new Date(x.validTo).getTime()).toBeGreaterThan(Date.now());
  });

  it('trustedCAs = TOÀN BỘ root mặc định + cert đi kèm (không được thay thế root)', () => {
    const all = trustedCAs();
    expect(all).toBeDefined();
    // Thiếu dòng `...tls.rootCertificates` thì mọi HTTPS khác gãy vì mất sạch root — canh ở đây.
    expect(all!.length).toBe(tls.rootCertificates.length + bundledCAs().length);
    for (const root of tls.rootCertificates) expect(all).toContain(root);
  });
});
