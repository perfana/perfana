import { resolveCorsOrigins, DEFAULT_FRONTEND_URL } from './cors.config';
import { envValidationOptions } from './env.validation';

const from = (values: Record<string, string | undefined>) => (key: string) => values[key];

describe('resolveCorsOrigins', () => {
  it('uses CORS_ALLOWED_ORIGINS when it names origins', () => {
    expect(resolveCorsOrigins(from({ CORS_ALLOWED_ORIGINS: 'https://a.example, https://b.example', FRONTEND_URL: 'https://c' })))
      .toEqual(['https://a.example', 'https://b.example']);
  });

  it('falls back to FRONTEND_URL when CORS_ALLOWED_ORIGINS is unset or blank', () => {
    expect(resolveCorsOrigins(from({ FRONTEND_URL: 'https://perfana.example' }))).toEqual(['https://perfana.example']);
    expect(resolveCorsOrigins(from({ CORS_ALLOWED_ORIGINS: ' , ', FRONTEND_URL: 'https://perfana.example' })))
      .toEqual(['https://perfana.example']);
  });

  it('falls back to the default frontend URL when neither is set', () => {
    expect(resolveCorsOrigins(from({}))).toEqual([DEFAULT_FRONTEND_URL]);
  });
});

/**
 * The fallback above is only reachable if the schema does not default CORS_ALLOWED_ORIGINS:
 * @nestjs/config assigns every validated value, defaults included, to process.env.
 */
describe('env schema and shared settings', () => {
  const base = {
    DB_HOST: 'h', DB_USERNAME: 'u', DB_PASSWORD: 'p', DB_NAME: 'd',
    KEYCLOAK_URL: 'http://localhost:8080', KEYCLOAK_REALM: 'r',
  };
  const validate = (env: Record<string, string>) =>
    envValidationOptions.validationSchema.validate({ ...base, ...env }, envValidationOptions.validationOptions);

  it('gives CORS_ALLOWED_ORIGINS and REDIS_URL no default', () => {
    const { error, value } = validate({});
    expect(error).toBeUndefined();
    expect(value.CORS_ALLOWED_ORIGINS).toBeUndefined();
    expect(value.REDIS_URL).toBeUndefined();
  });

  it('boots without KEYCLOAK_CLIENT_ID or ENCRYPTION_KEY', () => {
    expect(validate({}).error).toBeUndefined();
  });

  it('refuses a malformed ENCRYPTION_KEY but accepts a valid or empty one', () => {
    expect(validate({ ENCRYPTION_KEY: 'not-hex' }).error?.message).toMatch(/ENCRYPTION_KEY must be a 64-character hex/);
    expect(validate({ ENCRYPTION_KEY: 'a'.repeat(64) }).error).toBeUndefined();
    expect(validate({ ENCRYPTION_KEY: '' }).error).toBeUndefined();
  });

  it('converts JOB_PROGRESS_STALE_THRESHOLD_MS to a number', () => {
    expect(validate({ JOB_PROGRESS_STALE_THRESHOLD_MS: '120000' }).value.JOB_PROGRESS_STALE_THRESHOLD_MS).toBe(120000);
  });

  it('accepts the DB_SSL values every service shares', () => {
    for (const DB_SSL of ['true', 'false', 'require']) expect(validate({ DB_SSL }).error).toBeUndefined();
  });
});
