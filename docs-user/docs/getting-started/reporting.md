# The Reporting tab on Home

The **Reporting** tab on **Home** answers three questions without opening a test run: how many tests passed, is the latest version good, and which systems have trouble week after week. It covers the systems you can see in the selected organization. To share it, copy the address of the page: it opens on this tab.

## Statistics

The cards at the top count the test runs in the selected **Time Range**: total, passed, failed and active tests, and the share that met their SLOs. The time range applies to these cards only.

## Release scorecard

A card per system shows the version that was tested last. A system is listed when a test run with a version started in the last 12 weeks. Set the version when you start a test; see [Send your first test run](../test-runs/send-first-run.md).

The label at the top right is the result of the version: **Failed** as soon as one workload failed, **Passed** when they all passed, **No result** when nothing judged the runs.

Each workload shows its last test run with this version:

- **Faster or slower**: the 95th percentile response time over all transactions, against the last earlier test run of another version with the same environment and workload. A difference under 5% reads **As fast as**.
- **Load**: whether the two test runs had the same load. Response times at different loads say little about the version.
- **SLO failed**, and how many metrics regressed according to anomaly detection. Regressions of earlier test runs that are still there are counted apart.
- The numbers behind it, with those of the earlier version in brackets. They cover the [analysis window](../test-runs/analysis-window.md).

**Not tested with this version** lists workloads that ran in the last 12 weeks, but not with this version.

## Systems per week

A row per system and a column per week show which share of the test runs passed. Weeks start on Monday, in UTC. The systems that fail most are on top.

| Cell | Meaning |
|---|---|
| Green | 80% or more passed |
| Orange | 50% to 79% passed |
| Red | less than 50% passed |
| A dash | test runs without a result |
| Empty | no test runs |

Hover over a cell to see the number of test runs. Invalid and unfinished test runs do not count.
