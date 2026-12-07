---
aliases:
  - Configuration
  - Env Vars
tags:
  - operations
  - reference
---

# Environment Variables

All configuration is managed through environment variables, loaded from `.env.local` or `.env`.

## Database

Every service reads the same five variables (there is no `DATABASE_URL` and no `DATABASE_*`).

| Variable | Example | Description |
|---|---|---|
| `DB_HOST` | `localhost` | PostgreSQL host |
| `DB_PORT` | `5432` | PostgreSQL port |
| `DB_USERNAME` | `postgres` | DB user |
| `DB_PASSWORD` | `postgres` | DB password |
| `DB_NAME` | `perfana` | DB name |
| `DB_SSL` | `false` | `true` or `require` turn TLS on, with the server certificate validated; anything else is off. Same rule in the API, worker, grafana-sync, perfana-report and the migration runner (`parseSslConfig`, `packages/shared/src/config/typeorm.config.ts`). |
| `DB_SSL_REJECT_UNAUTHORIZED` | `true` | `false` accepts an unverified server certificate. |
| `DB_SSL_CA` | — | PEM CA bundle for the server certificate. |

## Redis

One rule in every service that uses Redis (API, worker, perfana-report; grafana-sync uses none), in `packages/shared/src/config/redis.ts`:

1. `REDIS_URL`, when set, wins. Host, port, user and database come from it; when it carries no password, `REDIS_PASSWORD` is added, and when it names no database, `REDIS_DB` is used.
2. Otherwise the parts below.

| Variable | Default | Description |
|---|---|---|
| `REDIS_URL` | — | `redis://host:port[/db]`, with any user and password before the host, or `rediss://` for TLS. Every service honours TLS and the URL's user (Redis ACL), the worker's queues included (`redisTarget()` in `apps/worker/src/config/environment.ts`). |
| `REDIS_HOST` | `127.0.0.1` | Redis host |
| `REDIS_PORT` | `6379` | Redis port |
| `REDIS_PASSWORD` | — | Redis password (optional) |
| `REDIS_DB` | `0` | Redis database index |

## Keycloak

| Variable | Example | Description |
|---|---|---|
| `KEYCLOAK_URL` | `http://localhost:8080` | Keycloak server URL (API) |
| `KEYCLOAK_REALM` | `perfana` | Keycloak realm (API) |
| `KEYCLOAK_ADMIN_CLIENT_ID` | `admin-cli` | Client the API uses for the Keycloak admin API |
| `KEYCLOAK_ADMIN_CLIENT_SECRET` | — | Secret for that client |
| `KEYCLOAK_CLIENT_ID` | — | **Deprecated on the API**: accepted, never read. The web's client id is `NEXT_PUBLIC_KEYCLOAK_CLIENT_ID` (or `RUNTIME_KEYCLOAK_CLIENT_ID`). |

`KEYCLOAK_CLIENT_SECRET`, `KEYCLOAK_POLICY_ENFORCEMENT` and `KEYCLOAK_TOKEN_VALIDATION` are not read by anything and were removed from the API schema; a deploy that still sets them boots normally.

## API Server

| Variable | Example | Description |
|---|---|---|
| `PORT` | `3001` | API server port |
| `NODE_ENV` | `development` | Environment mode |
| `SWAGGER_ENABLED` | `true` | Enable Swagger docs |
| `CORS_ALLOWED_ORIGINS` | — | Comma-separated allowed origins for HTTP and Socket.IO. Unset or empty falls back to `FRONTEND_URL`, then `http://localhost:4001`. |
| `FRONTEND_URL` | `http://localhost:4001` | Browser-facing web URL: the CORS fallback and the host of notification links. |
| `LOG_LEVEL` | `info` | `error`, `warn`, `log`, `info`, `debug` or `verbose`. The worker maps `verbose` to `debug` and `log` to `info`. |
| `JOB_PROGRESS_STALE_THRESHOLD_MS` | lock TTL (300000) | How long an active job may go without progress before the API treats it as stale. |
| `ENCRYPTION_KEY` | — | See [Encryption](#encryption). The API boots without it (with a WARN) and refuses a malformed value. |
| `SLOW_REQUEST_MS` | `1000` | Any request whose response takes longer than this is logged at WARN by `SlowRequestMiddleware` (`apps/api/src/common/middleware/`) as `METHOD url status ms pool=total/idle/waiting jobs=<active worker jobs>` (v0.2.95.33). Unset, empty, `0`, negative or non-numeric all mean the default, never "log everything" (empty is what a compose `${VAR:-}` produces). The clock starts before the guards, so a pg pool wait inside the API-key lookup and a 401/403/429 are timed too; `status` reads `aborted` when the client hung up first. Read the suffixes before the number: `waiting > 0` is pool exhaustion, not a slow query, and `jobs=` names the BullMQ jobs active at that instant (one shared 2 s snapshot per burst), so a burst of slow requests that lines up with a `statistics-calculation` / `control-group-statistics` / `adapt-analysis` job is the heavy aggregation evicting the buffer cache, where no single query looks slow. SSE streams are skipped. |
| `SLOW_QUERY_MS` | `1000` | TypeORM `maxQueryExecutionTime` for the API pool: statements slower than this log `slow query (Nms): <sql, truncated to 200 chars>` at WARN (v0.2.95.33). Same fallback rule as above; TypeORM treats `0` as off, so `0` means the default rather than disabling it. The TypeORM logger is now on `warn` in every environment, since that is the level slow-query lines emit on (production used to be `error` only, so they were measured and dropped). **Not read by the worker**, which pins both its pools to `5000` in code (`apps/worker/src/config/typeorm.config.ts`) because its aggregations and `ds_metrics` upsert batches routinely take seconds; `grafana-sync` builds its own TypeORM options and has no slow-query threshold. |
| `PROVISIONING_ENABLED` | `true` | Read the YAML provisioning files at API boot (default `true`; any value other than the exact string `true` turns provisioning off): profiles, dashboards, benchmarks and compare-config templates. See [[Compare Config Templates]]. |
| `PROVISIONING_DIR` | `/data/provisioning` | Directory holding the provisioning files, among them `template_ds_compare_configs.yaml`. A missing directory skips provisioning for that boot, so nothing is provisioned or pruned. |
| `DS_METRICS_COMPRESS_INITIAL_START` | next 02:00 UTC | Read by the **migration runner** only, by migration 1805 (v0.2.95.18): ISO-8601 timestamp, with a zone designator and in the future, for the first run of the 2-day `ds_metrics` compression policy. That first run compresses the previous 7-day chunk (~113 GB on a large deploy) in one `compress_chunk` call — hours of I/O and WAL — so put it in a quiet window; later runs follow every 24 h from it. A value that is unparseable, zone-less, in the past, or outside years 1..9999 is ignored with a warning and the default applies rather than aborting the deploy. See [[Migrations]]. |
| `RAW_COMPRESS_AFTER` | `2 days` | Read by the **migration runner** only, by migration 1815 (v0.2.97.25): how long `requests_raw`, `transactions` and `requests_error` stay in the row store before the compression policy takes them. A whole number of hours or days (`36 hours`, `4 days`); anything else is ignored with a warning and the default applies rather than aborting the deploy. **Set it above your longest test.** A test that runs longer than this plus one chunk has its early chunks compressed while it is still going, and the live statistics pass then re-reads compressed data on every tick — correct, but slower. Does not affect `ds_metrics` (see `DS_METRICS_COMPRESS_INITIAL_START`) or `virtual_users` (left at 7 days). See [[Migrations]]. |
| `RAW_COMPRESS_INITIAL_START` | next 03:00 UTC | Read by the **migration runner** only, by migration 1815 (v0.2.97.25): ISO-8601 timestamp, with a zone designator and in the future, for the first run of the 2-day compression policy on the three raw ingest hypertables. That first run works through each table's whole 2-to-7-day backlog, so put it in a quiet window; later runs follow every 24 h from it. The default is **03:00**, an hour after migration 1805's 02:00, so a deploy that applies both does not stack four multi-GB backlog compressions in the same hour — each holds an ExclusiveLock on the chunk it writes, and overlapping that with the analysis `DELETE FROM ds_metrics` is the shape of the 238,643 ms lock-wait incident. Same validation and fallback as `DS_METRICS_COMPRESS_INITIAL_START`. See [[Migrations]]. |

## Frontend

| Variable | Example | Description |
|---|---|---|
| `NEXT_PUBLIC_API_URL` | `http://localhost:3001` | API base URL |
| `NEXT_PUBLIC_KEYCLOAK_URL` | `http://localhost:8080` | Keycloak URL |
| `NEXT_PUBLIC_KEYCLOAK_REALM` | `perfana` | Keycloak realm |
| `NEXT_PUBLIC_KEYCLOAK_CLIENT_ID` | `perfana-web` | Keycloak client |
| `NEXT_PUBLIC_USE_KEYCLOAK_AUTH` | `true` | Enable Keycloak auth (`USE_KEYCLOAK_AUTH` / `RUNTIME_USE_KEYCLOAK_AUTH` at runtime) |

## Grafana Sync

| Variable | Default | Description |
|---|---|---|
| `GRAFANA_SYNC_INTERVAL` | `30000` | Sync interval (ms) |
| `GRAFANA_PROPAGATE_TEMPLATE_UPDATES` | `false` | Enable template propagation |
| `TESTRUN_SANITY_CHECKER_ENABLED` | `false` | Run the test-run sanity checker (every 5 minutes, fixed) |
| `TESTRUN_SANITY_CHECKER_DELAY_MINUTES` | `10` | How long after a run ends it is checked |
| `SANITY_CHECKER_ENABLED` | `false` | Run the general sanity checker (hourly, fixed) |

Removed in this version because nothing read them: `GRAFANA_MAX_SERIES`, `GRAFANA_PROMETHEUS_QUERY_RANGE_DAYS`, `GRAFANA_USE_DB_DIRECT_ACCESS`, `GRAFANA_MYSQL_*`, `GRAFANA_PG_*`, `TESTRUN_SANITY_CHECKER_INTERVAL`, `SANITY_CHECKER_INTERVAL`. Grafana is reached through its HTTP API only.

## Worker

| Variable | Default | Description |
|---|---|---|
| `AUDIT_RETENTION_MONTHS` | `24` | How long `audit_logs` rows are kept. `AuditRetentionManager` deletes older rows in 10k batches on boot and daily at 03:00 UTC, and logs the row count it removed. A value that is not a positive integer is rejected with a warning and falls back to 24 — `0` would mean `timestamp < now()`, which erases the whole audit trail. |
| `ANALYTICS_STATEMENT_TIMEOUT_MS` | `120000` | Cap on analytics reads, so a runaway query cannot hold a connection indefinitely. Meant to be lowerable. Since v0.2.93.3 it does **not** apply to the budgeted aggregations below — lowering it will not shorten them. |
| `AGGREGATION_STATEMENT_TIMEOUT_MS` | `540000` | Budget for the heavy aggregation transactions (`StatisticsPipeline`, `ControlGroupStatisticsPipeline`), applied by `BasePipelineTypeORM.setAggregationBudget()` as the first statement of the transaction so the whole unit of work gets it. Since v0.2.95.32 the perf-test aggregates and statistics upsert (`apps/worker/src/pipelines/helpers/perf-metrics-writer.ts`) run under it too, each in its own transaction via `withAggregationBudget` (`helpers/aggregation-budget.ts`), on every live tick. Keep it strictly **below** the analytics pool's client-side `query_timeout` of `600000`: at equal deadlines node-postgres destroys the connection instead of letting Postgres cancel the statement, and the clean rollback and diagnosable error are both lost. |
| `ROLLUP_STATEMENT_TIMEOUT_MS` | `540000` | `statement_timeout` for the `transaction-stats-rollup` transaction (`TransactionStatsRollupPipeline`), bound via `set_config` as its first statement. It was `600000` before v0.2.95.25, equal to the pool's client-side `query_timeout`: at that deadline node-postgres tore the socket instead of letting Postgres cancel, `Connection terminated` counted as transient, and `db.transaction`'s retry re-ran the whole DELETE+INSERT rollup up to three times while the orphaned statement kept running. Same below-`600000` rule as `AGGREGATION_STATEMENT_TIMEOUT_MS`; a non-numeric or non-positive value falls back to the default rather than aborting every rollup. Read straight from `process.env` in the pipeline, not from `environment.ts`. |
| `AGGREGATION_WORK_MEM` | `128MB` | `work_mem` for those same transactions. It keeps roughly 20k `percentile_agg` sketches in a HashAggregate; spilling turns the aggregation into a GroupAggregate that sorts every input row to disk. Postgres charges `work_mem` per hash/sort node **and** per parallel worker, then again per concurrent job, so the deploy-wide peak is roughly this value x (1 + `max_parallel_workers_per_gather`) x (`WORKER_ANALYZE_CONCURRENCY` + `WORKER_BATCH_CONCURRENCY`). Size it against available RAM, not against one query. |
| `REEVALUATE_CHUNK_SIZE` | `5` | How many test runs share one `statistics-calculation`, `control-group-statistics` or `adapt-analysis` job inside the re-evaluate orchestrator, and one `StatisticsPipeline` invocation inside `ControlGroupStatisticsPipeline.backfillMissingSketches`. All of those do their work in a single transaction over every id they are handed, against a ceiling that scales with the batch — ADAPT's 120s `ANALYTICS_STATEMENT_TIMEOUT_MS` (it never calls `setAggregationBudget`), and the `max_tuples_decompressed_per_dml_transaction` budget shared by the per-run `ramp_up` updates. Chunking happens **inside** the one orchestrator job, because the scope lock is keyed on `sut:env:workload` and a second job for the same workload is refused rather than queued. Lowering it is not free: each chunk is a separate job with its own 30 min wait (600s before v0.2.95.19; running time only since v0.2.95.17; time spent queued behind the `HeavyStageMutex` or waiting for a worker has a separate 1h ceiling), all under the same held lock. Read in `apps/worker/src/lib/utils/chunking.ts`, not `environment.ts`. |
| `ADAPT_MIN_SAMPLE_COUNT` | `2` | Fewest data points a metric needs on the test run **and** on average per control run before ADAPT compares it (v0.2.95.28); below that the result is `incomparable` rather than a verdict on a handful of samples. The control side is `ds_control_group_statistics.count`, an average across the baseline runs, not the pooled sum — five one-sample baseline runs still read as 1. A compare config overrides it per dashboard/panel/metric via `thresholds.minSampleCount`; the perf-test scenario panels (Error Count, Avg/Max Active Threads) write `1` because they hold one point per run, and migration 1806 backfills that key onto configs from before this version. The `Performance test metrics all aggregated` dashboard gets no such config — it is display-only — so this value is what its series fall back to, and setting it to `1` starts emitting verdicts for that whole dashboard: the 301/302/303 totals and, since v0.2.97.16, every `All aggregated.<code>` series on Error Count. The one roll-up panel that does carry a config is Errors/sec by Response Code (304, v0.2.97.19), written deliberately **unclassified** so its dense per-bucket series cannot flip a run verdict; this floor does not apply to it. Validated at boot in `environment.ts` (integer, at least 1) but read from `process.env` by the ADAPT SQL fragments, so a bad value falls back to 2 there. See [[ADAPT Algorithm]]. |
| `WORKER_ANALYZE_CONCURRENCY` | `2` | Concurrent jobs on the analyze queue. Multiplies the `AGGREGATION_WORK_MEM` peak above. Since v0.2.95.17 the heavy stages (`HEAVY_STAGES`: statistics, control-group statistics, ADAPT and, since v0.2.95.22, the analyze-time `performance-test-metrics` stage, which since v0.2.95.23 is usually a short tail pass rather than a full rebuild) are serialised across the deployment by `HeavyStageMutex`, so a second analyze job parks in its slot (shown as **Queued**) while the first aggregates; with holder + parked filling both slots, incremental-collection ticks wait for the heavy stage. Raise to 3 if that shows up as coverage warnings. |
| `WORKER_BATCH_CONCURRENCY` | `2` | Concurrent jobs on the batch queue. Multiplies the `AGGREGATION_WORK_MEM` peak above. |

Removed from the worker because nothing read them: `GRAFANA_CONCURRENCY`, `GRAFANA_BATCH_SIZE`, `QUEUE_CONCURRENCY`, `QUEUE_RETRY_LIMIT`, `QUEUE_RETRY_DELAY`, `METRICS_BATCH_SIZE`, `METRICS_DUAL_WRITE`, `DYNATRACE_HOST`. (`QUEUE_CONCURRENCY` is still read by **perfana-report**, for its PDF queue.)

## External Integrations

| Variable | Description |
|---|---|
| `DYNATRACE_API_TOKEN` | Worker: fallback API token for a Dynatrace connection that stores none |
| `DYNATRACE_PLATFORM_TOKEN` | Worker: fallback platform token, likewise |

Grafana and Dynatrace hosts and Grafana credentials come from the database (`grafana_instances`, `dynatrace_configs`), never from env vars. `GRAFANA_URL` / `GRAFANA_API_KEY` / `DATABASE_URL` appear only in one-off scripts under `apps/worker/scripts/`.

## Encryption

| Variable | Description |
|---|---|
| `ENCRYPTION_KEY` | Key for encrypting stored credentials: Grafana, Dynatrace, Splunk and proxy credentials, and notification-channel webhook URLs. A 64-character hex string (32 bytes); set in the `.env.example` of the API, worker and grafana-sync. Without a usable key, creating or editing a notification channel answers 503. Changing it makes every value saved under the old key unreadable: a notification whose URL cannot be decrypted is refused with a message naming the key rather than posted. At boot the API encrypts webhook URLs stored before the column was encrypted, but only after the key decrypts at least one credential already stored; with nothing to verify it against, the URLs stay plaintext until each channel is next saved. Every boot logs how many it scanned and encrypted. |

> [!warning] Secrets
> Never commit `.env.local` or files containing API keys, passwords, or tokens. Use `.env.example` as a template.

## Runtime Configuration (Docker)

For containerized deployments, environment variables can be injected at runtime using placeholder substitution. See [[Docker]] for details.

## Related

- [[Getting Started]] — Setup guide
- [[Docker]] — Container configuration
