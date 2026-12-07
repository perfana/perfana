# Send k6 results to Perfana

The [perfana-k6-timescaledb](https://github.com/perfana/perfana-k6-timescaledb) output extension writes k6 results straight into Perfana's TimescaleDB database. It writes requests, transactions, errors and virtual users, into the same tables as the [JMeter listener](jmeter-listener.md).

The extension writes the results only. The run itself is announced to the Perfana API by [perfana-cli](perfana-cli.md) or by your own `POST /api/test` call. The two are joined by the test run id.

This page describes extension v0.1.0.

## Before you start

- **Build tools:** Go 1.25 or newer and [xk6](https://github.com/grafana/xk6), to build a k6 binary that includes the extension.
- **Network access:** the load generator can reach Perfana's PostgreSQL port (5432 by default). This is a direct database connection, not the Perfana API.
- **A database user:** the same grants as for the JMeter listener. See [The database user](jmeter-listener.md#the-database-user).

## Build k6 with the extension

```bash
xk6 build v2.2.0 --k6-repo go.k6.io/k6/v2 --with github.com/perfana/perfana-k6-timescaledb
```

This produces a `k6` binary in the current directory. In CI, build it once into a container image rather than on every run.

## Run a test

Pass the options through environment variables. Each option has one, named `K6_TIMESCALEDB_` followed by the option name in upper snake case:

```bash
export K6_TIMESCALEDB_URL="postgres://perfana_ingest:${PERFANA_DB_PASSWORD}@perfana-db.example.com:5432/perfana?sslmode=require"
export K6_TIMESCALEDB_RUN_ID=checkout-load-00042
export K6_TIMESCALEDB_SYSTEM_UNDER_TEST=checkout-service
export K6_TIMESCALEDB_TEST_ENVIRONMENT=acceptance
```

```bash
./k6 run --out perfana-timescaledb script.js
```

You can also put the options after the output name: `--out "perfana-timescaledb=runId=...,systemUnderTest=..."`. A value given there wins over the environment variable. Keep the database URL in the environment variable, though: the `--out` argument is split on every comma, so a URL containing a comma breaks. A password in it would also show up in the process list.

## The identifiers must match the run

| Option | Must equal | Default if you forget |
|---|---|---|
| `runId` | the run's test run id | `Run` |
| `systemUnderTest` | the system under test | `SUT` |
| `testEnvironment` | the test environment | `test` |

These must equal what perfana-cli or your `POST /api/test` call sent, exactly and with the same case. When they don't, the run shows empty or partial panels, and nothing reports an error. With perfana-cli, pass `__testRunId__`, `__systemUnderTest__` and `__environment__`; see [How the load test learns the run id](perfana-cli.md#how-the-load-test-learns-the-run-id).

## Options

| Option | Default | Notes |
|---|---|---|
| `url` | `postgres://localhost:5432/k6?sslmode=prefer` | **Set this.** Host, port, user, password, database and SSL mode in one PostgreSQL URL. The database is `perfana` by default, not `k6`. |
| `schema` | `public` | Leave it at `public`: Perfana reads its tables there |
| `maxPoolSize` | `10` | |
| `flushInterval` | `1s` | How often rows are written |
| `scenarioName` | `Scenario` | The scenario in Perfana (see below) |
| `location` / `nodeName` | `local` / `controller` | Where the load came from |
| `saveResponseBody` | `true` | Keep error bodies (needs the fork described below) |
| `normalizeUrls` | `true` | Groups URLs into patterns for the error analysis |
| `flattenNestedTransactions` | `true` | Reports only the outermost group as the transaction |
| `saveFailedChecks` | `true` | Records a failed `check()` as an error |
| `syntheticMonitoring` | `false` | For continuous monitoring: uses `scenarioName` as the run id |

The README also lists `batchSize`, but v0.1.0 ignores it: rows are written every `flushInterval`.

## How k6 results map to Perfana

- **Transactions:** a `group()` is a transaction, and the requests inside it are its requests. A `transaction` tag on a request overrides the group. A request outside every group becomes a transaction of its own.
- **Request names:** the request's `name` tag becomes its name. Set it on requests with dynamic URLs, so they group into one entry.
- **Failed checks:** a failed `check()` adds an error row, but does not mark the request itself as failed.
- **Scenarios:** the Perfana scenario is the `scenarioName` option, not k6's own scenario. All k6 scenarios in one test land in one Perfana scenario.
- **Not recorded:** request and response sizes and the started and finished thread counts. Panels that need them stay empty.

## Error details

Stock k6 does not give an output extension the request URL or the headers and body of a failed response. The extension still records each error, but without these details. A k6 fork from Breaking-IT adds them; build with `-tags k6fork` against that fork and set `K6_HTTP_ERROR_DATA=true` and `K6_HTTP_REQUEST_URL=true`. See the extension README.

## When the database is slow

When a write takes longer than `flushInterval`, or more than 50,000 rows are waiting, the extension stops saving headers and bodies. If a write fails, that batch of rows is lost and counted in the k6 output. The extension connects once at start-up and does not retry: if the database is unreachable then, the test does not start.

## Troubleshooting

- *The run shows no requests.* Check `runId`, `systemUnderTest` and `testEnvironment` against the run, then the database in `url`.
- *`unknown output type perfana-timescaledb`.* You are running a k6 binary built without the extension.
- *`relation "requests_raw" does not exist`.* The URL points at the wrong database, or `schema` is not `public`.
- *`permission denied for table ...`.* The database user is missing a grant; see [The database user](jmeter-listener.md#the-database-user).
- *All k6 scenarios appear as one.* That is how v0.1.0 works; see [How k6 results map to Perfana](#how-k6-results-map-to-perfana).
