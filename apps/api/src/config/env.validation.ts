import * as Joi from 'joi';

/**
 * Environment variable validation schema using Joi
 * This ensures all required configuration is present and valid before app startup
 */
const envValidationSchema = Joi.object({
  // Application Configuration
  NODE_ENV: Joi.string()
    .valid('development', 'production', 'test')
    .default('development')
    .description('Application environment'),
  PORT: Joi.number()
    .port()
    .default(3001)
    .description('Server port'),

  // Database Configuration
  DB_HOST: Joi.string()
    .required()
    .description('PostgreSQL database host'),
  DB_PORT: Joi.number()
    .port()
    .default(5432)
    .description('PostgreSQL database port'),
  DB_USERNAME: Joi.string()
    .required()
    .description('PostgreSQL database username'),
  DB_PASSWORD: Joi.string()
    .required()
    .min(1)
    .description('PostgreSQL database password'),
  DB_NAME: Joi.string()
    .required()
    .description('PostgreSQL database name'),
  DB_SSL: Joi.string()
    .valid('true', 'false', 'require')
    .default('false')
    .description('PostgreSQL SSL mode'),
  DB_ENABLE_RLS_ROLE: Joi.string()
    .valid('true', 'false')
    .default('false')
    .description('Enable RLS role enforcement via perfana_app role in middleware queryRunner'),

  // Keycloak Configuration
  KEYCLOAK_URL: Joi.string()
    .uri()
    .required()
    .description('Keycloak server URL'),
  KEYCLOAK_REALM: Joi.string()
    .required()
    .description('Keycloak realm name'),
  // No runtime code reads KEYCLOAK_CLIENT_ID: the guards verify tokens against the realm's
  // JWKS and do not check `aud` (see websocket-auth.guard.ts). Optional, so an existing env
  // file that sets it still validates. KEYCLOAK_CLIENT_SECRET, KEYCLOAK_POLICY_ENFORCEMENT and
  // KEYCLOAK_TOKEN_VALIDATION were validated here for years and never read anywhere; they are
  // no longer in the schema (allowUnknown keeps an env file that still sets them booting).
  KEYCLOAK_CLIENT_ID: Joi.string()
    .optional()
    .description('Keycloak client ID (deprecated: not read by the API)'),

  // Redis Configuration (for BullMQ and realtime features).
  // Every API Redis client resolves through redisConnectionFromConfig (config/redis.config.ts):
  // REDIS_URL when set, otherwise REDIS_HOST/REDIS_PORT/REDIS_PASSWORD/REDIS_DB. REDIS_URL must
  // keep NO default here — @nestjs/config writes defaults into process.env, and a default would
  // make it win over the parts in every deployment.
  REDIS_URL: Joi.string()
    .pattern(/^rediss?:\/\//)
    .allow('')
    // Joi's default pattern message repeats the value, password included, and @nestjs/config
    // throws it at boot. Never echo the URL.
    .messages({ 'string.pattern.base': 'REDIS_URL must start with redis:// or rediss://' })
    .description('Redis URL, redis://host:port[/db] with any user and password before the host; overrides REDIS_HOST/REDIS_PORT when set'),
  REDIS_DB: Joi.number()
    .integer()
    .min(0)
    .description('Redis database index (default 0), used when REDIS_URL names none'),
  REDIS_HOST: Joi.string()
    .default('127.0.0.1')
    .description('Redis server host'),
  REDIS_PORT: Joi.number()
    .port()
    .default(6379)
    .description('Redis server port'),
  REDIS_PASSWORD: Joi.string()
    .allow('')
    .default('')
    .description('Redis password (optional)'),

  // API Key Cache Configuration
  API_KEY_CACHE_ENABLED: Joi.string()
    .valid('true', 'false')
    .default('true')
    .description('Enable API key caching with Redis'),
  API_KEY_CACHE_TTL_SECONDS: Joi.number()
    .positive()
    .default(600)
    .description('API key cache TTL in seconds (default: 600 = 10 minutes)'),

  // Optional CORS Configuration
  // No default, on purpose: @nestjs/config writes validated defaults into process.env, so a
  // default here made CORS_ALLOWED_ORIGINS always set and the documented FRONTEND_URL fallback
  // (resolveCorsOrigins, config/cors.config.ts) unreachable.
  CORS_ALLOWED_ORIGINS: Joi.string()
    .allow('')
    .optional()
    .description('Comma-separated list of allowed CORS origins; unset means FRONTEND_URL'),
  FRONTEND_URL: Joi.string()
    .default('http://localhost:4001')
    .description('Frontend URL for CORS fallback and Socket.IO'),

  // Optional Logging
  LOG_LEVEL: Joi.string()
    .valid('error', 'warn', 'info', 'debug', 'verbose')
    .default('info')
    .description('Application log level'),

  // Provisioning Configuration
  PROVISIONING_ENABLED: Joi.string()
    .valid('true', 'false')
    .default('true')
    .description('Enable YAML-based provisioning on startup'),
  PROVISIONING_DIR: Joi.string()
    .default('/data/provisioning')
    .description('Path to directory containing provisioning YAML files'),

  // Log Viewer Configuration
  LOG_VIEWER_ENABLED: Joi.string()
    .valid('true', 'false')
    .default('false')
    .description('Enable log viewer feature for admin access to Docker logs'),
  LOG_VIEWER_COMPOSE_PROJECT: Joi.string()
    .default('perfana')
    .description('Docker Compose project name for log viewer'),
  SUT_TRANSFER_ENABLED: Joi.string()
    .valid('true', 'false')
    .default('false')
    .description('Enable admin SUT export/import feature (exports production data to a file)'),
  JTL_UPLOAD_ENABLED: Joi.string()
    .valid('true', 'false')
    .default('false')
    .description('Enable the JTL zip upload endpoint (POST /test-runs/jtl-upload); the web button needs NEXT_PUBLIC_JTL_UPLOAD_ENABLED too'),

  // Encryption of stored credentials (packages/shared/src/utils/encryption.ts). Optional here,
  // unlike the worker and grafana-sync, because most of the API runs without it and several test
  // setups boot without one; main.ts logs a WARN at boot when it is unset. A value that IS set
  // must be usable, so a malformed key refuses to boot rather than failing on first use.
  ENCRYPTION_KEY: Joi.string()
    .pattern(/^[0-9a-fA-F]{64}$/)
    .allow('')
    .optional()
    .messages({ 'string.pattern.base': 'ENCRYPTION_KEY must be a 64-character hex string (32 bytes)' })
    .description('64-character hex key that encrypts stored credentials'),

  // Realtime job progress: an in-memory active job older than this is treated as expired.
  // Listed so it arrives as a number; JobProgressService also accepts a numeric string.
  JOB_PROGRESS_STALE_THRESHOLD_MS: Joi.number()
    .integer()
    .positive()
    .optional()
    .description('Stale threshold for in-memory job progress, ms (default: the worker lock TTL)'),

  // Health Check Configuration
  HEALTH_HEAP_THRESHOLD_MB: Joi.number()
    .positive()
    .default(1500)
    .description('Health check heap memory threshold in MB'),
  HEALTH_RSS_THRESHOLD_MB: Joi.number()
    .positive()
    .default(3000)
    .description('Health check RSS memory threshold in MB'),
});

/**
 * Validation options for ConfigModule
 */
export const envValidationOptions = {
  validationSchema: envValidationSchema,
  validationOptions: {
    // Allow unknown environment variables (system env vars)
    allowUnknown: true,
    // Stop immediately on first error
    abortEarly: false,
  },
};
