# Manage a system under test

A system under test (SUT) is the application you load-test. It holds the test runs, dashboards, SLOs and anomaly detection settings for that application. Inside a system, test runs are grouped by **environment** (where the test ran, for example `acceptance`) and **workload** (which test ran, for example `load-test`). Most configuration applies to one environment and workload.

## How systems, environments and workloads are created

You don't create them in the web app. Perfana creates them from the test runs you send:

- The first test run with a new `systemUnderTest` name creates the system, with its name as description.
- A test run with a new `testEnvironment` or `workload` adds that environment or workload.

See [Send your first test run](../test-runs/send-first-run.md).

!!! note "An environment or workload appears once it has a test run"
    The web app lists environments and workloads from the test runs that exist. Until a run has been sent for a combination, you cannot select it, and so cannot configure SLOs, deep links or anomaly detection for it. Delete every test run of a workload and it disappears from the lists; its configuration is kept and returns with the next run.

### Create a system from a pipeline

To create a system before its first run, for example to set its owning organization and team, call `POST /api/systems-under-test` with an [API key](../administration/api-keys.md):

```bash
curl -X POST "$PERFANA_URL/api/systems-under-test" \
  -H "Authorization: Bearer $PERFANA_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{
        "name": "checkout-service",
        "description": "Checkout API",
        "organizationId": "<organization id>"
      }'
```

`organizationId` is required. The call answers `201` with the new system, or `409` with the existing one, so a pipeline can run it on every build. It can also list `environments` with their `workloads`, but those stay hidden in the web app until a test run uses them.

### Rename a system

The web app cannot rename a system or change its description. `PATCH /api/systems-under-test/<id>` with `name` or `description` does. After a rename, a test run that still sends the **old** name creates a new system, so change the name in your test configuration at the same moment.

## Find a system and open its configuration

1. Go to **Systems Under Test** in the sidebar, below **Home**.
    Each system has a card. The system with the latest test run comes first.
    ![The Systems Under Test page with a pinned system and a card for each other system](../assets/systems.png)
    *Figure: the Systems Under Test page.*
2. On the system's card, select **Configuration**. Select **Test runs** instead to see the system's test runs.
3. At the top of the configuration page, under **Configuration Scope**, choose the **Environment** and **Workload** to configure.
    Each tab then shows the settings for that combination. When you open the page from a test run, it is preset to that run's environment and workload.
    ![A system's configuration page with the Configuration Scope selectors and the Grafana Dashboards tab open](../assets/sut-config.png)
    *Figure: a system's configuration page.*

The [tabs](#configuration-tabs) are listed below.

### What a card shows

- **The health of the system**: which share of the latest test runs passed. It counts the last 8 runs of every workload on the card, without runs that are in progress, invalid or have no result. The card is green from 80%, orange from 50% and red below that; without results it has no colour. A workload here is one combination of environment and workload.
- **The last 8 runs of each workload**, the latest on the right: green passed, red with a cross failed, orange with an exclamation mark invalid, grey with a dash no result, blue with dots in progress. Each workload has its own row, so runs above each other are not from the same moment. Under its name are the version and age of its latest run; the name opens **Test Runs** filtered on that system, environment and workload. With more than 6 workloads the failing ones come first, and **Show all** shows the rest.
- **Marks on a run**: a blue dot is a failed run you have not opened, a speech bubble means it has comments you have not read. The two counts below also include runs older than the 8 shown, so they can be higher than the number of marks. Click a count to highlight its runs, and again to stop; the card says how many are older than the runs shown.
- **The details of a run**: rest the pointer on a run to see its version, SLO and anomaly detection results, start, end, duration, annotations and tags, with a link to the CI build. Click the run to keep the details open. Runs of another version fade, and the details say how many runs of this version failed.
- **Failed runs to review**: failed runs of the last 30 days that you have not opened. Opening a run, or marking it as reviewed on **Home**, takes it off the count.
- **Unread comments**: comments by others in the last 30 days that you have not read.
- **Running**: how many test runs are in progress.

Both counts are your own: a colleague sees different numbers. The cards update while test runs start and finish.

### Search and pin

- Type in **Search systems** to filter on name or description.
- Select the star on a card to pin the system to the top of the page. Pins are kept per organization in your browser, so they do not follow you to another browser.

### Configuration tabs

The tabs, in order:

| Tab | What you configure | Shown |
|---|---|---|
| **Grafana dashboards** | The [dashboards Perfana collects metrics from](grafana-dashboards.md), and [series grouping](series-grouping.md) | Always |
| **Service Level Objectives** | See [Define SLOs](define-slos.md) | Always |
| **Deep Links** | See [Configure deep links](deep-links.md) | Always |
| **Dynatrace** | See [Map Dynatrace hosts and queries](dynatrace-mapping.md) | Once a Dynatrace connection exists |
| **Distributed Tracing**, **Pyroscope**, **Splunk**, **Loki**, **Elasticsearch**, **Confluence** | The matching integration for this system | Once a connection of that kind exists |
| **Notifications** | See [Send notifications](notifications.md) | Always |
| **Alerts** | The [alert labels](#set-the-alert-labels) that name the system and environment, the [tags to omit](alert-filters.md#omit-tags-from-alerts), and the alerts that [abort a run](alert-filters.md#abort-test-runs-on-alerts) | Always |
| **Reporting Templates** | See [Manage reporting templates](reporting-templates.md) | Always |
| **Anomaly detection** | See [Configure anomaly detection](adapt-settings.md) | Always |

## Set the alert labels

A Grafana or Alertmanager alert is added to a running test when its labels name the run's system under test and test environment, or those of one of its [`additionalSutMonitoring`](create-profile.md) entries. Perfana always looks in the labels `system_under_test` and `test_environment`. If your alerts hold these values in other labels:

1. Open the **Alerts** tab.
2. In **Labels for system under test**, enter the labels that may hold the system's name, for example `job, app`.
3. In **Labels for test environment**, enter the labels that may hold the environment, for example `namespace`.
4. Select **Save**. The next alert uses the new labels.

- The lists apply to the system's own runs and to every system those runs monitor. When monitored applications use different labels, enter all of them: one matching label for the system and one for the environment is enough.
- The values must match exactly. An alert with `namespace=shop-acc` does not match the environment `acc`.
- The labels apply to all environments and workloads, whatever **Configuration Scope** says.

## Delete a system

Deleting a system removes it with **all** its test runs, results, collected metrics, SLOs, deep links, notification channels and other configuration. It cannot be undone. Dashboards in Grafana are not touched.

1. Open the system's configuration and select **Delete System** at the top.
2. **Delete System Under Test** lists how many of each kind of data will be deleted.
3. Type the system's name to confirm, then select **Delete System**.

Deletion runs in the background. Until it finishes, the system's card stays on the page marked **Queued for deletion** or **Deleting…**. If it shows **Deletion failed**, open its configuration and delete it again; the API log has the reason.

Only an **organization admin** of the system's organization, or a global admin, can delete a system, because it takes every test run with it. For anyone else **Delete System** is greyed out, with *Only an organization admin can delete a system* on hover, and the API answers `403`. Organization members can still delete single test runs. An API key can delete a system. To keep a copy first, an administrator can [export it](../operate/sut-transfer.md).

To delete single test runs instead, use **Delete** in the run's menu or select runs in the test runs list. See [Find and filter test runs](../test-runs/find-and-filter-runs.md).

**Related**

- [Send your first test run](../test-runs/send-first-run.md)
- [Define SLOs](define-slos.md)
- [Configure anomaly detection](adapt-settings.md)
- [Concepts](../concepts.md)
