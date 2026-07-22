import { describe, it, expect } from 'vitest';
import { parseProxies, maskProxy, resolveProxyPlan, describeProxy } from '../proxy';

describe('parseProxies() — hợp đồng PROXY_URL dùng chung mọi phase', () => {
  it('không set / rỗng → danh sách rỗng (đi thẳng)', () => {
    expect(parseProxies(undefined)).toEqual([]);
    expect(parseProxies('')).toEqual([]);
    expect(parseProxies('   ')).toEqual([]);
  });

  it('một proxy', () => {
    expect(parseProxies('http://host:8080')).toEqual(['http://host:8080']);
  });

  it('nhiều proxy ngăn bằng dấu phẩy, bỏ khoảng trắng thừa', () => {
    expect(parseProxies(' http://a:1 , http://b:2 ')).toEqual(['http://a:1', 'http://b:2']);
  });

  it('bỏ phần tử rỗng do dấu phẩy thừa', () => {
    expect(parseProxies('http://a:1,,http://b:2,')).toEqual(['http://a:1', 'http://b:2']);
  });
});

describe('maskProxy() — không để lộ user:pass trong log', () => {
  it('che thông tin đăng nhập', () => {
    expect(maskProxy('http://user:pass@host:8080')).toBe('http://***@host:8080');
  });

  it('proxy không có credential thì giữ nguyên', () => {
    expect(maskProxy('http://host:8080')).toBe('http://host:8080');
  });

  it('giữ ĐÚNG hành vi của phase1/pipeline.ts (cùng regex)', () => {
    const url = 'http://u:p@h:1';
    expect(maskProxy(url)).toBe(url.replace(/\/\/[^@]*@/, '//***@'));
  });
});

describe('resolveProxyPlan() / describeProxy() — luôn quan sát được', () => {
  it('tắt proxy → enabled=false và mô tả nói rõ đi thẳng', () => {
    const plan = resolveProxyPlan('');
    expect(plan.enabled).toBe(false);
    expect(plan.urls).toEqual([]);
    expect(describeProxy(plan)).toContain('TẮT');
  });

  it('bật proxy → enabled=true, mô tả có số lượng + nhắc I5', () => {
    const plan = resolveProxyPlan('http://u:p@a:1,http://b:2');
    expect(plan.enabled).toBe(true);
    expect(plan.urls).toHaveLength(2);
    const desc = describeProxy(plan);
    expect(desc).toContain('BẬT (2)');
    expect(desc).toContain('I5'); // nhắc bất biến sticky-per-session
  });

  it('mô tả KHÔNG BAO GIỜ lộ mật khẩu', () => {
    const desc = describeProxy(resolveProxyPlan('http://user:sieumatkhau@host:8080'));
    expect(desc).not.toContain('sieumatkhau');
    expect(desc).toContain('***');
  });
});
