import { ConfigService } from '@nestjs/config';
import { resolveRedisConnection, RedisConnectionSettings } from '@perfana/shared/config/redis';

export { redactRedisUrl } from '@perfana/shared/config/redis';

/**
 * Where the API's Redis is. Every API Redis client — BullMQ queues and workers, the
 * throttler, job progress, realtime pub/sub and both Socket.IO adapters — goes through
 * this, so they cannot disagree: `REDIS_URL` when set (with `REDIS_PASSWORD` / `REDIS_DB`
 * filling in what it leaves out), otherwise `REDIS_HOST` / `REDIS_PORT` / `REDIS_PASSWORD`
 * / `REDIS_DB`. The same rule as the worker and perfana-report; see
 * `packages/shared/src/config/redis.ts`.
 *
 * Read through ConfigService rather than process.env so a test can supply the values.
 * `REDIS_URL` must stay out of the Joi schema's defaults, or it would always win.
 */
export function redisConnectionFromConfig(configService: Pick<ConfigService, 'get'>): RedisConnectionSettings {
  const get = (key: string): string | undefined => {
    const value = configService.get<string | number>(key);
    return value === undefined || value === null ? undefined : String(value);
  };
  return resolveRedisConnection({
    REDIS_URL: get('REDIS_URL'),
    REDIS_HOST: get('REDIS_HOST'),
    REDIS_PORT: get('REDIS_PORT'),
    REDIS_PASSWORD: get('REDIS_PASSWORD'),
    REDIS_DB: get('REDIS_DB'),
  });
}
