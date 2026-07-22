import { describe, expect, it } from 'vitest';
import type { HttpsProxyAgent } from 'https-proxy-agent';
import { makeClient } from '../pipeline';

describe('makeClient — tái sử dụng kết nối TCP (ARCHITECTURE.md §2.3)', () => {
  it('nhánh có proxy: bật keepAlive tường minh trên HttpsProxyAgent', () => {
    const client = makeClient('http://user:pass@127.0.0.1:8080');
    // got khai báo agent.https kiểu `https.Agent` của Node, nhưng runtime thực chất là
    // `HttpsProxyAgent` (agent-base) — nơi DUY NHẤT publicly expose `keepAlive`.
    const agent = client.defaults.options.agent.https as HttpsProxyAgent<string> | undefined;
    if (!agent) throw new Error('agent.https phải được set khi có proxyUrl');
    expect(agent.keepAlive).toBe(true);
  });

  it('nhánh KHÔNG proxy: cố ý không set agent, dựa vào https.globalAgent (Node 19+ đã keepAlive:true mặc định)', () => {
    const client = makeClient(undefined);
    expect(client.defaults.options.agent.https).toBeUndefined();
  });
});
