# Connect Splunk

Connect Splunk so Perfana can turn your log events into metrics per test run: error and warning counts, exceptions by type, or any value your logs carry. These log metrics take part in anomaly detection, SLOs, graphs and reports like any other metric. Perfana stores counts per time bucket, not raw log lines.

Setting Splunk up has two parts: connect it once for the organization, then choose which log sources and panels each system uses.

**Before you start**

- Select your active organization in the sidebar (**Configuration** group).
- Have the Splunk **management URL**: the REST API address, usually port **8089**. Splunk Web on port 8000 does not work here.
- Have a Splunk **authentication token**, or a username and password. Perfana only sees the indexes that account's role is allowed to search.
- On **Splunk Cloud**, the REST API needs a paid stack, port 8089 opened through a Splunk support case, and Perfana's address added to the `search-api` IP allow list, which is closed by default.

## Connect Splunk to your organization

1. In the sidebar, open **Integrations**.
    The Integrations page opens.
2. Click **Add Integration**, choose **Splunk**, then click **Connect**.
    The **Add Splunk connection** dialog opens.
3. Enter a **Label**, for example `Production Splunk`.
4. Enter the **Management URL**, for example `https://splunk.example.com:8089`.
5. Optional: enter a **Splunk Web URL**, for example `https://splunk.example.com`.
    This is the address your browser opens for **Open in Splunk** links. Leave it empty and links use the management URL.
6. Enter an **Authentication token**, or a **Username** and **Password**. When a token is set, it is used instead of the username and password.
7. Check the two advanced fields:
    - **App** — the search namespace, usually `search`.
    - **Concurrent searches** — how many searches Perfana runs at once. Keep it below the search quota of the token's role; Splunk refuses searches over that limit.
8. Check the two default log fields: **Default field that holds the log level** (`log_level`) and **Default field that names the application** (`service`). They apply to every system that does not set its own; one Splunk usually serves systems with different log formats, so set each system's fields on its configuration page (see [Log fields](#log-fields) below).
9. If your organization reaches Splunk through a proxy, turn on **Connect through the organization proxy**.
10. Click **Test connection**.
    Perfana confirms it can reach Splunk with these credentials, or says why it could not.
11. Click **Add**.
    A Splunk card appears on the Integrations page with **Settings** and **Delete** actions.

To change the connection later, open the Splunk card and click **Settings**.

## Choose log sources and panels for a system

1. Open the system's configuration (**Systems Under Test** → **Configuration**) and select the **Splunk** tab.
    The tab appears once a Splunk connection exists.
2. Select an **environment** and a **workload**. If the organization has more than one Splunk connection, pick one under **Splunk connection**.
3. Optional: under **Log fields**, enter the fields this system's events use (see [Log fields](#log-fields)) and click **Save fields**. Leave them empty to use the connection's defaults.
4. Under **Sources**, click **Add source**.
    Perfana asks Splunk which indexes, sourcetypes and hosts received events in the last 24 hours and shows them as a tree with event counts. Click an entry to fill in the source, or type an **Index**, **Sourcetype** and **Host or pattern** yourself.
    Use a wildcard pattern such as `app-*` for Kubernetes pods and autoscaled hosts, whose names change on every deploy.
    When an index holds the events of many applications, use **Event filter** to keep only this system's events, for example `objStore IN ("store-a", "store-b")` or `app=checkout NOT level=DEBUG`. The filter is search terms only: no pipes, subsearches or time modifiers. Every panel and every section of the test run's Splunk card (latest log lines, top patterns, applications) reads the source through it, and runs already analysed change only after a force re-fetch.
5. Choose what the source **Applies to**: every environment of this system, this environment, or this workload only. Optionally add **Labels** such as `frontend` or `backend`, then click **Add source**.
    To change a source later, click its pencil icon under **Sources**: the same dialog opens with the source filled in. A change applies to runs collected afterwards; runs already analysed keep what they collected.
6. Under **Panels**, click **Add starter panels**, enter the **Field that holds the log level** (often `log_level`, `level` or `severity`), and click **Add panels**.
    Perfana adds three panels: **Log events by level**, **Errors by host** and **Exceptions by type**.
7. Optional: click **Add panel** to write your own. A panel has:
    - **Filter (SPL)** — start from `$entities`, which stands for the sources mapped above (`$entities[backend]` keeps only sources labelled `backend`). Perfana adds the run's time window and the `timechart` itself, so leave out time modifiers (`earliest`, `latest`, `starttime`, `endtime`) and `| timechart`. Saving a filter whose search terms set a time range is refused.
    - **Value** — `count`, or `avg(field)`, `p95(field)`, `max(field)`, `dc(field)`.
    - **One series per** — a field to split on, such as `log_level` or `host`.
    - **Max series** — series beyond this number are added up into `OTHER`, so totals stay correct.

    The panel preview shows the search Perfana sends, the series it returns with their totals, and the fields your logs have. An empty preview while the source tree shows events usually means the log-level field has a different name; click a field in the preview to use it.

8. Optional: click **Import dashboard JSON** to turn an existing Splunk dashboard into panels.
    In Splunk, open the dashboard, click **Edit**, then **Source**, and copy the JSON, or save it as a file. Only Dashboard Studio dashboards can be imported, not Classic (Simple XML) ones. Paste the JSON or click **Upload .json**, then click **Review panels**.
    Each search becomes one panel:
    - its `index=` terms are replaced by `$entities`, so make sure those indexes are mapped under **Sources**. The dialog warns about an index that is not;
    - `eval`, `where`, `rex` and the other commands Perfana allows are kept;
    - a closing `timechart`, `stats`, `top` or `chart … over _time` becomes the panel's **Value** and **One series per**. `stats count` becomes a count per time bucket, and `span=` is dropped because Perfana picks the bucket size.

    A search that does more than that, for example `stats … by <id>` followed by more calculations, a subsearch, a macro or a saved report, is not imported; **Show searches not imported** lists each one with the reason. Dashboard tokens such as `$host$` are dropped, and a search used by several visualizations is imported once. The panels are grouped under a Perfana dashboard named after the Splunk dashboard; you can change that name before importing, but not afterwards. A panel whose title already exists starts unticked.

### Log fields

The card's error rate, the per-application table and the sampled error lines read two fields from your events: the one that holds the **log level** and the one that names the **application**. Each system can set its own under **Log fields** on its Splunk tab; an empty field uses the connection's default (`log_level` and `service` unless changed under Integrations). The fields apply to every environment and workload of the system, because a run's sources are searched together and one search can only name one field.

An event without the level field gets its level from its text: a `level=`, `lvl=` or `severity=` pair, or else an upper-case level word such as `ERROR`, `WARN` or `INFO` standing on its own, as in `2026-12-09 14:51:50.579 ERROR ...`. That covers the error rate, the **Applications** table, the log patterns and every panel that reads the level: an **error rate** panel and any panel that splits by the level field, such as **Log events by level**. So logs whose level is only a word in the line get per-level series and an error rate without a Splunk field extraction. A panel that *filters* on the level in its own search, such as **Errors by host** with `$entities log_level=ERROR`, still matches only events that carry the field; use an error rate panel for those logs instead. A level panel created before a field change keeps splitting by the old field, so edit its **One series per** to match.

Changed fields apply to runs collected afterwards. Re-evaluate an earlier run with **force refetch** to read it again with the new fields, as long as Splunk still holds its events. The re-fetch also re-takes the card's **Applications** table, sampled lines and patterns, and removes the series it no longer produces (for example `checkout / (none)` once that application's lines are counted as `checkout / ERROR` and `checkout / INFO`), so the panels do not show the old and the new names side by side. Where Splunk no longer holds part of the window, the stored series for that part are kept.

## Result

New test runs of that workload collect the Splunk panels while the test runs and again at analysis. A **Splunk Logs** card appears in the run's Root Cause Analysis tab. It shows:

- the **error rate** for the run against a **Baseline**. The picker offers the run's control group (the earlier runs anomaly detection compares it with; the default when it has one) or any run of the same workload. Without a control group and with nothing picked, the card compares with the five previous runs and says so;
- an **Applications** table: per application its events, errors, error rate against the same application in the baseline runs, and new patterns. Each application also has a tab. A row or a tab narrows the rest of the card to that application. Applications are read from the events' application field, `service` by default;
- the **top log patterns** of the run, with the ones not seen in the baseline runs marked **NEW**. Splunk has no pattern API, so Perfana groups up to 2,000 sampled error and warning events by shape, and the counts are over that sample. A pattern has no Splunk Web link;
- the **latest error and warning lines**;
- each **panel** that returned data for the run, with its series totals, an **Open in Splunk** link for the run's time window, and a **⋮** menu on each panel with data that opens all of its series in Graphs, Compare or Trends. Panels without data for the run are hidden; turn on **Show panels without data** above the panels to list them too.

The patterns and lines are stored with the run when it is analysed, so the card keeps them after Splunk's retention has dropped the events. The series are available in Graphs, Trends and Compare, and can be used in SLOs (for example `ERROR count < 10`). Anomaly detection compares them with the baseline, but it fails a run on a panel only once that panel is classified on the Anomaly Detection card or by an anomaly detection template. Until then it reports the panel's changes and never fails the run on them.

A profile can add an SLO on a Splunk panel to every workload through **Splunk — all panels**.

Runs that finished before you set this up are not collected automatically. Re-evaluate such a run with **force refetch** to collect its Splunk data, as long as Splunk still holds the logs for that window.

## Troubleshooting

- *Test connection fails* — Check that the URL uses the management port (usually 8089), not Splunk Web on 8000, and that the token or username and password are valid. On Splunk Cloud, check the support case for port 8089 and the `search-api` IP allow list.
- *The source tree is empty* — The account's role cannot search any index that received events in the last 24 hours. Ask your Splunk admin to grant the role access to the indexes you need.
- *Searches fail with "maximum number of concurrent searches"* — Lower **Concurrent searches** on the connection, or ask your Splunk admin to raise the role's search quota.
- *A panel shows no data for a run* — Check that a source is mapped at a level that covers the run's environment and workload, and that the panel is enabled.
- *A panel's search returns rows in Splunk, but the run collected nothing* — Fixed in Perfana 0.2.97.85. Runs collected before that could drop every row when the Splunk user's time format was not one Perfana could read. Re-evaluate the run with **force refetch** while Splunk still holds the logs for that window. If the panel preview or the worker log says Perfana cannot read `_time`, your Splunk is ignoring the requested time format; send that message to your Perfana administrator.
- *The last minutes of a run are missing* — Splunk can take minutes to index events under load. Perfana re-reads recent minutes on each collection and again at analysis, so these usually fill in once the run is analysed.
- *The card says no event of the run carries the level field* — None of the run's events carry the system's level field or name a level in their text, so Perfana cannot tell errors apart and shows no error rate rather than a misleading 0%. Open a panel preview to see the fields your events carry, set **Field that holds the log level** under [Log fields](#log-fields) to the right one (add a field extraction in Splunk first if the level is only a word in the raw line), make **Log events by level** split by it and **Errors by host** filter on it (for example `$entities log_level=ERROR`), then re-evaluate the run with **force refetch** while Splunk still holds its events.

## Related

- [Root Cause Analysis](../test-runs/root-cause-analysis.md)
- [Connect Dynatrace](connect-dynatrace.md)
- [Connect Grafana](connect-grafana.md)
