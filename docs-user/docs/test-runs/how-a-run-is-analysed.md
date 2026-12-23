# How a test run is analysed

What Perfana does with a test run from the moment it starts until it shows a verdict, and what you can change afterwards. Read this when a result surprises you, or before you tune SLOs and anomaly detection.

## While the test runs

1. **The run is announced.** perfana-cli (or your own `POST /api/test` call) tells Perfana the system under test, test environment, workload and test run id. If the system is new, Perfana creates it, and the run gets the [profiles](../configuration/create-profile.md) whose tags it carries.
2. **Load-test results arrive.** The JMeter listener or k6 extension writes every request, transaction, error and virtual-user count into Perfana's database as the test runs.
3. **Metrics are collected as you go.** About once a minute, Perfana collects the newest part of the run from your monitoring sources: the Grafana dashboards, Dynatrace queries, Splunk, Loki and Elasticsearch panels configured for the system.
4. **Live figures update.** The **Performance Analysis** card shows throughput, response times and errors so far, with a **LIVE** badge.

The run reads **Running** in the Test Runs list. If Perfana hears nothing from it for a few minutes (perfana-cli sends a heartbeat every 30 seconds), it reads **Stale**, and Perfana closes it and analyses what it has.

## When the test ends

The run ends when perfana-cli reports completion, when it is aborted through the API, or when it goes stale. Perfana then analyses it in stages, shown in the run's progress indicator as *Analyzing Test Run* and *Stage i of n*:

| Stage | What happens |
|---|---|
| **Dynatrace collection**, **Panels processing**, **Metrics collection** | Fills any gaps left by the live collection from Dynatrace and Grafana, so every source covers the whole run. |
| **Splunk collection**, **Loki collection**, **Elasticsearch collection** | Reads the whole run again from each log source, so events that were indexed late during the test are counted too. Loki and Elasticsearch also store the run's top log patterns and latest error lines with the run, for the Logs cards on the [Root Cause Analysis](root-cause-analysis.md) tab; the cards keep them after the source's retention has removed the logs. A run that was collected live and ended more than 24 hours ago keeps its live data; a [force re-fetch](reevaluate-and-refetch.md) reads it again. A log source that fails is skipped and the analysis carries on. On a system without that source, the stage finishes at once. |
| **Performance test metrics**, **Transaction stats rollup** | Builds the per-transaction and per-request figures behind the Performance Analysis card. |
| **Statistics calculation** | Summarises every metric series, log metrics included, over the [analysis window](analysis-window.md): average, percentiles, minimum, maximum, last value, trend. |
| **Checks evaluation** | Checks each enabled SLO against those statistics. See [SLO types](../configuration/slo-types.md). |
| **Control groups creation**, **Control group statistics** | Picks the earlier runs of the same workload that form the baseline, and summarises them. |
| **Anomaly detection** | Compares every metric series with the baseline and labels it as a regression, an improvement, or no meaningful change. See [Understand anomaly detection verdicts](understand-adapt.md). |
| **Data sanity check** | Looks for missing or incomplete data and records [data issues](data-issues.md). |

From the statistics stage on, the log metrics from Splunk, Loki and Elasticsearch are treated like any other metric: they get statistics, can carry SLOs and are compared with the baseline by anomaly detection. See [Connect Splunk](../integrations/connect-splunk.md), [Connect Loki](../integrations/connect-loki.md) and [Connect Elasticsearch](../integrations/connect-elasticsearch.md) for which log panels anomaly detection judges out of the box.

**Queued** in the progress indicator means a stage is waiting: for a free worker, for a retry, or for another run's analysis to finish a database-heavy stage. Those stages run one at a time across the installation, so runs that finish together are analysed one after another.

## The verdict

A run's result combines two things:

- **SLOs**: the run passes when no SLO failed. SLO results that could not be judged, such as **Too few** or **Not evaluated**, do not fail the run.
- **Anomaly detection**: the run passes when no metric is labelled a regression.

Separately, the data sanity check can flag the run with **Data Issues**. That does not change the verdict, but it tells you the verdict rests on incomplete data. See [Why a run shows Data Issues](data-issues.md).

The first run of a workload has no earlier runs, so anomaly detection reports *No previous results to compare with* and judges nothing. From the second run on, the earlier runs form the baseline.

## What you can change afterwards

Results are stored, so changing a setting does not change past results until the run is analysed again:

| You change… | Re-analysis needed | What it repeats |
|---|---|---|
| An SLO | **Re-evaluate**, or choose to re-evaluate when saving the SLO | SLO checks and anomaly detection |
| An anomaly detection setting | **Re-evaluate** | Baseline selection and anomaly detection |
| Mark or remove a changepoint | Happens automatically for the affected runs | Baseline selection and anomaly detection |
| The analysis window | Happens when you save | Statistics, Performance Analysis, SLOs and anomaly detection |
| The start or end time | Happens when you save | Collection, statistics, SLOs and anomaly detection |
| A dashboard, query or data source | **Re-fetch**, usually with **Force re-fetch all data** | Collection, statistics, SLOs and anomaly detection |

See [Re-evaluate or re-fetch a test run](reevaluate-and-refetch.md) for the details.

**Related**

- [Concepts](../concepts.md)
- [Read a test run](read-a-run.md)
- [Set the analysis window](analysis-window.md)
- [Understand anomaly detection verdicts](understand-adapt.md)
