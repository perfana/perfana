import { parseBaseUrl, resolveAgentConfig } from './agent-config';
import { refusedModelTarget } from './agent-runtime';

const noLogin = () => false;

describe('resolveAgentConfig', () => {
  it("prefers the organization's settings and fills the provider's default model", () => {
    const r = resolveAgentConfig({ agent_provider: 'anthropic', agent_api_key: 'sk-org' }, { AGENT_PROVIDER: 'openai', AGENT_API_KEY: 'x', AGENT_MODEL: 'm' }, noLogin);
    expect(r).toEqual({ ok: true, config: { provider: 'anthropic', model: 'claude-sonnet-5-5', apiKey: 'sk-org', baseUrl: undefined, source: 'organization' } });
  });

  it("never lends the deployment's key to an organization", () => {
    const r = resolveAgentConfig({ agent_provider: 'anthropic' }, { ANTHROPIC_API_KEY: 'sk-operator' }, noLogin);
    expect(r).toEqual({ ok: false, reason: 'anthropic needs an API key' });
  });

  it("does not let an organization's claude-code run on the host's login", () => {
    const r = resolveAgentConfig({ agent_provider: 'claude-code' }, {}, () => true);
    expect(r.ok).toBe(false);
  });

  it('accepts an organization claude-code config with an OAuth token', () => {
    const r = resolveAgentConfig({ agent_provider: 'claude-code', agent_api_key: 'oat' }, {}, noLogin);
    expect(r).toMatchObject({ ok: true, config: { provider: 'claude-code', model: 'sonnet', apiKey: 'oat' } });
  });

  it('requires a base URL and a model for an OpenAI-compatible provider', () => {
    expect(resolveAgentConfig({ agent_provider: 'openai-compatible', agent_model: 'llama3' }, {}, noLogin)).toEqual({ ok: false, reason: 'An OpenAI-compatible provider needs a base URL' });
    expect(resolveAgentConfig({ agent_provider: 'openai-compatible', agent_base_url: 'http://ollama:11434/v1' }, {}, noLogin)).toEqual({ ok: false, reason: 'Choose a model for openai-compatible' });
    expect(resolveAgentConfig({ agent_provider: 'openai-compatible', agent_base_url: 'http://ollama:11434/v1', agent_model: 'llama3' }, {}, noLogin).ok).toBe(true);
  });

  it('falls back to the AGENT_* variables when the organization has no provider', () => {
    const r = resolveAgentConfig({ agent_provider: null }, { AGENT_PROVIDER: 'openai', AGENT_MODEL: 'gpt-x', AGENT_API_KEY: 'k' }, noLogin);
    expect(r).toMatchObject({ ok: true, config: { provider: 'openai', model: 'gpt-x', source: 'deployment' } });
  });

  it('refuses an unknown AGENT_PROVIDER rather than guessing', () => {
    expect(resolveAgentConfig(null, { AGENT_PROVIDER: 'ollama' }, noLogin).ok).toBe(false);
  });

  it('detects ANTHROPIC_API_KEY, then a Claude Code login, in that order', () => {
    expect(resolveAgentConfig(null, { ANTHROPIC_API_KEY: 'k' }, () => true)).toMatchObject({ ok: true, config: { provider: 'anthropic', source: 'detected' } });
    expect(resolveAgentConfig(null, {}, () => true)).toMatchObject({ ok: true, config: { provider: 'claude-code', model: 'sonnet', source: 'detected' } });
    expect(resolveAgentConfig(null, {}, noLogin).ok).toBe(false);
  });
});

describe('parseBaseUrl', () => {
  it('accepts http(s) and refuses other schemes and embedded credentials', () => {
    expect(parseBaseUrl('http://localhost:11434/v1').ok).toBe(true);
    expect(parseBaseUrl('file:///etc/passwd').ok).toBe(false);
    expect(parseBaseUrl('https://u:p@host/v1').ok).toBe(false);
    expect(parseBaseUrl('not a url').ok).toBe(false);
  });
});

describe('refusedModelTarget', () => {
  it('refuses private and loopback IP literals, which the DNS lookup guard never sees', () => {
    expect(refusedModelTarget('http://127.0.0.1:11434/v1/chat', [])).toMatch(/AGENT_MODEL_ALLOWED_HOSTS/);
    expect(refusedModelTarget('http://[::1]:11434/v1', [])).not.toBeNull();
    expect(refusedModelTarget('http://169.254.169.254/latest', [])).not.toBeNull();
    expect(refusedModelTarget('http://10.0.0.5/v1', [])).not.toBeNull();
  });

  it('lets an allowlisted literal and any public host through (names are checked at connect time)', () => {
    expect(refusedModelTarget('http://127.0.0.1:11434/v1', ['127.0.0.1'])).toBeNull();
    expect(refusedModelTarget('https://8.8.8.8/v1', [])).toBeNull();
    expect(refusedModelTarget('http://ollama.internal:11434/v1', [])).toBeNull();
  });
});
