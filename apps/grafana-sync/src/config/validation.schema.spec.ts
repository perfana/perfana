import { validationSchema } from './validation.schema';

// @nestjs/config validates with these options unless validationOptions overrides them
// (app.module.ts does not).
const NEST_CONFIG_OPTIONS = { allowUnknown: true, abortEarly: false };
const base = {
  DB_HOST: 'localhost',
  DB_USERNAME: 'u',
  DB_PASSWORD: 'p',
  DB_NAME: 'd',
  ENCRYPTION_KEY: 'a'.repeat(64),
};
const validate = (env: Record<string, string>) =>
  validationSchema.validate({ ...base, ...env }, NEST_CONFIG_OPTIONS);

describe('grafana-sync validationSchema', () => {
  // Value: protects=DB_SSL=require (shared with API/worker) boots grafana-sync and defaults to 'false'; fails_when=DB_SSL is dropped from the schema's allowed values or its default changes; why_new=schema had no spec; seam=none; no_claim=does not prove TypeORM receives the ssl option
  it('accepts every shared DB_SSL value, defaults it to false, and refuses others', () => {
    for (const DB_SSL of ['true', 'false', 'require']) {
      expect(validate({ DB_SSL }).error).toBeUndefined();
    }
    expect(validate({}).value.DB_SSL).toBe('false');
    expect(validate({ DB_SSL: 'yes' }).error?.message).toMatch(/DB_SSL/);
  });

  // Value: protects=a deploy still setting removed variables (GRAFANA_USE_DB_DIRECT_ACCESS=true w/o MySQL host, *_INTERVAL) and API LOG_LEVEL=verbose keeps booting; fails_when=a removed key's when()-rule returns or unknown keys are refused; why_new=no spec; seam=none; no_claim=does not check other services
  it('keeps booting on an old env file that still sets the removed variables', () => {
    const { error } = validate({
      GRAFANA_USE_DB_DIRECT_ACCESS: 'true',
      GRAFANA_MAX_SERIES: '2',
      GRAFANA_PG_HOST: 'db.example.com',
      SANITY_CHECKER_INTERVAL: '1',
      TESTRUN_SANITY_CHECKER_INTERVAL: '1',
      LOG_LEVEL: 'verbose',
    });
    expect(error).toBeUndefined();
  });
});
