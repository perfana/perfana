import { ConfigService } from '@nestjs/config';
import { resolveRedisConnection } from '@perfana/shared/config/redis';

/**
 * The Redis URL every perfana-report client uses (PDF queue, Confluence render, health check).
 * Same rule as the API and worker (`packages/shared/src/config/redis.ts`): `REDIS_URL` when set,
 * otherwise `REDIS_HOST` / `REDIS_PORT` / `REDIS_PASSWORD` / `REDIS_DB`. Before this the service
 * built `redis://host:port` and dropped `REDIS_PASSWORD`, so it could not reach a Redis that
 * requires a password.
 */
export function redisUrlFromConfig(
  configService: Pick<ConfigService, 'get'>
): string {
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
  }).url;
}
