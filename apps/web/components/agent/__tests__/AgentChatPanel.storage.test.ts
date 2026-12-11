import type { UIMessage } from 'ai';
import { toStoredMessages } from '../AgentChatPanel';

jest.mock('@ai-sdk/react', () => ({ useChat: jest.fn() }));
jest.mock('ai', () => ({ DefaultChatTransport: jest.fn() }));
jest.mock('react-markdown', () => () => null);
jest.mock('remark-gfm', () => () => null);

describe('toStoredMessages', () => {
  it('keeps text parts only, drops messages left empty, and keeps the last 60', () => {
    const msgs = [
      { id: 'u', role: 'user', parts: [{ type: 'text', text: 'hi' }] },
      { id: 't', role: 'assistant', parts: [{ type: 'dynamic-tool', toolName: 'x', state: 'output-available', output: 'big' }] },
      { id: 'a', role: 'assistant', parts: [{ type: 'dynamic-tool', toolName: 'x', state: 'output-available', output: 'big' }, { type: 'text', text: 'answer' }] },
    ] as unknown as UIMessage[];
    const stored = toStoredMessages(msgs);
    expect(stored.map((m) => m.id)).toEqual(['u', 'a']);
    expect(stored[1]!.parts).toEqual([{ type: 'text', text: 'answer' }]);

    const many = Array.from({ length: 70 }, (_, i) => ({ id: String(i), role: 'user', parts: [{ type: 'text', text: 'x' }] })) as unknown as UIMessage[];
    expect(toStoredMessages(many)).toHaveLength(60);
    expect(toStoredMessages(many)[0]!.id).toBe('10');
  });
});
