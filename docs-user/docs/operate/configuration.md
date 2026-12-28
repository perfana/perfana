# Configuration reference

Every Perfana service is configured through environment variables. This page lists the ones an operator sets or tunes, by service. Settings the images set themselves (such as `NODE_ENV` and the listen ports) are left out: do not change them.

**Legend:** **Required** means the service refuses to start without it.

## Settings every deployment needs

Set these before the first start. Everything else has a usable default.

| Setting | Services | What to put in it |
|---|---|---|
| `DB_HOST`, `DB_USERNAME`, `DB_PASSWORD`, `DB_NAME` | API, worker, grafana-sync, report, migration | The PostgreSQL connection. See [Database](database.md). |
| `ENCRYPTION_KEY` | API, worker, grafana-sync | 64 hexadecimal characters. Encrypts stored credentials. Use the **same value** on all three. See [the warning below](#encryption-key). |
| `REDIS_URL`, or `REDIS_HOST` and `REDIS_PORT` | API, worker, report | The Redis address. Set one form for every service. See [Redis](#redis). |
| `KEYCLOAK_URL`, `KEYCLOAK_REALM` | API | Keycloak as the API reaches it. See [Authentication](authentication.md). |
| `NEXT_PUBLIC_API_URL`, `NEXT_PUBLIC_KEYCLOAK_URL`, `NEXT_PUBLIC_KEYCLOAK_REALM`, `NEXT_PUBLIC_KEYCLOAK_CLIENT_ID`, `NEXT_PUBLIC_USE_KEYCLOAK_AUTH=true` | Web | The API and Keycloak as the browser reaches them. |
| `CORS_ALLOWED_ORIGINS`, `FRONTEND_URL`, `APP_URL` | API | The address users open Perfana at. See [Reverse proxy](network.md#addresses-perfana-needs-to-know). |

### Encryption key

`ENCRYPTION_KEY` encrypts the Grafana, Dynatrace, Splunk and proxy credentials and the notification webhook addresses that Perfana stores. Generate one with:

```bash
openssl rand -hex 32
```

!!! danger "Keep the key"
    Changing or losing the key makes every credential saved under the old one unreadable: each integration must then be re-entered. Store it with your other secrets and back it up. Never use the key from the demo setup.

The worker and grafana-sync refuse to start without a valid key. The API starts without one and logs a warning, because most pages work without it; saving a notification channel (the API answers 503) or reading a stored credential then fails until the key is set. The API refuses to start when the key is set but is not 64 hexadecimal characters, so a typo is caught at deploy time.

## Shared settings

### Database

Read by the API, worker, grafana-sync, report service and migration runner.

| Setting | Default | Meaning |
|---|---|---|
| `DB_HOST` | Required | PostgreSQL host. |
| `DB_PORT` | `5432` | PostgreSQL port. |
| `DB_USERNAME` | Required | Login role. |
| `DB_PASSWORD` | Required | Its password. |
| `DB_NAME` | Required | Database name. |
| `DB_SSL` | `false` | `true` or `require` turns on TLS to PostgreSQL. The server certificate is checked. |
| `DB_SSL_REJECT_UNAUTHORIZED` | checked | Set to `false` to accept a self-signed certificate. |
| `DB_SSL_CA` | none | A PEM CA certificate to check the server against. |
| `DB_POOL_SIZE` | API `50`, worker `30` | Maximum connections in the service's main pool. Keep the total of all services under PostgreSQL's `max_connections`. |

Every service and the migration runner handle `DB_SSL` the same way: `true` and `require` both connect over TLS and check the server certificate.

!!! warning "Known limitations: database TLS"
    - Before v0.2.97.136, grafana-sync and the report service ignored `DB_SSL`, and the migration runner treated `DB_SSL=require` as no TLS. If your database refuses plain connections, upgrade all services together.

### Redis

The API, the worker and the report service use Redis; grafana-sync does not. All three find it the same way:

1. When `REDIS_URL` is set, it wins. The host, port, user and database come from it. When the URL holds no password, `REDIS_PASSWORD` is used, and when it names no database, `REDIS_DB` is used.
2. Otherwise `REDIS_HOST` (default `127.0.0.1`), `REDIS_PORT` (default `6379`), `REDIS_PASSWORD` and `REDIS_DB` (default `0`).

Set one form for every service. The API and the worker log which Redis they use at start-up, with the password masked; the worker's line also says whether it came from `REDIS_URL` or `REDIS_HOST`.

!!! warning "Known limitations: Redis"
    - A `rediss://` URL turns on TLS, and a user name in the URL is sent as the Redis ACL user, in every service. TLS uses the system's trusted certificates; there is no setting for a private CA yet.
    - Before v0.2.97.136 the API's live updates used `REDIS_HOST`/`REDIS_PORT`/`REDIS_PASSWORD` while its job queues used `REDIS_URL`, the worker's queues used `REDIS_HOST`/`REDIS_PORT` only, and the report service dropped `REDIS_PASSWORD`. If an env file sets both forms, `REDIS_URL` now wins everywhere: remove a stale `REDIS_URL` (older example files shipped `redis://localhost:6379`) or make it match `REDIS_HOST`.

### Outbound proxy

| Setting | Meaning |
|---|---|
| `HTTPS_PROXY`, `HTTP_PROXY` | Corporate proxy for outbound calls (Grafana, Dynatrace, webhooks and other integrations). Used when no proxy is configured in Perfana itself. |
| `NO_PROXY` | Hosts that bypass the proxy. |

A proxy set in the UI takes priority. See [Proxy settings](proxy-settings.md).

### Logging

| Setting | Default | Meaning |
|---|---|---|
| `LOG_LEVEL` | `info` | `error`, `warn`, `log`, `info`, `debug` or `verbose` on every service. The worker has no `verbose` or `log` level of its own: it logs `verbose` as `debug` and `log` as `info`. |

## API

| Setting | Default | Meaning |
|---|---|---|
| `KEYCLOAK_URL` | Required | Keycloak's address as the API reaches it. |
| `KEYCLOAK_REALM` | Required | The realm, for example `perfana-prod`. |
| `KEYCLOAK_ACCEPTED_ISSUERS` | `<KEYCLOAK_URL>/realms/<realm>` | Comma-separated token issuers to accept. Set it when the browser reaches Keycloak at a different address than the API does. See [Authentication](authentication.md). |
| `KEYCLOAK_ADMIN_CLIENT_ID` | `admin-cli` | Keycloak client the API uses to search users (when adding members to a team). |
| `KEYCLOAK_ADMIN_CLIENT_SECRET` | none | Its secret. Without it, user search does not work. |
| `CORS_ALLOWED_ORIGINS` | `FRONTEND_URL` | Comma-separated browser addresses allowed to call the API and receive live updates. Leave it unset to allow `FRONTEND_URL` only. |
| `FRONTEND_URL` | `http://localhost:4001` | Address of the web app, used in notification links and in Jira issues. |
| `APP_URL` | `http://localhost:4000` | Address of the web app, used in report share links and in Confluence publishing. |
| `API_BODY_LIMIT` | `10mb` | Largest JSON request body accepted. |
| `SWAGGER_ENABLED` | off | Set to `true` to serve the API documentation at `/api/docs` in production. |
| `NOTIFICATION_WEBHOOK_ALLOWED_HOSTS` | none | Hosts a Mattermost webhook may post to even though they resolve to a private address. Comma-separated; `*.example.com` is allowed. Without an entry, Mattermost must resolve to a public address. Slack and Teams ignore it. |
| `INTEGRATION_ALLOWED_HOSTS` | none | Hosts a Jira or Confluence connection may use even though they are, or resolve to, a private address. Comma-separated; `*.example.com` is allowed. Not needed with **Connect through the organization proxy** on, unless the URL itself is a private IP address. |
| `JOB_PROGRESS_STALE_THRESHOLD_MS` | `300000` | How long a running analysis can go without reporting progress before the API stops showing it as active. |
| `STALE_TIMEOUT_MINUTES` | `2` | Minutes without an update before a running test run is marked **Stale**. |
| `SCHEMA_DRIFT_CHECK` | `warn` | Start-up check that the database has every column the API expects. `warn` logs missing columns, `strict` refuses to start, `off` skips it. See [Upgrade](upgrade.md). |
| `THROTTLE_TTL`, `THROTTLE_LIMIT` | `60000`, `100` | Rate limit: requests allowed per window (window in milliseconds), per client. |
| `SKIP_RATE_LIMITING` | `false` | Set to `true` to turn rate limiting off, for example when your proxy already limits. |
| `API_KEY_CACHE_ENABLED`, `API_KEY_CACHE_TTL_SECONDS` | `true`, `600` | Cache API key lookups in Redis. Deleting a key clears it from the cache. |
| `AUTH_CACHE_ENABLED`, `AUTH_CACHE_TTL_SECONDS` | `true`, `300` | Cache organization and team memberships. A membership change can take up to the TTL to apply. |
| `SLOW_REQUEST_MS` | `1000` | Requests slower than this are logged as a warning. |
| `SLOW_QUERY_MS` | `1000` | Database statements slower than this are logged as a warning. |
| `HEALTH_HEAP_THRESHOLD_MB`, `HEALTH_RSS_THRESHOLD_MB` | `1500`, `3000` | Memory use at which `/api/health` reports unhealthy. |
| `PROVISIONING_ENABLED`, `PROVISIONING_DIR` | `true`, `/data/provisioning` | Load provisioning files from that directory at start-up. |
| `LOG_VIEWER_ENABLED`, `LOG_VIEWER_COMPOSE_PROJECT` | `false`, `perfana` | The admin log viewer. See [Log viewer](log-viewer.md). |
| `SUT_TRANSFER_ENABLED` | `false` | The admin export and import of systems. See [System export and import](sut-transfer.md). |
| `JTL_UPLOAD_ENABLED` | `false` | The JTL zip upload. While it is `false` the endpoint answers 403. Must match the web app's `NEXT_PUBLIC_JTL_UPLOAD_ENABLED`. See [Upload a JMeter result file](../test-runs/upload-jtl.md). |
| `DB_ENABLE_RLS_ROLE` | `false` | Runs each request under a restricted database role so PostgreSQL row-level security applies as a second line of defence. Needs the roles created by the migrations. Leave it off unless you have tested it. |

## Web

The web image reads these when the container starts. Each `NEXT_PUBLIC_*` setting is sent to the browser, so never put a secret in one.

| Setting | Default | Meaning |
|---|---|---|
| `NEXT_PUBLIC_API_URL` | `http://localhost:3001/api` | The API as the browser reaches it, ending in `/api`. Also added to the security policy, so live updates are allowed. |
| `NEXT_PUBLIC_USE_KEYCLOAK_AUTH` | `false` | Set to `true` in every real deployment, so users sign in through Keycloak. |
| `NEXT_PUBLIC_KEYCLOAK_URL` | `http://localhost:8080` | Keycloak as the browser reaches it. |
| `NEXT_PUBLIC_KEYCLOAK_REALM` | `perfana-prod` | The realm. |
| `NEXT_PUBLIC_KEYCLOAK_CLIENT_ID` | `perfana-web` | The public client the browser signs in with. |
| `NEXT_PUBLIC_CSP_FRAME_SRC` | none | Space-separated addresses allowed in embedded frames, such as an `http://` Grafana. `https:` addresses are always allowed. See [Reverse proxy](network.md#content-security-policy). |
| `NEXT_PUBLIC_LOG_VIEWER_ENABLED` | `false` | Shows the log viewer. Must match the API's `LOG_VIEWER_ENABLED`. |
| `NEXT_PUBLIC_SUT_TRANSFER_ENABLED` | `false` | Shows system export and import. Must match the API's `SUT_TRANSFER_ENABLED`. |
| `NEXT_PUBLIC_GRAFANA_HTTP_HOSTS` | none | Comma-separated hostnames of Grafana instances the dashboard card may open over plain `http://` in production, such as `grafana.internal.example.com`. Each entry is matched on its exact hostname; a pasted URL or `host:port` is reduced to its hostname, so `http://grafana.internal.example.com:3000` also works. Also add the `http://` address to `NEXT_PUBLIC_CSP_FRAME_SRC`, or the browser blocks the frame. Prefer HTTPS. |
| `NEXT_PUBLIC_JTL_UPLOAD_ENABLED` | `false` | Shows the **Upload JTL** button on the Test Runs list. Must match the API's `JTL_UPLOAD_ENABLED`. |

## Worker

### Concurrency and limits

| Setting | Default | Meaning |
|---|---|---|
| `WORKER_ANALYZE_CONCURRENCY` | `2` | Test-run analyses processed at the same time. |
| `WORKER_BATCH_CONCURRENCY` | `2` | Batch jobs (re-evaluations, re-fetches) processed at the same time. |
| `ANALYTICS_STATEMENT_TIMEOUT_MS` | `120000` | Time limit for one analysis query. |
| `AGGREGATION_STATEMENT_TIMEOUT_MS` | `540000` | Time limit for the heavy statistics steps. Keep it below 600000. |
| `AGGREGATION_WORK_MEM` | `128MB` | PostgreSQL `work_mem` for those steps. |
| `REEVALUATE_CHUNK_SIZE` | `5` | Test runs handled per step in a batch re-evaluation. |

See [Database: worker tuning](database.md) for when to change these.

### Analysis

| Setting | Default | Meaning |
|---|---|---|
| `ADAPT_MIN_SAMPLE_COUNT` | `2` | Fewest data points a metric needs, on the run and per baseline run, before anomaly detection compares it. Below it the result is *incomparable*. |
| `SANITY_CHECK_MIN_COVERAGE` | `80` | Percentage of the run's metric collection that must succeed; below it the run shows **Data Issues**. See [Why a run shows Data Issues](../test-runs/data-issues.md). |
| `SANITY_CHECK_MIN_DATA_POINTS` | `5` | Fewer points than this marks a metric as sparse. |
| `PERF_TEST_STATS_MIN_GROWTH` | `0.3` | While a test is running, how much longer it must get (as a fraction) before its live statistics are recalculated. `0` recalculates every minute, which costs a lot of database time on long tests. |

### Live metric collection

| Setting | Default | Meaning |
|---|---|---|
| `INCREMENTAL_COLLECTION_ENABLED` | `true` | Collect Grafana and Dynatrace metrics while the test runs. Set to `false` to collect only after it ends. |
| `INCREMENTAL_COLLECTION_INTERVAL_SECONDS` | `60` | How often to collect. |

### Data retention

| Setting | Default | Meaning |
|---|---|---|
| `SAMPLES_RETENTION_DAYS` | off | Days to keep raw load-test samples. |
| `METRICS_RETENTION_DAYS` | off | Days to keep raw collected metrics. |
| `AGGREGATE_RETENTION_DAYS` | `90` | Days to keep the pre-aggregated data behind the charts. `0` keeps it forever. |
| `AUDIT_RETENTION_MONTHS` | `24` | Months to keep the audit log. |

See [Data retention](../administration/data-retention.md) for what is kept and what is lost.

### Dynatrace fallback

| Setting | Meaning |
|---|---|
| `DYNATRACE_API_TOKEN`, `DYNATRACE_PLATFORM_TOKEN` | Tokens used when a Dynatrace connection has none of its own. Prefer setting tokens on the connection. |

## grafana-sync

| Setting | Default | Meaning |
|---|---|---|
| `GRAFANA_SYNC_INTERVAL` | `30000` | Milliseconds between dashboard synchronisations. |
| `AUTO_CONFIG_ENABLED` | `true` | Applies profiles to new test runs automatically. |
| `GRAFANA_PROPAGATE_TEMPLATE_UPDATES` | `false` | Pushes changes to template dashboards out to the dashboards created from them. |
| `TESTRUN_SANITY_CHECKER_ENABLED`, `TESTRUN_SANITY_CHECKER_DELAY_MINUTES` | `false`, `10` | Extra configuration check of each test run, that many minutes after it starts. |
| `SANITY_CHECKER_ENABLED` | `false` | Hourly configuration check across all systems. |

## Report service

| Setting | Default | Meaning |
|---|---|---|
| `BROWSER_POOL_SIZE` | `3` | Browser instances kept for rendering PDFs. Each uses a few hundred MB of memory. |
| `QUEUE_CONCURRENCY` | `2` | PDFs rendered at the same time. |
| `PDF_TIMEOUT_MS` | `90000` | Time limit for one PDF. Raise it for very large reports. |
| `PUPPETEER_ARGS` | sandbox off, GPU off | Space-separated browser flags. Change only if you know you need to. |

## Migration runner

Besides the database settings, the migration runner reads three settings that only matter when certain migrations run for the first time. See [Database: compression](database.md).

| Setting | Default | Meaning |
|---|---|---|
| `RAW_COMPRESS_AFTER` | `2 days` | How long raw samples stay uncompressed. Set it above your longest test. |
| `RAW_COMPRESS_INITIAL_START` | next 03:00 UTC | When the first compression of raw samples runs. |
| `DS_METRICS_COMPRESS_INITIAL_START` | next 02:00 UTC | When the first compression of collected metrics runs. |

## MCP server

The optional MCP server lets AI agents query Perfana.

| Setting | Default | Meaning |
|---|---|---|
| `PERFANA_API_URL` | `http://localhost:3001/api` | The Perfana API. |
| `PERFANA_API_KEY` | none | An API key. Required in practice. |
| `PERFANA_WEB_URL` | API address without `/api` | Address used in links the agent shows. |
| `PERFANA_TIMEOUT_MS` | `30000` | Time limit per API call. |

## Settings that do nothing

Nothing reads these settings. A deploy that still sets them starts normally; remove them to avoid confusion.

| Service | Settings |
|---|---|
| API | `KEYCLOAK_CLIENT_ID`, `KEYCLOAK_CLIENT_SECRET`, `KEYCLOAK_POLICY_ENFORCEMENT`, `KEYCLOAK_TOKEN_VALIDATION`, `PERFANA_URL` and `NEXT_PUBLIC_APP_URL` (use `FRONTEND_URL`) |
| Worker | `GRAFANA_CONCURRENCY`, `GRAFANA_BATCH_SIZE`, `QUEUE_CONCURRENCY`, `QUEUE_RETRY_LIMIT`, `QUEUE_RETRY_DELAY`, `METRICS_BATCH_SIZE`, `METRICS_DUAL_WRITE`, `DYNATRACE_HOST` |
| grafana-sync | `GRAFANA_MAX_SERIES`, `GRAFANA_PROMETHEUS_QUERY_RANGE_DAYS`, `GRAFANA_USE_DB_DIRECT_ACCESS`, `GRAFANA_MYSQL_*`, `GRAFANA_PG_*`, `TESTRUN_SANITY_CHECKER_INTERVAL`, `SANITY_CHECKER_INTERVAL` |
| Web | `CUSTOM_KEY`, `NEXT_PUBLIC_APP_URL` |
| Any | `DATABASE_URL` and other `DATABASE_*` names (use `DB_*`), `CORS_ORIGIN` and `CORS_ORIGINS` (use `CORS_ALLOWED_ORIGINS`), `KEYCLOAK_ADMIN_USER` and `KEYCLOAK_ADMIN_PASSWORD` (use `KEYCLOAK_ADMIN_CLIENT_ID` and `_SECRET`), `HYPERTABLE_SPACE_PARTITIONS`, `GRAFANA_URL`, `GRAFANA_API_KEY`, `DYNATRACE_URL` |

`QUEUE_CONCURRENCY` is still read by the report service, where it sets how many PDFs render at once. Grafana and Dynatrace connections are configured in the UI, not through environment variables.
