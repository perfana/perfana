# The Distributed Tracing card

The **Distributed Tracing** card on a test run's **Root Cause Analysis** tab shows the traces of the run's requests in Tempo, Jaeger or Elastic APM. With Tempo and Elastic APM it can also compare the traces of two runs, or of two parts of one run, to show which spans got slower.

**Before you start**

- [Connect a tracing backend](../integrations/connect-tracing.md), and add a tracing service to the system.
- Your load test must send the test run id and request name as request headers, so the traces can be filtered on them.

The card appears when the system, environment or workload has a tracing service. The collapsed card shows how many service names are configured and the backend. With more than one service name, there is a tab per service.

If Perfana cannot load the tracing configuration, the card still appears, with a red **Failed to load** badge. Expand it to see the error and select **Retry**.

## Filter the requests

Under **Request Filtering**, choose the **Scenario**, **Transaction** and **Request** of the load test, and optionally a **Min Duration (ms)** and **Max Duration (ms)**.

- **Tempo** and **Elastic APM** match every request that starts with what you chose, so a scenario alone shows all its transactions.
- **Jaeger** can only match a request name exactly. It filters on the request only when you choose a scenario, transaction and request; with less it shows all traces of the run.

**View in Distributed Traces** in the ⋮ menu of a transaction (on Performance Analysis, Top 10 lists, Anomaly Detection or an SLO) opens this card with the filters filled in.

## Summary

The **Summary** tab describes the traces of this test run's whole time window, with your filters. It does not compare runs; use **Traces Diff** for that.

With a **Min** or **Max Duration** set, the summary and Traces Diff read only the traces in that range, on Tempo and Elastic APM. The percentiles and the error rate then describe that selection and not every request, and the summary says so. Tempo filters on the duration of the whole trace, Elastic APM on the duration of the service's own transaction.

With Tempo or Elastic APM, the summary shows:

- **Traces**: how many traces were analysed, and how many the search found when that is more. Perfana analyses up to the number of traces set for the tracing service (20 unless changed), so the span and error figures describe that sample.
- **Duration p50, p95 and max**: taken from every trace the search found, not only the analysed 20, since each search result already carries its duration.
- **Error spans**: how many spans ended in an error, as a percentage. This describes the analysed sample.
- **Where the time goes**: the spans with the most self time, that is time spent in the span itself and not in its child spans, with their call count, average self time and error count. The spans are ranked by total self time, which the table no longer shows.
- **Most frequent errors**: the span names that ended in an error most often.

Choose a **Scenario** and **Transaction**, then press **Summarise traces** to read the summary. Changing a filter does not reload it: the shown summary is marked out of date until you summarise again. With Jaeger, or an Elastic APM connection without a **Backend API URL**, the tab shows only the trace viewer below.

Use the range slider on the Summary to narrow it to part of the run. The summary, the traces shown below it and **Open in Tempo** (or **Open in Elastic**) all follow the window the slider shows, not the whole run.

The chart plots the traces the summary analysed. Select a point to open that trace in Grafana Explore in a new tab, over its own time range padded an hour each side. This needs the **Tempo datasource UID** on the tracing connection, or a **Backend API URL** through Grafana's datasource proxy, which names the UID. Without either, points are not clickable and the text under the chart says so. With Elastic APM, the point opens the trace in Kibana.

Below the summary, the traces of the run's window appear with your filters.

- When the tracing connection has **Allow Iframe Embedding** on, they show inside the card.
- **Open in Tempo**, **Open in Jaeger** or **Open in Elastic** opens them in the tracing tool.

## Traces Diff

**Traces Diff** compares traces to show what changed. It works with Grafana Tempo and Elastic APM, so the tab is not shown for Jaeger. It needs the connection's **Backend API URL**. Choose at least a **Scenario** and **Transaction** first.

1. Choose what to compare with:
    - **Another test run**: pick a **Baseline Test Run**, a completed run of the same workload. There is no default.
    - **Two time ranges in this run**: drag the **Baseline range** and **Compare range** sliders, for example the first and last ten minutes, to see what changed as the run went on. Each slider shows its offset from the start of the run and the clock time. They start at the first and last third of the run.
2. Select **Compare Traces**. This can take a while with many traces.

If you change the selection after comparing, the result stays on screen dimmed, with a **Compare again** button. Its heading names the selection it was made for.

The result shows:

- **Trace Count**, **Avg Duration**, **Avg Span Count** and **Overall Status**, against the baseline;
- **Per-Request Breakdown**, when no request is chosen. Click a request to compare just that one.
- in run mode, **response-time graphs** for each run (avg, p90 and max), each with its own range slider, with the compared traces plotted in that run's colour. With two time ranges in one run, one graph shows both ranges and their traces, each in its own colour. Select a trace to open it. Each graph also shows the [events](results-cards.md#events) of its own run as vertical lines, as the graph on **Summary** does;
- **Span Performance Comparison**: the 15 spans that changed most;
- **Root Cause Analysis**: the spans whose time grew, each marked as a likely cause or not (see below);
- **Span Composition Changes**, **Execution Pattern Changes**, **Contention Analysis** and **Error Analysis**.

Perfana searches the run's time window in eight slices, up to 50 traces from each, and analyses a sample of the traces it finds. The sample size is set per tracing service under **Traces to analyse** (5 to 100, default 20). **Fetches at once** (1 to 20, default 5) sets how many trace bodies are requested from Tempo in parallel; lower it if Tempo rate-limits the analysis. Searching slice by slice spreads the sample across the whole run rather than only its first traces. The sample is spread from the fastest trace to the slowest, so it describes the typical request as well as the slow tail. The duration percentiles use every trace found, and the span and error figures use the sample. A warning says how many traces were found.

**Root Cause Analysis** lists the spans whose average duration grew, ranked by **Share of slowdown**:

- **Share of slowdown** is the span's part of the growth in its own time, the time it spends outside the spans it calls. The shares of all the slowed spans add up to 100%, and the list shows the ten largest. A parent span whose slowdown comes entirely from its children shows 0%.
- The shares are weighted per call, not by how often a span runs. A span that runs once for each request weighs the same, per call, as one that runs ten times.
- A row is a **likely cause** when its own time grew by more than 10%. Its confidence (low, medium or high) rests on how much its own time grew and how much of the slowdown it accounts for. A row that is not a likely cause still shows its time, because the spans it calls got slower.

## Comments on the card

A comment on the card records its view: the filters, the open tab, the Summary's slider window and, on Traces Diff, the comparison with its baseline run or within-run windows and their ranges. Opening the comment restores that view. The Traces Diff result itself is not stored, so select **Compare Traces** again to recompute it.

**Troubleshooting**

| Symptom | Cause and fix |
|---|---|
| The card is missing | The system has no tracing service for this environment or workload. Add one on the system's **Distributed Tracing** tab. |
| **Failed to load** on the card | Perfana could not read the tracing configuration. Expand the card for the error and select **Retry**. |
| No **Traces Diff** tab | The backend is Jaeger, or the Elastic APM connection has no **Backend API URL**. |
| **Traces Diff** is disabled | Choose a scenario and transaction. |
| *does not have an API URL configured* | Set **Backend API URL** on the tracing connection. |
| *No traces found* | The load test does not send the test run id header, or the traces are no longer kept by the backend. |
| Jaeger shows traces of other requests | Jaeger matches a request name exactly, so it filters on it only when scenario, transaction and request are all chosen. |
| The embedded view is blank | The tracing tool refuses to be embedded. Turn off **Allow Iframe Embedding** and use **Open in…**. |

**Related**

- [Investigate root cause](root-cause-analysis.md)
- [Connect distributed tracing](../integrations/connect-tracing.md)
