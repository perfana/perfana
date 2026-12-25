# Connect Elasticsearch

Connect Elasticsearch so Perfana can turn your logs into metrics per test run: lines by log level, error lines per service, log volume, or any number your log documents carry. These log metrics take part in anomaly detection, SLOs, graphs and reports like any other metric. For each run Perfana also keeps the top log patterns, which ones are new since the baseline, and the latest error lines.

Perfana reaches Elasticsearch **through Grafana**: an Elasticsearch connection is an Elasticsearch datasource on a Grafana instance you have already connected. No Elasticsearch address, API key or index name is needed: Grafana's datasource decides which indices are read, and Grafana's own data source permissions apply.

Setting Elasticsearch up has two parts: connect it once for the organization, then choose which documents and panels each system uses.

**Before you start**

- Select your active organization in the sidebar (**Configuration** group).
- Connect the Grafana instance that has your Elasticsearch datasource — see [Connect Grafana](connect-grafana.md). Its service account needs the **Viewer** role and permission to query the Elasticsearch datasource.
- The fields Perfana groups on (the level and application fields, and any field you split a panel by) must be **keyword** fields. A `text` field cannot be grouped; with dynamic mapping, use its `.keyword` sub-field, for example `level.keyword`.

## Connect Elasticsearch to your organization

1. In the sidebar, open **Integrations**.
2. Click **Add Integration**, choose **Elasticsearch**, then click **Connect**.
    The **Add Elasticsearch connection** dialog opens.
3. Choose the **Grafana instance**.
    Perfana lists the Elasticsearch datasources on that Grafana. If Grafana does not list them, type the datasource **uid**: in Grafana open **Connections** → **Data sources** → your Elasticsearch datasource; the uid is the last part of the address.
4. Choose the **Elasticsearch datasource** and enter a **Label**, for example `Elasticsearch production`.
5. Check the four fields:
    - **Level field** — the keyword field holding a document's log level, `level` by default (ECS logs use `log.level`).
    - **Application field** — the keyword field that names an application, `service` by default (ECS: `service.name`). The run page's Applications table is built from it.
    - **Message field** — the field holding the log line, `message` by default.
    - **Time field** — the date field of the documents, `@timestamp` by default. Perfana fills in the datasource's own time field when Grafana shares it.
6. Optional: change **Concurrent queries**, the number of queries Perfana runs at once.
7. Click **Test connection**.
    Perfana lists the fields of the newest documents of the last hour, or says why it could not reach Elasticsearch. It also looks for the level over the last hour; if the level field you entered carries none but another field does, the result names that field. Click **Use it** to fill it in.
8. Click **Add**.
    An Elasticsearch card appears on the Integrations page with **Settings** and **Delete** actions.

## Choose documents and panels for a system

1. Open the system's configuration (**Systems Under Test** → **Configuration**) and select the **Elasticsearch** tab.
    The tab appears once an Elasticsearch connection exists.
2. Select an **environment** and a **workload**. If the organization has more than one Elasticsearch connection, pick one under **Elasticsearch connection**.
3. Under **Documents**, click **Add documents** and build a filter from field matchers, for example `service = checkout` and `kubernetes.namespace =~ perf-.*`.
    Field names and values come from Elasticsearch. Each value you pick narrows the values offered for the next field. A regex (`=~`) must match the whole value, as Elasticsearch regexes do. At least one matcher must select something; `service =~ ".*"` alone is refused, because it would read every document the datasource can see.
4. Choose what the documents **Apply to**: every environment of this system, this environment, or this workload only. Optionally add **Tags** such as `frontend` or `backend`, then click **Add documents**.
5. Under **Panels**, click **Add starter panels**, choose the **Field that names a service** (usually the connection's Application field), and click **Add panels**.
    Perfana adds **Log lines by level**, **Error lines by service**, **Log volume by service** and **Error rate by service** (each application's error lines as a percentage of its lines). Keep **Log lines by level**: the run page's error rate is computed from it.
6. Optional: click **Add panel** to write your own. A panel has:
    - **Query** — start with `$entities`, which stands for the documents mapped above (`$entities[backend]` keeps only mappings tagged `backend`), optionally followed by a Lucene query that narrows them: `$entities level:ERROR AND NOT logger:health*`. `$testRunId` is replaced by the run's id, already quoted, so write it bare (`run_id:$testRunId`), not inside quotes, a range or a `/regex/`. Perfana adds the time range and the aggregation. So that a query cannot step outside the mapped documents, a few Lucene forms are refused: quotes inside a range (`[a TO b]`), a backslash inside a `/regex/` other than `\/` (write `[.]` for a literal dot), and a `/` with no closing `/` after it. Lucene reads every bare `/` as the start of a regex, so write a slash in a plain term as `url:a\/b`.
    - **Value** — `count` (documents), `error_rate` (each application's error lines as a percentage of its lines; needs the connection's level field), or `sum(field)`, `avg(field)`, `max(field)`, `min(field)`, `p95(field)` of a numeric field, for example `avg(duration_ms)`.
    - **One series per** — a keyword field to split on, such as the level field or the application field.
    - **Max series** — count series beyond this number are added up into `OTHER`, so totals stay correct. On a panel split by the level field they are added up per level instead (`OTHER / ERROR`), so the error lines of the applications past the cap still count towards the error rate.

    Every panel keeps its series per application, named by the connection's **Application field**: `checkout / ERROR` on a panel split by level, `checkout` on a panel that is not split. A panel split by the Application field itself keeps the plain application name. Documents without the field are named after the mapping they came from; documents without the split field get `(none)`.

    **Preview last hour** shows the Lucene query Perfana sends, the series it returns with their totals, and the fields the documents carry.

## Result

New test runs of that workload collect the Elasticsearch panels while the test runs and again at analysis. An **Elasticsearch Logs** card appears in the run's Root Cause Analysis tab. Everything on it covers the whole test run, ramp-up and ramp-down included, and so do its links to Grafana Explore. The card shows:

- a **Baseline** picker, with the same choices as the Compare card: the run's **control group** (the default when it has one) or any run of the same workload. Without a control group and with nothing picked, it compares with the five previous runs and says so;
- the **error rate** (error lines as a share of all lines) against that baseline;
- a tab per application, and on the **All applications** tab the **Applications** table: per application its lines, error lines, error rate against the same application in the baseline runs, and new patterns. A row, or its tab, narrows the rest of the card to that application;
- the **top log patterns** of the run, with the ones not seen in the baseline runs marked **NEW**, and a link to the matching lines in Grafana Explore. Elasticsearch has no pattern detection of its own, so Perfana groups up to 2,000 sampled error and warning lines by shape; counts are over that sample;
- the **latest error and warning lines**, each expandable to show its fields;
- each **panel** with its series totals, an **Open in Grafana Explore** link and a **⋮** menu that opens its series in Graphs, Compare or Trends.

The patterns and lines are stored with the run when it is analysed, so the card keeps them after the index has been deleted by your retention policy. The series are available in Graphs, Trends and Compare, can be used in SLOs, and are compared against the baseline by anomaly detection. Out of the box, anomaly detection treats more error lines on **Error lines by service**, and a higher error rate on **Error rate by service**, than in the baseline as a regression (lower is better), per application. The other panels are unclassified until you classify them on the Anomaly Detection card or with an anomaly detection template. A profile can add an SLO on an Elasticsearch panel to every workload through **Elasticsearch — all panels**. A report can include an **Elasticsearch Logs** section.

Runs that finished before you set this up are not collected automatically. Re-evaluate such a run with **force refetch** to collect its Elasticsearch data and patterns, as long as the index still holds the documents for that window.

## Troubleshooting

- *Test connection fails with 403* — The Grafana service account may not query this datasource. Grant it query permission on the Elasticsearch datasource in Grafana.
- *Grafana does not list its datasources* — Type the datasource uid instead; listing needs a permission some Grafana setups withhold.
- *"Fielddata is disabled on text fields" / a panel or the preview fails on a split* — The level, application or split field is a `text` field. Use its `.keyword` sub-field, or map it as `keyword` in your index template.
- *A panel shows no data for a run* — Check that documents are mapped at a level that covers the run's environment and workload, that the panel is enabled, and that the datasource's index pattern covers the indices the documents are in.
- *No error rate on the card, or "No document of this run carries the level field"* — Every document came back under `(none)`: the level field is not on the documents. Run **Test connection** in the connection's **Settings**, use the field it suggests, then re-analyse the run while the index still holds the window.
- *The card shows no patterns* — Patterns are taken from error and warning lines when the run is analysed. A run without such lines has none.

## Related

- [Root Cause Analysis](../test-runs/root-cause-analysis.md)
- [Connect Grafana](connect-grafana.md)
- [Connect Loki](connect-loki.md)
