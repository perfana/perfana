# The Performance Analysis card

The **Performance Analysis** card on a run's **Results** tab summarises what the load test measured: throughput, response times, errors and Apdex, for the whole test, per scenario, per transaction and per request. Its figures come straight from the load-test results the JMeter listener or k6 extension wrote, not from your monitoring dashboards.

## Collapsed

Collapsed, the card shows the **Overall Apdex** rating and badges for the number of scenarios, peak transactions and requests per second, the average response time, the error percentage (red above 5%) and how many transactions have a poor Apdex. Hover the Apdex for its score and the rating bands.

Right after a test ends the card reads *Performance analysis pending* until the analysis has built its figures. The page refreshes on its own.

## The header

- **Analysis timerange**: on by default, so all figures cover only the [analysis window](analysis-window.md). Turn it off to include ramp-up and ramp-down. It applies to every tab of the card.
- **Apdex Options**: **Set Apdex Threshold**, **Set Apdex SLO**, **Set SLO** (an aggregated SLO) and **Set Baseline Apdex** or **Modify Thresholds**. See [Define SLOs](../configuration/define-slos.md#add-an-apdex-slo).
- A **scenario filter** appears when the test has more than one scenario. It applies to every tab.

While the test is still going, the header also has the live controls: **Time window**, **Refresh** and **Updated**. See [Read a test run](read-a-run.md), under *While the test is still running*.

## Overview tab

**Overall Test Metrics** tiles:

| Tile | Meaning |
|---|---|
| **Peak Transactions / Second**, **Peak Requests / Second** | The highest throughput reached. |
| **Peak Active Users** | The most virtual users at once, with the average. |
| **Transaction Error Rate** | Failed transactions as a share of all, with the count. Red above 5%. |
| **Avg Response Time** | Average transaction response time, weighted by executions. |
| **P95 Response Time**, **P99 Response Time** | The 95th and 99th percentile over all transactions. |
| **Overall Apdex Score** | The Apdex over all transactions, with the threshold *T* used. |

If the P95 and P99 tiles read *Average of transaction P95s* (or P99s) instead of *95th percentile*, the true percentile was not available yet, for example while the figures are still being built. That average reads lower than the real percentile when a slow minority of transactions forms the tail. Reload the page once the analysis has finished.

The P95 and P99 here can differ by a percent or two from a generated report: the card combines approximate per-transaction summaries, while the report sorts every sample.

**Scenarios** table: one row per scenario, with peak transactions, requests and users, errors, average, P95 and P99 response time, and Apdex. Click a scenario to see its transactions:

| Column | Meaning |
|---|---|
| **Transaction Name** | The transaction (a JMeter Transaction Controller or a k6 `group`). |
| **Avg Response (ms)**, **95th Pct (ms)**, **99th Pct (ms)** | Response times. |
| **Passed**, **Failed** | Executions. Click a failed count to open the errors. |
| **Errors %** | Failed executions as a share of all. |
| **Apdex Threshold**, **Apdex Score** | The threshold *T* in force and the resulting score. |

Use **Filter transactions...** to narrow the list. Click a transaction to see its **requests** with the same columns. Requests made in parallel, in loops or under conditions are banded with **Parallel group**, **Loop**, **Conditional**, **Alternating** or **Transaction**. A percentile marked with `*` rests on too few executions to mean much.

The menu at the end of a row offers **View Time-Series Graph**, **Configure Apdex**, **Show More Details**, **Open in Graphs**, **Open in Compare**, **Open in Trends**, and, when they are set up, **View in Distributed Traces** and **View in Dynatrace**. A request's menu adds **View Errors**.

## Top 10 Lists tabs

**Top 10 Lists Transactions**, **Top 10 Lists Requests** and **Top 10 Lists URLs** each show four lists: **Slowest Average Response Times**, **Highest Throughput**, **Performance Impact Ranking** and **Highest Error Rate**. The impact score is a row's share of the total time spent (average response time × number of calls), on a 0–100 scale: the rows worth optimising first.

With **Analysis timerange** on, throughput is divided by the length of the analysis window, not by the whole run.

## Error Analysis tab

Summary cards (**Request Error Rate**, **Total Errors**, **Unique Error Codes**, **Affected Transactions**, **Unique Error URLs**), an **Errors Over Time** chart, a breakdown by response code, and a table of errors per transaction and request. Click the details icon on an error to open **Error Details**: the response code and time, URL, response message and data, request and response headers and, when your listener captures them, session variables. Every field has a copy button.

A run without errors shows *No errors detected*. After [data retention](../administration/data-retention.md) removed a run's error samples, the tab says so instead.

## Apdex ratings

Apdex scores how satisfied users were with response times, from 0 to 1. With threshold *T*, a request is *satisfied* at or under *T*, *tolerating* up to 4×*T*, and *frustrated* above that.

| Score | Rating |
|---|---|
| 0.94 and above | Excellent |
| 0.85 – 0.93 | Good |
| 0.70 – 0.84 | Fair |
| 0.50 – 0.69 | Poor |
| below 0.50 | Unacceptable |

A transaction with fewer than 50 successful requests is rated **Too few**: its score is shown, but it is too uncertain to rate. One with no successful requests reads **No data**. The overall and scenario scores still count every transaction, weighted by its successful requests.

The default *T* is 500 ms. Change it for the workload with **Set Apdex Threshold**, or for one transaction with **Configure Apdex** in its row menu.

**Related**

- [Read a test run](read-a-run.md)
- [Set the analysis window](analysis-window.md)
- [SLO types](../configuration/slo-types.md)
- [Comment on a test run](comments.md)
