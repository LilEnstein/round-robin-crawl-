import { describe, expect, it, vi } from 'vitest';
import type { HttpsProxyAgent } from 'https-proxy-agent';
import https from 'node:https';
import { ConnectionPool, makeClient } from '../pipeline';

describe('makeClient — tái sử dụng kết nối TCP (ARCHITECTURE.md §2.3/§2.4)', () => {
  it('nhánh có proxy: bật keepAlive tường minh trên HttpsProxyAgent', () => {
    const client = makeClient('http://user:pass@127.0.0.1:8080');
    // got khai báo agent.https kiểu `https.Agent` của Node, nhưng runtime thực chất là
    // `HttpsProxyAgent` (agent-base) — nơi DUY NHẤT publicly expose `keepAlive`.
    const agent = client.defaults.options.agent.https as HttpsProxyAgent<string> | undefined;
    if (!agent) throw new Error('agent.https phải được set khi có proxyUrl');
    expect(agent.keepAlive).toBe(true);
  });

  it('nhánh KHÔNG proxy: LUÔN tạo agent tường minh, keepAlive:true (không còn rơi xuống https.globalAgent CHUNG — §2.4)', () => {
    const client = makeClient(undefined);
    const agent = client.defaults.options.agent.https as https.Agent | undefined;
    if (!agent) throw new Error('agent.https phải được set kể cả khi không có proxy (§2.4)');
    // `keepAlive` không có trong .d.ts công khai của http.Agent (@types/node) dù tồn tại ở runtime.
    expect((agent as unknown as { keepAlive: boolean }).keepAlive).toBe(true);
  });

  it('truyền agent có sẵn (từ ConnectionPool) thì makeClient dùng ĐÚNG agent đó, không tự tạo mới', () => {
    const pool = new ConnectionPool();
    const agent = pool.get(undefined);
    const client = makeClient(undefined, agent);
    expect(client.defaults.options.agent.https).toBe(agent);
  });
});

describe('ConnectionPool — cache agent theo proxy key, sống xuyên nhiều lượt (ARCHITECTURE.md §2.4)', () => {
  it('cùng proxy key (kể cả "không proxy") ⇒ trả về CÙNG 1 agent instance', () => {
    const pool = new ConnectionPool();
    const a1 = pool.get(undefined);
    const a2 = pool.get(undefined);
    expect(a1).toBe(a2);

    const p1 = pool.get('http://user:pass@127.0.0.1:8080');
    const p2 = pool.get('http://user:pass@127.0.0.1:8080');
    expect(p1).toBe(p2);
  });

  it('proxy key KHÁC nhau ⇒ agent RIÊNG biệt (không trộn connection giữa các proxy)', () => {
    const pool = new ConnectionPool();
    const direct = pool.get(undefined);
    const proxyA = pool.get('http://a:1@127.0.0.1:8080');
    const proxyB = pool.get('http://b:2@127.0.0.1:8081');
    expect(direct).not.toBe(proxyA);
    expect(proxyA).not.toBe(proxyB);
  });

  it('destroy() huỷ hết agent đang cache và dọn sạch — get() sau đó tạo agent MỚI', () => {
    const pool = new ConnectionPool();
    const before = pool.get(undefined);
    const destroySpy = vi.spyOn(before, 'destroy');

    pool.destroy();
    expect(destroySpy).toHaveBeenCalledTimes(1);

    const after = pool.get(undefined);
    expect(after).not.toBe(before);
  });
});
