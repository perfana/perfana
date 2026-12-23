# Re-evaluate or re-fetch a test run

Analyse a finished run again: after you change an SLO or anomaly detection setting, or when its data was incomplete. The run's actions menu offers two actions, and they repair different things.

## Which one do I need?

| You changed or noticed… | Use |
|---|---|
| An SLO: added, edited, enabled or disabled | **Re-evaluate** |
| An anomaly detection setting, or a baseline run's status | **Re-evaluate** (marking or removing a changepoint re-evaluates the affected runs by itself) |
| A data source had an outage or a gap during the run | **Re-fetch** (gaps only) |
| The run's **Data Quality Issues** report failed collection ranges or low coverage | **Re-fetch** (gaps only) |
| A dashboard or query was fixed after the run, or panels are empty after an upgrade | **Re-fetch** with **Force re-fetch all data** |
| The run's start or end time was wrong | **Change start / end time** (see [Read a test run](read-a-run.md)) |
| Ramp-up or ramp-down was wrong | **Change analysis time range** (see [Set the analysis window](analysis-window.md)) |

## What each action does

**Re-evaluate**
: Checks the run's SLOs again and repeats the anomaly detection comparison, using the data and statistics already stored. It collects nothing and does not recalculate statistics, so it is quick. It takes no options.

**Re-fetch**
: Opens **Re-fetch Missing Data**. Choose the sources to check: **Grafana metrics**, **Dynatrace metrics**, **Splunk log metrics**, **Loki log metrics**, **Elasticsearch log metrics** (each shown only when it is set up), and **Performance test metrics**. Perfana collects only the time ranges that are missing. When it collected anything new, it recalculates the run's statistics; it then checks SLOs and anomaly detection again.

**Force re-fetch all data**
: A switch in the same dialog. Perfana collects *everything* for the run again from the selected sources and replaces what it stored, then recalculates statistics, SLOs and anomaly detection. Use it when the stored data is wrong rather than missing. A run whose collection was recorded as complete has no gaps, so a plain re-fetch does nothing for it.

A re-fetch can only collect what the source still holds for the run's time window. If Grafana's datasource or Dynatrace has already dropped that period, the data cannot come back.

## Steps

1. Open the run and click the **Actions** menu in its header.
2. Choose **Re-evaluate**, or choose **Re-fetch**, select the sources and, if needed, turn on **Force re-fetch all data**. Then click **Re-fetch Missing Data** (or **Force Re-fetch All Data**).
3. A progress indicator shows the stages, for example *Re-evaluating Test Run* and *Stage 2 of 5*. **Queued** means the job is waiting for a free worker or for another run's analysis to finish a heavy step; it starts on its own.

**Result**
The run's SLO results, anomaly detection verdicts and **Data Quality** section are replaced with the new outcome. Results shown as outdated after an SLO change are current again.

## Several runs at once

On the **Test Runs** list, tick the runs, then use the toolbar's **Re-evaluate** or **Fetch missing data and re-evaluate** icon. The second opens the same **Re-fetch Missing Data** dialog for all the selected runs, including **Force re-fetch all data**. At most 100 runs are processed per request.

## Runs with only performance-test metrics

**Re-fetch** always opens the dialog, also for a run whose only source is its load test (JMeter, k6 and the like). A finished run's performance-test metrics are never reported as missing, so a plain re-fetch does not rebuild them; **Force re-fetch all data** rebuilds its performance-test panels from the stored samples. Use it when those panels are empty or wrong on a run analysed by an older Perfana version.

## When neither is available

- **The menu items are greyed out** while a job runs for the run, or while another job blocks it. The tooltip says which. A job marked *Manual Intervention Required* can be released with **Release Lock** in the progress indicator.
- **Re-fetch is disabled after data retention** removed the run's raw data. Re-evaluate still works against the stored statistics. See [Set up data retention](../administration/data-retention.md).

**Related**

- [How a test run is analysed](how-a-run-is-analysed.md)
- [Why a run shows Data Issues](data-issues.md)
- [Set the analysis window](analysis-window.md)
- [Troubleshooting](../troubleshooting.md)
