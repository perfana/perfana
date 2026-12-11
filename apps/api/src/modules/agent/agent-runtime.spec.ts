import { BlockedWebhookTargetError } from '../notifications/webhook-target-guard';
import { agentErrorForClient } from './agent-runtime';

describe('agentErrorForClient', () => {
  const generic = /not reachable or not allowed/;

  it('hides the resolved address of a refused endpoint, also when wrapped', () => {
    const blocked = new BlockedWebhookTargetError('llm.corp', '10.0.0.5', 'AGENT_MODEL_ALLOWED_HOSTS');
    expect(agentErrorForClient(blocked, 'x')).toMatch(generic);
    expect(agentErrorForClient(new Error('fetch failed', { cause: blocked }), 'x')).toMatch(generic);
    expect(agentErrorForClient(new Error('Cannot connect to API: llm.corp resolves to 10.0.0.5'), 'x')).not.toContain('10.0.0.5');
  });

  it('hides connection errors that would reveal open or closed ports', () => {
    const refused = Object.assign(new Error('connect ECONNREFUSED 10.0.0.5:8080'), { code: 'ECONNREFUSED' });
    expect(agentErrorForClient(new Error('fetch failed', { cause: refused }), 'x')).toMatch(generic);
  });

  it('passes a model error through and falls back for a non-Error', () => {
    expect(agentErrorForClient(new Error('invalid x-api-key'), 'x')).toBe('invalid x-api-key');
    expect(agentErrorForClient('boom', 'The agent failed')).toBe('The agent failed');
  });
});
