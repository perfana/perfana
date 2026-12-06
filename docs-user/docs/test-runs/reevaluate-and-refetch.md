# Re-evaluate or re-fetch a test run

Analyse a finished run again: after you change an SLO or ADAPT setting, or when its data was incomplete. The run's actions menu offers two actions, and they repair different things.

## Which one do I need?

| You changed or noticed… | Use |
|---|---|
| An SLO: added, edited, enabled or disabled | **Re-evaluate** |
| An ADAPT setting, or a baseline run's status | **Re-evaluate** (marking or removing a changepoint re-evaluates the affected runs by itself) |
| A data source had an outage or a gap during the run | **Re-fetch** (gaps only) |
| The run's **Data Quality Issues** report failed collection ranges or low coverage | **Re-fetch** (gaps only) |
| A dashboard or query was fixed after the run, or panels are empty after an upgrade | **Re-fetch** with **Force re-fetch all data** |
| The run's start or end time was wrong | **Change start / end time** (see [Read a test run](read-a-run.md)) |
| Ramp-up or ramp-down was wrong | **Change analysis time range** (see [Set the analysis window](analysis-window.md)) |

## What each action does

**Re-evaluate**
: Checks the run's SLOs again and repeats the ADAPT comparison, using the data and statistics already stored. It collects nothing and does not recalculate statistics, so it is quick. It takes no options.

**Re-fetch**
: Opens **Re-fetch Missing Data**. Choose the sources to check: **Grafana metrics**, **Dynatrace metrics**, **Splunk log metrics**, **Loki log metrics** (each shown only when it is set up), and **Performance test metrics**. Perfana collects only the time ranges that are missing. When it collected anything new, it recalculates the run's statistics; it then checks SLOs and ADAPT again.

**Force re-fetch all data**
: A switch in the same dialog. Perfana collects *everything* for the run again from the selected sources and replaces what it stored, then recalculates statistics, SLOs and ADAPT. Use it when the stored data is wrong rather than missing. A run whose collection was recorded as complete has no gaps, so a plain re-fetch does nothing for it.

A re-fetch can only collect what the source still holds for the run's time window. If Grafana's datasource or Dynatrace has already dropped that period, the data cannot come back.

## Steps

1. Open the run and click the **Actions** menu in its header.
2. Choose **Re-evaluate**, or choose **Re-fetch**, select the sources and, if needed, turn on **Force re-fetch all data**. Then click **Re-fetch Missing Data** (or **Force Re-fetch All Data**).
3. A progress indicator shows the stages, for example *Re-evaluating Test Run* and *Stage 2 of 5*. **Queued** means the job is waiting for a free worker or for another run's analysis to finish a heavy step; it starts on its own.

**Result**
The run's SLO results, ADAPT verdicts and **Data Quality** section are replaced with the new outcome. Results shown as outdated after an SLO change are current again.

## Several runs at once

On the **Test Runs** list, tick the runs, then use the toolbar's **Re-evaluate** or **Fetch missing data and re-evaluate** icon. The toolbar's re-fetch fills gaps only; it has no force option. At most 100 runs are processed per request.

## Runs with only performance-test metrics

When a run has no Grafana, Dynatrace, Splunk or Loki source, **Re-fetch** does not open the dialog: it starts a gap-filling re-fetch straight away, so there is no **Force re-fetch all data** switch. To force a re-fetch for such a run, call the API with an [API key](../administration/api-keys.md):

```bash
curl -X POST https://perfana.example.com/api/data/refresh/batch \
  -H "Authorization: Bearer <your-api-key>" \
  -H "Content-Type: application/json" \
  -d '{"testRunIds": ["<test run id>"], "forceRefetch": true}'
```

## When neither is available

- **The menu items are greyed out** while a job runs for the run, or while another job blocks it. The tooltip says which. A job marked *Manual Intervention Required* can be released with **Release Lock** in the progress indicator.
- **Re-fetch is disabled after data retention** removed the run's raw data. Re-evaluate still works against the stored statistics. See [Set up data retention](../administration/data-retention.md).

**Related**
- [How a test run is analysed](how-a-run-is-analysed.md)
- [Why a run shows Data Issues](data-issues.md)
- [Set the analysis window](analysis-window.md)
- [Troubleshooting](../troubleshooting.md)
