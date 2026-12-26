# Environment configuration, dashboards, events and deep links

Besides the analysis cards, a test run's **Results** tab has four cards that give context to the run. This page covers each of them.

The Results tab shows, from top to bottom:

1. **Test Run Info**
2. **Environment Configuration**
3. **Grafana Dashboards**
4. **Anomaly Detection**: see [Understand anomaly detection verdicts](understand-adapt.md)
5. **Performance Analysis**: see [The Performance Analysis card](performance-analysis.md)
6. **Service Level Objectives**: see [Check SLO results](slo-check-results.md)
7. **Deep Links**, only when the workload has at least one deep link
8. **Events**, always, so you can add the first event from it

Every card takes [comments](comments.md).

## Environment Configuration

This card compares the configuration recorded with this run with that of another run of the same workload: versions, JVM settings, replica counts, feature flags, whatever your pipeline sends.

The collapsed card shows **Config Changes**, the number of items that changed, appeared or disappeared, and a badge per status. The **ignored** badge counts ignored keys whose value changed; an ignored key with the same value counts as unchanged.

When there is nothing to compare with (no other run of the workload, or the other run recorded no configuration), **Config Changes** shows **—** and the card shows how many items this run recorded, with **no baseline to compare**. Every item would otherwise read as new, which is not a change.

### How configuration gets onto a run

Your pipeline sends key/value pairs to the API, before or during the run:

| Endpoint | Sends |
|---|---|
| `POST /api/config/key` | One item: `key` and `value` (up to 5000 characters) |
| `POST /api/config/keys` | Up to 200 items |
| `POST /api/config/json` | A JSON document, flattened to dot-separated keys (up to 10 levels). `includes` and `excludes` keep or drop keys containing the given text. |

Each call names the `systemUnderTest`, `testEnvironment`, `workload` and `testRunId`, and can add `tags` (up to 50). Values are stored as text. Items sent before the run starts are attached when it starts.

Perfana also records some items itself: the Dynatrace card stores a host's properties as `host.<property>` when you open the host's details.

### Compare with another run

1. Expand the card.
2. In **Select Test Run for Configuration Comparison**, pick the run to compare with. By default it is the run created just before this one; it is not the anomaly detection baseline.
3. Narrow the list with **Filter by key**, **Filter by tags** (items must have all selected tags), and the **Show** row, which holds one view at a time:

| View | Shows |
|---|---|
| **Needs attention** | Changed, new and removed items, without ignored changes. This is the default |
| **All** | Every item. Ignored changes appear only when **Include ignored changes** is on |
| **Changed** | The value differs from the other run |
| **New** | Only this run has the key |
| **Removed** | Only the other run has the key |
| **Unchanged** | Same value |

Each view shows its count, and those counts follow the key and tag filters. **Include ignored changes** adds the ignored changes (keys you marked as ignored, see below) to the view that shows their kind of change. The line above the table says how many items are shown and whether ignored changes are included. **Reset view** returns to **Needs attention** with ignored changes hidden. The table shows each key's value in both runs. Items are matched on key and tags.

When an item has the tag `github`, its key is a repository URL and its values are commits or tags, **View diff on GitHub** opens the comparison on GitHub. When an item has the tag `bitbucket`, **View diff on Bitbucket** opens the same comparison on a Bitbucket Data Center server. Its key is the repository page URL, for example `https://bitbucket.example.com/projects/PROJ/repos/repo`, and the values are commit SHAs. The key must start with `https://` or `http://`, otherwise no link is shown. Bitbucket Cloud (bitbucket.org) is not supported yet.

### Ignore a key that changes on purpose

Some keys change on every run, such as a build number. Use the **Ignore** control on its row to stop counting it as a change. The setting applies to that key on every run of the run's system, environment and workload, and moves the key under **Ignored Changes**. Use it again to count the key again.

## Grafana Dashboards

This card lists the Grafana dashboards configured for the run's system and environment (see [Connect Grafana](../integrations/connect-grafana.md)). They are links to the live dashboards, not copies taken at the time of the run. The list loads by itself; the collapsed card shows how many dashboards are configured and their tags.

- **View** opens the dashboard in a dialog. **View in Grafana** opens it in a new tab.
- The link covers the whole run, from its start to its end, or to now while it is still going. It fills in the dashboard's variables for the system and environment.
- Filter the tiles with **Search Dashboards** and **Filter by Tags**. Clicking a tag on the collapsed card opens it with that tag selected.
- The gear icon opens the system's dashboard configuration in a new tab.

Links use the Grafana connection's browser-facing URL and its **Organization ID**, so a dashboard opens in the Grafana organization the connection is configured for. If dashboards do not open, check that URL, the organization ID, and that you are signed in to Grafana.

## Events

An event is a moment worth knowing about during a run: a deployment, a failover, an alert. The card is always on the Results tab. Collapsed, it shows how many events and alerts the run has and the most recent one. Expanded, it shows a graph of the run's throughput, average response time and errors per second with every event and alert as a vertical line, orange dotted for manual events and red for alerts. Point at a row in the list to highlight its line. A run without samples shows no graph. Below it, the card lists each event's **Source**, **Title**, **Description**, **Timestamp** and **Tags**. The description is cut to one line in the list; click the row to read it in full.

Events reach a run in three ways:

- **Manual**: **Add Event** on the expanded card, with a **Title**, **Description**, **Timestamp** (in your own time zone; it defaults to now) and **Tags**. The event is recorded for the run's workload. Once the run has started, the dialog also shows the run's throughput, average response time and errors per second, as in the analysis time range dialog, with a slider below them: drag it to set the timestamp to a moment of the run, to the second. An amber line on the graph marks the chosen moment, and the caption says how far into the run it is. A timestamp typed outside the run reads **Outside the test run**. While the run is going, the slider ends at the moment the dialog was opened.
- **From the API**: `POST /api/events` with `title`, `systemUnderTest`, `testEnvironment`, and optionally `workload`, `timestamp` (default: now), `description` and `tags`. Use it from a deployment pipeline or a chaos tool. Leave `workload` out for an event that concerns every workload, such as a deployment of the whole environment.
- **Alerts**: firing alerts that Alertmanager or Grafana sends to `POST /api/webhooks/alerts/alertmanager` with an API key. The alert needs the labels `system_under_test` and `test_environment`, or other labels you [set on the system](../configuration/create-system-under-test.md#set-the-alert-labels). It is recorded once for each workload of that system and environment that has a run going, so each running run shows it once. It also shows on running runs that list that system and environment under [`additionalSutMonitoring`](../configuration/create-profile.md). These show as **Alertmanager** or **Grafana**. Grafana unified alerting sends in the Alertmanager format, so its alerts show as **Alertmanager**; when the alert carries a panel or dashboard link, **View in Grafana** opens it. A plain Prometheus Alertmanager alert has no Grafana link. You can [omit tags from alerts](../configuration/alert-filters.md#omit-tags-from-alerts), or [abort a run when an alert fires](../configuration/alert-filters.md#abort-test-runs-on-alerts).

A run shows the events of its system and environment from two minutes before its start until two minutes after its end (or until now, while it is running). Of those, it shows the events of its own workload and the events that name no workload, never another workload's. A run that has not started shows no events.

Perfana also adds each event as an annotation on the system's Grafana dashboards. Changing an event's title, description, timestamp or tags through the API updates those annotations, and deleting an event removes them.

Only the event's creator, an admin of its team or organization, or a Perfana administrator can change or delete an event. Alerts are recorded by Perfana itself, so only an admin can delete them.

Events are drawn as vertical lines on the **Graphs** card, on the graph of a **Compare** row, on the transaction and request time-series graphs of **Performance Analysis** and on the graphs of the [**Distributed Tracing**](tracing-card.md) card: orange dotted for manual events, red for alerts. On the Graphs and Compare cards, the **events** button above the chart shows or hides them; on Compare it applies to every row's graph. In a report, the Graphs and Comparisons sections draw them too; see [Manage reporting templates](../configuration/reporting-templates.md#events-in-report-graphs).

## Deep Links

This card holds the workload's [deep links](../configuration/deep-links.md), with the run's values filled in.

- **Open** opens a link in a new tab. **Preview** opens it in a dialog. Some sites refuse to be shown in a dialog; the preview then offers **Open** instead.
- In the preview, click the URL to copy it.
- A link marked **Unresolved** has a variable Perfana could not fill in for this run, such as a configuration key the run does not have. Its tooltip names the variables. It cannot be opened until the variable resolves.
- Filter the links by name, URL or tag.
- The gear icon opens the system's deep-link configuration.

**Related**

- [Read a test run](read-a-run.md)
- [Configure deep links](../configuration/deep-links.md)
- [Connect Grafana](../integrations/connect-grafana.md)
- [API reference](../api.md)
