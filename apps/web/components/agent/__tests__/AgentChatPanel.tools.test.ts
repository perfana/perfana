import type { UIMessage } from 'ai';
import { toolCallsOf } from '../AgentChatPanel';

jest.mock('@ai-sdk/react', () => ({ useChat: jest.fn() }));
jest.mock('ai', () => ({ DefaultChatTransport: jest.fn() }));
jest.mock('react-markdown', () => () => null);
jest.mock('remark-gfm', () => () => null);
jest.mock('@/components/ResponsivePlot', () => () => null);

describe('toolCallsOf', () => {
  it('collects typed and dynamic tool parts in order and skips text', () => {
    const message = {
      id: 'a',
      role: 'assistant',
      parts: [
        { type: 'text', text: 'checking' },
        { type: 'dynamic-tool', toolName: 'get_test_run', state: 'output-available' },
        { type: 'tool-mcp__perfana__get_adapt_results', state: 'output-error' },
      ],
    } as unknown as UIMessage;
    expect(toolCallsOf(message)).toEqual([
      { name: 'get_test_run', state: 'output-available' },
      { name: 'mcp__perfana__get_adapt_results', state: 'output-error' },
    ]);
  });

  it('returns nothing for a text-only message', () => {
    const message = { id: 'b', role: 'assistant', parts: [{ type: 'text', text: 'hi' }] } as unknown as UIMessage;
    expect(toolCallsOf(message)).toEqual([]);
  });
});
