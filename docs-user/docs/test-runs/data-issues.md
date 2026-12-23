# Why a run shows Data Issues

After every analysis, Perfana checks whether the run's data is complete enough to trust. When it is not, the run is flagged with **Data Issues** and lists the reasons. The SLO and anomaly detection results are still shown, but they rest on incomplete data.

**Where you see it**

- In the **Test Runs** list, the result icon turns into an orange **!**. Hover it for the reasons.
- On the run, the collapsed **Test Run Info** card shows a **Data Issues** badge. Expand it: the **Evaluation Results** section lists the reasons under **Data Quality Issues**.
- Slack, Teams and Mattermost notifications for the run add a *Data Issues* line.

!!! note "Data Issues is not the same as Invalid"
    An **Invalid** label on the SLO or anomaly detection status means that step itself failed with an error. **Data Issues** means the steps ran, but on incomplete data.

## Reasons and what to do

| Reason shown | What it means | What to do |
|---|---|---|
| *Test run has no start/end time* | The run was never given a start or end. | Check that your pipeline completes the run. Correct it with **Change start / end time**. |
| *No dashboard panels found* | The system has dashboards configured, but none of their panels could be read. | Check the dashboards on the system's **Grafana dashboards** tab, then **Re-fetch**. |
| *No metrics data collected* | No monitoring source returned any data for the run's window. | Check the data source covers the run's time and environment, then **Re-fetch**. |
| *No steady-state data: every data point falls within the configured ramp-up period* | The start offset is longer than the data. | Lower the start offset. See [Set the analysis window](analysis-window.md). |
| *Statistics not calculated* | Metrics were collected, but their summaries were not built. | **Re-fetch** with **Force re-fetch all data**. |
| *N% of statistics have all-missing data* | More than half of the metric series had no values in the window. | Check the dashboards' queries and variables for this environment, then **Re-fetch**. |
| *Data collection coverage is X% (threshold: 80%)* | Collection covered less of the run than required. A source that cannot return anything at all (for example a dashboard pointing at a removed datasource) pulls the average down. | **Fetch missing data and re-evaluate**. If a source is permanently broken, fix or remove it from the system first. |
| *N failed collection ranges across M sources* | Some collection attempts failed, for example during a source outage. | **Fetch missing data and re-evaluate** once the source is back. |
| *Anomaly detection completed but no results found* | Anomaly detection ran but produced nothing to show. | **Re-evaluate**. If it persists, check that the run has statistics. |

The **Fetch missing data and re-evaluate** button under **Data Quality Issues** fills the gaps in every source and analyses the run again. See [Re-evaluate or re-fetch a test run](reevaluate-and-refetch.md) for the stronger force re-fetch.

The 80% coverage threshold is a deployment setting (`SANITY_CHECK_MIN_COVERAGE` on the worker).

## Data Notices

Below the issues, **Data Notices** lists warnings that do not flag the run. The most common is *Sparse data*: metric series with fewer than 5 points in a run longer than a minute. A dashboard panel that only reports now and then causes it.

If a sparse series is expected, click the crossed-out eye next to it to **exclude this metric from sparse data checks for future test runs**. When you have dismissed every notice, Perfana re-evaluates the run.

## Data Issues and baselines

A run with Data Issues can still become part of a later run's anomaly detection baseline: Perfana does not leave it out on its own. Fix its data with a re-fetch where you can. A run whose differences you confirm as a regression in **Anomaly Detection** (it then reads *Confirmed as regression*) is left out of later baselines. See [Understand anomaly detection verdicts](understand-adapt.md).

**Related**

- [How a test run is analysed](how-a-run-is-analysed.md)
- [Re-evaluate or re-fetch a test run](reevaluate-and-refetch.md)
- [Troubleshooting](../troubleshooting.md)
