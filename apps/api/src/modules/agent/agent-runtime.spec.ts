import { BlockedWebhookTargetError } from '../notifications/webhook-target-guard';
import { agentErrorForClient } from './agent-runtime';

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
