# Configure a deployment

Perfana runs as several services: the **API**, the **web** app, the **worker**, **grafana-sync**, **perfana-report** and a one-off **migration** container. They are configured through environment variables. This page covers the settings more than one service reads, and how each service treats them.

The full list of variables is in the repository's `CLAUDE.md` and `.env.example` files.

## Database

Every service reads the same variables: `DB_HOST`, `DB_PORT`, `DB_USERNAME`, `DB_PASSWORD` and `DB_NAME`.

| Variable | Values | Effect |
|---|---|---|
| `DB_SSL` | `true`, `require`, `false` (default) | `true` and `require` both connect over TLS and check the server certificate. Anything else connects without TLS. |
| `DB_SSL_REJECT_UNAUTHORIZED` | `true` (default), `false` | `false` accepts a server certificate that cannot be verified. |
| `DB_SSL_CA` | PEM text | CA bundle used to verify the server certificate. |

Every service and the migration container handle these the same way.

!!! warning "Known limitations"
    - Before this version, grafana-sync and perfana-report ignored `DB_SSL`, and the migration container treated `DB_SSL=require` as no TLS. If your database refuses plain connections, those services could not start. Upgrade all of them together.

## Redis

The API, the worker and perfana-report use Redis; grafana-sync does not. All three find it the same way:

1. When `REDIS_URL` is set, it wins. The host, port, user and database come from it. When the URL holds no password, `REDIS_PASSWORD` is used, and when it names no database, `REDIS_DB` is used.
2. Otherwise `REDIS_HOST` (default `127.0.0.1`), `REDIS_PORT` (default `6379`), `REDIS_PASSWORD` and `REDIS_DB` (default `0`).

Set one form for every service. The API and the worker log which Redis they use at start-up, with the password masked; the worker's line also says whether it came from `REDIS_URL` or `REDIS_HOST`.

!!! warning "Known limitations"
    - A `rediss://` URL turns on TLS and a user name in the URL is sent as the Redis ACL user, in every service, the worker's queues included. TLS uses the system's trusted certificates; there is no setting for a private CA yet.
    - Before this version the API's live updates used `REDIS_HOST`/`REDIS_PORT`/`REDIS_PASSWORD` while its job queues used `REDIS_URL`, the worker's queues used `REDIS_HOST`/`REDIS_PORT` only, and perfana-report dropped `REDIS_PASSWORD`. If your deploy set only one form, check that jobs and live updates still reach the Redis you expect after upgrading. If an env file sets both forms, `REDIS_URL` now wins in every service, including the worker's queues: remove a stale `REDIS_URL` (older example files shipped `redis://localhost:6379`) or make it match `REDIS_HOST`.

## Keycloak

The API reads `KEYCLOAK_URL` and `KEYCLOAK_REALM`, plus `KEYCLOAK_ADMIN_CLIENT_ID` and `KEYCLOAK_ADMIN_CLIENT_SECRET` for user management. The web app takes its client id from `NEXT_PUBLIC_KEYCLOAK_CLIENT_ID`, or `RUNTIME_KEYCLOAK_CLIENT_ID` on the web container at runtime.

!!! warning "Known limitations"
    - On the API, `KEYCLOAK_CLIENT_ID` is no longer required and is not read. `KEYCLOAK_CLIENT_SECRET`, `KEYCLOAK_POLICY_ENFORCEMENT` and `KEYCLOAK_TOKEN_VALIDATION` do nothing on any service. You can remove them. A deploy that still sets them starts normally.

## Encryption key

`ENCRYPTION_KEY` encrypts stored credentials and notification webhook URLs. It is a 64-character hex string, and the API, the worker and grafana-sync must all have the same value.

!!! warning "Known limitations"
    - The worker and grafana-sync refuse to start without a valid key. The API starts without one and logs a warning, because most pages work without it. Saving a notification channel or reading a stored credential then fails until the key is set.
    - The API refuses to start when the key is set but is not 64 hex characters, so a typo is caught at deploy time.

## Logging

`LOG_LEVEL` accepts `error`, `warn`, `log`, `info`, `debug` and `verbose` on every service.

!!! warning "Known limitations"
    - The worker has no `verbose` or `log` level of its own. It logs `verbose` as `debug` and `log` as `info`. Before this version, `LOG_LEVEL=verbose` stopped the worker at start-up.

## Web origin and CORS

`FRONTEND_URL` on the API is the address users open Perfana at. Notification links use it, and so does CORS when `CORS_ALLOWED_ORIGINS` is not set.

`CORS_ALLOWED_ORIGINS` is a comma-separated list of origins allowed to call the API and its live-update connection. Leave it unset to allow `FRONTEND_URL` only.

!!! warning "Known limitations"
    - Before this version `CORS_ALLOWED_ORIGINS` silently defaulted to `http://localhost:4001`, so setting only `FRONTEND_URL` did not allow your real web address. If you set `CORS_ALLOWED_ORIGINS` only to work around that, you can remove it.

## Job progress

`JOB_PROGRESS_STALE_THRESHOLD_MS` on the API sets how long a running analysis can go without reporting progress before the API stops showing it as active. The default is 5 minutes.

!!! warning "Known limitations"
    - Before this version the setting had no effect.

## Removed settings

Nothing read these settings, so they were removed. A deploy that still sets them starts normally.

| Service | Settings |
|---|---|
| Worker | `GRAFANA_CONCURRENCY`, `GRAFANA_BATCH_SIZE`, `QUEUE_CONCURRENCY`, `QUEUE_RETRY_LIMIT`, `QUEUE_RETRY_DELAY`, `METRICS_BATCH_SIZE`, `METRICS_DUAL_WRITE`, `DYNATRACE_HOST` |
| grafana-sync | `GRAFANA_MAX_SERIES`, `GRAFANA_PROMETHEUS_QUERY_RANGE_DAYS`, `GRAFANA_USE_DB_DIRECT_ACCESS`, `GRAFANA_MYSQL_*`, `GRAFANA_PG_*`, `TESTRUN_SANITY_CHECKER_INTERVAL`, `SANITY_CHECKER_INTERVAL` |
| Web | `CUSTOM_KEY`, `NEXT_PUBLIC_APP_URL` |

`QUEUE_CONCURRENCY` is still read by perfana-report, where it sets how many PDFs render at once. The sanity checkers run on fixed schedules: every 5 minutes and hourly.
