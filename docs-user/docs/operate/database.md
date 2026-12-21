# Run Perfana's database

Perfana keeps everything in one PostgreSQL database with the TimescaleDB extension: its configuration, every test run's load-test samples, the metrics collected from your monitoring, and the analysis results. This page lists the PostgreSQL settings Perfana needs and the worker settings that decide how hard analysis works the database.

## Requirements

- **PostgreSQL with TimescaleDB and the TimescaleDB Toolkit.** The `timescale/timescaledb-ha` images have both. The demo stack runs PostgreSQL 18 (`timescale/timescaledb-ha:pg18.6-ts2.30.2`); PostgreSQL 15 is also in use. A data directory does not move between major versions on its own: upgrade it with `pg_upgrade`. Perfana needs these extensions in its database: `timescaledb`, `timescaledb_toolkit` and `uuid-ossp`.
- **A database and a login role** for Perfana, named `perfana`, that owns the database. Create the three extensions in it as a superuser before the first migration. The role needs:
    - `CREATEROLE`: the first migration creates two internal roles, `perfana_app` and `perfana_system`, and grants them to `perfana`. The worker, grafana-sync and report service switch to `perfana_system`.
    - `BYPASSRLS`: the API refuses to start under a role that has neither `BYPASSRLS` nor superuser, because API keys are resolved outside row-level security.

    ```sql
    CREATE ROLE perfana LOGIN PASSWORD '<password>' CREATEROLE BYPASSRLS;
    CREATE DATABASE perfana OWNER perfana;
    \c perfana
    CREATE EXTENSION IF NOT EXISTS timescaledb;
    CREATE EXTENSION IF NOT EXISTS timescaledb_toolkit;
    CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
    ```

    If your login role has another name, grant the internal roles to it yourself after the first migration: `GRANT perfana_app, perfana_system TO <role>;`. Otherwise the worker cannot switch roles and fails.

- **Keycloak can share the server**, in a database of its own (`keycloak`).

## Settings Perfana needs

Set these on the PostgreSQL server (`postgresql.conf`, or `-c` arguments on the container):

| Setting | Value | Why |
|---|---|---|
| `max_worker_processes` | `32` | TimescaleDB needs at least `timescaledb.max_background_workers` + `max_parallel_workers` + 1. The `timescaledb-ha` image ships 8, against 16 + 8 by default. |
| `max_locks_per_transaction` | `1024` | Perfana's data is stored in one chunk per day per table, and a query on a test run locks every chunk it reads. The default of 64 runs out after some months. |
| `client_connection_check_interval` | `10000` | Lets PostgreSQL stop a long aggregation quickly when the worker that started it has gone away. |

!!! warning "Too few worker processes fails silently"
    When `max_worker_processes` is too low, TimescaleDB cannot start the background jobs that keep Perfana's pre-aggregated data current. Nothing errors: pages that show run graphs simply get slower and slower, because every read falls back to aggregating the raw samples. The PostgreSQL log shows `failed to start a background worker`. Set the value and restart PostgreSQL.

!!! warning "Too few locks fails hard"
    When the lock table runs out, queries fail with `out of shared memory` and *You might need to increase max_locks_per_transaction*. The lock table holds `max_locks_per_transaction` × (`max_connections` + `max_prepared_transactions`) entries, so **lowering `max_connections` makes it smaller**. A migration warns at deploy time when the table looks too small for a year of data.

## Disk space and compression

The load-test samples (every request and transaction) are the bulk of the data, followed by the collected metrics. Older data is compressed automatically, typically to a small fraction of its size:

| Setting (migration runner) | Default | Effect |
|---|---|---|
| `RAW_COMPRESS_AFTER` | `2 days` | How long load-test samples stay uncompressed. **Set it above your longest test:** a run that is still going while its first days are compressed still works, but its live figures get slower. Whole hours or days, for example `36 hours`. |
| `RAW_COMPRESS_INITIAL_START` | next 03:00 UTC | When compression first runs after the upgrade that introduced it. The first run works through the backlog and is I/O-heavy; pick a quiet time (ISO-8601 timestamp). |
| `DS_METRICS_COMPRESS_INITIAL_START` | next 02:00 UTC | The same, for collected metrics. |

These are read only when the database migrations run.

Nothing is deleted by default. To remove old raw data, see [Set up data retention](../administration/data-retention.md).

## How hard analysis works the database

The worker runs the analysis. Its heavy stages run one at a time across the installation; these settings tune the rest:

| Setting (worker) | Default | Effect |
|---|---|---|
| `WORKER_ANALYZE_CONCURRENCY` | `2` | Test-run analyses processed at the same time. |
| `WORKER_BATCH_CONCURRENCY` | `2` | Re-evaluations and re-fetches processed at the same time. |
| `AGGREGATION_WORK_MEM` | `128MB` | Memory per sort or hash step in the statistics aggregation. PostgreSQL can use it several times per query and per parallel worker, for each concurrent job, so the peak is roughly this × (1 + `max_parallel_workers_per_gather`) × 4. Raise it only with memory to spare. |
| `AGGREGATION_STATEMENT_TIMEOUT_MS` | `540000` | Time limit for one statistics aggregation. Keep it below 600000. |
| `ANALYTICS_STATEMENT_TIMEOUT_MS` | `120000` | Time limit for the other analysis queries. |
| `PERF_TEST_STATS_MIN_GROWTH` | `0.3` | While a test runs, its whole-run statistics are recalculated only once the run has grown by this fraction. Lower values make the live figures fresher and long tests much more expensive; `0` recalculates every minute. |
| `REEVALUATE_CHUNK_SIZE` | `5` | Runs handled per step when many runs are re-evaluated together. |

## Finding a slow database

- **The API logs slow requests** at WARN, by default those over 1 second (`SLOW_REQUEST_MS`), as `METHOD url status ms pool=total/idle/waiting jobs=…`. `waiting` above 0 means the connection pool is exhausted, not that a query is slow. `jobs=` names the analysis jobs running at that moment: slow requests that line up with an analysis are that analysis competing for the database.
- **Slow queries are logged** too (`SLOW_QUERY_MS`, default 1 second on the API; the worker logs its queries over 5 seconds).
- **`pg_stat_statements`**: sort by `shared_blks_read`, not by time. A query that reads a lot evicts everyone else's data from memory, so it slows down other queries while looking unremarkable itself.
- **Lock waits**: turn on `log_lock_waits` to see which statement holds a lock that an analysis waits for.

**Related**

- [Install Perfana](install.md)
- [Upgrade Perfana](upgrade.md)
- [Configuration reference](configuration.md)
- [Set up data retention](../administration/data-retention.md)
