# Perfana Worker

> Back to [CLAUDE.md](../../CLAUDE.md) for project-wide context.

Background job processing service using **BullMQ** with Redis for queue management and PostgreSQL for data storage.

## Architecture

- **Queue System**: BullMQ v5 with Redis (multi-queue: critical, processing, background, batch, delayed)
- **Pipeline Pattern**: All pipelines extend `BasePipelineTypeORM` — provides DB access, transactions, structured logging
- **Registration**: Pipelines registered declaratively in `src/workers/pipeline-registrations.ts`

## Pipelines

| Pipeline | Job Name | Purpose |
|---|---|---|
| MetricsPipeline | `metrics-collection` | Grafana data extraction |
| StatisticsPipeline | `statistics-calculation` | Statistical aggregations |
| AdaptPipeline | `adapt-analysis` | ADAPT regression detection |
| ControlGroupsPipeline | `control-groups-pipeline` | Baseline comparison groups |
| ControlGroupStatisticsPipeline | `control-group-statistics` | Control group stats |
| ChecksPipeline | `checks-evaluation` | Performance requirement evaluation |
| PanelsPipeline | `panels-processing` | Dashboard panel processing |
| DynatracePipeline | `dynatrace-collection` | Dynatrace monitoring data |
| PerformanceTestMetricsPipeline | `performance-test-metrics` | Perf test source metrics |
| TransactionStatsRollupPipeline | `transaction-stats-rollup` | Per-test-run tdigest rollup for transactions/samplers (#150, #151) |
| ReevaluateChecksPipeline | `reevaluate-checks` | Re-evaluate check results |
| DataSanityCheckPipeline | _(none)_ | Post-analysis validation — no job name; called directly by `analyzeTestWorker` |

`statistics-calculation` is also enqueued on its own, outside an analysis run: the API's
`POST /data/recalculate-statistics/:testRunId` puts it on `perfana-analyze` so a run's
`ds_metric_statistics` can be rebuilt from `ds_metrics` already in the database. It fetches nothing
from Grafana or Dynatrace, so it is safe on a run whose dashboard window has expired.

`transaction-stats-rollup` is likewise enqueued from outside an analysis run, by the API's read
path. The stage writes `test_run_transaction_stats` (from `transactions`) and
`test_run_sampler_stats` (from `requests_raw`) in one transaction, but it runs ~0.2s after the run
is marked completed, and `requests_raw` ingestion can still be in flight — observed up to 36s past
`end_time`. The transaction half then succeeds, the sampler half aggregates an empty table, and the
job commits looking healthy; nothing retries it, because every readiness check reads the half that
was written. `repairEmptySamplerRollup` in the API detects the mismatch on the first row expand and
re-enqueues this job. Two consequences for anyone changing the pipeline: its first act is an
**unconditional delete** of all three rollup tables for the run, so the API's probe has to prove
both halves can be rebuilt before asking for a re-run — a re-run that cannot would let a read
destroy the working half; and if the job exhausts its retries it stays in BullMQ's failed set under
the same jobId, where a later `add` is a silent no-op and the repair goes quiet until that job is
cleared. `scripts/backfill-test-run-stats-rollup.ts` is the operator-side fix: it selects runs
missing **either** half (a transaction-only predicate skipped exactly the affected runs) and stops
when a poll returns no ids it has not already served this invocation, since an unrepairable run
stays a candidate forever.

A third writer runs it **inline** (v0.2.95.25): a re-evaluate's `checks-evaluation` job is enqueued
with `repairRollup: true`, and `ChecksPipeline.ensureTransactionRollup` executes
`TransactionStatsRollupPipeline` before the checks transaction when `test_run_transaction_stats` has
zero rows for the run and `transactions` has at least one. Without it the Apdex check's rollup
fast path (one `unnest` statement for the whole workload since v0.2.95.32, one per transaction before)
misses every transaction and falls back to raw `transactions` scans (45 s on a run with a
workload-level SLO). It is bounded to the re-evaluate path (the analyze path ran the rollup stage
three positions earlier), at most one rollup per checks job (the stage is not chunked and the
orchestrator waits 30 min on it), and never on a run with no `transactions` rows, because the
rollup's unconditional delete would wipe that run's sampler half on every pass. Best-effort: a failed
or skipped rollup is logged at warn and the raw path runs as before.

The checks stage reads the rollup a second way since v0.2.96.1: an `avg` SLO on the perf-test
Transaction / Request Error Rate panels (105 / 205) takes `SUM(failed_count) / SUM(total_count)` from
the `ramp_up_excluded = true` rows (`DataAggregator.pooledErrorRates`) instead of
`ds_metric_statistics.mean`, which averaged the per-bucket ratios unweighted. A series without a
rollup row keeps the bucket mean and is named in a `Pooled error rate unavailable` warning; the
request-level series name comes from the same `samplerMetricNameSql` fragment the writer uses. See
[CLAUDE.md](CLAUDE.md), "The perf-test error-rate SLO reads the transaction rollup".

`checks-evaluation` evaluates every SLO operator in one place, `src/pipelines/checks/requirement-operator.ts`
(v0.2.95.31), shared by `RequirementChecker` and `AggregatedBenchmarkEvaluator`: `lt lte gt gte eq ne`
and their symbols (`< <= > >= = !=`). Until then `RequirementChecker` knew only `lt`/`gt` and answered
every other operator with an "Unknown requirement operator" warning and a pass, so an SLO "≠ 26.25"
on a target measuring 26.25 was reported as met. Two things about it are load-bearing: it coerces
both sides with `Number()` first, because `benchmarks.requirement_value` is NUMERIC and node-postgres
hands it over as a string (`<` coerces, `===` does not, so `eq`/`ne` could never match without it);
and it returns `null` for an operator nobody defined, leaving the caller to decide — `RequirementChecker`
still logs the warning and passes, deliberately, since the SLO row is what is wrong, not the run.
Existing `check_results` are not rewritten; re-evaluate a run to get the corrected verdict.

The Apdex SLO check (`src/pipelines/checks/ApdexCalculator.ts`) has a sample floor since v0.2.95.34:
`benchmarks.apdex_min_samples` (default 50, `COALESCE`d in `BenchmarkMatcher` because the column is
nullable for SUT imports). A transaction with fewer executions than the floor is reported with its
score and counts but written as `meets_requirement: null` with `below_min_samples: true`, and a
workload SLO in which no transaction reached the floor returns `null` too rather than a green pass.
Two things not to undo: the floor is measured against `observed_count` (every row in the window,
failed included), not `total_count` (the scored rows, success-only unless `include_failed_requests`),
so a mostly-failing transaction cannot hide under it — that is why the success filter sits in each
aggregate's `FILTER` clause rather than the `WHERE`; and the `total_count === 0` NO_DATA branch runs
first, so the floor never turns a no-data failure into a pass. `ChecksPipeline` computes the run's
verdict as `bool_and(COALESCE(meets_requirement, true))`, so a NULL row is a pass there; any reader
that wants "failed" must test `=== false`. The rollup fast path and the raw fallback still count the
window differently near the floor (TODOS.md).

The Trend SLO (`evaluate_type = 'trend'`, v0.2.96.4) shares that tri-state.
`StatisticsPipeline` writes `ds_metric_statistics.trend_pct_per_hour` (`regr_slope(value,
date_part('epoch', time)) * 3600 / ABS(AVG(value)) * 100`, the OLS slope as % of the series mean per
hour; `0` for a constant series whose mean is 0, so an error count with no errors is a flat line
rather than a missing row) and `trend_corr` (`corr(value, date_part('epoch', time))`), in the same
pass and window as every other statistic. `DataAggregator` maps `trend` onto the first and flags a
series as a non-trend — `weak_trend: true`, `trend_corr` on the target, and excluded from the panel
average — when `|r| < TREND_MIN_CORR` (0.5), `count < TREND_MIN_POINTS` (10), or r is NULL/NaN; both
floors are module constants. `RequirementChecker` writes such a row `meets_requirement: true`
(v0.2.96.7): the SLO exists to flag a series that *is* drifting, so nothing to flag is nothing to
fail, and judging the noise slope against the threshold would be a verdict on a number the floor
already called meaningless. It was `null` until then, which made a check whose series were all weak
read `None of the N targets could be evaluated`. `RequirementChecker` still writes
`meets_requirement: null` with `None of the N targets could be evaluated` for a check in which nothing
was judged (any evaluate type — a pattern that excludes every series no longer reads as a pass), and
the failed count in the message counts `meets_requirement === false` rows only. Two things about the
columns: `upsertPerfTestStatistics` sets both to NULL on every live tick, so only
`statistics-calculation` ever writes them; and rows from before migration 1809 hold NULL until the
run's statistics are recalculated, which `DataAggregator` reads as "no target", not as a weak trend.
The `%/h` unit is the API's job (three writers), not the worker's. See [CLAUDE.md](CLAUDE.md), "A Trend
SLO judges the slope of a series".

### The perf-test pipeline writes an extra "all aggregated" dashboard

`PerformanceTestMetricsPipeline` writes one dashboard per scenario, plus — since v0.2.95.4 — one
more: `Performance test metrics all aggregated` (uid `performance-test-metrics-all-aggregated`),
generated from the pseudo-scenario `ALL_AGGREGATED_SCENARIO = 'all aggregated'` in
`src/constants/performance-metrics.ts`. It carries the same panels with one series on each, named
`All aggregated`, rolled up over every scenario, transaction and sampler in the run — plus, on
Error Count (301) since v0.2.97.16, one `All aggregated.<code>` series per response code beside
that total, and on Errors/sec by Response Code (304) since v0.2.97.19, the same per-code split
with one point per bucket instead of one per run. Being an ordinary scenario dashboard is the
whole trick — every dashboard dropdown in the web app lists it with no client-side special case.

Six things not to undo:

- **The roll-up is a second `GROUPING SETS` entry — `(bd.bucket_time)`, one of three, the third
  being `(bd.scenario_name, bd.bucket_time)` for the per-scenario `total` series — on the existing
  aggregation in `helpers/transactions-processor.ts` and `helpers/requests-processor.ts`, and it is
  free.** Measured *faster*: requests 2994 ms → 2337 ms on a 1.4M-row run. The ordered-set
  aggregates (`PERCENTILE_CONT`) had already ruled out a HashAggregate, so Postgres serves both
  levels from one sort, and `bucket_time` at the head of that sort matches the hypertable's physical
  order and earns an Incremental Sort. It also keeps the percentiles and Apdex brackets **exact** —
  they are computed over the raw rows, not averaged from per-transaction values. A separate query or
  a JS pass over the per-transaction rows costs a scan and loses that. The roll-up row is the one
  with `GROUPING(bd.scenario_name) = 1`; the SQL's `CASE` maps it to the pseudo-scenario, and
  nothing branches on it in JS.
- **Neither query has an `ORDER BY` any more.** It used to be a prefix of the group-key sort and
  therefore free; with `bucket_time` leading that sort it becomes a second, top-level sort that
  spills — 22 MB (requests) / 3 MB (transactions) on the same run, growing with the series count.
  Neither aggregate reaches JS: both feed an `INSERT … SELECT`.
- **No `ds_compare_config` rows are created for it, with one deliberate exception** — it is
  display-only and ADAPT never evaluates it. A run-wide average moves whenever the traffic mix
  shifts, so trending it would fail runs in which no individual transaction regressed. The
  exception is panel 304 (v0.2.97.19), which writes an **unclassified** panel-level row for the
  roll-up (`createDsCompareConfigRecordPanelLevelNoClassification`). A configless series is not
  actually unevaluated — the `with_compare_config` CTE's `COALESCE` falls back to
  `DEFAULT_COMPARE_CONFIG` (bound from `getDefaultCompareConfig()`) — and what keeps 301-303's roll-up harmless is their one point per
  run tripping the sample floor. 304's zero-filled series clear that floor, so the missing
  classification (`higherIsBetter: null`, which `buildConclusionLogic` never turns into a
  `regression`) is the only thing keeping it out of the run verdict, and the row also pins the
  aggregation to `mean` because the default's `median` reads 0 on a sparse error series. See
  [CLAUDE.md](CLAUDE.md), "Errors/sec: Transaction (109), Request (220) and the per-code
  breakdown over time (304)".
- **A real scenario named `all aggregated` gets its own row dropped in favour of the roll-up.** Both
  land on one dashboard, and two rows sharing `(dashboard, panel, metric_name, time)` inside one
  `ON CONFLICT DO UPDATE` batch are rejected by Postgres outright, failing the whole pipeline.
  `ErrorsProcessor` (both branches) and `VirtualUsersProcessor` filter the real scenario out before
  appending the roll-up — `ErrorsProcessor`'s main branch counts it into the roll-up's per-code
  totals first, then skips its own dashboard rows. Losing one pathologically-named scenario's row
  beats failing every run.
- **Both scenario queries `GROUP BY` their output expressions, not the raw columns (v0.2.97.16).**
  `COALESCE(scenario_name, 'default')` in the SELECT with `GROUP BY scenario_name` resolves to the
  input column, so a run holding both a NULL and a literal `default` scenario returns two rows that
  coalesce to one metric name — and two rows sharing `(dashboard, panel, metric_name, time)` are
  rejected by the upsert batch, which fails the `performance-test-metrics` stage for that run on
  every analysis. `ErrorsProcessor` is `GROUP BY 1, 2` (scenario and response code),
  `VirtualUsersProcessor` `GROUP BY 1`. Latent on panels 301/302/303 until that version.
- **The virtual-user roll-up is JS arithmetic on purpose.** Threads add across scenarios, so the
  run-wide figure is a sum — but each scenario's average covers only its own samples, so a scenario
  active for part of the run would contribute its full average to the whole. `VirtualUsersProcessor`
  weights each scenario's average by its sample count against the longest-running scenario. Grouping
  raw `virtual_users` rows on `time` and summing was tried and rejected: samples are sub-second and
  independent per scenario, so only 6,662 of 128,919 distinct timestamps carry more than one
  scenario and the sum degenerates to individual sample values — 65.7 against an actual 1249. The
  exact answer needs `time_bucket_gapfill` + `locf`, which needs both window bounds, and `end_time`
  is null on a running test. The max is the sum of per-scenario maxima, an upper bound, flagged with
  a `ponytail:` marker.

`DataSanityCheckPipeline` pays for this too: its sparse-metric filter now excludes the
scenario-level panels by **title** (`Error Count`, `Avg Active Threads`, `Max Active Threads`), not
only by metric name. Those panels hold one point by construction, and the metric-name exclusion only
matched the per-scenario spelling — on this dashboard they are all named `All aggregated`, so
without the title filter every run reports three sparse metrics forever. The title filter is also
the whole of what covers Error Count's per-response-code series (v0.2.97.16): the metric-name list
matches the bare `error_count`, never `error_count.<code>` or `All aggregated.<code>`.

The name `All aggregated` collides with a pre-existing **synthetic** dropdown entry in the web app
and the report renderers, guarded on both sides; see "The perf-test pipeline writes one extra
dashboard, and its series name was already taken" in [CLAUDE.md](CLAUDE.md) before touching
either.

### `ds_adapt_results` is upserted, so `AdaptPipeline` also has to delete

`ResultsProcessor.processAdaptResults` is a pure `INSERT … ON CONFLICT DO UPDATE` sourced from
`ds_metric_statistics`. Narrowing a run's analysis time range makes `StatisticsPipeline` delete and
rewrite that table from the new offsets, so the excluded metrics vanish from it — and until
v0.2.94.7 their `ds_adapt_results` rows survived, still labelled from the old window.
`buildConclusionSQL` counts every row for the run with no freshness predicate, so one orphan pinned
the run at REGRESSION forever. `is_stale` does not help: only the
`mark_results_stale_on_config_change` trigger sets it, and neither the conclusion SQL nor the API
read path reads it.

`ResultsProcessor.deleteOrphanedResults()` now runs right after the upsert as the
`delete-orphaned-results` substage, scoped to the same `metricFilter` so a single-metric
re-analysis cannot delete anything else. Three rules if you touch it:

- **Keep the `EXISTS` guard.** It refuses to run against a test run with zero
  `ds_metric_statistics` rows. "Every metric is orphaned" is never real — it means the statistics
  computation produced nothing, and deleting on that reading destroys history that cannot be
  rebuilt once `ds_metrics` has aged out. `StatisticsPipeline` reaches that state while returning
  `{ success: true }` (it warns `Metrics exist … but no statistics were written` when org-scoping
  drops every dashboard), and `AdaptValidator.checkEmptyControlGroups` selects `FROM
  ds_metric_statistics` and groups by `test_run_id`, so a run with no rows forms no group and is
  never reported as empty. Same reasoning as `repairEmptySamplerRollup` in the API: the probe stays
  strict because the statement deletes. (Until v0.2.95.0 `StatisticsPipeline`'s own metrics probe
  was evaluated batch-wide while its `DELETE` was too, so one live run could authorise wiping an
  aged-out run's statistics — see "The metrics probe is per run" below.)
- **It fixes one orphan class only.** The unique key carries `control_group_id`; the `DELETE`
  ignores it on purpose and matches on metric identity. A metric that keeps its statistics but
  loses its control-group row keeps its stale verdict — that is the `pct_agg` baseline case below,
  and it is unchanged.
- **Key the `EXISTS` guard on the unnested run list, never on the row being deleted
  (v0.2.95.26).** The upsert inserts the run's `ds_adapt_results` rows in the same transaction,
  so on a first analysis the planner still estimates ~1 row for the run. Written as
  `EXISTS (… WHERE ms_any.test_run_id = ar.test_run_id)` the whole-run probe was nested inside
  the per-row loop and re-run once per row — metrics x metrics, 26.5k metrics past the 120 s
  `ANALYTICS_STATEMENT_TIMEOUT_MS` that `AdaptPipeline` runs under, and every re-evaluate of
  that run failed the same way because the rolled-back rows never landed. It is now
  `ar.test_run_id IN (SELECT r.test_run_id FROM unnest($1::text[]) r WHERE EXISTS (… r …))`,
  which references nothing from `ar` and is evaluated once. Keep it in the **same statement** as
  the anti-join (a probe in its own statement opens a snapshot window for a concurrent empty
  statistics rewrite to land between probe and DELETE), and keep the anti-join correlated on
  all four columns of `uniq_ds_metric_statistics` so it stays a per-row index probe. A
  re-evaluate of an already-analysed run never showed this (163 ms, merge anti-join); the
  measurements are in [CLAUDE.md](CLAUDE.md), item 3 of "`ds_adapt_results` is written by an upsert".

### The control-group fast path needs `pct_agg`

`ControlGroupStatisticsPipeline` pools per-run t-digests with `rollup(pct_agg)` (#289). A control
run whose `ds_metric_statistics` rows predate that column — or that came from a backup or a SUT
transfer — has `pct_agg = NULL` and falls back to a raw scan over `ds_metrics` that runs out of
time on a large baseline, leaving `ds_control_group_statistics` empty and ADAPT reporting
INSUFFICIENT_DATA against a baseline that is fine.

`backfillMissingSketches()` runs before the aggregation transaction and reruns `StatisticsPipeline`
on those control runs so the fast path applies (#552). It is **best-effort**: any failure is caught
and the legacy scan still runs. `StatisticsPipeline` can also succeed while writing nothing (no
`ds_metrics` rows left), so check `processedRecords`, not `success`, before calling the sketches
repaired.

It **chunks itself**, on the same `REEVALUATE_CHUNK_SIZE` the orchestrator uses (v0.2.95.0).
Chunking the caller does not bound it: the orchestrator chunks *control groups*, and this expands
each group to its member test runs, so a 5-group chunk routinely becomes 50+ runs. Those all land
in one `StatisticsPipeline` invocation sharing a single transaction's
`max_tuples_decompressed_per_dml_transaction` budget — which reintroduces `tuple decompression
limit exceeded` through the back door, where the catch above swallows it into the legacy raw scan
that then blows the 540s aggregation budget. The constant is imported from `lib/utils/chunking.ts`
rather than redeclared, so the two cannot drift while bounding the same budget.

### The metrics probe is per run

`StatisticsPipeline.filterRunsWithMetrics` probes each run individually for any `ds_metrics` rows,
and the decompression, the `ramp_up` refresh and the aggregation all run on exactly that filtered
set. Two rules:

- **Per run, not per batch.** A batch-wide answer let one run with live metrics authorise deleting
  the statistics of every aged-out run beside it, while the re-`INSERT` only refilled the runs that
  still had raw data. For an older run that is unrecoverable. Harmless while batches were small and
  hand-picked; an analysis-window apply across a workload mixes recent and aged-out runs by
  construction, which is what made it reachable. Each probe is an index descent stopping at the
  first row (`test_run_id` leads the index and is the `compress_segmentby` key), so N probes cost
  effectively nothing.
- **It asks only whether rows EXIST, never whether any are in-window.** A `ramp_up = false` probe
  would answer against the very flags `refreshRampUpFlags` is about to rewrite, and its answer
  decides whether the run gets new flags at all. "The new window excludes every sample" is also a
  correct outcome that should produce empty statistics, not a skipped run stranded with new flags
  and the previous window's statistics. The cost is that a zero-row result after a positive probe
  now has two causes — org-scoping dropped every dashboard, or the window legitimately excludes
  everything — so it warns rather than asserts.

### Heavy aggregations get their own budget (v0.2.93.3)

`StatisticsPipeline` and `ControlGroupStatisticsPipeline` call
`BasePipelineTypeORM.setAggregationBudget(manager)` as the **first** statement inside
`withAnalyticsTransaction`. It applies `AGGREGATION_STATEMENT_TIMEOUT_MS` (default `540000`) and
`AGGREGATION_WORK_MEM` (default `128MB`) via `set_config(name, value, true)` — bound, not
interpolated, so an operator-supplied env string never reaches the parser.

Since v0.2.95.32 the logic lives in the leaf module `src/pipelines/helpers/aggregation-budget.ts`:
`applyAggregationBudget(manager)` is what `setAggregationBudget` delegates to, and
`withAggregationBudget(dataSource, fn)` opens its own transaction and applies it first. The
perf-test writers in `helpers/perf-metrics-writer.ts` — `insertDsMetricsFromAggregate` (the
requests and transactions aggregates) and `upsertPerfTestStatistics` — use the second form on every
live tick and every full pass. Before that they ran as bare `dataSource.query` calls at the pool
default `work_mem` (4MB, spilling 69 MB and 143 MB respectively on a 2.5 M-row run) with a
`statement_timeout` equal to the client `query_timeout`. They run outside `HeavyStageMutex`, so
count one budgeted statement per live run on top of the serialised heavy stages when sizing
`AGGREGATION_WORK_MEM`.

Three rules if you touch this:

- **First statement, not next to the `INSERT`.** `SET LOCAL` is transaction-scoped. Placing it
  beside the aggregation leaves every earlier statement on the 120s cap, including
  `StatisticsPipeline`'s `ramp_up` refresh, which rewrites a compressed run and is the statement
  most likely to exceed it. In `ControlGroupStatisticsPipeline` it is set once for the whole batch
  rather than per group, because a per-group `SET LOCAL` would silently widen the budget for every
  later group anyway.
- **Separate from `ANALYTICS_STATEMENT_TIMEOUT_MS` on purpose.** That one is a *cap* on runaway
  reads and has to stay lowerable; these two are the job's own work and a 20M-row run needs more
  than 120s. Lowering the analytics cap no longer shortens these jobs.
- **Keep the timeout strictly below `600000`** — the analytics pool's client-side `query_timeout`
  (`src/config/typeorm.config.ts`). At equal deadlines node-postgres destroys the connection instead
  of letting Postgres cancel the statement, so you lose the clean rollback and get a torn socket
  instead of `canceling statement due to statement timeout`.

Read from `process.env` rather than `getConfig()`, mirrored in `src/config/environment.ts` so a bad
value is rejected at boot — same reason `TransactionStatsRollupPipeline` reads
`ROLLUP_STATEMENT_TIMEOUT_MS` directly: the full schema needs secrets a unit test has no reason to
provide. That one follows the same below-`600000` rule: its default is `540000` since v0.2.95.25
(it was `600000`, and the torn socket made `db.transaction`'s retry re-run the whole DELETE+INSERT
rollup up to 3x while the orphaned statement kept running), it is bound via `set_config` rather than
interpolated, and a non-numeric value falls back to the default instead of aborting every rollup.

### Updating `ramp_up` on compressed `ds_metrics`

`ds_metrics` is compressed with `compress_segmentby = 'test_run_id'` from 2 days on (migration 1805,
v0.2.95.18; 7 days before that), and `ramp_up`
is neither segmentby nor orderby — so an `UPDATE` guarded on it decompresses the run's entire
segment as DML even when zero rows change, up to
`max_tuples_decompressed_per_dml_transaction` (100k, charged per **transaction**).

`StatisticsPipeline` handles this in three steps, and all three matter:

1. `findRunsWithStaleRampUpFlags` asks with a **SELECT** (a read decompresses transiently and
   rewrites nothing) and returns `MIN(m.time)`/`MAX(m.time)` over the **disagreeing rows** — not
   the run's `start_time`/`end_time`.
2. `decompressChunksForRange` is then called **per run, outside the transaction**, over those
   bounds. `decompress_chunk` is chunk-granular and a chunk holds every run in its time range, so a
   wider range converts other runs' data to row store too and slows every later query over that
   window until the compression policy catches up. A stale trailing flag spans minutes; run-wide
   bounds decompressed hours, and a batch spanning months decompressed the months between.
   Since migration 1804 (v0.2.95.17) `ds_metrics` and `requests_raw` create 1-day chunks, which
   bounds that collateral to one day; chunks created earlier keep their 7-day range.
3. The `UPDATE` runs once per run, bound to the same `test_run_id` + `time` bounds — both
   compression-aware columns, so TimescaleDB skips whole batches on their min/max metadata.

The decompression goes through `perfana_decompress_chunk`, a `SECURITY DEFINER` wrapper from
migration 1804 (its twin `perfana_compress_chunk` is what `recompressTouchedChunks` calls). The
worker connects as `perfana_system`, which does not own the hypertables, and TimescaleDB refuses a
direct `decompress_chunk` with `must be owner of hypertable` — so before v0.2.95.17 every call was
a silent no-op and the `UPDATE` ran as DML on the compressed chunk. Each chunk is decompressed in
its own transaction under a 540 s `statement_timeout` (`DECOMPRESS_STATEMENT_TIMEOUT_MS`, kept
below the pool's 600 s `query_timeout`), and a chunk that fails is remembered in
`undecompressableChunks` and not retried by the same process — a legacy 7-day chunk is ~10 GB of
row store, and every stale run overlapping it would otherwise pay the same failed attempt while the
heavy-stage lock is held.

Its "skipped" path logs at **warn**: a silent no-op (`perfana_decompress_chunk` missing on a
database that has not run migration 1804, recompressed in between, TimescaleDB error) surfaces
later as `tuple decompression limit exceeded` with nothing in the log explaining why.

`StatisticsPipeline` is not the only caller. The re-evaluate orchestrator decompresses before two
upsert paths as well: the force-refetch branch when no delete ran (the Grafana/Dynatrace
re-collection is an `INSERT ... ON CONFLICT DO UPDATE`, which decompresses the matching segments
as DML), and since v0.2.95.18 the missing-data gap fill, for the same reason — with `compress_after`
at 2 days that is any gap on a run more than ~3 days old. All of it is put back once, by
`recompressTouchedChunks` in the orchestrator's `finally`.

`recompressTouchedChunks` drains a Set that lives on the process-singleton
`WorkerDatabaseService`, so every job in the process shares it. Both callers — the re-evaluate
orchestrator and `analyze.ts` — therefore guard the drain on `lockAcquired` (v0.2.97.28): a job
refused the `sut:env:workload` scope lock decompressed nothing, and draining there would recompress
the **blocking** job's chunks while it is still writing to them. On the analyze side that refusal is
not one event but a re-park every `BLOCKED_REPARK_MS` for up to `BLOCKED_MAX_WAIT_MS`, so it fired
once a minute for up to an hour. What is *not* fixed: a job that did hold the lock and finished
first can still recompress a chunk another in-flight job needs. `HeavyStageMutex` keeps two jobs out
of `refreshRampUpFlags` at once, but the drain in a `finally` is not under that mutex — issue #589
has the per-chunk ref-counting that would close it, and why it was judged not worth the
concurrency surface yet.

`MAX_DECOMPRESSED_CHUNKS` (8, `WorkerDatabaseService`) caps how many chunks one process holds in
row store at a time. A 1-day chunk is ~16 GB decompressed and recompression happens only at the
end of the re-evaluate, so a bulk apply over 100 runs on distinct days would otherwise inflate the
volume by ~1.6 TB with nothing checking free space. Past the ceiling a chunk is skipped with a
warning (`chunks already in row store (ceiling 8); re-evaluate fewer runs at a time`) and that
run's write stage fails visibly with `tuple decompression limit exceeded` instead of filling the
disk. It is a count, not a byte budget.

**Do not add a diagnostic `COUNT` back to either pipeline.** Three of them existed only to log
"will process N unique metrics" and warn on an expected-vs-actual mismatch, and each read
`ds_metrics` in full — 16s for a `COUNT(*)` on 20.6M rows, 32s on that same run for a composite
`COUNT(DISTINCT ...)` (unparallelisable, spills an external sort of anonymous `ROW()` values, and
still costs 4.7s / ~370MB of temp I/O on a run of only 1.58M rows), and the control-group twin,
which scanned raw `ds_metrics` **on the fast path too**. Only an `EXISTS` probe survives, guarding
the `DELETE` so a run whose `ds_metrics` have aged out keeps its statistics instead of having them
wiped and replaced with nothing. Every number the removed logs carried is in the `INSERT`'s row
count already.

### A switched-off source still counted against coverage

`MetricCollectionGapService.calculateCoverage` divides the summed `collected_ranges` by (run duration
x number of `ds_metric_collection_status` rows), and `DataSanityCheckPipeline` invalidates the run
below `SANITY_CHECK_MIN_COVERAGE`. Since v0.2.95.22 the `performance_test` row is left out of that
average: its data comes from `requests_raw` in this database, never from an external source that
can go missing, so its ranges say nothing about what was collected, and averaging its ~100% in
would let a Grafana source at 65% pass the 80% gate. `isCollectionComplete` leaves the row out for
the same reason (v0.2.95.23): its `is_complete` is the perf-test stage's own finalisation marker,
set after this check runs, not a collection result. A
JMeter-only run (perf-test row only) reads 100%. Registering a source that cannot collect is therefore enough to
fail a run on its own — with no other live source, coverage is 0% and the reason reads
`Data collection coverage is 0% (threshold: 80%)`.

The incremental ticks cannot save it: `incremental-metrics.ts` writes a **zero-width** range when
`dataPoints === 0`, deliberately, so the window is retried instead of skipped. The full-span range
written at analyze time is the only thing that ever makes coverage read 100%.

That retry is all-or-nothing per tick, which is why a Dynatrace host whose minute buckets publish
late used to lose them for good: the other hosts answered, the range was recorded, and nobody asked
again. Since v0.2.95.27 `DynatraceCollector` queries `DYNATRACE_INGEST_LOOKBACK_MS` (2 min, a
constant in `helpers/incremental/dynatrace-collector.ts`, not an env var) before every live tick's
window and lets the upsert overwrite the overlap. It is off once the run is `completed` — the
gap-fill paths decompress exactly the window they query — and the range bookkeeping clamps
`maxDataTimestamp` to `fromTime` so a lookback that returns only old rows cannot record an inverted
range. Details in [CLAUDE.md](CLAUDE.md), "Gap-filling a completed run", item 5.

Two switches mean "off", and registration used to read neither (v0.2.95.12):

| Switch | Honoured in |
|---|---|
| `dynatrace_queries.enabled = false` | `services/collectable-sources.ts`, shared by the scheduler and **both** orphan sweeps |
| Grafana `no-anomaly-detection` tag, and artificial rows (`grafana_json IS NULL`) | the same module, before `groupDashboardsBySource`. Fails **open** — no FK, a deleted row, or a throwing query all keep the dashboard |

`getConfiguredSourceKeys` exists because three call sites answered "which sources exist"
independently and disagreed. `PipelineOrchestrator`'s sweep runs FIRST, before any stage, and had
neither filter, so a dead source it kept was gap-filled and could flip `isCollectionComplete()`.
The keys it returns, and the keys both sweeps compare against, are built by `collectionSourceKey()`
in the same module (v0.2.95.22). `ds_metric_collection_status.source_id` is `NOT NULL` with `''`
for `performance_test`, and a hand-written `performance_test::null` in the whitelist never matched
the sweeps' `performance_test::` — so every analyze swept the perf-test row first, and a
JMeter-only run then had no status rows left and took the full delete-and-rebuild path.

**`is_complete` is sticky, so never set it on a maybe.** Only a force-refetch reevaluate clears it,
and `PipelineOrchestrator` skips `dynatrace-collection`, `panels-processing` and
`metrics-collection` once the run's incremental collection has been gap-filled.
`performance-test-metrics` is never skipped by the orchestrator (v0.2.95.22): the pipeline decides
for itself, in `PerformanceTestMetricsPipeline.planFullCollection` (v0.2.95.23). Since v0.2.95.23
the per-minute ticks write the same shape the rebuild writes — buckets sized from
`planned_duration` via `perfTestBucketSizes` (`src/utils/time-bucketing.ts`; 60 s when the test
posted none), each tick re-aggregating `PERF_TEST_OVERLAP_SECONDS` (60 s) of the previous window
aligned to the bucket grid, and the scenario-level `Error Count` / `Active Threads` points counted
over the whole run so far. At analyze the stage picks one of three: **skip** when the perf-test
status row is already `is_complete` and the rows sit on the final grid; **tail** when the tick size
equals the size the run's actual length calls for — aggregate from the last tick, move the
scenario-level points to `end_time`, then set `is_complete`; **rebuild** when the ticks could not
have produced the final shape — no status row (SUT import, legacy run), `tick !== final` (an
aborted run or no plan), or rows off the grid (pre-v0.2.95.23 ticks wrote 1 s buckets, which fail
the grid probe). The rebuild's DELETE (`deletePerfTestMetricsForRun`) preserves the gap-filled
Grafana/Dynatrace rows beside it. Before v0.2.95.23 the ticks wrote 1 s buckets and one
scenario-level point per minute, so the rebuild ran on every analyze. `detectGaps` never reports a
`performance_test` gap, and `PipelineOrchestrator.checkAndFillMetricGaps` no longer marks the
perf-test row complete: only the stage's full pass and a force re-fetch set `is_complete` on it,
and nothing is certified when nothing was written. The full pass also holds the live tick's key
lock (`perfTestTickLockKey` in `src/services/JobLockService.ts`, up to 3 min, best-effort) so a
tick that started before completion cannot land after it.

**Telling which path a run took, and forcing a rebuild.** The stage logs one of three lines
right after `🎯 Starting performance test metrics collection`:

| Log line | Path | What it means |
|---|---|---|
| `⏭️ Perf-test metrics for <id> are already final` | skip | a full pass already ran; nothing written |
| `🧵 Finishing the ticks' perf-test metrics for <id>: tail from <ts>` | tail | the ticks' rows are kept; only the tail after `<ts>` is aggregated |
| `🔁 Rebuilding perf-test metrics for <id>: <reason>` | rebuild | delete-and-rebuild; `<reason>` is one of `no incremental collection`, `run not completed`, `ticks wrote Ns buckets, run needs Ms`, `rows are not on the Ms grid` |

Two warnings can precede a tail: `Could not take the perf-test tick lock … proceeding without it`
(Redis error) and `still held after 180s — proceeding without it` (a dead tick's lock; its TTL is
15 min). After either, a second scenario-level point at `start_time` is the expected residue.

To force a rebuild of one run, use a **force re-fetch** re-evaluate (it deletes the run's
perf-test rows, re-collects the whole range at the final bucket size and marks the row complete
— the next analyze then skips). To force it at the next plain analyze instead, clear the marker:
`UPDATE ds_metric_collection_status SET is_complete = false, collected_ranges = '[]' WHERE
test_run_id = '<id>' AND source_type = 'performance_test'` — with the ranges empty the stage tails
from `start_time`, which is a full-range upsert, and rebuilds only if the rows are off the grid
or the tick size differs from the final one.

**A panel added to this stage only reaches runs the new worker analysed.** A run whose perf-test
status row is already `is_complete` takes the `skip` arm, so the stage writes nothing at all on a
plain re-analyse — the panel stays empty with nothing logged beyond the `⏭️` line. That is how
errors/sec (109 / 220 / 304, v0.2.97.19) behaves on every run analysed before it shipped:
recovery is a force re-fetch, or the `is_complete` reset above.
Deleting the status row is not equivalent: a run with no status rows takes the orchestrator's
full-collection path for every source, Grafana and Dynatrace included.
`metricsDocuments.length === 0` is the same signal for "ran fine, no data" and "every query failed"
(`executeBatchQueries` catches per query and returns `{ result: null, error }`), so a Dynatrace
config is completed only when its batch ran and every query succeeded. `MetricsPipeline` does not
complete the Grafana source on its "no panel documents" path either — an empty `ds_panels` is
frequently transient.

### The heavy analyze stages run one at a time (v0.2.95.17)

`statistics-calculation`, `control-group-statistics` and `adapt-analysis` (`HEAVY_STAGES` in
`src/services/HeavyStageMutex.ts`, sourced from `JOB_NAMES` so a rename cannot leave one unguarded)
each aggregate tens of millions of `ds_metrics` rows. `performance-test-metrics` joined the set in
v0.2.95.22: the analyze-time rebuild reads `requests_raw` and then `percentile_agg`s the whole run
for `ds_metric_statistics`, the same shape as `statistics-calculation`, and two of them beside a
heavy stage pushed one past the 600 s wall clock. It stays in the set after v0.2.95.23 even though
the stage now usually only aggregates the tail after the last tick (the rebuild is the fallback);
the lock is held for however long the stage takes. The live per-minute tick runs the same pipeline
through `incremental-metrics` and does not take the lock. Two of them on the same Postgres evict each
other's pages and spill each other's sorts — on 2026-09-11 four runs finished together, the cache
hit ratio fell to 16 %, and three of the four analyses failed with nothing waiting on a lock.

`HeavyStageMutex` is a deployment-wide Redis lock (`job:heavy-stage-lock`, `SET NX PX`, 5 min
TTL, 60 s heartbeat, 5 s poll, 1 h give-up) with a per-acquisition nonce in the token: a BullMQ
job id is reused by a stalled-job re-dispatch or a retry, and with the bare id as token the old
instance's release would delete the new instance's lock. It is held by whichever job runs the
pipeline — `PipelineOrchestrator` for `analyze-test` (pass `heavyStageMutex` in the config; omit it
in tests), the registry processor for the same job names when the re-evaluate orchestrator
enqueues them. The cheap stages still overlap. `ponytail:` it is one lock, not a semaphore.

What changed around it:

- **`timeoutMs` in `executeSequentialPipeline` is per stage, and the heavy stages are exempt.**
  The `Promise.race` against a `setTimeout` only ever abandoned the promise: the aggregation kept
  running on Postgres until `statement_timeout` (540 s) while the job returned `partial` (BullMQ
  *completed*), freed its scope lock and its slot, and the next job started on top of the orphan.
  The heavy stages are bounded by Postgres instead; the race stays for the stages where an HTTP
  call can hang.
- **A parked job publishes `status: 'waiting'` on every poll.** The progress record expires after
  5 min and the API evicts the job once it is gone, so `ProgressReporter.setWaiting()` is not
  debounced. While a heavy stage *runs* it publishes nothing and now has no wall-clock bound, so
  the orchestrator calls `ProgressReporter.touch()` every 60 s to keep the record alive.
- **`QueuedJobAnnouncer`** (`src/services/QueuedJobAnnouncer.ts`, started in `worker.ts` next to
  `StuckJobScanner`) publishes the same `waiting` record every 30 s for every `analyze-test` job
  still in BullMQ's waiting list — nothing else can, since `ProgressReporter` only exists once a
  processor runs. It writes with a `SETEX`-unless-live script so it never overwrites a record a
  running job owns, and skips a run whose workload scope lock is held by another job, so the
  holder's live frame is not displaced. One instance per worker replica (N publishes per job with
  N replicas; add a leader key when that matters).
- **A parked `analyze-test` job still occupies its `perfana-analyze` slot.** With
  `WORKER_ANALYZE_CONCURRENCY=2`, holder + parked fills the queue; incremental-collection ticks
  then wait for the heavy stage rather than sharing the database with it. Raise the concurrency to
  3 if that shows up as coverage warnings.
- **A lock give-up or a Redis error inside `acquire` is `RETRYABLE`, not `partial`.** The
  orchestrator tags the stage result and `analyze.ts` rethrows it into the retry policy.
- **A dead holder frees the lock after 5 min, but its statement runs on** until Postgres notices
  the closed socket, which an aggregation that writes nothing does only when it finishes.
  `docker-compose.infra.yml` sets `client_connection_check_interval=10000`; a deploy on its own
  Postgres has to as well.

The scope-lock re-park in `analyze.ts` (table below) exists because of this lock: a holder can now
sit on `sut:env:workload` for an hour, and two runs of one workload finishing together is normal.
The full write-up, with the failure modes, is in the "The heavy analyze stages run one at a time"
section of [CLAUDE.md](CLAUDE.md); the rollout plan with timings is
`docs/superpowers/plans/2026-09-11-heavy-stage-mutex-rollout.md`.

### Complex Workers (custom logic)

- `analyzeTestWorker` — orchestrates full test analysis (`analyze-test`)
- `incrementalMetricsWorker` — incremental metric collection (`collect-metrics-incremental`)
- `simpleOrchestrateReevaluateBatchWorker` — batch re-evaluation orchestration

## Quick Start

```bash
npm install
npm run dev        # Development with watch
npm run build      # Production build
npm start          # Run built output
```

## Environment

Uses the same database env vars as the API service:
- `DB_HOST`, `DB_PORT`, `DB_USERNAME`, `DB_PASSWORD`, `DB_NAME`

Redis follows the same rule as the API (`packages/shared/src/config/redis.ts`): `REDIS_URL` when
set, otherwise `REDIS_HOST` / `REDIS_PORT` / `REDIS_PASSWORD` / `REDIS_DB`. `loadConfig()` folds the
result into the parts and logs the masked URL and its source at boot; every client spreads
`redisTarget()` so a `rediss://` URL's TLS and ACL user reach all of them.

Grafana URLs and API tokens are fetched from the `grafana_instances` table.

Worker-specific tuning (full schema and defaults in `src/config/environment.ts`):

| Variable | Default | What it does |
|---|---|---|
| `ANALYTICS_STATEMENT_TIMEOUT_MS` | `120000` | Cap on analytics reads, to stop a runaway query holding a connection. Lowerable. Does **not** apply to the budgeted aggregations below. |
| `AGGREGATION_STATEMENT_TIMEOUT_MS` | `540000` | Budget for `StatisticsPipeline` / `ControlGroupStatisticsPipeline`, and since v0.2.95.32 for the perf-test aggregates and statistics upsert in `helpers/perf-metrics-writer.ts` (`withAggregationBudget`). Must stay strictly under the analytics pool's client-side `query_timeout` (600000). |
| `AGGREGATION_WORK_MEM` | `128MB` | `work_mem` for those same transactions. Keeps ~20k `percentile_agg` sketches in a HashAggregate; spilling turns the aggregation into a GroupAggregate that sorts every input row to disk. Charged per hash/sort node, per parallel worker, and per concurrent job — deploy-wide peak is roughly this x (1 + `max_parallel_workers_per_gather`) x 4. |
| `REEVALUATE_CHUNK_SIZE` | `5` | Runs per `statistics-calculation` / `control-group-statistics` / `adapt-analysis` job inside the re-evaluate orchestrator, and per `StatisticsPipeline` invocation inside `backfillMissingSketches`. Read in `lib/utils/chunking.ts`, not `environment.ts`, so a pipeline can import it without pulling in BullMQ. |
| `ADAPT_MIN_SAMPLE_COUNT` | `2` | Fewest data points a metric needs on the test run and on average per control run before ADAPT compares it; below that it is `incomparable` (v0.2.95.28). Folded into `control_exists` by `AdaptSQLFragments.buildControlExistsColumn`, after config resolution, so a compare config can override it via `thresholds.minSampleCount` (the perf-test scenario panels write `1`; migration 1806 backfills older configs). Read from `process.env` in the SQL fragments, validated at boot in `environment.ts`. |
| `WORKER_ANALYZE_CONCURRENCY` / `WORKER_BATCH_CONCURRENCY` | `2` / `2` | Concurrent jobs per queue. Both multiply the `work_mem` peak above. Since v0.2.95.17 the heavy stages are serialised by `HeavyStageMutex`, so a second analyze job parks in its slot while the first aggregates; raise the analyze concurrency to 3 if incremental-collection ticks start missing coverage. |
| `AUDIT_RETENTION_MONTHS` | `24` | `AuditRetentionManager` deletes `audit_logs` rows older than this on boot and daily at 03:00 UTC. |

The slow-query threshold is deliberately **not** an env var here: `src/config/typeorm.config.ts`
pins `slowQueryMs: 5000` on both pools (v0.2.95.33), because the aggregations and `ds_metrics`
upsert batches routinely take seconds and the API's 1 s default would log every tick. Statements
over it are logged as `slow query (Nms): <sql>` at WARN by the shared TypeORM logger. Setting
`SLOW_QUERY_MS` on the worker does nothing.

Two Postgres settings the worker depends on but cannot set (both in `docker-compose.infra.yml`; a
deploy running its own Postgres has to set them too, restart required):

| Setting | Value | Why |
|---|---|---|
| `max_locks_per_transaction` | `256` | `ds_metrics` and `requests_raw` use 1-day chunks from migration 1804 with no retention policy, and every hot query filters on `test_run_id` with no time predicate, so it locks every chunk plus its compressed twin. At the default 64 the lock table runs out as `out of shared memory` under concurrency. The worker logs an error at boot when the value is lower. |
| `client_connection_check_interval` | `10000` | A worker that dies mid-aggregation frees the heavy-stage lock after its 5 min TTL, but Postgres only notices the closed socket on its next write, and an aggregation writes nothing until it finishes. Polling the socket cancels the orphan within seconds instead of letting it overlap the next holder for up to the statement budget (PG14+). |

## Adding a Pipeline

1. Create a class in `src/pipelines/` extending `BasePipelineTypeORM`
2. Add a job name to `JOB_NAMES` in `src/types/jobs.ts` (+ Zod schema, queue config)
3. Register in `src/workers/pipeline-registrations.ts` via `registerPipeline()`

See [Tutorial 2](../../docs/reference/tutorials.md) for the full walkthrough.

### Adding a stage to the analyze-test pipeline

A stage that runs inside `PipelineOrchestrator` needs **both** a `case` in `executeStage` and its
name in the exported `ORCHESTRATED_STAGES` list. A name with no case there is not a runtime
warning: it returns `success: false` and, under `errorHandling: 'abort'`, fails the whole run.
That is how `'data-sanity-check'` sat in the analyze plan and made every analysis report
`'partial'` until v0.2.74.0.

Declare your execution plan as `OrchestratedStage[]` so a bad name is a compile error. Note this
is a caller-side discipline, not something the orchestrator enforces — `executeSequentialPipeline`
still takes `stages: string[]`, so an un-annotated caller can pass any string and get no type
error at all.

If the stage runs *outside* the orchestrator (like the data sanity check), add it to the worker's
UI-facing `stages` list only, pass `finalizeProgress: false` to `executeSequentialPipeline`, and
publish `complete()` / `fail()` yourself after it finishes — the web client discards progress once
the terminal event lands.

Either way, add the stage id to `PIPELINE_STAGES` in
`packages/shared/src/types/job-progress.types.ts` or the UI shows the raw id: `getStageName()`
falls back to the id it was given rather than failing.

### Waiting on a `softFail` pipeline

A pipeline registered with `softFail: true` returns `{ status: 'failed' }` instead of throwing, so
BullMQ marks the job **completed**. Waiting for the job to finish therefore proves nothing about
whether the work succeeded. Read the job's `returnvalue` — `simple-orchestrate-reevaluate-batch.ts`
exports `assertStageSucceeded(stage, returnValue)` for exactly this — or the orchestrator logs a
green tick and the next stage runs on empty data. That is how a failed `control-group-statistics`
used to reach ADAPT with no baseline and get the baseline blamed (#552).

In the log, the factory's `completed` listener (`simple-worker-factory.ts`) tells the two apart
since v0.2.95.33: every job exit is one line, `Job done|soft-failed|failed: <name> (ID: n) <run> in
Nms (queued Nms) in <queue>`, and a `completed` event whose return value carries
`status: 'failed'` is printed as `Job soft-failed`, never `Job done`. The timings are BullMQ's own
`processedOn` / `finishedOn` stamps (`queued` is time spent waiting to be picked up; `run` includes
the backpressure wait), so an API slow-request warning that names an active job can be matched
against how long that job actually ran. A retried attempt has no `finishedOn` and is timed from
now; a `DelayedError` re-park emits neither event, so a parked analyze never reads as a failure.

### Reporting failure by returning marks the job COMPLETED

`simple-workers.ts` wraps every processor as `return await processor(job)`. Returning any value —
`{ status: 'failed', errors: [...] }` included — resolves that promise, so BullMQ records the job
as **completed**: `attempts` never fires, nothing lands in the failed set, and no operator can find
it. Throwing is the only way a job fails.

`softFail` above is the one place the return *is* the contract, because a named caller reads
`returnvalue`. Everywhere else, grep `status: 'failed'` under `src/workers/` before adding another:

| Site | Behaviour |
|---|---|
| `simple-orchestrate-reevaluate-batch.ts` | **Throws** since v0.2.95.0, on a scope-lock refusal and from its catch-all. Returning left `test_runs.ramp_up` written with `ds_metric_statistics` never recalculated, behind a green job; with chunking it also leaves earlier chunks rewritten and the rest on the old window. Retries come from the enqueue (`bullmq-client.service.ts`: `attempts: 2`, fixed 10s), **not** the queue default in `simple-queues.ts`. |
| `analyze.ts` | **Throws from both branches** — the scope-lock refusal since v0.2.95.0, the catch-all since v0.2.95.13. The lock branch mattered because a workload-wide analysis-window apply holds `sut:env:workload` across all its chunks, and every run finishing in that window was recorded as analysed without benchmarks, ADAPT or rollup. The catch-all mattered because a ten-stage analysis that blew up was recorded as completed, and because `attempts: 3` / exponential-from-5s (queue default and `SIMPLE_JOB_OPTIONS` agree) had never once fired. The retry depends on the `finally` handing the `sut:env:workload` lock back before BullMQ reschedules; that release is pinned by a test. Since v0.2.95.17 the scope-lock refusal is **re-parked first**: `moveToDelayed` + `DelayedError` (no attempt consumed) 60 s at a time for up to 2 h (`blockedSince` in the job data), because a holder's heavy stages now queue behind every other analysis and 3 attempts inside 15 s dropped the second run of a workload for good. Only past that ceiling does it throw. A stage result tagged `code: 'RETRYABLE'` (heavy-stage lock give-up, Redis error inside the acquire) is also rethrown rather than recorded as `partial`. The `partial` return above the catch-all is otherwise untouched — it is the orchestrator deliberately reporting a stage failure under `errorHandling: 'abort'`. |
| `incremental-metrics.ts` | Returns **deliberately** — a scheduler re-drives it next cycle, so a BullMQ failure would double the retry. |

### The re-evaluate orchestrator chunks its heavy stages

`simpleOrchestrateReevaluateBatchWorker` splits `statistics-recalculation`,
`control-group-statistics` and `adapt-analysis` into sequential jobs of at most
`REEVALUATE_CHUNK_SIZE` runs (default 5, `lib/utils/chunking.ts`). Each of those pipelines does its
work in one transaction over every id it is handed, against a ceiling that scales with the batch —
ADAPT's 120s `ANALYTICS_STATEMENT_TIMEOUT_MS` (it never calls `setAggregationBudget`), the
decompression budget shared by `refreshRampUpFlags`' per-run UPDATEs, and the 540s aggregation
budget inside a 600s `JOB_WAIT_TIMEOUT_MS` wait (running time only — see below).

Three things to keep in mind:

- **Chunk inside the one job, never by issuing several batch jobs.** The scope lock is keyed on
  `sut:env:workload`, so a second job for the same workload is refused, not queued.
- **Sequential, not parallel.** The chunks contend for the same analytics pool and the same
  compressed chunks. A chunk's `storeTrackedResults` also reads other chunks' `ds_adapt_results`,
  so an earlier chunk sees its later siblings' pre-refresh rows — the same staleness a two-batch
  re-evaluate has always had, and better than the timeout it replaces.
- **`checks-evaluation` and `control-groups-creation` are still unchunked.** `ControlGroupsPipeline`
  wraps its loop over every run in a single `withTransaction`; both must finish inside
  `JOB_WAIT_TIMEOUT_MS`. At the API's 100-run bulk cap those are the tightest remaining constraint
  in the chain and have not been measured — see TODOS.md.

`waitForJobs` now removes the orphaned child job on timeout. Abandoning only the wait was
survivable while the orchestrator returned a failure BullMQ recorded as completed; now that it
throws and retries, the retry would re-enqueue the same stage for the same ids while the orphan is
still running.

Since v0.2.95.17 it runs **two clocks**, polling the child every 10 s (`JOB_WAIT_POLL_MS`) and
charging each slice to whichever applies: the running clock (`JOB_WAIT_TIMEOUT_MS`, 30 min since v0.2.95.19) while
the child is active and working, or the parked clock (`JOB_PARKED_CEILING_MS`, 1 h, pinned to
`HEAVY_STAGE_MAX_WAIT_MS` so the parent never gives up before the child's own lock would) while
the child sits in BullMQ's waiting list, is delayed for a retry, or is active but parked behind the
heavy-stage lock — the registry sets its BullMQ progress to `{ queuedBehind: <holder> }` for that
and resets it to `0` once the lock is taken. Before this a child queued behind two analyses hit the
600 s wait and failed the whole re-evaluate. While parked, the orchestrator's `ProgressReporter`
publishes `status: 'waiting'` on every poll so the UI shows **Queued** and the record does not
expire. Note the parked-ceiling abort cannot remove an `active` child (BullMQ refuses `remove()` on
a locked job) — see TODOS.md.

The `HeavyStageMutex` is taken by the **child** job (`pipeline-registry.ts:withHeavyStageLock`),
never by this orchestrator: it runs on `perfana-batch` while `analyze-test` jobs park on
`perfana-analyze` for the same lock, so an orchestrator-held lock could pin both analyze slots
behind a child that can never be picked up.

`recalculateStatistics` (a boolean on `OrchestrateReevaluateBatchJobSchema`) runs
`statistics-recalculation` with no data collection, for the case where the analysis *window* moved
but the data did not. The two `refreshMode` branches gate that stage on a fetch having returned new
rows, which no window edit can satisfy — so without this flag the stage was advertised, marked
complete, and did nothing. The orchestrator prints the flag in its config line on purpose: Zod
strips unknown keys, so during a rolling deploy an older worker drops the field silently and the
user's edit becomes an unexplained no-op.

### The analyze-test job result

`JobResult.data` for `analyze-test` carries `dataSanity`, the sanity check's verdict. At runtime it
is `{ valid, reasons, warnings }` as returned by `DataSanityCheckPipeline`; `analyze.ts` narrows it
to `{ valid?: boolean; reasons?: string[] }` inline, so `warnings` is present in the payload but
absent from the type. `JobResult` in `src/types/jobs.ts` still types `data` as
`Record<string, unknown>`, so a CI consumer reading `dataSanity` has no checked contract — treat
the field as best-effort until it is typed properly.

## Key Base Class Methods

```typescript
// BasePipelineTypeORM provides:
abstract execute(input: unknown): Promise<PipelineResult>
protected withTransaction<T>(op: (manager: EntityManager) => Promise<T>): Promise<T>
protected query<T>(sql: string, params?: any[]): Promise<T[]>
protected writeQuery<T>(sql: string, params?: any[]): Promise<T[]>
protected logPerformance(operation: string, startTime: number, details?: Record<string, unknown>): void
protected logError(error: Error, context?: Record<string, unknown>): void
```

## Testing

- **Framework**: Vitest
- **Unit tests**: `src/test/unit/` — `npx vitest run`
- **Integration tests**: `src/test/integration/` — `npm run test:integration`
- **Real-world tests**: `src/test/integration/real-world/` — `npm run test:real-world` (requires production DB)
- **Config**: `vitest.config.ts` (unit), `vitest.integration.config.ts` (integration)
