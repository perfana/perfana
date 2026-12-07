import { z } from 'zod';
import { DEFAULT_ADAPT_MIN_SAMPLE_COUNT } from '../constants/adapt.js';
import dotenv from 'dotenv';
import { redactRedisUrl, resolveRedisConnection } from '@perfana/shared/config/redis';

// Load .env file if it exists
dotenv.config();

// Note: Cannot use logger here due to circular dependency
// Logger initialization depends on config, config initialization happens here

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  // The API accepts 'verbose' (and grafana-sync 'log' as well), so one shared env file used to
  // stop the worker at boot. Pino has no 'verbose'; the nearest level is 'debug', and 'log' is info.
  LOG_LEVEL: z.preprocess(
    (value) => (value === 'verbose' ? 'debug' : value === 'log' ? 'info' : value),
    z.enum(['debug', 'info', 'warn', 'error']).default('info'),
  ),

  // Database Configuration (matches API and grafana-sync services)
  DB_HOST: z.string({
    required_error: 'DB_HOST is required'
  }),
  DB_PORT: z.coerce.number().default(5432),
  DB_USERNAME: z.string({
    required_error: 'DB_USERNAME is required'
  }),
  DB_PASSWORD: z.string({
    required_error: 'DB_PASSWORD is required'
  }),
  DB_NAME: z.string({
    required_error: 'DB_NAME is required'
  }),
  DB_SSL: z.string().default('false'), // 'true' or 'require' enable TLS (cert validated unless DB_SSL_REJECT_UNAUTHORIZED=false); see parseSslConfig

  // Grafana credentials come from the grafana_instances table, not from env vars.

  // Redis Configuration
  // Resolved in loadConfig() by the shared rule (packages/shared/src/config/redis.ts): REDIS_URL,
  // when set, overrides the four parts below, exactly as in the API and perfana-report. No default:
  // a default would make it win everywhere. After loadConfig() it holds the effective URL.
  REDIS_URL: z.string().optional(),
  REDIS_HOST: z.string().default('127.0.0.1'),
  REDIS_PORT: z.coerce.number().default(6379),
  REDIS_PASSWORD: z.string().optional(),
  REDIS_DB: z.coerce.number().default(0),

  // Worker Concurrency Configuration
  // Reduced from 5 to 2: each analyze job runs heavy CTEs (Statistics, ADAPT)
  // that hold connections for 1-4 minutes. 5 concurrent jobs saturated PostgreSQL.
  // See: 2026-03-26 write starvation post-mortem
  WORKER_ANALYZE_CONCURRENCY: z.coerce.number().default(2),
  WORKER_BATCH_CONCURRENCY: z.coerce.number().default(2),

  // Statement timeout for analytical queries (ms). Heavy CTEs (StatisticsPipeline,
  // ControlGroupStatisticsPipeline, AdaptPipeline) get this timeout via SET LOCAL.
  // Prevents queries from holding connections indefinitely under load.
  ANALYTICS_STATEMENT_TIMEOUT_MS: z.coerce.number().default(120000),

  // Fewest data points a metric needs, on the test run AND on average per control
  // run, before ADAPT compares it; below that it is labelled `incomparable`.
  // A compare config can override it per dashboard/panel/metric via
  // thresholds.minSampleCount (the perf-test scenario panels set 1: they hold one
  // point by construction). Read by the SQL builders through process.env, like
  // AGGREGATION_STATEMENT_TIMEOUT_MS, so unit tests need no full config.
  ADAPT_MIN_SAMPLE_COUNT: z.coerce.number().int().min(1).default(DEFAULT_ADAPT_MIN_SAMPLE_COUNT),

  // Budget for the heavy aggregation transactions (StatisticsPipeline,
  // ControlGroupStatisticsPipeline). Separate from ANALYTICS_STATEMENT_TIMEOUT_MS
  // on purpose: that one is a CAP on runaway reads and must stay lowerable, while
  // these two are the job's own work and a 20M-row run needs more than 120s.
  // Same shape as ROLLUP_STATEMENT_TIMEOUT_MS in TransactionStatsRollupPipeline.
  //
  // Keep the timeout strictly BELOW the analytics pool's client-side query_timeout
  // (600000, config/typeorm.config.ts). At equal deadlines node-postgres destroys
  // the connection instead of letting Postgres cancel the statement, which loses
  // both the clean rollback and the diagnosable error.
  //
  // work_mem is charged per hash/sort node AND per parallel worker, then again per
  // concurrent job (WORKER_ANALYZE_CONCURRENCY + WORKER_BATCH_CONCURRENCY, 2 each),
  // so the deploy-wide peak is roughly this value x (1 + max_parallel_workers_per_gather) x 4.
  AGGREGATION_STATEMENT_TIMEOUT_MS: z.coerce.number().default(540000),
  AGGREGATION_WORK_MEM: z.string().default('128MB'),

  // How much longer a live run must get before a tick recomputes the whole-run
  // perf-test statistics again, as a fraction of the run so far. 0.3 = "the run
  // has grown 30% since the last pass". Set 0 to recompute on every tick (the
  // pre-v0.2.96.10 behaviour).
  //
  // upsertPerfTestStatistics reads the run, not the tick, so its cost grows with
  // the run while the ticks stay 60s apart: the total is quadratic in run length.
  // Measured on production (pg_stat_statements, 2026-09-22) it was the single
  // largest consumer of I/O on the deployment by a factor of 8 — 7055 calls,
  // 5509 GB read, 18.5 hours of database time — which is what collapses the
  // buffer cache for every other query while a long test is running.
  // A geometric cadence turns that sum into ~4.3x one final pass instead of ~93x.
  //
  // The cost of a higher value is staleness of the LIVE display only: analyze
  // runs statistics-calculation, whose StatisticsPipeline deletes and rewrites
  // every one of these rows from ds_metrics with no source filter. Nothing a tick
  // writes survives the analysis it belongs to.
  PERF_TEST_STATS_MIN_GROWTH: z.coerce.number().min(0).default(0.3),

  // Removed because nothing read them: GRAFANA_CONCURRENCY, GRAFANA_BATCH_SIZE, QUEUE_CONCURRENCY,
  // QUEUE_RETRY_LIMIT, QUEUE_RETRY_DELAY, METRICS_BATCH_SIZE, METRICS_DUAL_WRITE, DYNATRACE_HOST.
  // Concurrency is WORKER_ANALYZE_CONCURRENCY / WORKER_BATCH_CONCURRENCY; retries are set per job
  // at enqueue time. The schema is not strict, so a deploy still setting them keeps booting.

  // Performance Tuning
  DB_POOL_SIZE: z.coerce.number().default(30), // Pool for 2 concurrent analyze jobs + headroom (reduced from 100 after write starvation post-mortem)

  // Encryption key for credential storage (64 hex chars = 32 bytes)
  ENCRYPTION_KEY: z.string().regex(/^[0-9a-fA-F]{64}$/, 'Must be a 64-character hex string (32 bytes)'),

  // Dynatrace Configuration (the host comes from dynatrace_configs.host)
  DYNATRACE_API_TOKEN: z.string().optional(),
  DYNATRACE_PLATFORM_TOKEN: z.string().optional(),
});

// REDIS_USERNAME / REDIS_TLS are not read from the environment: loadConfig() fills them from
// the resolved Redis connection (a REDIS_URL's user and rediss:// scheme).
export type Config = z.infer<typeof envSchema> & { REDIS_USERNAME?: string; REDIS_TLS: boolean };

let config: Config;

export function loadConfig(): Config {
  if (config) {
    return config;
  }

  try {
    const parsed = envSchema.parse(process.env);
    // One Redis rule across services. Fold REDIS_URL into the parts here rather than at each
    // call site; every worker client reads them through redisTarget(). Read the RAW env: the
    // parsed config carries the schema's defaults for the parts.
    const { host, port, username, password, db, url, tls, source } = resolveRedisConnection(process.env);
    config = { ...parsed, REDIS_HOST: host, REDIS_PORT: port, REDIS_USERNAME: username, REDIS_PASSWORD: password, REDIS_DB: db, REDIS_URL: url, REDIS_TLS: tls };
    // REDIS_URL now wins over REDIS_HOST for the queues too, so say which Redis this is.
    console.log(`Redis: ${redactRedisUrl(url)} (from ${source})`);
    return config;
  } catch (error) {
    // Use console here since logger depends on config
    if (error instanceof z.ZodError) {
      console.error('❌ Invalid environment configuration:');
      error.errors.forEach((err) => {
        console.error(`  - ${err.path.join('.')}: ${err.message}`);
      });
    } else {
      console.error('❌ Failed to load configuration:', error);
    }
    process.exit(1);
  }
}

/**
 * Where every worker Redis client connects. A rediss:// REDIS_URL turns on TLS and its user
 * becomes the ACL username; spreading this into each `new IORedis({...})` keeps all five
 * clients on the same Redis as the API, and never sends the password over a plain socket
 * to a TLS port.
 */
export function redisTarget() {
  const { REDIS_HOST: host, REDIS_PORT: port, REDIS_USERNAME: username, REDIS_PASSWORD: password, REDIS_DB: db, REDIS_TLS: tls } = getConfig();
  return { host, port, username, password: password || undefined, db, ...(tls ? { tls: { servername: host } } : {}) };
}

export function getConfig(): Config {
  if (!config) {
    // Auto-load configuration if not already loaded
    loadConfig();
  }
  return config;
}