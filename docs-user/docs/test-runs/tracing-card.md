# The Distributed Tracing card

The **Distributed Tracing** card on a test run's **Root Cause Analysis** tab shows the traces of the run's requests in Tempo, Jaeger or Elastic APM. With Tempo it can also compare the traces of two runs, or of two parts of one run, to show which spans got slower.

**Before you start**

- [Connect a tracing backend](../integrations/connect-tracing.md), and add a tracing service to the system.
- Your load test must send the test run id and request name as request headers, so the traces can be filtered on them.

The card appears when the system, environment or workload has a tracing service. The collapsed card shows how many service names are configured and the backend. With more than one service name, there is a tab per service.

If Perfana cannot load the tracing configuration, the card still appears, with a red **Failed to load** badge. Expand it to see the error and select **Retry**.

## Filter the requests

Under **Request Filtering**, choose the **Scenario**, **Transaction** and **Sampler** of the load test, and optionally a **Min Duration (ms)** and **Max Duration (ms)**.

- **Tempo** and **Elastic APM** match every request that starts with what you chose, so a scenario alone shows all its transactions.
- **Jaeger** can only match a request name exactly. It filters on the request only when you choose a scenario, transaction and sampler; with less it shows all traces of the run.

**View in Distributed Traces** in the ⋮ menu of a transaction (on Performance Analysis, Top 10 lists, Anomaly Detection or an SLO) opens this card with the filters filled in.

## Visualise

The **Visualise** tab shows the traces of the run's whole time window, with your filters.

- When the tracing connection has **Allow Iframe Embedding** on, they show inside the card.
- **Open in Tempo**, **Open in Jaeger** or **Open in Elastic** opens them in the tracing tool.

## Traces Diff

**Traces Diff** compares traces to show what changed. It works with Grafana Tempo only, so the tab is not shown for Jaeger or Elastic APM. It needs the connection's **Backend API URL**. Choose at least a **Scenario** and **Transaction** first.

1. Choose what to compare with:
    - **Another test run**: pick a **Baseline Test Run**, a completed run of the same workload. There is no default.
    - **Two time ranges in this run**: drag the **Baseline range** and **Compare range** sliders, for example the first and last ten minutes, to see what changed as the run went on. Each slider shows its offset from the start of the run and the clock time. They start at the first and last third of the run.
2. Select **Compare Traces**. This can take a while with many traces.

The result shows:

- **Trace Count**, **Avg Duration**, **Avg Span Count** and **Overall Status**, against the baseline;
- **Per-Request Breakdown**, when no sampler is chosen. Click a request to compare just that one.
- **Span Performance Comparison**: the 15 spans that changed most;
- **Root Cause Analysis**: the likely causes;
- **Span Composition Changes**, **Execution Pattern Changes**, **Contention Analysis** and **Error Analysis**.

Perfana looks at up to 50 traces per side and analyses 20 of them, so the result is a sample.

**Troubleshooting**

| Symptom | Cause and fix |
|---|---|
| The card is missing | The system has no tracing service for this environment or workload. Add one on the system's **Distributed Tracing** tab. |
| **Failed to load** on the card | Perfana could not read the tracing configuration. Expand the card for the error and select **Retry**. |
| No **Traces Diff** tab | The backend is Jaeger or Elastic APM. Traces Diff works with Tempo only. |
| **Traces Diff** is disabled | Choose a scenario and transaction. |
| *does not have an API URL configured* | Set **Backend API URL** on the tracing connection. |
| *No traces found* | The load test does not send the test run id header, or the traces are no longer kept by the backend. |
| Jaeger shows traces of other requests | Jaeger matches a request name exactly, so it filters on it only when scenario, transaction and sampler are all chosen. |
| The embedded view is blank | The tracing tool refuses to be embedded. Turn off **Allow Iframe Embedding** and use **Open in…**. |

**Related**

- [Investigate root cause](root-cause-analysis.md)
- [Connect distributed tracing](../integrations/connect-tracing.md)
