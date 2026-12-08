# Investigate root cause

This lets you go from "a run regressed" to "here is where it went wrong" by digging into server-side evidence for a single run. Use it after a comparison or a failed check tells you something slowed down.

**Before you start**

- A test run to investigate. Open it at `/test-runs/[id]` and go to the **Root Cause Analysis** tab.
- The relevant integration connected. Some cards only appear when their integration is set up for your system — see the links below.

**Steps**

1. Open the run and select the **Root Cause Analysis** tab.
    You see a card for each source of evidence set up for the system:

    | Card | Shows | Appears when |
    |---|---|---|
    | [Dynatrace](dynatrace-card.md) | Mapped hosts and services, with links into Dynatrace for the run's requests | A host or service is mapped to the run's workload |
    | [Distributed Tracing](tracing-card.md) | Traces of the run's requests, and a comparison of two runs' traces | The system has a tracing service |
    | [Pyroscope Profiling](pyroscope-card.md) | Flame graphs, and a comparison of two runs or two parts of a run | The system has a Pyroscope instance |
    | Splunk Logs, Loki Logs, Elasticsearch Logs | What the run's logs did; see below | The system has a Splunk, Loki or Elasticsearch connection |
    | [AWR Reports](awr-reports.md) | Analysis of an Oracle AWR report you upload | Always |

    ![The Root Cause Analysis tab with Distributed Tracing, Pyroscope Profiling and AWR Reports cards](../assets/run-rca.png)
    *Figure: the Root Cause Analysis tab.*

2. Start from what failed. **View in Distributed Traces** and **View in Dynatrace** in the ⋮ menu of a transaction (on Performance Analysis, a Top 10 list, Anomaly Detection or an SLO) open those cards with the transaction already filtered.

3. Use the **Splunk Logs** card to see what the run's logs did, per panel: error and warning counts, exceptions by type, or any value your logs carry.
    Each panel has an **Open in Splunk** link for the run's time window. A panel with data also has a **⋮** menu with **Open in Graphs**, **Open in Compare** and **Open in Trends**, which adds every series on that panel to the chosen card; the icon at the end of each item opens it in a new tab. Appears only when Splunk is configured for the system — see [Connect Splunk](../integrations/connect-splunk.md).

4. Use the **Loki Logs** card to see what the run's logs did: the error rate against the baseline you pick in its **Baseline** picker (the run's control group when it has one), a tab per application and an **Applications** table (applications are named by the connection's Application label, `service_name` by default; click one to narrow the card to that application), the top log patterns with the ones new since the baseline marked **NEW**, the latest error and warning lines, and each panel's series.
    Everything on the card covers the whole run, ramp-up and ramp-down included. Each panel and pattern links to Grafana Explore for the run's time window; on an application's tab the panel links and the **Log lines by level** panel cover that application only. A panel with data has a **⋮** menu with **Open in Graphs**, **Open in Compare** and **Open in Trends**. Appears only when Loki is configured for the system — see [Connect Loki](../integrations/connect-loki.md).

5. Use the **Elasticsearch Logs** card the same way as the Loki Logs card. Applications are named by the connection's Application field, `service` by default, and the log patterns are grouped from up to 2,000 sampled error and warning lines. Appears only when Elasticsearch is configured for the system — see [Connect Elasticsearch](../integrations/connect-elasticsearch.md).

**Result**
You have pinpointed where the regression comes from — application, a downstream service, code hot spots, or the database — instead of just knowing that the run was slow.

**Troubleshooting**

- *A card you expected is missing*: it is not set up for this system. See the table above and the card's own page.
- *A card is empty*: the source returned no data for this run's window. Check that your load test sends the test run id and request name headers, and that the source still holds data from the run's time.

**Related**

- [The Dynatrace card](dynatrace-card.md)
- [The Distributed Tracing card](tracing-card.md)
- [The Pyroscope card](pyroscope-card.md)
- [Upload an Oracle AWR report](awr-reports.md)
- [Compare test runs](compare-runs.md)
- [Generate and share a report](generate-report.md)
- [Key concepts](../concepts.md)
