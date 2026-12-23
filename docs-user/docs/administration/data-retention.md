# Set up data retention

Every test run stores its raw samples and metric series, and without retention that storage grows for as long as Perfana runs. Retention removes the raw data of old runs and keeps their results.

Retention is **off** until an operator turns it on. It is a deployment setting on the worker, not a page in the app.

## What is removed and what is kept

| Removed after the retention period | Kept for every run |
|---|---|
| Raw samples: every request, transaction and error sample | Statistics behind every graph summary |
| Raw metric series collected from Grafana, Dynatrace and other sources | SLO results and anomaly detection verdicts |
| | The Performance Analysis tables (transaction and request statistics) |
| | Generated reports, including their PDFs and share links |

A run whose raw data was removed shows a banner at the top of its page that names what was removed and when.

## What each setting takes away

There are three settings, and each one removes a different kind of data. Each table row is about a single run once it is older than that setting's period.

| Setting | Removes | Still works for the run | No longer works for the run |
|---|---|---|---|
| `SAMPLES_RETENTION_DAYS` | Raw request, transaction and error samples | Performance Analysis tables, SLO results, anomaly detection verdicts, **Re-evaluate**, and new reports (see [Reports on a run past retention](#reports-on-a-run-past-retention)). Response-time and throughput graphs keep working until `AGGREGATE_RETENTION_DAYS` runs out. | Error Analysis details (the error samples themselves), and every action that rebuilds results from raw data (see below the table). |
| `METRICS_RETENTION_DAYS` | Raw metric series from Grafana, Dynatrace and other sources, and the performance-test metric series | Metric statistics, SLO results, anomaly detection verdicts, **Re-evaluate**, and new reports | Graphs that draw a metric series over time. **Recalculate baseline statistics** and recalculating after a series grouping rule change, and every action that rebuilds results from raw data (see below the table). |
| `AGGREGATE_RETENTION_DAYS` | The 5-second, 1-minute and 5-minute aggregates of the samples | Everything except the graphs below. No action is blocked and no banner is shown. | Graphs of response times and throughput over time, per transaction and per request. |

The actions that rebuild results from raw data are **Re-fetch**, **Change analysis time range** and **Change start / end time**. They are refused as soon as *either* samples or metric series are removed.

Two consequences of how the settings combine:

- **The shorter of `SAMPLES_RETENTION_DAYS` and `METRICS_RETENTION_DAYS` fixes the run.** From then on its analysis window and start and end time can no longer change.
- **The over-time graphs outlive the samples.** They are drawn from the aggregates, not from the samples, so with `AGGREGATE_RETENTION_DAYS` longer than `SAMPLES_RETENTION_DAYS` you keep those graphs after the samples are gone.

For example, with samples at 90 days, aggregates at 180 and metric series at 365, a run goes through these stages:

| Run age | What you can still do |
|---|---|
| Up to 90 days | Everything. |
| 90 to 180 days | Results, the Performance Analysis tables and all graphs are there. Error details are gone, and the run can no longer be re-fetched, re-windowed or re-timed. Re-evaluate and new reports still work. |
| 180 to 365 days | As above, but the response-time and throughput graphs over time are empty. Metric graphs still draw. |
| Over 365 days | As above, and metric graphs are empty too. **Recalculate baseline statistics** is no longer available. Stored results and Re-evaluate still work. |

## Turn it on

Set one or both variables on the **worker** and restart it:

| Variable | Removes | Example |
|---|---|---|
| `SAMPLES_RETENTION_DAYS` | Raw request, transaction and error samples | `90` |
| `METRICS_RETENTION_DAYS` | Raw metric series | `365` |

- The value is a whole number of days, **14 or more**. Anything else, including `0` or leaving it unset, keeps retention off, and the worker logs a warning at start-up for a value it refuses.
- The two are independent. Metric series are small compared with samples, so they can usually be kept much longer.
- The 5-second aggregates behind the run graphs follow `AGGREGATE_RETENTION_DAYS` (below). When `SAMPLES_RETENTION_DAYS` is set, they are never removed before the samples they summarise.
- The job runs daily at 05:00 UTC. A run is covered once it **started** before the cutoff, so a run that is still going is never touched.
- Migration 1844 must have run, and the database needs TimescaleDB. Without them the worker logs an error and removes nothing.

## Aggregate retention

The run graphs read 5-second, 1-minute and 5-minute aggregates of the samples. From migration 1845 on the worker removes them too, at `AGGREGATE_RETENTION_DAYS`, in the same daily job.

- Unset, it is **90** days, which is what every deploy had before migration 1845. Set it to `0` to keep the aggregates forever.
- It is never shorter than `SAMPLES_RETENTION_DAYS`. A lower value is raised to match, with a warning at start-up.
- A value the worker cannot read, or one under 14, falls back to 90 with a warning. It never turns removal off.
- Where the database has no `perfana_system` role, migration 1845 leaves the old 90-day policies in place and this setting does nothing.
- Upgrade the worker together with migration 1845. The migration removes the old policies, and a worker from before it does not remove aggregates, so they grow until the worker is upgraded.
- Aggregates the old 90-day policy already removed do not come back. Raising the setting keeps history from the upgrade on.

## What changes for a run past retention

Results stay readable. Actions that would rebuild them from raw data are no longer available, because there is nothing left to rebuild from:

- **Re-fetch** in the run's menu is disabled.
- **Change analysis time range** and **Change start / end time** are hidden.
- Graphs that draw raw series are empty, and the Error Analysis tab says the error samples were removed instead of reporting no errors.

**Re-evaluate** still works. It re-checks SLOs and anomaly detection against the stored statistics.

The API refuses these actions with `409 Conflict` and a message that names the date. A bulk analysis-window change skips such runs and lists them as "past data retention", and so does recalculating runs after a series grouping rule change. A force re-fetch of several runs is refused while any of them is past retention, so deselect those runs and try again.

## Reports on a run past retention

Reports can still be generated, previewed and retried. Each section is built from what is left, and a section that lost something says so in a note at its end:

| Section | When samples are removed | When metric series are removed |
|---|---|---|
| Transaction response times | Built from the stored transaction statistics. Percentiles are approximate. The chart is drawn from the aggregates, and left out once `AGGREGATE_RETENTION_DAYS` has passed too, or when another run of the same system and environment ran at the same time (the aggregates cannot tell the two apart). | Unchanged |
| Apdex | Built from the stored transaction statistics. Percentiles and Apdex scores are approximate. Peak throughput is missing once the aggregates are gone too. | Unchanged |
| Error analysis | Replaced by a note: the error samples are gone, so there is nothing to break down. | Unchanged |
| Graphs | A graph drawn from raw samples is empty. | A graph drawn from metric series is empty. |
| Comparisons | A run-wide transaction comparison reads the stored statistics for whichever run is past retention. Percentiles are approximate. | Unchanged: comparisons read stored statistics |
| Every other section | Unchanged | Unchanged |

Reports generated before retention removed the data keep their original numbers.

