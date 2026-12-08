# The Dynatrace card

The **Dynatrace** card on a test run's **Root Cause Analysis** tab shows the Dynatrace hosts and services mapped to the run's workload. It takes you into Dynatrace with the run's time window and requests already filtered.

**Before you start**

- [Connect Dynatrace](../integrations/connect-dynatrace.md), and [map hosts and services](../configuration/dynatrace-mapping.md) to the system.
- To filter on a load-test request in Dynatrace, the connection needs its **Request Attributes** set: the test run id and the request name. Your load test must send them as request headers.

The card appears when at least one host or service is mapped to the run's workload, at the system, environment or workload level. Its collapsed view shows **Services / Hosts**, the number of mapped services and hosts. The settings icon opens the system's Dynatrace configuration.

## Hosts

The **Hosts** tab lists the mapped hosts with their **Labels**, average CPU and memory over the run, and their **Problems**. Hosts with problems are listed first.

- Filter with **Filter hosts**, or by label.
- Click a host to open its details:
    - **Host Properties**: operating system, CPU cores, memory, monitoring mode, cloud type, IP addresses, with **Open in Dynatrace**;
    - **Performance Metrics**: CPU, memory, disk latency and IOPS, disk queue length and network traffic during the run;
    - **Problems & Health Status**: the problems Dynatrace raised for the host during the test, with a severity chip: red for **Availability** and **Error**, amber for **Performance**, **Resource contention** and **Monitoring unavailable**, blue for **Custom alert** and **Info**.
- The host's ⋮ menu opens its metrics in **Graphs**, **Compare** or **Trends**.
- **Back to hosts** returns to the list.

The three detail sections load independently. If one cannot be loaded, it shows its own error and the other two still appear.

Opening a host's details saves its properties into the run's configuration, as `host.<property>` items tagged `dynatrace`. They then show on the [Environment Configuration](results-cards.md#environment-configuration) card, so the next run shows when a host changed.

## Services

The **Services** tab has a tab per mapped service. Each has four sections.

1. **Request Filtering**: choose the **Scenario**, **Transaction** and **Sampler** of the load test, and optionally a **Min Duration (ms)** and **Max Duration (ms)**. The links below use these filters.
2. **Multidimensional Analysis**: opens Dynatrace's analysis of Response Times, Failure Rate, CPU Time, I/O Time, Database Calls, Service Calls, Wait Time or Lock Time for those requests.
3. **Performance Insights**: opens Response Time Hotspots, Distributed Tracing (PurePaths), Outlier Analysis, Method Hotspots, Top Web Requests, Exception Analysis or Service Flow.
4. **Performance Comparison**: pick another run of the workload in **Select Test Run for Comparison** and select **Compare in Dynatrace**, to open Dynatrace's service comparison of the two time windows. There is no default run.

The buttons in sections 2 to 4 stay disabled until **Scenario**, **Transaction** and **Sampler** are all chosen.

**View in Dynatrace** in the ⋮ menu of a transaction (on Performance Analysis, Top 10 lists, Anomaly Detection or an SLO) opens this card with the filters filled in. It is offered when the workload has at least one mapped service.

## Time window

Every link covers the whole run, from its start to its end, including ramp-up and ramp-down. Links go to the connection's **Client URL**, or its server URL when no client URL is set.

**Troubleshooting**

| Symptom | Cause and fix |
|---|---|
| No Dynatrace card on the Root Cause Analysis tab | Nothing is mapped to this workload. Map hosts or services on the system's **Dynatrace** tab. |
| A host's details show an error in one section | That Dynatrace call failed, for example because the API token lacks the scope it needs. The other sections are still current. |
| The links are disabled | Choose a scenario, transaction and sampler. |
| Dynatrace opens, but shows no requests | The connection's request attributes are not set, or the load test does not send the matching headers. |
| No **View in Dynatrace** menu item | The workload has hosts mapped but no services. |

**Related**

- [Investigate root cause](root-cause-analysis.md)
- [Map Dynatrace hosts and queries](../configuration/dynatrace-mapping.md)
- [Connect Dynatrace](../integrations/connect-dynatrace.md)
