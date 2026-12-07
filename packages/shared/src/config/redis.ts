/**
 * One rule for where Redis is, shared by every service.
 *
 * Before this, the API's BullMQ queues and throttler read `REDIS_URL` only, its Socket.IO
 * adapters read `REDIS_HOST`/`REDIS_PORT`/`REDIS_PASSWORD` only, perfana-report read
 * `REDIS_HOST`/`REDIS_PORT` and dropped the password, and the worker's queues read the parts
 * while its realtime publisher preferred `REDIS_URL`. A deployment that set one form could
 * end up with services talking to different Redis instances — jobs enqueued that no worker
 * ever sees — or with an unauthenticated client against a password-protected Redis.
 *
 * The rule:
 *   1. `REDIS_URL`, when set and non-blank, wins. Its host, port, user and database are used
 *      as written; when it carries no password, `REDIS_PASSWORD` is added to it, and when it
 *      names no database, `REDIS_DB` is used.
 *   2. Otherwise the parts: `REDIS_HOST` (default 127.0.0.1), `REDIS_PORT` (6379),
 *      `REDIS_PASSWORD` (none) and `REDIS_DB` (0).
 *
 * Pass the RAW environment (`process.env`), not a validated config: a schema default for
 * `REDIS_URL` would make rule 1 always win.
 */

export const DEFAULT_REDIS_HOST = '127.0.0.1';
export const DEFAULT_REDIS_PORT = 6379;

export interface RedisConnectionSettings {
  host: string;
  port: number;
  username?: string;
  password?: string;
  db: number;
  /** `rediss://` — TLS. Only the URL-based clients (API, perfana-report) honour it. */
  tls: boolean;
  /** The same connection as a URL, password included. Log it through `redactRedisUrl`. */
  url: string;
  /** Which form the settings came from, for a boot log line. */
  source: 'REDIS_URL' | 'REDIS_HOST';
}

type Env = Record<string, string | undefined>;

const nonBlank = (value: string | undefined): string | undefined => {
  const trimmed = value?.trim();
  return trimmed ? trimmed : undefined;
};

const parseIntOr = (value: string | undefined, fallback: number): number => {
  const parsed = Number.parseInt(value ?? '', 10);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
};

const buildUrl = (s: Omit<RedisConnectionSettings, 'url' | 'source'>): string => {
  const scheme = s.tls ? 'rediss' : 'redis';
  const user = s.username ? encodeURIComponent(s.username) : '';
  const auth = s.password !== undefined ? `${user}:${encodeURIComponent(s.password)}@` : user ? `${user}@` : '';
  const host = s.host.includes(':') && !s.host.startsWith('[') ? `[${s.host}]` : s.host;
  const db = s.db ? `/${s.db}` : '';
  return `${scheme}://${auth}${host}:${s.port}${db}`;
};

export function resolveRedisConnection(env: Env = process.env): RedisConnectionSettings {
  const envPassword = nonBlank(env.REDIS_PASSWORD) !== undefined ? env.REDIS_PASSWORD : undefined;
  const envDb = parseIntOr(env.REDIS_DB, 0);
  const rawUrl = nonBlank(env.REDIS_URL);

  if (rawUrl) {
    let parsed: URL;
    let urlUsername: string | undefined;
    let urlPassword: string | undefined;
    try {
      parsed = new URL(rawUrl);
      // Inside the try: a raw '%' in the credentials passes new URL() but makes
      // decodeURIComponent throw a bare URIError that never names REDIS_URL.
      urlUsername = parsed.username ? decodeURIComponent(parsed.username) : undefined;
      urlPassword = parsed.password ? decodeURIComponent(parsed.password) : undefined;
    } catch {
      // Never echo the value: it may carry a password.
      throw new Error('REDIS_URL is not a valid URL (expected redis://host:port[/db], with any user and password before the host)');
    }
    if (parsed.protocol !== 'redis:' && parsed.protocol !== 'rediss:') {
      throw new Error(`REDIS_URL must use redis:// or rediss://, got ${parsed.protocol}//`);
    }
    const dbSegment = parsed.pathname.replace(/^\//, '');
    const settings = {
      host: parsed.hostname.replace(/^\[|\]$/g, '') || DEFAULT_REDIS_HOST,
      port: parseIntOr(parsed.port, DEFAULT_REDIS_PORT),
      username: urlUsername,
      password: urlPassword ?? envPassword,
      db: dbSegment ? parseIntOr(dbSegment, envDb) : envDb,
      tls: parsed.protocol === 'rediss:',
    };
    return { ...settings, url: buildUrl(settings), source: 'REDIS_URL' };
  }

  const settings = {
    host: nonBlank(env.REDIS_HOST) ?? DEFAULT_REDIS_HOST,
    port: parseIntOr(env.REDIS_PORT, DEFAULT_REDIS_PORT),
    username: undefined,
    password: envPassword,
    db: envDb,
    tls: false,
  };
  return { ...settings, url: buildUrl(settings), source: 'REDIS_HOST' };
}

/** A Redis URL with its credentials masked, for logs. */
export function redactRedisUrl(url: string): string {
  return url.replace(/:\/\/[^@/]*@/, '://***@');
}
