import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

/**
 * Which model the in-app agent talks to, decided per organization. Pure functions over the
 * organization row and the environment, so the precedence is testable without Nest.
 *
 * Precedence: the organization's own settings, then the deployment's AGENT_* variables, then
 * detection (ANTHROPIC_API_KEY, then a Claude Code login: CLAUDE_CODE_OAUTH_TOKEN or ~/.claude on
 * the API host, which is how "use my Claude subscription" works on a local dev stack).
 */

export const AGENT_PROVIDERS = ['anthropic', 'openai', 'google', 'openai-compatible', 'claude-code'] as const;
export type AgentProvider = (typeof AGENT_PROVIDERS)[number];

/** Defaults only where a model id is stable enough to hard-code; the rest must be configured. */
const DEFAULT_MODEL: Partial<Record<AgentProvider, string>> = {
  anthropic: 'claude-sonnet-5-5',
  'claude-code': 'sonnet',
};

export interface AgentConfig {
  provider: AgentProvider;
  model: string;
  baseUrl?: string;
  /** Provider key, or a `claude setup-token` OAuth token for claude-code. Plaintext. */
  apiKey?: string;
  source: 'organization' | 'deployment' | 'detected';
}

export interface OrgAgentRow {
  agent_provider?: string | null;
  agent_model?: string | null;
  agent_base_url?: string | null;
  /** Already decrypted. */
  agent_api_key?: string | null;
}

export type ResolveResult = { ok: true; config: AgentConfig } | { ok: false; reason: string };

export const isAgentProvider = (v: unknown): v is AgentProvider =>
  typeof v === 'string' && (AGENT_PROVIDERS as readonly string[]).includes(v);

const blank = (v: string | null | undefined): string | undefined => (v && v.trim() ? v.trim() : undefined);

export function defaultClaudeLoginDetected(env: NodeJS.ProcessEnv = process.env): boolean {
  return !!blank(env.CLAUDE_CODE_OAUTH_TOKEN) || existsSync(join(homedir(), '.claude'));
}

export function resolveAgentConfig(
  org: OrgAgentRow | null,
  env: NodeJS.ProcessEnv = process.env,
  claudeLoginDetected: () => boolean = () => defaultClaudeLoginDetected(env),
): ResolveResult {
  if (org && isAgentProvider(org.agent_provider)) {
    return complete(
      {
        provider: org.agent_provider,
        model: blank(org.agent_model) ?? DEFAULT_MODEL[org.agent_provider] ?? '',
        baseUrl: blank(org.agent_base_url),
        apiKey: blank(org.agent_api_key),
        source: 'organization',
      },
      // An organization never borrows the deployment's key: that would bill the operator for a
      // tenant's choice of provider. claude-code may run on the host's own login.
      false,
    );
  }
  const envProvider = blank(env.AGENT_PROVIDER);
  if (envProvider) {
    if (!isAgentProvider(envProvider)) return { ok: false, reason: `AGENT_PROVIDER "${envProvider}" is not one of ${AGENT_PROVIDERS.join(', ')}` };
    return complete(
      {
        provider: envProvider,
        model: blank(env.AGENT_MODEL) ?? DEFAULT_MODEL[envProvider] ?? '',
        baseUrl: blank(env.AGENT_BASE_URL),
        apiKey: blank(env.AGENT_API_KEY),
        source: 'deployment',
      },
      true,
    );
  }
  if (blank(env.ANTHROPIC_API_KEY)) {
    return complete({ provider: 'anthropic', model: blank(env.AGENT_MODEL) ?? DEFAULT_MODEL.anthropic!, apiKey: blank(env.ANTHROPIC_API_KEY), source: 'detected' }, true);
  }
  if (claudeLoginDetected()) {
    return complete({ provider: 'claude-code', model: blank(env.AGENT_MODEL) ?? DEFAULT_MODEL['claude-code']!, apiKey: blank(env.CLAUDE_CODE_OAUTH_TOKEN), source: 'detected' }, true);
  }
  return { ok: false, reason: 'No AI model is configured. An organization admin can set one in Settings, AI agent.' };
}

/** Checks a config has what its provider needs. `hostCredentials`: may fall back to the host's own login/env. */
function complete(config: AgentConfig, hostCredentials: boolean): ResolveResult {
  if (!config.model) return { ok: false, reason: `Choose a model for ${config.provider}` };
  if (config.provider === 'openai-compatible' && !config.baseUrl) return { ok: false, reason: 'An OpenAI-compatible provider needs a base URL' };
  const needsKey = config.provider === 'anthropic' || config.provider === 'openai' || config.provider === 'google';
  if (needsKey && !config.apiKey) return { ok: false, reason: `${config.provider} needs an API key` };
  if (config.provider === 'claude-code' && !config.apiKey && !hostCredentials) {
    return { ok: false, reason: 'Claude Code needs an OAuth token: run `claude setup-token` and paste the result as the key' };
  }
  return { ok: true, config };
}

/** A base URL must be http(s) with a host; the address it resolves to is checked when connecting. */
export function parseBaseUrl(raw: string): { ok: true; url: URL } | { ok: false; error: string } {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return { ok: false, error: 'Base URL is not a valid URL' };
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return { ok: false, error: 'Base URL must start with http:// or https://' };
  if (url.username || url.password) return { ok: false, error: 'Put credentials in the API key, not in the base URL' };
  return { ok: true, url };
}
