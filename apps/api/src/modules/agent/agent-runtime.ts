import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import type { LanguageModel, ToolSet } from 'ai';
import { isIP } from 'node:net';
import { BlockedWebhookTargetError, createGuardedLookup, isBlockedAddress } from '../notifications/webhook-target-guard';
import { isHostAllowlisted, normalizeHostname, parseAllowedHosts } from '../../common/security';
import type { AgentConfig } from './agent-config';

/**
 * Everything that touches the AI SDK. The SDK packages are ESM-only and apps/api is CommonJS, so
 * they are loaded with dynamic `import()` at call time (Node 24 can `require` ESM; Jest cannot),
 * which keeps every spec and module that imports AgentModule free of them.
 *
 * Tools come from the Perfana MCP server (apps/mcp), started per chat over stdio with the signed-in
 * user's own bearer token, so the agent can do exactly what the user can and nothing more. The
 * `PERFANA_AGENT=1` flag makes it send `X-Perfana-Agent: 1`, which labels its comments and
 * investigations as AI-written (UserContext.viaAgent).
 */

const load = <T>(specifier: string): Promise<T> => import(specifier) as Promise<T>;

export interface PerfanaMcpSpec {
  command: string;
  args: string[];
  env: Record<string, string>;
}

/** The stdio MCP server spec for one chat: the user's token, never a service credential. */
export function perfanaMcpSpec(bearerToken: string, apiUrl: string, webUrl: string): PerfanaMcpSpec {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const entry = process.env.AGENT_MCP_ENTRY || join(dirname(require.resolve('@perfana/mcp/package.json')), 'dist', 'index.js');
  return {
    command: process.execPath,
    args: [entry],
    env: { PERFANA_API_URL: apiUrl, PERFANA_API_KEY: bearerToken, PERFANA_WEB_URL: webUrl, PERFANA_AGENT: '1' },
  };
}

/**
 * fetch for a configured base URL: every connection resolves through the same guard as Mattermost
 * webhooks, so an organization admin cannot point the API at an internal address. Hosts in
 * AGENT_MODEL_ALLOWED_HOSTS (a deployment setting, e.g. a local Ollama) skip the address check.
 */
async function guardedFetch(): Promise<typeof fetch> {
  const allowed = parseAllowedHosts(process.env.AGENT_MODEL_ALLOWED_HOSTS);
  const undici = await load<typeof import('undici')>('undici');
  const dispatcher = new undici.Agent({ connect: { lookup: createGuardedLookup(allowed, undefined, 'AGENT_MODEL_ALLOWED_HOSTS') as never } });
  return ((input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const refused = refusedModelTarget(url, allowed);
    if (refused) return Promise.reject(new Error(refused));
    // No redirects: a redirect to an IP literal would skip the lookup guard.
    return undici.fetch(url, { ...(init as object), redirect: 'error', dispatcher } as never);
  }) as unknown as typeof fetch;
}

/**
 * Why a request to `url` is refused, or null. The connect-time lookup guard never runs for an IP
 * literal (no DNS lookup happens), so a literal is checked here; a name is checked by the guard.
 */
export function refusedModelTarget(url: string, allowed: string[]): string | null {
  const host = normalizeHostname(new URL(url).hostname);
  if (isIP(host) && !isHostAllowlisted(host, allowed) && isBlockedAddress(host)) {
    return `${host} is a private or internal address. An administrator can allow it by adding it to AGENT_MODEL_ALLOWED_HOSTS.`;
  }
  return null;
}

const NETWORK_CODES = new Set(['ENOTFOUND', 'EAI_AGAIN', 'ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT', 'EHOSTUNREACH', 'ENETUNREACH']);
const UNREACHABLE = 'The configured model endpoint is not reachable or not allowed. An administrator can check the API log.';

/**
 * The error text a chat user may see. A refused or unreachable model endpoint is reported generically:
 * its message names the address a host resolved to, which would make the base URL setting an internal
 * DNS and port oracle for an organization admin. The full error is logged server-side by the caller.
 */
export function agentErrorForClient(err: unknown, fallback: string): string {
  for (let e: unknown = err, depth = 0; e && depth < 5; e = (e as { cause?: unknown }).cause, depth++) {
    if (e instanceof BlockedWebhookTargetError) return UNREACHABLE;
    const code = (e as { code?: unknown }).code;
    if (typeof code === 'string' && NETWORK_CODES.has(code)) return UNREACHABLE;
    const msg = e instanceof Error ? e.message : '';
    if (/private or internal address|\b\d{1,3}(\.\d{1,3}){3}\b/.test(msg)) return UNREACHABLE;
  }
  return err instanceof Error ? err.message : fallback;
}

export interface AgentRun {
  model: LanguageModel;
  tools?: ToolSet;
  /** Pass as streamText `instructions`; undefined when the provider takes it in its own settings. */
  instructions?: string;
  close: () => Promise<void>;
}

/** Builds the model and its tools for one chat. Call `close` when the stream ends. */
export async function startAgentRun(config: AgentConfig, mcp: PerfanaMcpSpec, instructions: string): Promise<AgentRun> {
  if (config.provider === 'claude-code') return startClaudeCode(config, mcp, instructions);

  const fetchImpl = config.baseUrl ? await guardedFetch() : undefined;
  const model = await providerModel(config, fetchImpl);
  const { createMCPClient } = await load<typeof import('@ai-sdk/mcp')>('@ai-sdk/mcp');
  // The stdio subpath is not resolvable under apps/api's node10 moduleResolution; typed by hand.
  const { StdioMCPTransport } = await load<{ StdioMCPTransport: new (c: PerfanaMcpSpec) => unknown }>('@ai-sdk/mcp/mcp-stdio');
  const client = await createMCPClient({ transport: new StdioMCPTransport(mcp) as never });
  try {
    const tools = (await client.tools()) as ToolSet;
    return { model, tools, instructions, close: () => client.close() };
  } catch (err) {
    await client.close();
    throw err;
  }
}

async function providerModel(config: AgentConfig, fetchImpl?: typeof fetch): Promise<LanguageModel> {
  const common = { apiKey: config.apiKey, ...(config.baseUrl ? { baseURL: config.baseUrl } : {}), ...(fetchImpl ? { fetch: fetchImpl } : {}) };
  switch (config.provider) {
    case 'anthropic': {
      const { createAnthropic } = await load<typeof import('@ai-sdk/anthropic')>('@ai-sdk/anthropic');
      return createAnthropic(common)(config.model);
    }
    case 'openai': {
      const { createOpenAI } = await load<typeof import('@ai-sdk/openai')>('@ai-sdk/openai');
      return createOpenAI(common)(config.model);
    }
    case 'google': {
      const { createGoogleGenerativeAI } = await load<typeof import('@ai-sdk/google')>('@ai-sdk/google');
      return createGoogleGenerativeAI(common)(config.model);
    }
    case 'openai-compatible': {
      const { createOpenAICompatible } = await load<typeof import('@ai-sdk/openai-compatible')>('@ai-sdk/openai-compatible');
      return createOpenAICompatible({ name: 'custom', baseURL: config.baseUrl!, apiKey: config.apiKey, ...(fetchImpl ? { fetch: fetchImpl } : {}) })(config.model);
    }
    default:
      throw new Error(`Unsupported provider ${config.provider}`);
  }
}

/**
 * Claude Code runs its own agent loop in the bundled CLI; the Perfana MCP server is handed to it as
 * config. Its built-in tools (shell, files, web) are switched off and only `mcp__perfana` is
 * pre-approved under `dontAsk`, so it can reach nothing but Perfana. With an OAuth token it runs
 * in a throwaway HOME so it never reads the host's login or settings.
 */
async function startClaudeCode(config: AgentConfig, mcp: PerfanaMcpSpec, instructions: string): Promise<AgentRun> {
  const { claudeCode } = await load<typeof import('ai-sdk-provider-claude-code')>('ai-sdk-provider-claude-code');
  const sandbox = mkdtempSync(join(tmpdir(), 'perfana-agent-'));
  const env: Record<string, string> = {
    PATH: process.env.PATH ?? '',
    HOME: config.apiKey ? sandbox : (process.env.HOME ?? sandbox),
    // claude.ai connectors (Gmail, Drive, ...) follow the account, not a config file.
    ENABLE_CLAUDEAI_MCP_SERVERS: 'false',
  };
  if (config.apiKey) env.CLAUDE_CODE_OAUTH_TOKEN = config.apiKey;
  const model = claudeCode(config.model, {
    mcpServers: { perfana: { type: 'stdio', ...mcp } },
    // Only the servers named here: no claude.ai connectors or user MCP config from a host login.
    strictMcpConfig: true,
    tools: [],
    allowedTools: ['mcp__perfana'],
    permissionMode: 'dontAsk',
    settingSources: [],
    persistSession: false,
    cwd: sandbox,
    env,
    systemPrompt: instructions,
    maxTurns: 40,
    ...(process.env.AGENT_CLAUDE_EXECUTABLE ? { pathToClaudeCodeExecutable: process.env.AGENT_CLAUDE_EXECUTABLE } : {}),
  });
  return { model, close: async () => rmSync(sandbox, { recursive: true, force: true }) };
}
