import { BlockedWebhookTargetError } from '../notifications/webhook-target-guard';
import { agentErrorForClient, cacheConversation, instructionsFor } from './agent-runtime';

const generic = /could not reach the model/;
const providerError = (message: string, statusCode = 401) => Object.assign(new Error(message), { statusCode });

describe('agentErrorForClient', () => {
  it('shows a message the provider answered with an HTTP status', () => {
    expect(agentErrorForClient(providerError('invalid x-api-key'))).toBe('invalid x-api-key');
  });

  it('finds the provider answer inside a RetryError', () => {
    const retry = Object.assign(new Error('Failed after 3 attempts'), { lastError: providerError('overloaded', 529), errors: [] });
    expect(agentErrorForClient(retry)).toBe('overloaded');
  });

  it('hides everything the provider did not answer', () => {
    const blocked = new BlockedWebhookTargetError('llm.corp resolves to 10.0.0.5, a private or internal address.');
    expect(agentErrorForClient(blocked)).toMatch(generic);
    expect(agentErrorForClient(new Error('fetch failed', { cause: blocked }))).toMatch(generic);
    const tls = Object.assign(new Error("Host: llm.example.com. is not in the cert's altnames: DNS:vault.internal"), { code: 'ERR_TLS_CERT_ALTNAME_INVALID' });
    expect(agentErrorForClient(new Error('fetch failed', { cause: tls }))).toMatch(generic);
    expect(agentErrorForClient(Object.assign(new Error('retry'), { errors: [new Error('connect ECONNREFUSED 10.0.0.5:8080')] }))).toMatch(generic);
    expect(agentErrorForClient('boom')).toMatch(generic);
  });

  it('hides a provider message that names an address', () => {
    expect(agentErrorForClient(providerError('upstream 10.0.0.5 refused', 502))).toMatch(generic);
  });
});

describe('prompt caching', () => {
  const mark = { anthropic: { cacheControl: { type: 'ephemeral' } } };
  const parts = { shared: 'skill', context: '\n\ncontext' };

  it('marks the shared instructions for Claude and leaves the text as it was', () => {
    const blocks = instructionsFor('anthropic', parts) as { content: string; providerOptions?: unknown }[];
    expect(blocks.map((b) => b.content).join('')).toBe('skill\n\ncontext');
    expect(blocks.map((b) => b.providerOptions)).toEqual([mark, undefined]);
  });

  it.each(['openai', 'google', 'openai-compatible'] as const)('sends %s one plain text', (provider) => {
    expect(instructionsFor(provider, parts)).toBe('skill\n\ncontext');
  });

  it('marks only the last message, without changing the conversation it was given', async () => {
    const user = { role: 'user', content: [{ type: 'text', text: 'why?' }] };
    const tool = { role: 'tool', content: [], providerOptions: { anthropic: { other: 1 } } };
    const params = { prompt: [user, tool] };
    const out = await cacheConversation.transformParams!({ params, type: 'stream' } as never);
    expect(out.prompt).toEqual([user, { ...tool, providerOptions: { anthropic: { other: 1, ...mark.anthropic } } }]);
    expect(params.prompt[1]).toBe(tool);
    expect(tool.providerOptions).toEqual({ anthropic: { other: 1 } });
  });
});
