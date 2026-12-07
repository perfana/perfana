import { redisConnectionFromConfig } from './redis.config';

const configOf = (values: Record<string, unknown>) => ({
  get: <T>(key: string) => values[key] as T,
});

describe('redisConnectionFromConfig', () => {
  it('derives the URL from REDIS_HOST/PORT/PASSWORD when REDIS_URL is unset (the Joi defaults included)', () => {
    // What ConfigService returns with only the schema defaults: host 127.0.0.1, port as a number, password ''.
    const r = redisConnectionFromConfig(configOf({ REDIS_HOST: '127.0.0.1', REDIS_PORT: 6379, REDIS_PASSWORD: '' }));
    expect(r.url).toBe('redis://127.0.0.1:6379');
    expect(r.password).toBeUndefined();
  });

  it('gives BullMQ the same Redis the Socket.IO adapters used to read, password included', () => {
    const r = redisConnectionFromConfig(configOf({ REDIS_HOST: 'redis', REDIS_PORT: 6380, REDIS_PASSWORD: 's3cret' }));
    expect(r.url).toBe('redis://:s3cret@redis:6380');
  });

  it('prefers REDIS_URL, and fills in REDIS_PASSWORD when the URL carries none', () => {
    const r = redisConnectionFromConfig(
      configOf({ REDIS_URL: 'redis://cache:6379', REDIS_HOST: '127.0.0.1', REDIS_PORT: 6379, REDIS_PASSWORD: 'pw' }),
    );
    expect(r.url).toBe('redis://:pw@cache:6379');
  });
});
