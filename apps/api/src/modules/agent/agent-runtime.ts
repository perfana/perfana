import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import type { Instructions, LanguageModel, LanguageModelMiddleware, ToolSet } from 'ai';
import { isIP } from 'node:net';
import { createGuardedLookup, isBlockedAddress } from '../notifications/webhook-target-guard';
import { isHostAllowlisted, normalizeHostname, parseAllowedHosts } from '../../common/security';
import type { AgentConfig } from './agent-config';
import { AgentInstructions, joinInstructions } from './performance-engineer.skill';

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

/**
 * The stdio MCP server spec for one chat: the user's token, never a service credential. `withSkills`
 * adds the load_skill tool, which only a chat with custom skills in its instructions can use.
 */
export function perfanaMcpSpec(bearerToken: string, apiUrl: string, webUrl: string, withSkills = false): PerfanaMcpSpec {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const entry = process.env.AGENT_MCP_ENTRY || join(dirname(require.resolve('@perfana/mcp/package.json')), 'dist', 'index.js');
  return {
    command: process.execPath,
    args: [entry],
    env: { PERFANA_API_URL: apiUrl, PERFANA_API_KEY: bearerToken, PERFANA_WEB_URL: webUrl, PERFANA_AGENT: '1', ...(withSkills ? { PERFANA_AGENT_SKILLS: '1' } : {}) },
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

const UNREACHABLE = 'The agent could not reach the model, or the model endpoint is not allowed. An administrator can check the API log.';

/**
 * The error text a chat user may see. Allowlist, not denylist: only a message the model provider
 * sent back with an HTTP status (the AI SDK's APICallError carries `statusCode`) is shown, e.g. an
 * invalid API key. Everything else (DNS, refused or reset connections, TLS errors naming a
 * certificate's hosts, the address guard) is reported generically, because its text can name what a
 * host resolved to and turn the base URL setting into an internal network oracle for an
 * organization admin. RetryError wraps the real error in `lastError` / `errors`, so those are walked
 * along with `cause`. The caller logs the full error server-side.
 */
export function agentErrorForClient(err: unknown): string {
  const queue: unknown[] = [err];
  for (let seen = 0; queue.length > 0 && seen < 20; seen++) {
    const e = queue.shift() as { statusCode?: unknown; message?: unknown; cause?: unknown; lastError?: unknown; errors?: unknown };
    if (!e || typeof e !== 'object') continue;
    if (typeof e.statusCode === 'number' && typeof e.message === 'string' && e.message
      && !/private or internal address|\b\d{1,3}(\.\d{1,3}){3}\b/.test(e.message)) {
      return e.message;
    }
    queue.push(e.lastError, e.cause, ...(Array.isArray(e.errors) ? e.errors : []));
  }
  return UNREACHABLE;
}

export interface AgentRun {
  model: LanguageModel;
  tools?: ToolSet;
  /** Pass as streamText `instructions`; undefined when the provider takes it in its own settings. */
  instructions?: Instructions;
  close: () => Promise<void>;
}

/** Builds the model and its tools for one chat. Call `close` when the stream ends. */
export async function startAgentRun(config: AgentConfig, mcp: PerfanaMcpSpec, instructions: AgentInstructions): Promise<AgentRun> {
  if (config.provider === 'claude-code') return startClaudeCode(config, mcp, joinInstructions(instructions));

  const fetchImpl = config.baseUrl ? await guardedFetch() : undefined;
  const model = await providerModel(config, fetchImpl);
  const { createMCPClient } = await load<typeof import('@ai-sdk/mcp')>('@ai-sdk/mcp');
  // The stdio subpath is not resolvable under apps/api's node10 moduleResolution; typed by hand.
  const { StdioMCPTransport } = await load<{ StdioMCPTransport: new (c: PerfanaMcpSpec) => unknown }>('@ai-sdk/mcp/mcp-stdio');
  const client = await createMCPClient({ transport: new StdioMCPTransport(mcp) as never });
  try {
    const tools = (await client.tools()) as ToolSet;
    return { model, tools, instructions: instructionsFor(config.provider, instructions), close: () => client.close() };
  } catch (err) {
    await client.close();
    throw err;
  }
}

const CACHE_MARK = { anthropic: { cacheControl: { type: 'ephemeral' as const } } };

/**
 * Claude caches a prompt only up to a marker, and tools come before the instructions, so a marker on
 * the shared instructions caches both for every chat in the organization. Other providers get the
 * one text they always got.
 */
export function instructionsFor(provider: AgentConfig['provider'], instructions: AgentInstructions): Instructions {
  if (provider !== 'anthropic') return joinInstructions(instructions);
  return [
    { role: 'system', content: instructions.shared, providerOptions: CACHE_MARK },
    { role: 'system', content: instructions.context },
  ];
}

/**
 * Marks the end of the conversation on every model call, so the next call of the same answer reads
 * everything before its new tool results from the cache. A middleware and not `prepareStep`, whose
 * messages carry over to later steps: the marks would pile up past the four Claude accepts. Explicit
 * marks and not the request-level setting, which a proxy in front of Amazon Bedrock refuses.
 */
export const cacheConversation: LanguageModelMiddleware = {
  specificationVersion: 'v4',
  transformParams: async ({ params }) => {
    const last = params.prompt.at(-1);
    if (!last || last.role === 'system') return params;
    const marked = { ...last, providerOptions: { ...last.providerOptions, anthropic: { ...last.providerOptions?.anthropic, ...CACHE_MARK.anthropic } } };
    return { ...params, prompt: [...params.prompt.slice(0, -1), marked] };
  },
};

async function providerModel(config: AgentConfig, fetchImpl?: typeof fetch): Promise<LanguageModel> {
  const common = { apiKey: config.apiKey, ...(config.baseUrl ? { baseURL: config.baseUrl } : {}), ...(fetchImpl ? { fetch: fetchImpl } : {}) };
  switch (config.provider) {
    case 'anthropic': {
      const { createAnthropic } = await load<typeof import('@ai-sdk/anthropic')>('@ai-sdk/anthropic');
      const { wrapLanguageModel } = await load<typeof import('ai')>('ai');
      return wrapLanguageModel({ model: createAnthropic(common)(config.model), middleware: cacheConversation });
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
