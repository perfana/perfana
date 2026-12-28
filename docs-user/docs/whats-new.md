# What's new

The changes in each Perfana release that you will notice or need to act on, newest first.

## December 2026

### New

- **Mark as reviewed on Home.** Take a failed test run or an unread comment off the **What's new** tab without opening it, one at a time with the check mark or the whole list at once. It only changes your own list. Marking a comment also marks the older comments on the same card of that run as read (v0.2.97.204).
- **Saved presets are small graphs.** The Graphs, Trends and Compare cards open on your saved presets, each drawn small for the run you are viewing. Click one to open it, and open several to see them side by side. On Compare, a preset shows how much each series changed. You can also save changes to your own presets, and draw a trend as bars. See [Graphs](test-runs/graphs.md#open-a-saved-graph), [Trends](test-runs/trends.md#open-a-saved-trend) and [Compare test runs](test-runs/compare-runs.md#open-a-saved-comparison) (v0.2.97.202).
- **Create a Jira issue from a test run.** Connect Jira Cloud or Data Center under **Integrations**. Then choose **Create Jira issue** in a test run's actions menu or on an investigation's conclusion. The issue holds the failed SLOs, regressions, errors, comments and links back to Perfana, and you can edit it first. The run shows its issues with their Jira status. See [Connect Jira](integrations/connect-jira.md) (v0.2.97.198).
- **Home shows what needs your attention.** The **What's new** tab lists the failed test runs of the last 30 days you have not opened, and the comments you have not read, with those that mention you first. It is there only when something is new. A red badge on **Home** in the sidebar counts them. See [Find your way around](getting-started/navigating.md) (v0.2.97.197).
- **A Reporting tab on Home.** The totals moved there from the top of Home. Below them, see per system whether the version tested last is good, how it compares with the version before it, and which share of the test runs passed in each of the last 12 weeks. See [The Reporting tab](getting-started/reporting.md) (v0.2.97.197).
- **Mention someone in a comment.** Type `@` and pick a name. The comment is at the top of that person's unread comments on Home. See [Mention someone](test-runs/comments.md#mention-someone) (v0.2.97.197).
- **Teach Ask Perfana your way of working.** An organization admin can edit the built-in performance engineer skill, and add skills for things your team does its own way. They are on the organization's **Settings** tab, under **AI agent**. See [Ask Perfana](test-runs/ask-perfana.md#teach-it-your-way-of-working) (v0.2.97.195).
- **A Systems Under Test page with a card per system.** It is in the sidebar between **Home** and **Test Runs**. A card shows the last 8 runs of each workload, which share of them passed, how many failed runs you have not opened and how many comments you have not read. You can search, and pin systems to the top. Home no longer lists the systems. See [Manage a system under test](configuration/create-system-under-test.md#what-a-card-shows) (v0.2.97.194).
- **Report regressions without failing the run.** Turn off **Fail the test run on a regression** on the **Anomaly detection** tab of a system's configuration. Regressions are still shown, but only SLOs decide whether the run passes. perfana-cli v0.11.0 does not know the setting and still fails the build on a regression. See [Configure anomaly detection](configuration/adapt-settings.md#report-regressions-without-failing-the-run) (v0.2.97.192).
- **Elastic APM traces.** The trace summary, Traces Diff and the Distributed Tracing report section now work with Elastic APM as they do with Tempo. Set the connection's **Backend API URL** to the Elasticsearch that holds the APM data. Selecting a trace point opens the trace in Kibana. See [Connect distributed tracing](integrations/connect-tracing.md).
- **Choose the alert labels that name the system and environment.** Alerts no longer have to carry `system_under_test` and `test_environment`. On the **Alerts** tab of a system's configuration, enter the other labels that may hold these values, such as `job` and `namespace`. See [Create a system under test](configuration/create-system-under-test.md#set-the-alert-labels).
- **Omitting alert tags and aborting runs on alerts are set per system under test.** They are two separate sections, **Omit tags from alerts** and **Abort test runs on alerts**, on the **Alerts** tab of a system's configuration. The Alert Filters page under Settings is gone. Existing filters keep working. A rule for all systems is listed on every system of its organization. See [Omit alert tags and abort runs on alerts](configuration/alert-filters.md).
- **An alert filter keeps its workload.** The workload you chose was not saved, so the filter applied to all workloads. Filters made before this release show **All** under Workload: delete and add them again to limit them to one.
- **A run aborted by an alert is completed and analysed.** Before, it stayed under Running and got no results (v0.2.97.190).
- **Deleting a system deletes its alert filters.** Before, they stayed and applied to all systems.
- **Alerts of monitored systems show on the run.** An alert for a system listed under `additionalSutMonitoring` in `perfana.yaml` now appears on the run's Events card. It never aborts the run. See [Create a profile](configuration/create-profile.md).
- **A graph on the Events card.** The expanded card shows the run's throughput, response time and errors with every event and alert on it. Point at an event in the list to highlight its line. See [Results cards](test-runs/results-cards.md#events) (v0.2.97.200).
- **Read an event's full description.** Click a row on the Events card to show the whole description below it. The list itself still cuts it to one line. See [Results cards](test-runs/results-cards.md#events).
- **Events on the request graph of Performance Analysis.** **View Time-Series Graph** on a request now shows the run's events and alerts, as it does on a transaction, and the labels are no longer cut off (v0.2.97.193).
- **Events on the tracing graphs.** The graphs on the Distributed Tracing card show the run's events and alerts as vertical lines. In Traces Diff, a baseline run's graph shows that run's own events.
- **Min and Max Duration apply to the trace summary and Traces Diff.** Until now they only reached the link to the trace viewer. With a limit set, the figures cover only the traces in that range. See [Distributed tracing card](test-runs/tracing-card.md#summary).
- **Choose how many traces the tracing analysis reads.** Each tracing service has a **Traces to analyse** setting, from 5 to 100, in the system's Distributed Tracing settings. The summary and Traces Diff read that many traces in full. Blank keeps the default of 20. A larger number gives steadier span and error figures, but takes longer. See [Connect distributed tracing](integrations/connect-tracing.md#add-a-tracing-service-to-a-system).
- **Chart types in reports, and on the Compare card** (v0.2.97.167). A graph or compare preset in a report's **Custom Graphs** section is drawn with the chart type saved with it: line, step, area, bars, points or run mean. A run mean in a report is one bar per series, its mean over the whole test, and is not grouped by transaction as on the Graphs card. The Compare card's chart type is saved with its preset. Bars in a report show a tooltip on hover and highlight their legend row. See [Generate and share a report](test-runs/generate-report.md) and [Compare runs](test-runs/compare-runs.md#chart-type).
- **Report versions.** Generating a report from its editor now creates a new version of that report instead of a separate report. The Reports card groups the versions under one row, the viewer has **Edit report** and **Report versions** buttons and a per-section edit icon, and **Changes from v&lt;n&gt;** shows what changed. The builder's **Back to viewer** button returns you to the report you were editing. See [Edit a report and its versions](test-runs/generate-report.md#edit-a-report-and-its-versions) (v0.2.97.162).
- **Reports on a run past retention.** A report can be generated, previewed and retried on a run whose raw data retention removed. Each section is built from what is left: transaction tables and Apdex from the stored transaction statistics, with approximate percentiles, and charts from the aggregates while they last. Error Analysis is replaced by a note, and a section that lost something says so. See [Reports on a run past retention](administration/data-retention.md#reports-on-a-run-past-retention) (v0.2.97.151).
- **Reports in Dutch.** Generate a report in English or Dutch (Nederlands) from the **Report language** field of the generate dialog, and set an organization's default on its **Settings** tab. See [Generate and share a report](test-runs/generate-report.md) (v0.2.97.144).
- **Revert a metric's ADAPT settings.** The settings form on an Anomaly Detection row has **Revert to template / defaults**, which removes the settings saved for that series or panel, so the panel's settings, the defaults or a matching ADAPT template apply again. See [Tune ADAPT per metric](configuration/tune-adapt.md) (v0.2.97.138). Since v0.2.97.139 a mapped Dynatrace host's own settings are refused, because only remapping the host would recreate them.
- **Direction and minimum samples on the ADAPT settings form.** **Direction** offers Lower is better, Higher is better and No direction (informational, never fails a run), and **Minimum samples** sets how many data points a series needs before ADAPT compares it (v0.2.97.138).
- **Open a card's series in another card.** The Graphs, Compare and Trends cards on the Reporting tab have an **Open in…** button that hands every series on the chart to one of the other two cards and opens it there. Build a set of metrics once in Graphs, then see it against a baseline or as a trend across runs (v0.2.97.133).
- **Raw-data retention.** Set `SAMPLES_RETENTION_DAYS` (load-test samples) and `METRICS_RETENTION_DAYS` (dashboard metrics) on the worker to delete raw data older than that many days, every day at 05:00 UTC. Retention is off unless you set a value of at least 14. Statistics, SLO results, ADAPT results and generated reports are kept. See [Set up data retention](administration/data-retention.md) (v0.2.97.129).
- **A run past retention says so.** The test-run page shows a banner naming what was removed and when. **Re-fetch** is disabled, the analysis-window and start/end-time edits are hidden, and the API refuses those actions with a 409. Re-evaluate still works from the stored statistics (v0.2.97.130).
- **`AGGREGATE_RETENTION_DAYS` on the worker.** The pre-aggregated data behind the run graphs now follows this setting instead of a fixed 90 days. The default stays 90, `0` keeps the data forever, and the value is never lower than `SAMPLES_RETENTION_DAYS` (v0.2.97.131).
- **Copy a notification channel to another system under test.** A channel's row on the Notifications tab has a **Copy to another system** button. The copy keeps the webhook URL and settings. See [Notifications](configuration/notifications.md) (v0.2.97.125).
- **Splunk log metrics match Loki and Elasticsearch.** The Splunk card has a baseline picker, an **Applications** table with a tab per application, top log patterns with new ones marked **NEW**, and the latest error lines. Patterns are sampled, because Splunk has no pattern API. A profile can add an SLO on Splunk panels through **Splunk — all panels**. See [Connect Splunk](integrations/connect-splunk.md#result).

### Changed

- **Action needed: allow a Confluence on an internal address.** Perfana now refuses a Confluence connection whose host has a private address, as it does for Jira. Existing connections stop working after the upgrade until your Perfana administrator adds the host to `INTEGRATION_ALLOWED_HOSTS` on the API and restarts it. See [Connect Confluence](integrations/connect-confluence.md) (v0.2.97.203).
- **A Compare preset opens with the baseline it was saved with.** A preset that is not locked used to keep the run you had already picked. You can still choose another one after opening it (v0.2.97.202).
- **ADAPT is now called Anomaly detection.** The app, reports and this guide use one name. The settings tab of a system is **Anomaly detection**, and ADAPT templates are **Anomaly detection templates**. API fields, environment variables and web addresses keep their names. Reports generated earlier keep the old name (v0.2.97.192).
- **A gray dash for runs that nothing judged.** A run without SLOs shows a gray dash instead of a pass, a fail or a warning when anomaly detection is in Baseline mode or has nothing to compare with. In Regression mode anomaly detection still passes or fails it. If a pipeline reads `consolidated_result.overall`, it is `null` or missing for such a run. See [Configure anomaly detection](configuration/adapt-settings.md#a-new-workload-starts-in-baseline-mode) (v0.2.97.192).
- **Duration percentiles cover every trace found.** The summary's p50, p95 and max come from all the traces the search found, not only the traces analysed for spans and errors. The summary says so when the two counts differ. See [The Distributed Tracing card](test-runs/tracing-card.md).
- **Sampler is now Request.** The request filter on the Distributed Tracing and Dynatrace cards, and the error drill-down, use **Request** where they said **Sampler**. Stored data is unchanged.
- **Root-cause shares add up to 100%.** In a Traces Diff's **Root Cause Analysis**, **Share of slowdown** is each slowed span's part of the growth in its own time, so the shares of all slowed spans add up to 100%. They used to overlap, because a parent's duration includes its children's, and could total more than 100%. Whether a span is a likely cause is unchanged (v0.2.97.176). See [The Distributed Tracing card](test-runs/tracing-card.md#traces-diff).
- **Text blocks edit in one view.** The report builder's text block editor shows the markdown source by default. **Preview** replaces the source with the rendered text instead of showing it below, and the editor is taller. Font size and alignment sit in the editor's header. See [Generate and share a report](test-runs/generate-report.md).
- **The report viewer always fills the window.** It no longer opens as a smaller dialog, and the Fullscreen button is gone with it. Close it with the X in its title bar.
- **Test run cards refresh on their own.** When a run's analysis or completion changes, the cards on its page (Performance Analysis, Graphs, Trends, Compare, SLOs, anomaly detection, reports, events, deep links and the log and tracing cards) update without a reload, and keep their content on screen while they do. Data from a collection source such as Dynatrace, Loki, Splunk or Elasticsearch appears once the analysis next updates the run, not as it arrives.
- **Only an organization admin can delete a system under test.** Deleting a system removes all its test runs, so organization members and viewers now see **Delete System** greyed out and the API answers them with a 403. Members can still delete single test runs. See [Manage a system under test](configuration/create-system-under-test.md) (v0.2.97.137).
- **Comment and investigation notifications quote what was said.** A "new comments" post quotes the latest comment with its tag and context. An "investigation published" post quotes the conclusion and the first three steps (v0.2.97.132).
- **Notification links use the API's `FRONTEND_URL`.** The API no longer reads `PERFANA_URL` or `NEXT_PUBLIC_APP_URL` for links in Slack, Teams and Mattermost messages. If your links pointed at the wrong host, set `FRONTEND_URL` on the API to the web app's address (v0.2.97.126).
- **Upgrading: run the database migrations before starting the services.** This month's releases add test-run columns that every test-run read uses. An API, worker or grafana-sync started before the migrations fails every test-run read until they have run (v0.2.97.129, v0.2.97.131). The Splunk changes above need their migration in the same batch.

### Fixed

- **An alert event's link opens the series that fired.** The eye icon on a Grafana alert event used to open the alert's dashboard with its variables empty or on their defaults. It now passes the alert's labels, such as `system_under_test`, `test_environment` and `service`, as dashboard variables, and opens on the test run's time range (to now while the run is going) instead of the hour before the alert.
- **Alerts from Grafana and Alertmanager appear as events again.** Since v0.2.97.39 the alert webhook matched an alert to its running test but could not save the event, so the Events card showed nothing and the API logged `Failed to create alert event ... System under test not found`. Alert events are still recorded as created by `system:alerts`, so only an admin can edit or delete them.
- **Alert filters apply only within their own organization.** An omit or abort filter that named no system also applied to alerts of other organizations, so it could abort their test runs.
- **An API key's alerts reach only its own organization**, also when the key has an admin role. If one Alertmanager or Grafana serves several organizations, give each its own API key and receiver.
- **The Grafana dashboards tab of a system's configuration.** An environment's first dashboard can be added from the empty tab. A save that fails shows its reason in the dialog, which now stays open. A duplicate label is the common case. An empty dashboard picker says why it is empty. **View in Grafana** opens the dashboard. **Also delete from Grafana** is offered only when no other system or environment uses the dashboard. A variable with several values now says that only the first is used. Select all and **Copy all** no longer count rows the tab hides. See [Configure Grafana dashboards](configuration/grafana-dashboards.md).
- **The ADAPT settings form opens on what ADAPT used.** A metric with no settings of its own shows the defaults (median, 15%) instead of Mean. The percentage threshold is required; one left empty before this version was saved as 0%. Saving no longer drops a stored minimum sample count (v0.2.97.138).
- **Saving a metric's ADAPT settings for the first time marks its results outdated**, and so does a later edit of settings saved by hand, which older versions missed (v0.2.97.138).
- **The systems list shows each system's description** instead of "No description provided" on every row (v0.2.97.137).
- **A failed test-run deletion can be retried.** The run shows **Deletion failed** in the test runs list; select it and delete it again. The run page's delete message now says the run is queued for deletion (v0.2.97.137).
- **Notification links open the right run.** Links in finished-run, comment and investigation messages now name the run by its test run id together with its system, environment and workload, so they open the right run when the same id exists in another workload (v0.2.97.126).

## November 2026

### New

- **Comment on a test run.** Every card on the test-run page has a comment panel with threaded replies. Badges show unread comments, and you can comment on single rows such as SLO results, anomaly rows, transactions, hosts, Top 10 entries and error groups. A link to a comment opens the run with that comment highlighted. See [Comments](test-runs/comments.md) (v0.2.97.87, v0.2.97.113).
- **Tag comments and build investigations.** Tag a thread as Symptom, Hypothesis, Evidence, Ruled out, Root cause or Action. **Add to investigation** collects comments into an ordered walk-through with a title, a note per step and a conclusion. A run's comments now open from an icon in the page header that shows the unread count (v0.2.97.92).
- **Comment notifications and a Comments report section.** A Slack, Teams or Mattermost channel can be set to **Notify when test run comments are added**. A new **Comments** report section lists a run's threads by card. Exported systems include their comments (v0.2.97.89).
- **AI agents can leave their analysis on a run.** An API key created with **Allow writing comments (for an AI agent)** lets an agent post and edit its own comments through the Perfana MCP server. The MCP server also publishes an "analyse a test run" skill, and a hung API call times out after 30 seconds (`PERFANA_TIMEOUT_MS`). See [API keys](administration/api-keys.md) (v0.2.97.92, v0.2.97.93, v0.2.97.101).
- **Publish reports to Confluence.** Connect Confluence Cloud or Data Center on the Integrations page, then use **Publish to Confluence** in a report's share menu. Publishing again updates the same page. A system's **Confluence** configuration tab sets the page path its reports go under. See [Connect Confluence](integrations/connect-confluence.md) (v0.2.97.95, v0.2.97.97).
- **Loki log metrics.** Loki logs become per-run metrics through the Loki datasource on a Grafana instance you already have, with no extra credentials. The **Loki Logs** card in Root Cause Analysis shows the error rate against a baseline, top log patterns with new ones marked **NEW**, the latest error lines, and a tab per application. See [Connect Loki](integrations/connect-loki.md) (v0.2.97.108, v0.2.97.109, v0.2.97.110, v0.2.97.111).
- **Splunk log metrics.** Splunk searches become per-run metrics that ADAPT, SLOs, Graphs, Trends, Compare and reports use like any other source. Add a connection on Integrations. Splunk panels have **Open in Graphs / Compare / Trends**, and profiles offer a **Splunk — all panels** SLO. See [Connect Splunk](integrations/connect-splunk.md) (v0.2.97.72, v0.2.97.83, v0.2.97.86).
- **Monitor extra systems in one test run.** List extra system-under-test and environment pairs under `test.additionalSutMonitoring` in `perfana.yaml`, for example a shared database. Each entry picks its profiles by `tags`. The older `profile` key is accepted but skipped with a warning (v0.2.97.102, v0.2.97.103).
- **Change a test run's start and end time.** **Change start / end time** under Timing Information corrects a completed run's window and re-collects and re-analyses it. CI can use `PUT /api/test-runs/:id/time-range`. Metric samples outside a run's start and end no longer count in its statistics (v0.2.97.96).
- **Compare two time ranges within one run.** The tracing card's **Traces Diff** tab and the Pyroscope **Diff View** have a **Two time ranges in this run** option. See [Connect tracing](integrations/connect-tracing.md) and [Connect Pyroscope](integrations/connect-pyroscope.md) (v0.2.97.100).
- **Series grouping for Kubernetes pods.** Pod names change on every deployment, so ADAPT could not compare them across runs. A grouping rule combines pods into group series (average, sum, maximum, pod count). Create one from the anomaly card's **Group series…** banner or a dashboard's settings. Profiles can carry grouping rules too. See [Group series](configuration/series-grouping.md) (v0.2.97.43, v0.2.97.44, v0.2.97.77).
- **ADAPT templates in the UI.** Settings → Profiles has **All runs in &lt;organization&gt;** and **All runs on this install** pages to manage ADAPT templates, and a profile has an **ADAPT templates** tab for runs that match its tags. Global admins can **Export YAML**. **Save as template** in an anomaly row's settings turns tuned values into a template (v0.2.97.55, v0.2.97.57, v0.2.97.67).
- **Compare a series that has no baseline with a value you set.** Set **When the baseline has no data → Compare against** in ADAPT settings, for example 0 for an error count that should stay at zero. Until now such a series was always incomparable (v0.2.97.66).
- **Compare against the control group.** The Compare card's baseline picker and the report Comparisons section offer **Control group** next to single runs. See [Compare runs](test-runs/compare-runs.md) (v0.2.97.51).
- **Connect to Grafana with a username and password.** The Username and Password fields in the Grafana integration dialog are now used when no API key is set. See [Connect Grafana](integrations/connect-grafana.md) (v0.2.97.68).
- **Report builder improvements.** Drag a section from Available Sections to the place you want it. When a report started from a template has changed sections, **Generate Report** offers to save the changes back to the template. See [Reporting templates](configuration/reporting-templates.md) (v0.2.97.46, v0.2.97.56).
- **Choose how often Performance Analysis refreshes during a test.** A **Refresh** dropdown offers Off, 10s, 30s, 1m and 5m, and an "Updated hh:mm:ss" caption shows when figures were fetched (v0.2.97.42).
- **Test-run page tabs keep their state.** Added series, filters and selections survive switching tabs. Clicking the tab you are on collapses its cards, and **Open in …** stays on the page instead of opening a browser tab (v0.2.97.41).

### Changed

- **Reports are private until shared.** A new report no longer gets a public link automatically. Use **Create share link** in the report's share menu. Reports generated earlier keep sharing on. See [Generate a report](test-runs/generate-report.md) (v0.2.97.50).
- **The Grafana service account no longer needs the Admin role.** Viewer is enough to collect metrics and pick up dashboards. Editor is needed for dashboard push, folder creation and annotations. See [Connect Grafana](integrations/connect-grafana.md) (v0.2.97.47).
- **Profile SLOs follow the profile.** Editing a profile SLO updates the SLOs it created, and deleting it switches them off. An SLO someone edited by hand on the system keeps its values (v0.2.97.65).
- **ADAPT template changes reach panels already configured.** Editing a template in `template_ds_compare_configs.yaml` now updates the panels it set up, unless someone saved them by hand. Templates removed from the file are removed, and unknown or out-of-range keys are reported (v0.2.97.54).
- **"All" uses the variable's custom All value.** When a dashboard variable set to All has a custom *All value*, Perfana sends it to every datasource instead of `.*`. New runs may send different queries than before (v0.2.97.81).
- **Upgrading: run the database migrations before starting the new API.** Several releases this month (comments, Confluence, Loki, series grouping, extra monitored systems) add tables or columns that the API reads. An API started first fails those reads until the migrations have run (v0.2.97.77, v0.2.97.92, v0.2.97.95, v0.2.97.102, v0.2.97.108).

### Fixed

- **Performance Analysis P95 and P99 are real percentiles.** They showed an average of transaction percentiles, which read far too low. The overall Apdex now also counts transactions that ran fewer than 50 times. The report's Apdex section had the same percentile problem (v0.2.97.50).
- **SLOs on a series-grouped panel are judged per pod again.** Re-evaluate a run to replace its stored verdicts. An SLO match pattern written for group names must be updated to match pod names (v0.2.97.78).
- **Live collection no longer stops on panels without a legend format.** Long series names are shortened and the worker log names the panel to fix. Give such panels a `legendFormat` in Grafana. See [Connect Grafana](integrations/connect-grafana.md) (v0.2.97.70).
- **Zabbix panels collect data when a variable is set to All.** To fill in a finished run, re-evaluate it with force re-fetch (v0.2.97.81).
- **Top 10 throughput matches the throughput graph** when the analysis time range is on (v0.2.97.91).
- **A completion call without `tags` no longer clears the run's tags** (v0.2.97.63).
- **SLO units are kept and converted correctly.** SLOs on performance-test panels show their unit, and editing an SLO saves the threshold in the unit shown. Open and save older SLOs to give them their unit (v0.2.97.58, v0.2.97.60).
- **Chart hover and presets.** On busy charts the line under the pointer stays highlighted, report charts show every series on hover, and graph presets keep their title and accept long descriptions (v0.2.97.48, v0.2.97.117, v0.2.97.118).
- **Saving a notification channel without a usable `ENCRYPTION_KEY` says so** instead of failing with a generic error (v0.2.97.84).
- **A fresh install no longer stops partway through its first migration batch** (v0.2.97.44).
- **Statistics are written again on databases with a series grouping rule.** Releases v0.2.97.43 and v0.2.97.44 silently kept every run's previous statistics once a rule was enabled (v0.2.97.45).

## October 2026

### New

- **Errors over time.** Three panels: **Transaction Errors/sec**, **Request Errors/sec** and **Errors/sec by Response Code** (one line per code). Older runs need a force re-fetch re-evaluate to get them (v0.2.97.19).
- **Graphs: analysis time range only, and sharper zoom.** A toggle limits the chart to the analysis window so a ramp-up spike no longer sets the scale. Zooming in re-fetches the window at a finer resolution (v0.2.97.18, v0.2.97.21).
- **Interactive report charts.** Report charts match the app's style, show a crosshair with every series' value on hover, and carry a series table with min, mean and max as their legend. Comparisons groups collapse and can be filtered. Regenerate older reports to get the new layout (v0.2.97.2, v0.2.97.3, v0.2.97.40).
- **Three-column metric picker in report sections**, matching the Graphs and Compare cards. In Compare, checking a series adds it immediately, and saved presets are named after their contents (v0.2.97.0).

### Changed

- **The Graphs, Compare and Trends charts look the same,** with one palette and a series table under each chart. The Trends chart is labelled with dates instead of run ids (v0.2.97.0).
- **Perfana runs on Node 24.** The newer OpenSSL is stricter about outdated TLS, so check Grafana or Dynatrace connections that use an old TLS configuration after upgrading. Building Perfana yourself now needs Node 24 (v0.2.96.28).
- **Images run under OpenShift's default security policy** as a random user id, with no exception needed (v0.2.97.31).
- **Load-test sample data is compressed after 2 days instead of 7.** Set `RAW_COMPRESS_AFTER` above your longest test, and `RAW_COMPRESS_INITIAL_START` to schedule the first compression in a quiet window (v0.2.97.25).
- **Deleting a system under test runs in the background** with a status badge. It used to fail after five minutes with nothing deleted (v0.2.97.34).
- **Graph presets belong to their system.** The Graphs card no longer lists presets from other systems, and a **Test Run Specific** preset appears on that run only (v0.2.96.27).

### Fixed

- **Copy chart to clipboard works again** on every chart (v0.2.96.27).
- **"Open in Graphs" and "Open in Trends" work again**, and add their series straight away (v0.2.97.1, v0.2.97.4).
- **Dashboards with a datasource dropdown import and collect.** Re-evaluate finished runs with force re-fetch to fill them in (v0.2.97.8, v0.2.97.9).
- **Error Count, Avg Active Threads and Max Active Threads are measured again** on workloads with a ramp-down offset, and a one-point series is now visible on the Graphs card. Re-evaluate affected runs with force re-fetch (v0.2.97.17).
- **Y-axes scale to the data** on trend graphs, zoomed graphs and report charts with negative values (v0.2.97.22, v0.2.97.23).
- **A report's SLO table no longer shows a value that contradicts its verdict.** Regenerate older reports to update them (v0.2.97.24).
- **Organization isolation.** Live test-run and job-progress updates and report comparison sections no longer reach users of other organizations (v0.2.97.37, v0.2.97.38, v0.2.97.39).

## September 2026

### New

- **Trend SLO.** A new **Trend** evaluation type judges how much a series drifts within the run, in %/h. A series with no clear trend passes. See [Define SLOs](configuration/define-slos.md) (v0.2.96.4, v0.2.96.7, v0.2.96.8).
- **More SLO controls.** **Exclude matching series** inverts the Match Pattern. Every SLO has an **Enabled** switch, and **Duplicate** creates a disabled copy to edit. An Apdex SLO has a minimum sample count (default 50), so a transaction that barely ran is reported as **Too few** instead of failing (v0.2.95.34, v0.2.95.36, v0.2.96.2, v0.2.96.15).
- **Profile SLOs on performance-test scenarios.** The profile SLO dialog lists **Performance test metrics — every scenario** (v0.2.96.6).
- **Open a series from row menus.** Row menus in Performance Analysis, Top 10 lists, SLO and anomaly rows, and the Dynatrace Hosts tab open the series in the Graphs, Compare or Trends card (v0.2.96.5, v0.2.96.20).
- **Dynatrace host improvements.** Label hosts by role. Copy entities and queries to another workload, environment or system with **Copy to...**. A **Dynatrace Hosts** report section shows host averages. See [Connect Dynatrace](integrations/connect-dynatrace.md) (v0.2.95.7, v0.2.96.0, v0.2.96.22).
- **A "Performance test metrics all aggregated" dashboard** rolls up every scenario, and is available in the Trends, Compare and Graphs cards and in reports (v0.2.95.4).
- **Report improvements.** Custom Graphs sections can show the analysis time range only and mark it like the Graphs card, and can draw Trends presets. The test-run page shows which section a report is rendering (v0.2.95.6, v0.2.95.9, v0.2.95.31).
- **A Queued status.** A job waiting for another analysis or a worker slot shows a **Queued** chip with the reason (v0.2.95.17).
- **One ADAPT template can match many dashboards.** In `template_ds_compare_configs.yaml`, `dashboardUid` can be a pattern and a panel can be picked by `panelTitle` (v0.2.95.35, v0.2.95.37).

### Changed

- **Dynatrace hosts collect disk latency, IOPS and queue length** instead of disk utilization, with one series per disk. Hosts mapped earlier keep the old queries until you add or copy them again (v0.2.96.22).
- **ADAPT needs at least two data points per metric.** Below `ADAPT_MIN_SAMPLE_COUNT` (default 2) a metric is reported as incomparable instead of getting a verdict from a single sample (v0.2.95.28).
- **Dashboard metrics are compressed after 2 days instead of 7.** `DS_METRICS_COMPRESS_INITIAL_START` sets when the first compression runs (v0.2.95.18).
- **New settings for slow requests and live statistics.** `SLOW_REQUEST_MS` and `SLOW_QUERY_MS` set when the API logs a slow request or query. `PERF_TEST_STATS_MIN_GROWTH` limits how often live runs recompute their statistics, which made pages slow during long tests (v0.2.95.33, v0.2.96.10).

### Fixed

- **Error Rate SLOs judge the run's real error rate** instead of an average of per-minute rates (v0.2.96.1).
- **A transaction that failed every execution is no longer rated "Excellent"** in Performance Analysis (v0.2.96.7).
- **Switching a metric source off no longer fails the run with "Data collection coverage is 0%"** (v0.2.95.12).
- **The same SLO no longer appears twice on a run**, and the SLO dialogs say why a save was refused (v0.2.96.15).
- **Performance Analysis no longer scrolls sideways**, and SLO and anomaly tables are readable in both themes (v0.2.96.14, v0.2.96.15).
- **Dynatrace fixes.** The Hosts tab no longer comes up blank, copying entities to a second workload works, hosts that report late keep their data, and the collapsed card no longer calls Dynatrace (v0.2.95.1, v0.2.95.27, v0.2.96.23, v0.2.96.24).
- **SLOs and pickers no longer read another Grafana's panel list** when a dashboard exists on several Grafana instances (v0.2.96.25).

