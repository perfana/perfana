/**
 * Value: protects=the worker's realtime publisher resolves Redis by the shared rule (parts incl. password+db; REDIS_URL wins) so it publishes to the Redis the API subscribes on; fails_when=the factory drops REDIS_DB/password or reverts to its own REDIS_URL-vs-default branch; why_new=module had no test; seam=none; no_claim=does not open a Redis connection
 */
import { describe, expect, test, vi } from 'vitest';
import 'reflect-metadata';

const ctorArgs: unknown[][] = [];
vi.mock('@perfana/shared/realtime', () => ({
  RealtimePublisherService: class {
    constructor(...args: unknown[]) {
      ctorArgs.push(args);
    }
  },
}));

import { RealtimeModule } from './realtime.module.js';

type FactoryProvider = { useFactory: (cfg: { get: (k: string) => string | undefined }) => unknown };

function buildPublisher(env: Record<string, string>) {
  const providers = Reflect.getMetadata('providers', RealtimeModule) as FactoryProvider[];
  const provider = providers.find((p) => typeof p.useFactory === 'function');
  if (!provider) {
    throw new Error('RealtimeModule has no factory provider');
  }
  ctorArgs.length = 0;
  provider.useFactory({ get: (k: string) => env[k] });
  return ctorArgs[0];
}

describe('RealtimeModule publisher', () => {
  test('resolves Redis like the worker queues: the parts when REDIS_URL is unset, else REDIS_URL', () => {
    expect(buildPublisher({ REDIS_HOST: 'redis', REDIS_PORT: '6380', REDIS_PASSWORD: 'pw', REDIS_DB: '2' })).toEqual([
      'redis://:pw@redis:6380/2',
      'pw',
    ]);
    // REDIS_URL wins over the parts, with REDIS_PASSWORD added when the URL has none.
    expect(buildPublisher({ REDIS_URL: 'redis://cache:6379', REDIS_HOST: 'redis', REDIS_PASSWORD: 'pw' })).toEqual([
      'redis://:pw@cache:6379',
      'pw',
    ]);
  });
});
