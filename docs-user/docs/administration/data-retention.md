# Set up data retention

Every test run stores its raw samples and metric series, and without retention that storage grows for as long as Perfana runs. Retention removes the raw data of old runs and keeps their results.

Retention is **off** until an operator turns it on. It is a deployment setting on the worker, not a page in the app.

## What is removed and what is kept

| Removed after the retention period | Kept for every run |
|---|---|
| Raw samples: every request, transaction and error sample | Statistics behind every graph summary |
| Raw metric series collected from Grafana, Dynatrace and other sources | SLO results and ADAPT verdicts |
| | The Performance Analysis tables (transaction and request statistics) |
| | Generated reports, including their PDFs and share links |

A run whose raw data was removed shows a banner at the top of its page that names what was removed and when.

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
- **Generate New Report** is disabled. Reports generated earlier stay available.
- Graphs that draw raw series are empty, and the Error Analysis tab says the error samples were removed instead of reporting no errors.

**Re-evaluate** still works. It re-checks SLOs and ADAPT against the stored statistics.

The API refuses these actions with `409 Conflict` and a message that names the date. A bulk analysis-window change skips such runs and lists them as "past data retention", and so does recalculating runs after a series grouping rule change. Retrying a failed report on such a run is refused too. A force re-fetch of several runs is refused while any of them is past retention, so deselect those runs and try again.
