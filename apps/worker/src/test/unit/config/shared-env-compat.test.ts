/**
 * Settings one env file shares with the API: the worker must boot on the API's values and
 * read them the same way. LOG_LEVEL=verbose used to exit the worker at boot; REDIS_URL used
 * to reach only the realtime publisher, so the worker's queues and the API's could sit on
 * different Redis instances.
 *
 * Same harness as adapt-min-sample-count-env.test.ts: loadConfig() caches at module level
 * and exits on a ZodError, so each case re-imports and stubs exit.
 */
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

vi.mock('dotenv', () => ({ default: { config: () => ({}) } }));

const REQUIRED = {
  LOG_LEVEL: 'info',
  DB_HOST: 'localhost',
  DB_USERNAME: 'u',
  DB_PASSWORD: 'p',
  DB_NAME: 'd',
  ENCRYPTION_KEY: 'a'.repeat(64),
};
const TOUCHED = [...Object.keys(REQUIRED), 'REDIS_URL', 'REDIS_HOST', 'REDIS_PORT', 'REDIS_PASSWORD', 'REDIS_DB'];
const saved: Record<string, string | undefined> = {};

beforeEach(() => {
  for (const k of TOUCHED) saved[k] = process.env[k];
  Object.assign(process.env, REQUIRED);
  for (const k of ['REDIS_URL', 'REDIS_HOST', 'REDIS_PORT', 'REDIS_PASSWORD', 'REDIS_DB']) delete process.env[k];
  vi.resetModules();
});

afterEach(() => {
  for (const [k, v] of Object.entries(saved)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  vi.restoreAllMocks();
});

async function loadConfig() {
  vi.spyOn(process, 'exit').mockImplementation((() => {
    throw new Error('exit');
  }) as never);
  vi.spyOn(console, 'error').mockImplementation(() => {});
  const mod = await vi.importActual<typeof import('../../../config/environment.js')>(
    '../../../config/environment.js',
  );
  return mod.loadConfig();
}

describe('LOG_LEVEL', () => {
  test.each([
    ['verbose', 'debug'],
    ['log', 'info'],
    ['warn', 'warn'],
  ])('%s boots as %s', async (given, expected) => {
    process.env.LOG_LEVEL = given;
    expect((await loadConfig()).LOG_LEVEL).toBe(expected);
  });
});

describe('Redis', () => {
  test('defaults to 127.0.0.1:6379 db 0', async () => {
    const c = await loadConfig();
    expect([c.REDIS_HOST, c.REDIS_PORT, c.REDIS_PASSWORD, c.REDIS_DB]).toEqual(['127.0.0.1', 6379, undefined, 0]);
  });

  test('REDIS_URL overrides the parts, as it does in the API', async () => {
    process.env.REDIS_HOST = 'ignored';
    process.env.REDIS_URL = 'redis://:pw@cache:6390/2';
    const c = await loadConfig();
    expect([c.REDIS_HOST, c.REDIS_PORT, c.REDIS_PASSWORD, c.REDIS_DB]).toEqual(['cache', 6390, 'pw', 2]);
  });

  test('without REDIS_URL the parts are used, password included', async () => {
    process.env.REDIS_HOST = 'redis';
    process.env.REDIS_PASSWORD = 'pw';
    const c = await loadConfig();
    expect([c.REDIS_HOST, c.REDIS_PASSWORD, c.REDIS_URL]).toEqual(['redis', 'pw', 'redis://:pw@redis:6379']);
  });
});
