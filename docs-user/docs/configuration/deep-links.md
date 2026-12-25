# Configure deep links

A deep link is a link from a test run to another tool, such as a Grafana dashboard, an APM view or the CI build, already narrowed to that run: its time range, its system, its build. You write the link once as a URL template with placeholders, and Perfana fills them in for each test run.

Deep links belong to one environment and workload of a system. They appear in the **Deep Links** card of every test run of that environment and workload.

## Add a deep link

1. Open the system's configuration (**Systems Under Test** > **Configuration**), choose the **Environment** and **Workload**, and open the **Deep Links** tab.
2. Select **Add Deep Link**.
3. Fill in:
    - **Deep Link Name**: what the link shows as, for example *Grafana JVM dashboard*.
    - **URL**: the address, with placeholders in braces. Type `{` to pick a variable, or open **Available Variables** and click one to insert it.
    - **Tags** (optional): press Enter after each tag.
4. Select **Create Deep Link**.

Example: a Grafana dashboard for the run's time range:

```text
https://grafana.example.com/d/abc123/jvm?from={perfana-start-epoch-milliseconds}&to={perfana-end-epoch-milliseconds}&var-env={perfana-test-environment}
```

## Variables

| Variable | Filled in with |
|---|---|
| `{perfana-system-under-test}` | The system's name, not its id |
| `{perfana-test-environment}` | The environment |
| `{perfana-workload}` | The workload |
| `{perfana-test-run-id}` | The test run's id |
| `{perfana-previous-test-run-id}` | The id of the run before this one: the latest completed run of the same system, environment and workload that started before this run did. Unresolved on the first run. |
| `{perfana-build-result-url}` | The CI build address sent with the run, if any |
| `{perfana-start-epoch-milliseconds}`, `{perfana-end-epoch-milliseconds}` | Start and end, in milliseconds since 1970 (what Grafana expects) |
| `{perfana-start-epoch-seconds}`, `{perfana-end-epoch-seconds}` | Start and end, in seconds since 1970 |
| `{perfana-start-iso8601-utc}`, `{perfana-end-iso8601-utc}` | Start and end as ISO 8601 in UTC, for example `2026-07-09T19:01:00.000Z` |
| `{perfana-start-iso8601-offset}`, `{perfana-end-iso8601-offset}` | Start and end as ISO 8601 with the Perfana server's UTC offset, URL-encoded |
| `{<key>}` | The value of a configuration key sent with the run, for example `{version}`. **Available Variables** lists the keys of the latest run under *Configuration Variables*. |

While a test is still running, the end variables use the current time.

A link with a placeholder that cannot be filled in for a run, such as a configuration key the run did not send, is shown as **Unresolved** on that run and cannot be opened.

## Use deep links on a test run

The **Deep Links** card appears on a test run once its environment and workload has at least one link. Collapsed, it shows the first links and how many are unresolved. Expanded, it lists every link with a search box; each link can be previewed in a dialog or opened in a new tab. The gear icon (**Configure deep links**) opens this configuration tab for the run's environment and workload.

## Manage deep links

On the **Deep Links** tab:

- **Edit** or **Delete** a link with the icons on its row.
- Select several links to delete them together.
- **Copy to...** copies all links, or the selected ones, to **Another workload**, **Another environment** or **Another system**. Links whose name already exists in the target are skipped, unless you switch on **Overwrite existing items**, which replaces their URL and tags. You can only copy to an environment and workload that already has test runs.

Any member of the system's organization can add, change and delete deep links.

**Related**

- [Manage a system under test](create-system-under-test.md)
- [Read a test run](../test-runs/read-a-run.md)
