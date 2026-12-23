# Read a test run

Open a single test run and find your way around its tabs to understand how the test performed.

**Before you start**

- You need at least one test run in the list. See [Find and filter test runs](find-and-filter-runs.md).

**Steps**

1. From the **Test Runs** list, click the run you want to open.
    You see the test run detail page with a details card and three tabs.
    ![The test run detail page header with the Results, Root Cause Analysis, and Reporting tabs](../assets/run-detail-top.png)
    *Figure: the test run detail page and its three tabs.*
2. Read the **Test Run Info** card for the run's metadata (system, environment, workload, timing) and its evaluation results. Use it to edit the run's **tags** and **annotations**. A **Data Issues** badge means the run's data was incomplete; see [Why a run shows Data Issues](data-issues.md).
    Your tags and notes are saved to the run for later reference.
    Under **Timing Information**, **Change analysis time range** sets the ramp-up and ramp-down to leave out (see [Set the analysis window](analysis-window.md)). If a completed run's recorded window is wrong, use **Change start / end time** to correct it. Perfana then re-collects the run's metrics for the new window and analyses it again. See [`PUT /api/test-runs/{id}/time-range`](../api.md) for the rules.
3. Open the **Results** tab to review what happened. It groups several sections:
    - **Environment Configuration**: what changed in the recorded configuration versus another run.
    - **Grafana Dashboards**: links to the system's Grafana dashboards for the run's time window.
    - **Anomaly Detection** — the anomaly detection regression verdicts.
    - **Performance Analysis** — per-transaction statistics, including Apdex; drill into tracing or Dynatrace from here. See [The Performance Analysis card](performance-analysis.md).
    - **Service Level Objectives** — the pass/fail checks and metric series.
    - **Deep Links**: shortcuts out to related external tools, when the workload has any.
    - **Events**: deployments, alerts and other events during the run, when there are any.

    See [Environment configuration, dashboards, events and deep links](results-cards.md).
    ![The Results tab cards, including Performance Analysis and Service Level Objectives](../assets/run-performance.png)
    *Figure: the Results tab - overview cards for the run.*

4. Open the **Root Cause Analysis** tab when you need to dig into why something happened. It has Dynatrace, Distributed Tracing, Pyroscope, Splunk Logs, Loki Logs, Elasticsearch Logs and AWR Reports cards. The AWR Reports card is always there, so you can upload an Oracle AWR report; the others appear only when their integration is set up for the system. See [Investigate root cause](root-cause-analysis.md).
    You can investigate the underlying system behaviour for the run.
5. Open the **Reporting** tab to produce and compare outputs. It offers **Generate Report**, [Graphs](graphs.md), [Trends](trends.md) and [Compare](compare-runs.md).
    You can create a shareable report or compare this run against others.
6. To act on the whole run, open the **Actions** menu in the header. It offers **Re-evaluate**, **Re-fetch**, **Mark as Changepoint** (or **Remove Changepoint**), **Disable Baseline Mode** (only for a run in baseline mode), and **Delete**. **Delete** is available to organization admins only; for anyone else it is greyed out. See [Re-evaluate or re-fetch a test run](reevaluate-and-refetch.md).
    ![The run actions menu showing Re-evaluate, Re-fetch, Mark as Changepoint, and Delete](../assets/run-actions-menu.png)
    *Figure: the run actions menu.*

**Result**
You can read a run's metadata, move between the Results, Root Cause Analysis, and Reporting tabs, and edit its tags and annotations.

## Re-fetch a run

**Re-fetch** always opens the **Re-fetch Missing Data** dialog, also for a run whose only source is its load test (JMeter, k6 and the like). The dialog lists the run's configured sources plus **Performance test metrics**.

- **Re-fetch Missing Data** (the default) collects only the time ranges that are missing for the sources you tick. A finished run's performance-test metrics are never reported as missing, so this does not rebuild them.
- **Force re-fetch all data** collects every ticked source again for the whole run and rebuilds its performance-test panels from the stored samples. Use it when performance-test panels are empty or wrong on a run analysed by an older Perfana version, or after a fix that changes how data is collected.

Statistics are recalculated when the re-fetch collected new data; SLO checks and anomaly detection are re-evaluated afterwards either way. Re-fetch is disabled on a run past [data retention](../administration/data-retention.md), because the raw data it would rebuild from is gone.

**While the test is still running**
Expand **Performance Analysis** to see its live controls, in a row under the card title with the **LIVE** badge:

- **Time window** — show the whole test so far, or only the last 1, 5, 15 or 30 minutes.
- **Refresh** — how often the figures update: **Off**, **10s**, **30s** (the default), **1m** or **5m**. A rate you pick is remembered in this browser for later runs; **Off** applies only until you leave the page.
- **Updated** — the time the figures were last fetched, so you can see a refresh happened even when the numbers did not change.
- With **Off**, nothing updates on its own; use the refresh button that appears to update now.
- If a refresh takes 5 seconds or more, automatic refresh pauses and the caption says **auto-refresh paused**. To resume, pick a rate in **Refresh** (picking the one already shown works too), or press the refresh button: automatic refresh resumes if that refresh finishes in under 5 seconds.

When the test finishes, the card fetches its final figures once and the live controls disappear.

**Related**

- [Comment on a test run](comments.md)
- [Environment configuration, dashboards, events and deep links](results-cards.md)
- [Check SLO results](slo-check-results.md)
- [Understand anomaly detection verdicts](understand-adapt.md)
- [How a test run is analysed](how-a-run-is-analysed.md)
- [Concepts](../concepts.md)
