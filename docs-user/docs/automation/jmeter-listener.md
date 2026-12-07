# Send JMeter results to Perfana

The [perfana-jmeter-timescaledb](https://github.com/perfana/perfana-jmeter-timescaledb) backend listener writes every JMeter sample straight into Perfana's TimescaleDB database. It writes requests, transactions, errors with their request and response, and active threads every second. Perfana reads these tables for the Performance Analysis card, the error analysis and the performance-test dashboards.

The listener writes the results only. The run itself is announced to the Perfana API by [perfana-cli](perfana-cli.md) or by your own `POST /api/test` call. The two are joined by the test run id.

This page describes listener v1.8.2.

## Before you start

- **Java and JMeter:** Java 17 or newer, and JMeter 5.6.3.
- **Network access:** the load generator can reach Perfana's PostgreSQL port (5432 by default). This is a direct database connection, not the Perfana API, so it may need a firewall opening that the API does not.
- **A database user:** see [The database user](#the-database-user).

## Install

Download `perfana-jmeter-timescaledb-1.8.2-all.jar` from the [releases page](https://github.com/perfana/perfana-jmeter-timescaledb/releases) into JMeter's `lib/ext` directory. Remove older versions of the jar first: JMeter loads `lib/ext` in alphabetical order, so an old copy can shadow the new one.

The thin jar is also on Maven Central as `io.perfana:perfana-jmeter-timescaledb:1.8.2`. It needs `org.postgresql:postgresql` 42.7.4 and `com.zaxxer:HikariCP` 5.1.0 next to it. Use it with the jmeter-maven-plugin or a custom JMeter image.

!!! warning "Don't run the listener's own SQL migrations"
    The listener repository contains SQL migrations that create the tables. They are for testing the listener on its own. Perfana's database already has these tables, and Perfana's migrations own them. Don't run the listener's migrations against it.

## Add the listener to your test plan

1. In your test plan, add **Listener > Backend Listener**.
2. Set **Backend Listener implementation** to `io.perfana.jmeter.timescaledb.JMeterTimescaleDBBackendListenerClient`. The parameter table fills with the defaults.
3. Leave each value as the `${__P(...)}` expression it shows, and pass the real values on the command line. Then one plan works in every environment and in CI.

```bash
jmeter -n -t checkout.jmx \
  -JtimescaleHost=perfana-db.example.com \
  -JtimescaleDatabase=perfana \
  -JtimescaleUser=perfana_ingest \
  -JtimescalePassword="$PERFANA_DB_PASSWORD" \
  -JtimescaleSslMode=require \
  -JrunId=checkout-load-00042 \
  -JsystemUnderTest=checkout-service \
  -JtestEnvironment=acceptance
```

!!! note "Connection properties use a different name"
    The connection parameters are named `timescaleDB...` in the table, but their properties are `timescale...`: `timescaleDBHost` reads `-JtimescaleHost`. All other parameters read a property of the same name, such as `-JrunId`.

    A plan saved with an older listener version keeps its own parameter list. A parameter missing from that list is not read from the command line, so re-add the listener to pick up new parameters.

## The identifiers must match the run

These three parameters decide which run the results belong to. They must equal what perfana-cli or your `POST /api/test` call sent, exactly and with the same case:

| Parameter | Must equal | Default if you forget |
|---|---|---|
| `runId` | the run's test run id | `Run` |
| `systemUnderTest` | the system under test | `SUT` |
| `testEnvironment` | the test environment | `test` |

The test run id joins the results to the run; the system and environment are used by several panels. When they don't match, the run shows empty or partial Performance Analysis panels, and nothing reports an error. The defaults write rows that no run will ever show. With perfana-cli, pass `__testRunId__`, `__systemUnderTest__` and `__environment__`, as in [How the load test learns the run id](perfana-cli.md#how-the-load-test-learns-the-run-id).

There is no workload parameter. The workload is known to Perfana from the API call.

## Connection parameters

| Parameter | Property | Default | Notes |
|---|---|---|---|
| `timescaleDBHost` | `timescaleHost` | `localhost` | Perfana's database host |
| `timescaleDBPort` | `timescalePort` | `5432` | |
| `timescaleDBDatabase` | `timescaleDatabase` | `jmeter` | **Set this** to Perfana's database, `perfana` by default |
| `timescaleDBSchema` | `timescaleSchema` | `public` | Leave it at `public`: Perfana reads its tables there |
| `timescaleDBUser` / `timescaleDBPassword` | `timescaleUser` / `timescalePassword` | empty | |
| `timescaleDBSslMode` | `timescaleSslMode` | `prefer` | `require` or `verify-full` across a network |
| `timescaleDBMaxPoolSize` | `timescaleMaxPoolSize` | `10` | |
| `timescaleDBConnectionTimeout` | `timescaleConnectionTimeout` | `30000` ms | Per connection attempt |
| `timescaleDBConnectionInitTimeout` | `timescaleConnectionInitTimeout` | `60000` ms | How long to keep retrying at start-up; `1` fails at once |
| `timescaleDBBatchSize` | `timescaleBatchSize` | `1000` | Rows buffered before a write |
| `timescaleDBFlushInterval` | `timescaleFlushInterval` | `1` s | Longest time between writes |

Don't leave spaces around numeric values in the plan: v1.8.2 does not trim them, and the listener fails to start.

## Other parameters

| Parameter | Default | Meaning |
|---|---|---|
| `scenarioName` | `Scenario` | The scenario. Perfana shows one performance-test dashboard per scenario. |
| `scenarioNamePerThreadGroup` | `false` | Appends `_<thread group name>` to the scenario, so each thread group is its own scenario |
| `location` / `nodeName` | `local` / `controller` | Where the load came from; set `nodeName` per load generator in a distributed test |
| `saveResponseBody` / `responseBodyMaxLength` | `true` / `16384` | Keep the response body of failed requests, up to this many characters |
| `normalizeUrls` | `true` | Groups URLs into patterns for the error analysis |
| `flattenNestedTransactions` | `true` | Reports only the outermost Transaction Controller as the transaction |
| `saveSessionVariables` | `false` | Store JMeter variables with each error; limit them with `sessionVariablesInclude`, `sessionVariablesMaxValueLength` (2048) and `sessionVariablesMaxTotalBytes` (16384). Don't include secrets. |
| `syntheticMonitoring` | `false` | For continuous monitoring: uses `scenarioName` as the run id and does not track threads |

## Transactions and samplers

Perfana shows transactions, with the requests (samplers) inside each one. The listener decides which is which:

- **Transaction Controllers:** a Transaction Controller's result is a transaction. Its samplers are its requests.
- **Explicit names:** a sampler labelled `Transaction::Sampler` belongs to transaction `Transaction`, whatever controller it sits in.
- **No Transaction Controllers:** in a plan with none, each sampler becomes a transaction of its own.

!!! warning "Stock JMeter drops samplers outside a transaction"
    On stock JMeter 5.6.3, in a plan that uses Transaction Controllers, a sampler outside every Transaction Controller is **dropped**. Put every sampler inside a Transaction Controller with **Generate parent sample** ticked, or label it `Transaction::Sampler`. The listener README describes an alternative JMeter build that removes this limitation.

## The database user

The listener needs a login on Perfana's database. Rather than reuse the account the Perfana services use, create a separate user for load generators. It needs:

- `USAGE` on schema `public`;
- `INSERT` on `requests_raw`, `transactions`, `requests_error`, `virtual_users` and `url_patterns`.

```sql
CREATE ROLE perfana_ingest LOGIN PASSWORD '<password>';
GRANT USAGE ON SCHEMA public TO perfana_ingest;
GRANT INSERT ON requests_raw, transactions, requests_error, virtual_users, url_patterns TO perfana_ingest;
```

This set of grants is derived from the statements the listener sends. Test it on a non-production database first. See [Database](../operate/database.md) for the database itself.

## When the database is slow

The listener buffers rows in memory and writes them in batches.

- **Writes block:** at 50,000 buffered rows or 64 MB of response bodies, the listener holds back the test threads until it catches up.
- **Bodies are skipped:** under pressure, it stops saving response bodies and session variables.
- **Rows are dropped:** at 100,000 rows it drops the oldest.

A run whose results look thin under heavy load may have lost rows this way. Check the JMeter log.

## Troubleshooting

- *The run shows no requests.* Check `runId`, `systemUnderTest` and `testEnvironment` against the run, then `timescaleDBDatabase`: the default `jmeter` is not Perfana's database.
- *`relation "requests_raw" does not exist`.* The listener is connected to the wrong database or schema.
- *`permission denied for table ...`.* The database user is missing a grant listed under [The database user](#the-database-user).
- *Some requests are missing.* See [Stock JMeter drops samplers outside a transaction](#transactions-and-samplers).
- *`NumberFormatException` at start-up.* A numeric parameter in the plan has a space around it.
- *New parameters have no effect.* The plan was saved with an older listener version; re-add the Backend Listener.
- *You have a JTL file instead.* See [Upload a JMeter result file](../test-runs/upload-jtl.md).
