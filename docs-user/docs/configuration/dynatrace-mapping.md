# Map Dynatrace hosts and queries

Once a [Dynatrace connection](../integrations/connect-dynatrace.md) exists, tell Perfana which Dynatrace entities and metrics belong to each system. There are two kinds of configuration, on the system's **Dynatrace** tab:

- **Entities**: hosts, services and other Dynatrace entities that belong to the system. A mapped **host** also gets a standard set of metric queries automatically.
- **Queries**: metrics Perfana collects from Dynatrace for every test run, like a Grafana panel.

Collected metrics are treated like any other: anomaly detection can compare them, SLOs can be set on them, and they can be drawn in Graphs, Compare and Trends.

**Before you start**

- Be an **organization admin**. Adding, changing and copying entities and queries needs the `integration:dynatrace:update` permission on the Dynatrace connection. Organization members can see the configuration, but **Add Entity**, **Add Query**, **Import Dashboard** and **Copy to...** are disabled for them, and hovering the button says why.
- Open the system's configuration (**Systems Under Test** > **Configuration**), choose the **Environment** and **Workload**, and open the **Dynatrace** tab. The tab appears once a Dynatrace connection exists.

## Map entities

1. On the **Entities** sub-tab, select **Add Entity**.
2. In **Add Dynatrace Entity**, choose:
    - **Dynatrace Instance**: the connection to search.
    - **Configuration Scope**: **System under test**, **Test environment** or **Workload**: where the mapping applies. Hosts always map to the workload.
    - **Entity Type**: Host, Service, Process Group, Application, Container Group, Kubernetes Cluster, Kubernetes Node or Database.
3. Find the entity:
    - For **hosts**, optionally narrow the list with a **Tag** and **Value** or **Search hosts by name**, then tick the hosts (or **Select all**). You can give them **Labels**, such as `frontend` or `db`, which then show on the run's Hosts table and in reports.
    - For other types, type at least two characters in **Dynatrace Entity** and pick one.
4. Select **Add N Host(s)** or **Add Entity**.

An entity already mapped in the same scope is refused. Edit a host's labels later with **Edit labels** on its row.

The test run's Dynatrace card shows mapped **hosts** and **services**. Other entity types are stored, but the card does not show them.

### What mapping a host adds

For each host, Perfana creates a dashboard named *Dynatrace host metrics &lt;host&gt;* with these queries, and anomaly detection settings for each:

| Panel | Dynatrace metric | Across disks or network cards |
|---|---|---|
| CPU Usage | `builtin:host.cpu.usage` | |
| Memory Usage | `builtin:host.mem.usage` | |
| Disk Read Latency | `builtin:host.disk.readTime` | averaged |
| Disk Write Latency | `builtin:host.disk.writeTime` | averaged |
| Disk Read Operations | `builtin:host.disk.readOps` | summed |
| Disk Write Operations | `builtin:host.disk.writeOps` | summed |
| Disk Queue Length | `builtin:host.disk.queueLength` | summed |
| Network Traffic | `builtin:host.net.nic.traffic` | combined |

Deleting the host mapping deletes its queries.

!!! note "Hosts mapped before version 0.2.96.22"
    Older host mappings have a **Disk Utilization** query instead of the five disk queries, and are not updated. Delete and re-add the host, or copy it, to get the current set. Disk utilization was dropped because it reads 100% on any busy SSD or SAN volume whatever the load.

## Add metric queries

1. On the **Queries** sub-tab, select **Add Query**.
2. Fill in:
    - **Dynatrace Instance**.
    - **Dashboard Label**: groups queries into one dashboard in Perfana, for example *Checkout services*.
    - **Panel Title**: the metric's name in Perfana, for example *Checkout response time*.
    - **Metric Unit**.
    - **Query**: a Dynatrace metric selector such as `builtin:service.response.time:filter(eq("dt.entity.service","SERVICE-1234")):splitBy():avg`, or on SaaS a DQL query. Put filters and transformations in the query itself. A DQL query needs the connection's **Platform API Token**; a metric selector does not.
    - Variables written as `$Name` in the query get a field each, where you give their values.
    - Optional, under **Advanced Settings**: **Match Metric Pattern** keeps only matching series; **Omit Group By Variables** leaves the named variables out of series names.
3. Select **Add Query**.

All queries that share a **Dashboard Label** in this system, environment and workload appear on one dashboard. Perfana derives the dashboard from the label itself, so it stays the same however many queries you add to it, from this dialog or from an import.

**Import Dashboard** creates queries from a Dynatrace dashboard exported as JSON (classic Data Explorer tiles with a metric selector, or the newer dashboard format's line and area charts). Pick the tiles to import; they share one dashboard label.

Each query's row has **Edit**, an **Enabled**/**Disabled** switch and **Delete**; select several rows to enable, disable or delete them together. A disabled query is not collected at all, and does not count against the run's data coverage.

Renaming a query's dashboard label or panel title moves its SLOs and anomaly detection settings along with it.

!!! note "Anomaly detection settings for your own queries"
    Host queries come with anomaly detection settings. Queries you add yourself use anomaly detection's defaults until you set them on a test run's anomaly-detection card or with a template. See [Tune anomaly detection per metric](tune-adapt.md).

## Copy to another workload, environment or system

**Copy to...** on either sub-tab copies all items, or the selected ones, to **Another workload**, **Another environment** or **Another system** of the same organization:

- **Queries** keep their dashboard label, panel title and connection. A query with the same dashboard label and panel title in the target is skipped, or replaced when **Overwrite existing items** is on.
- **Entities** keep their scope and labels. A copied host gets its metric queries too, with anomaly detection settings, which copying its queries alone does not give. An entity already mapped in the target is always skipped.

Copying to a system of another organization is refused.

## When data is collected

During the test, Perfana collects every minute. Each round also asks again for the previous two minutes, because Dynatrace publishes some hosts' data late. After the test ends, it collects the whole run once more. A connection whose queries fail, for example because of an expired token, is retried at the next analysis rather than marked done.

**Related**

- [Connect Dynatrace](../integrations/connect-dynatrace.md)
- [Investigate root cause](../test-runs/root-cause-analysis.md)
- [Define SLOs](define-slos.md)
