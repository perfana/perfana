import * as Joi from 'joi';

export const validationSchema = Joi.object({
  // Database
  DB_HOST: Joi.string().required(),
  DB_PORT: Joi.number().default(5432),
  DB_USERNAME: Joi.string().required(),
  DB_PASSWORD: Joi.string().required(),
  DB_NAME: Joi.string().required(),
  // 'true' or 'require' enable TLS; see parseSslConfig in @perfana/shared/config.
  DB_SSL: Joi.string().valid('true', 'false', 'require').default('false'),

  // Grafana Sync
  GRAFANA_SYNC_INTERVAL: Joi.number().min(1000).default(30000),
  GRAFANA_PROPAGATE_TEMPLATE_UPDATES: Joi.boolean().default(false),

  // Removed (read by nothing): GRAFANA_MAX_SERIES, GRAFANA_PROMETHEUS_QUERY_RANGE_DAYS,
  // GRAFANA_USE_DB_DIRECT_ACCESS, GRAFANA_MYSQL_*, GRAFANA_PG_*. Grafana is reached through its
  // HTTP API only. Unknown keys are allowed, so a deploy still setting them keeps booting.

  // Sanity Checkers
  TESTRUN_SANITY_CHECKER_ENABLED: Joi.boolean().default(false),
  TESTRUN_SANITY_CHECKER_DELAY_MINUTES: Joi.number().min(1).default(10),
  SANITY_CHECKER_ENABLED: Joi.boolean().default(false),
  // The schedules are fixed @Cron expressions (every 5 min / hourly); the old
  // TESTRUN_SANITY_CHECKER_INTERVAL and SANITY_CHECKER_INTERVAL were never read.

  // Logging
  LOG_LEVEL: Joi.string().valid('error', 'warn', 'log', 'info', 'debug', 'verbose').default('info'),
  NODE_ENV: Joi.string().valid('development', 'production', 'test').default('development'),

  // Encryption (required for reading encrypted Grafana credentials)
  ENCRYPTION_KEY: Joi.string()
    .pattern(/^[0-9a-fA-F]{64}$/)
    .required()
    .description('64-character hex string for encrypting/decrypting sensitive data'),

  // Auto-configuration
  AUTO_CONFIG_ENABLED: Joi.boolean().default(true),

  // Application
  PORT: Joi.number().default(3002),
});
