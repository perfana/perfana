import { redisUrlFromConfig } from './redis.config';

const configOf = (values: Record<string, unknown>) => ({
  get: <T>(key: string) => values[key] as T,
});

describe('redisUrlFromConfig', () => {
  it('includes REDIS_PASSWORD, which the service used to drop', () => {
    expect(
      redisUrlFromConfig(
        configOf({
          REDIS_HOST: 'redis',
          REDIS_PORT: '6379',
          REDIS_PASSWORD: 'pw',
        })
      )
    ).toBe('redis://:pw@redis:6379');
  });

  it('prefers REDIS_URL, as the API does', () => {
    expect(
      redisUrlFromConfig(
        configOf({ REDIS_URL: 'redis://cache:6390', REDIS_HOST: 'redis' })
      )
    ).toBe('redis://cache:6390');
  });

  it('defaults to 127.0.0.1:6379', () => {
    expect(redisUrlFromConfig(configOf({}))).toBe('redis://127.0.0.1:6379');
  });
});
