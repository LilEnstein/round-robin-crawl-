import { describe, it, expect, vi } from 'vitest';
import { AiVisionSolver, type VisionClient } from '../solvers';

function clientReturning(content: Array<{ type: string; text?: string }>): VisionClient {
  return { messages: { create: vi.fn(async () => ({ content })) } };
}

describe('AiVisionSolver', () => {
  it('gửi ảnh base64 + prompt hợp đồng, trả text đã normalize', async () => {
    const client = clientReturning([{ type: 'text', text: '7k9qf' }]);
    const s = new AiVisionSolver({ client, len: 5 });

    const out = await s.solve(Buffer.from('IMG'));

    expect(out).toBe('7k9qf'); // GIỮ chữ thường
    const args = (client.messages.create as unknown as { mock: { calls: [Record<string, any>][] } })
      .mock.calls[0][0];
    expect(args.model).toBe('claude-opus-4-8');
    expect(args.max_tokens).toBe(16);
    const content = args.messages[0].content;
    expect(content[0].type).toBe('image');
    expect(content[0].source.media_type).toBe('image/png');
    expect(content[0].source.data).toBe(Buffer.from('IMG').toString('base64'));
    expect(content[1].text).toContain('5 ký tự'); // độ dài đưa vào prompt
  });

  it('dùng model tùy chọn khi truyền vào', async () => {
    const client = clientReturning([{ type: 'text', text: 'abcde' }]);
    await new AiVisionSolver({ client, model: 'claude-haiku-4-5' }).solve(Buffer.from('x'));
    const args = (client.messages.create as unknown as { mock: { calls: [Record<string, any>][] } })
      .mock.calls[0][0];
    expect(args.model).toBe('claude-haiku-4-5');
  });

  it('bỏ qua block không phải text (vd thinking)', async () => {
    const client = clientReturning([{ type: 'thinking' }, { type: 'text', text: 'abcde' }]);
    expect(await new AiVisionSolver({ client }).solve(Buffer.from('x'))).toBe('abcde');
  });

  it('content rỗng → chuỗi rỗng', async () => {
    const client = clientReturning([]);
    expect(await new AiVisionSolver({ client }).solve(Buffer.from('x'))).toBe('');
  });
});
