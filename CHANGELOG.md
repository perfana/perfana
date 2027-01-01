# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/).

## [0.2.97.215] - 2026-12-31

### Changed
- **Ask Perfana reads less to answer the same question.** It starts with the verdict, the anomalies, the SLOs and the errors, and fetches rankings, transaction statistics, recent runs and logs only when it needs them. It stops when two independent sources agree on the cause. An organization that edited the built-in skill keeps its own text.
- **Shorter tool results in Ask Perfana and the MCP server.**
    - `get_check_results` returns the failed SLOs with their limit and their ten worst series, and one line for each passed SLO. The new option `includePassed` returns the passed ones in full. The answer is now an object with counts instead of a list of database rows.
    - `get_recent_runs` returns one short row per run: version, annotations, and whether its SLOs and anomaly detection passed.
    - `get_adapt_results` no longer repeats a listed regression under its dashboard.
    - `compare_runs` names the scenario of each transaction.
    - Results have no indentation, and fractions have at most six significant digits.

## [0.2.97.214] - 2026-12-31

### Added
- **Anomaly detection results name their baseline runs.** The `get_adapt_results` tool of Ask Perfana and the MCP server returns `baseline`: the earlier runs this run was compared with, which of them were aborted, failed their SLOs or had a regression of their own, and the newest one without such problems (`suggestedBaselineRunId`). `GET /metrics/control-group/:testRunId` returns the same runs in `runs`.
- **`get_metric_trends` can summarise.** With `summary`, it returns each series' average in the first, middle and last third of the run instead of all points.

### Changed
- **Ask Perfana compares with one sound baseline.** It could pick a run that had a problem of its own, because it took the baseline of the newest run of the workload instead of the baseline of the run in question. It now uses the suggested baseline run in every comparison, and says so when every baseline run has problems. It also checks regressions and improvements against that run before reporting them, because a problem run among the baseline runs can make a normal response time look like an improvement.
- **Ask Perfana always checks the configuration difference and the course of the run**, also when the run passed. An organization that edited the built-in skill keeps its own text, and has to add this itself.

## [0.2.97.213] - 2026-12-31

### Added
- **The flame graph comparison names the calling code.** On the **Pyroscope Profiling** card, each function under **Top Increases** and **Top Decreases** shows what called it. Point at the caller for the path to it. **Symbol Filter** matches callers too, and accepts dots for the slashes in Java names, so `com.example.` finds your own code.
- **Ask Perfana can compare two profiles.** The new tool `compare_flamegraphs`, on `GET /test-runs/:testRunId/flamegraph/compare`, returns the functions that changed between a run and a baseline run and what called them, instead of two full profiles. It is also in the MCP server.

### Changed
- **The flame graph comparison compares shares, not totals.** A longer run or range no longer makes every function look worse. Listed are functions with at least 1% of either profile whose share changed by one percentage point or more, and that also use at least 10% more or less per second. A single stray sample no longer gets a **NEW** or **REMOVED** badge, and a function is not listed as a decrease only because another one grew.
- **Readable numbers in the comparison.** Totals and functions show CPU time or memory per second, such as 83.6 ms/s, instead of raw nanoseconds.
- `POST /pyroscope/analyze-flamegraphs` ignores `significanceThreshold`, and its lists are now ordered by change of share.

## [0.2.97.212] - 2026-12-31

### Added
- **Ask Perfana sees which code called a hot function.** The flame graph tool (`get_flamegraph`) also returns the nearest callers of every function that takes at least 1% of the profile, so an answer can name the controller or client behind a hot method. Java reflection frames are left out, and the list is kept short to limit token use.

### Fixed
- **Ask Perfana can read CPU profiles again.** The flame graph tool (`get_flamegraph`) failed on every test run with "Perfana API returned invalid JSON". `GET /test-runs/:testRunId/flamegraph` sent plain text; it now returns JSON with the hottest functions, how many are returned, whether the list was cut, the total samples of the profile, and the callers. MCP servers that are already installed work once the API is upgraded. A script that reads this endpoint as text has to read `collapsedStacks` instead.

## [0.2.97.211] - 2026-12-31

### Fixed
- **The Request Error Rate no longer reads too high.** The **Error Analysis** card and the `get_error_analysis` tool of Ask Perfana and the MCP server divided the failed requests by the number of transactions. They now divide by the number of requests, as the report already did. On a run with several requests per transaction the old figure was several times too high.
- **Ask Perfana can say why a run was aborted.** The test run API and the `get_test_run` tool now return the stored abort message, such as the alert that fired.

### Changed
- **Ask Perfana reads a much shorter list of metrics.** The `get_available_metrics` tool returned every series name of a run, over 100,000 characters on a large one, and the model read it again on every later step. The answer is now at most 12,000 characters. The tool has two new options, `dashboard` and `search`, to get the exact names of one dashboard, panel or series.

## [0.2.97.210] - 2026-12-31

### Changed
- **Ask Perfana uses Claude's prompt cache.** With the provider **Anthropic**, the instructions, the tool definitions and the conversation so far are read from the cache on every further model call of an answer, at a fraction of the normal input price. Writing to the cache costs 25% more than normal input. The instructions and tools are also shared between questions in an organization that are asked within five minutes of each other. There is nothing to configure, and the answers are made with the same instructions and tools as before. Other providers are unchanged; a Claude subscription already cached.

## [0.2.97.209] - 2026-12-31

### Added
- **Comments appear in the report section they belong to.** A report section now prints the comments made on the matching card of the run page, as text at the end of the section, with replies, author and the row each comment is about. **Include comments** in the section's settings turns this off per section.

### Changed
- **Existing report templates include comments from now on.** The setting is on by default, also for templates saved earlier, so new reports show comments to everyone who can open them, including through a share link. Turn **Include comments** off in a section to leave them out.
- **The Comments section lists only what no other section shows**, such as comments on Configuration or Dashboards. It also keeps the comments on graph markers, with their charts. In a report without a Comments section, **Custom Graphs** prints a marker's comment with the chart's name and time only. The **Investigations** layout is unchanged.

## [0.2.97.208] - 2026-12-31

### Added
- **Open an earlier test run from the anomaly trend chart.** In an expanded row of the **Anomaly Detection** card, select an earlier run in the trend chart: its id after **Selected Test Run** is now a link that opens that run's details in a new tab.

## [0.2.97.207] - 2026-12-30

### Added
- **Trace what Ask Perfana spends its tokens on.** Set `AGENT_TRACING_ENABLED=true` on the API to send an OpenTelemetry trace of every answer to a tracing tool such as Langfuse: the model calls with their input, cached and output tokens, and the tools the agent called. It is off by default. The standard `OTEL_EXPORTER_OTLP_*` variables set where the traces go. Questions, answers and tool results stay out of the traces unless you also set `AGENT_TRACING_RECORD_CONTENT=true`. With a Claude subscription, a trace has one token total per answer instead of one per model call.

## [0.2.97.206] - 2026-12-30

### Added
- **Set which span attributes hold the test run id and the request name.** A tracing service, in a system's **Configuration** > **Distributed Tracing**, has two new optional fields: **Test run ID attribute** and **Request name attribute**. Set them per system, environment or workload when the spans hold the Perfana headers under another name, as for Kafka and IBM MQ load tests or the headers the OpenTelemetry agent captures. Blank keeps the current names. The Summary, Traces Diff, the report section, the API and the Jaeger and Kibana links use them. A Tempo dashboard receives them as the variables `perfanaTestRunIdAttribute` and `perfanaRequestNameAttribute`. Run migration 1869 before starting the API.

### Fixed
- **Traces Diff splits by sampler when the request name comes from a captured header.** The OpenTelemetry agent stores such a header as a list, which was dropped when a trace was read.
- **The tracing setup page no longer says that the OpenTelemetry agent's HTTP header setting alone is enough for Tempo.** The agent adds a prefix to the names, so the two new fields are needed as well.

## [0.2.97.205] - 2026-12-28

### Fixed
- **Trace dots open in Grafana when Tempo is read through Grafana.** Clicking a trace on the Distributed Tracing graphs needs the Tempo datasource UID. When that field is empty and the Backend API URL goes through Grafana's datasource proxy (`/api/datasources/proxy/uid/<uid>`), the UID is now read from that URL.
- **The Summary graph says why its dots are not clickable.** Without a UID, or with an Elastic APM Tracing URL that is not a Kibana APM page, the text under the graph names the setting to fill in.

## [0.2.97.204] - 2026-12-28

### Added
- **Mark as reviewed on Home.** Failed test runs and unread comments can be taken off the **What's new** tab without opening them: one at a time with the check mark, or the whole list at once. It changes only your own list and the badge on **Home**. A marked run counts as opened. Marking a comment also marks the older comments on the same card of that run as read; newer ones stay unread. With more than 50 items, the button marks the newest 50.
- **`PUT /test-runs/dashboard/attention/reviewed`** does the same through the API, with `testRunIds` and `commentIds`. API keys and the Perfana agent get a 403: only a person reviews. `GET /test-runs/dashboard/attention` now returns the `id` of each run.

## [0.2.97.203] - 2026-12-28

### Changed
- **Action needed: a Confluence on an internal address must be listed in `INTEGRATION_ALLOWED_HOSTS`.** Confluence connections now have the same address check as Jira: a host that is, or resolves to, a private address is refused unless it is listed. Existing connections to such a Confluence stop working after the upgrade, for the connection test and for publishing reports, until its host is listed. Set it on the API, for example `INTEGRATION_ALLOWED_HOSTS=jira.example.com,confluence.example.com`, and restart the API. Connections through the organization proxy are not affected, unless the Confluence URL itself is a private IP address.

### Security
- **A Confluence connection can no longer reach internal systems through a host name.** Only the text of the URL was checked, so a name that resolves to a private address got through.

## [0.2.97.202] - 2026-12-27

### Added
- **Saved presets are small graphs.** The Graphs, Trends and Compare cards open on their saved presets, each drawn small for the run on screen, in the graph type it was saved with. Click one to open it above the others. Several can be open side by side, and each can take the full width of the card. **New graph** (**New comparison** on Compare), and **edit** on an open preset, bring up the series picker.
- **A Compare preset shows what changed.** Each series gets a bar from a centre line: left is lower than the baseline, right is higher, with the percentage beside it and the largest changes first. The colours are those of the comparison table. Each open comparison keeps its own baseline, and a preset whose baseline run is gone asks for another one.
- **Save changes.** An edited preset of your own can be saved over, after a confirmation.
- **Trends can be drawn as bars.** Choose **line** or **bars** on a trend; the choice is saved with the preset.

### Changed
- **Opening a Compare preset always uses the baseline it was saved with.** A preset that is not locked used to keep a run you had already picked. You can still choose another run in the open comparison.
- **The panel data endpoint takes `metricName` and `maxPoints`**, so a small graph reads only the series and the detail it draws.

### Fixed
- **Bars on two axes no longer cover each other** on the Graphs card.

## [0.2.97.201] - 2026-12-27

### Added
- **Update a saved Trends preset through the API.** `PATCH /trends-presets/:id` changes a preset's name, series, aggregation, time range and scope. Only its owner or a global administrator can. The Trends card does not use it yet.

### Fixed
- **Trends presets stay within their organization.** Listing, reading and deleting a preset now check the caller's organizations, as Graphs presets do. A preset outside them answers 404.
- **An API key can no longer make a saved preset global.** Creating a Graphs, Compare or Trends preset with an API key already saved it for its own test run only, but an update could still widen it. Such an update now answers 403; a signed-in user can still do it.
- **The audit log records a Trends preset's time range.**

## [0.2.97.200] - 2026-12-26

### Added
- **A graph on the Events card.** The expanded card shows the run's throughput, average response time and errors per second, as in the **Add Event** dialog, with every event and alert as a vertical line. Pointing at a row in the list, or moving keyboard focus to it, makes its line thick, shows its title and fades the others. The time axis widens for an event just before or after the run. A run without samples shows no graph.

### Fixed
- **Errors per second on the run graphs.** The Errors/s line on the Events card, the **Add Event** dialog and the analysis time range dialog was always 0, because the API never counted failed samples. It now shows the run's real errors.

## [0.2.97.199] - 2026-12-25

### Fixed
- **The user guide coverage check passes again.** The **Jira** tab of a system's configuration was documented but not listed in `docs-user/coverage.yml`, so the check failed on every pull request touching the web app or the guide.

## [0.2.97.198] - 2026-12-25

### Added
- **Create a Jira issue from a test run.** Connect Jira Cloud or Data Center under **Integrations**, with one shared account per organization. **Create Jira issue** is in a run's actions menu and on the conclusion of a published investigation, once the organization has a Jira connection. The draft holds the run details, the last passing run, failed SLOs, regressions, errors, comments and links back to Perfana, in tables laid out like a report's, and can be edited before it is sent. The dialog asks for the fields the Jira project requires. The run shows its issues with their Jira status. Creating one needs permission to update the run, the Perfana agent and API keys cannot do it, and the issue names the Perfana user who created it.
- **Put a report in a Jira issue.** Choose **Create Jira issue** or **Add to existing Jira issue** in a report's share menu, or pick the report in the dialog. The issue, or the comment on it, holds the whole report with its charts, and the PDF is attached. Tables are shortened when the report is too long for Jira.
- **Add a test run to an existing Jira issue**, as evidence that it is solved or still there. Choose **Add to existing Jira issue** in a run's actions menu and search the issues of the project by key, title or address. Perfana places a comment with the run's result, its SLO results including the passed ones, regressions and errors, or a whole report, and the run shows the issue with its status. The status of the issue is left alone.
- **Formatting buttons and a preview for the Jira text.** The description or comment has the editor of the report sections, writing Jira's own markup. **Preview** shows how Jira is expected to display it, edits included.
- **A Jira project and a Confluence space per system under test.** Both start as the default of the connection; an organization administrator can set another on the **Jira** and **Confluence** tabs of the system's configuration. New issues start with the system's project and only its issues can be linked to; reports are published in the system's space. Migration 1868 has to run before the services start.
- **`INTEGRATION_ALLOWED_HOSTS`** on the API lists hosts a Jira connection may use although they resolve to a private address. Unset by default, so a Jira on an internal address is refused until it is listed.

### Fixed
- **The x-axis of a Graphs line chart starts at 0 instead of -0.** Nothing changes on screen. The unit tests that had started failing on `main` pass again.

### Database
- Migration 1866 creates `jira_configs` and `test_run_issues`. Run it before the API; until it lands only the Jira routes fail.

## [0.2.97.197] - 2026-12-25

### Added
- **Home shows what needs your attention.** The **What's new** tab lists the failed runs of the last 30 days you have not opened, with why they failed, and the comments you have not read, those that mention you first. A click opens the run, or the comment on its card. The list updates by itself. When there is nothing new the tab is not there, and Home opens on **Reporting**. `GET /test-runs/dashboard/attention` returns it.
- **A Reporting tab on Home.** The statistics cards and their time range moved there. The release scorecard shows, per system, the version tested last: its result in every workload, how much faster or slower it is than the version before it and at what load, the regressions, and the workloads that were not tested with it. Below it, a table shows per system and week which share of the test runs passed, over the last 12 weeks. `/?tab=reporting` opens it, and `GET /test-runs/dashboard/reporting` returns it.
- **A badge on Home in the sidebar** counts those runs and comments. It drops when you open a run or read a card's comments.
- **Mention someone in a comment** by typing `@` and picking a name. Only people who can see the run are offered and accepted. `GET /test-runs/:id/comments/mentionable` lists them, and creating or editing a comment takes `mentionedUserIds`. Run migration 1867 before the API.

### Changed
- **Home's list of recently failed runs is replaced.** The new list covers the last 30 days and no longer follows the time range, which now applies to the statistics on the Reporting tab only.

## [0.2.97.195] - 2026-12-25

### Added
- **Skills for Ask Perfana.** Under the organization's **Settings → AI agent → Skills**, an organization admin can edit the built-in performance engineer skill and add up to 20 skills of their own. An edited built-in skill replaces Perfana's version in every chat of the organization. **Load Perfana's version** puts it back, and the page says when Perfana's version has changed since yours was saved. The agent loads one of your own skills when its **When to use it** text fits the question, or when you name it. A skill gives the agent no extra access, and the agent cannot change skills. Changes are in the audit log.

### Database
- Migration 1865 creates `agent_skills`. Run it before the API, or every Ask Perfana chat fails until it lands.

## [0.2.97.194] - 2026-12-25

### Added
- **A Systems Under Test page with a card per system.** A card shows the last 8 runs of each workload and which share of them passed, and is green from 80%, orange from 50% and red below that. A dot marks a failed run you have not opened, and a speech bubble a run with unread comments. It also counts the failed runs of the last 30 days you have not opened and the comments you have not read; clicking a count highlights its runs. Search filters on name and description, and pinned systems come first. Each card links to the system's test runs and its configuration. `GET /test-runs/dashboard/systems-summary` returns the new data next to its existing fields.

### Changed
- **Systems Under Test moved in the sidebar**, from **Configuration** to between **Home** and **Test Runs**. The page replaces the table that was there, and **Edit Config** is now **Configuration**.
- **Home no longer lists the systems.** Systems pinned there stay pinned on the new page.

## [0.2.97.193] - 2026-12-24

### Fixed
- **Events and alerts show on the time-series graphs of Performance Analysis.** **View Time-Series Graph** on a request drew no events at all. On a transaction the lines were drawn, but their labels were cut off at the top of the graph. Both graphs now draw every event and alert of the run, labelled inside the plot.
- **Those graphs follow the Events card.** The card loaded its own copy of the events once, so an event added, or an alert received during a live run, was missing until the page was reloaded.

## [0.2.97.192] - 2026-12-23

### Added
- **Anomaly detection can report regressions without failing the run.** A workload's **Anomaly detection** tab has a switch **Fail the test run on a regression**, on by default. When it is off, SLOs alone decide the result, and a run without SLOs shows a gray dash. A regression that someone confirms still fails the run. The setting is copied onto new runs. perfana-cli up to v0.11.0 reads the conclusion itself, so it still fails the build on a regression.

### Changed
- **ADAPT is now called Anomaly detection** in the app, reports, API descriptions and the user guide. API fields and paths, environment variables and page addresses keep their names. Stored reports keep the old name until they are regenerated.
- **A run that nothing judged shows a gray dash.** A run without SLOs has no overall result when anomaly detection is in Baseline mode, has no baseline, or found nothing it could compare. The run list and the run page show that as a gray dash. It could show as passed, failed or as a warning. In Regression mode anomaly detection still passes or fails a run without SLOs. A run that is invalid, or whose analysis failed or did not finish, shows a warning and never the dash. `consolidated_result.overall` is `null` or missing for a run without a result. Runs stored as passed by earlier versions keep that until they are re-evaluated.

### Fixed
- **Deleting a workload's SLOs clears their verdict on re-evaluate.** The run kept the pass or fail of SLOs it no longer had.
- **The CI example no longer reports a failed run as "No verdict".** The `jq` expression in the docs treated `false` as missing. Pipelines that copied it still stop on a failed run, but with exit code 2 instead of 1.

## [0.2.97.191] - 2026-12-23

### Added
- **An event's full description on the Events card.** The list cuts a description to one line. Clicking the row, or its arrow, now shows the whole text below it with its line breaks kept.

## [0.2.97.190] - 2026-12-23

### Fixed
- **A run aborted by an alert is completed and analysed.** An abort rule only marked the run as aborted. perfana-cli then stopped the load test without reporting completion, and stale detection skips aborted runs, so the run stayed under Running and was never analysed. It now closes the same way as with the Abort button. Runs left open by earlier versions stay as they are.

## [0.2.97.189] - 2026-12-23

### Changed
- **Omitting alert tags and aborting runs on alerts are separate sections.** The **Alerts** tab of a system's configuration showed both in one "Alert filters" table, although they do unrelated things. It now has **Omit tags from alerts** and **Abort test runs on alerts**, each with its own rules and its own add button. Existing filters keep working and appear in the section they belong to.

## [0.2.97.188] - 2026-12-22

### Changed
- **Alert filters moved to the system under test.** They are on the **Alerts** tab of a system's configuration, and the Alert Filters page under Settings is gone. Existing filters keep working. A filter for all systems is listed on every system of its organization, and can be added and deleted there.

### Fixed
- **An alert filter keeps its workload.** The form sent the workload under a name the API does not read, so the filter applied to all workloads. Filters stored that way still do: delete and add them again to limit them to one workload.
- **Deleting a system deletes its alert filters.** The delete used to clear their system, which turned an abort filter for one system into one for every system in the organization.

## [0.2.97.187] - 2026-12-22

### Fixed
- **An alert event's link opens the series that fired.** The eye icon on a Grafana alert event opened the alert's dashboard with its variables empty or on their defaults. It now passes the alert's labels as dashboard variables and opens on the test run's time range, to now while the run is going. Events stored earlier get the new link too.

## [0.2.97.186] - 2026-12-22

### Added
- **Alert labels per system under test.** A system's new **Alerts** tab, or `PATCH /systems-under-test/:id`, lists other alert labels that may name the system and the test environment, such as `job` and `namespace`. The lists apply to the system's own runs and to their `additionalSutMonitoring` entries. `system_under_test` and `test_environment` always count too. Stored in new nullable `alert_system_labels` and `alert_environment_labels` columns (migration 1864). Run the migration before starting the services, or every system read fails.
- **Alerts of monitored systems show on the run.** An alert that names an `additionalSutMonitoring` entry's system and environment is recorded as an event on the run that monitors it. It never aborts that run.

### Fixed
- **Alerts from Grafana and Alertmanager are saved as events again.** Since v0.2.97.39 every alert event was refused with "System under test not found" while the webhook answered 200, so the Events card stayed empty.

### Security
- **Alert filters apply only within their own organization.** An omit or abort filter that named no system also applied to other organizations' alerts, so it could abort their test runs. A filter on a system now belongs to that system's organization, and creating one in an organization you are not a member of answers 404.
- **An API key's alerts reach only its own organization**, also when the key has an admin role. One Alertmanager that serves several organizations needs a key, and a receiver, for each.

## [0.2.97.185] - 2026-12-21

### Added
- **Elastic APM as a tracing backend.** A tracing instance of type Elastic APM with a Backend API URL (its Elasticsearch address) now gives the same trace summary, Traces Diff, report section and MCP/Ask Perfana answers as Grafana Tempo. Without that URL the card still links to Kibana only. A clicked trace point opens the trace in Kibana.
- **Traces Diff draws the compared traces for two time ranges in one run.** They appear as clickable points on the graph, in each range's colour.
- **Events on the tracing graphs.** The Summary and Traces Diff graphs draw the run's events and alerts as vertical lines. A baseline run's graph shows that run's own events.

### Changed
- **Min and Max Duration apply to the trace summary and Traces Diff**, on Tempo and Elastic APM. Before, they only reached the link that opens the traces. A result made with another duration filter is marked as out of date.
- **A run uses only the tracing services set up for its environment and workload**, in the API and in reports, as the card already did.

### Fixed
- **A comparison where only one side has traces shows that side's traces** on the graph instead of none.
- **`POST /tempo/health` answers again.** The `:traceId` route above it took `health` as a trace id.

## [0.2.97.184] - 2026-12-18

### Added
- **Distributed tracing report section.** A report can now include one request's traces for a run: trace counts, duration percentiles, error rate, the spans where time goes, and, given a baseline run, what slowed. The section form takes the tracing instance, the request (scenario, transaction and optional sampler) and the baseline, using the same baseline picker as the other sections.
- **Response times with traces as points.** The section draws the request's average response time per minute (and the sampler's, when one is named) with the sampled traces plotted at their start time, so one slow request reads as a point above the line.
- **Ask Perfana and MCP can add the section.** `generate_custom_report` accepts a `distributed_tracing` section with a `tracing` block.

### Security
- **The tracing section checks the caller's access.** The tracing instance and the baseline run must belong to the run's organization and be readable by the caller. A section that names another organization's instance is refused without reading any traces.

## [0.2.97.183] - 2026-12-18

### Added
- **A trace point that opens Grafana Explore shows a pointer.** Hovering such a point on the trace summary or the Traces Diff chart changes the cursor to a pointer. A point with no link keeps the normal cursor.

## [0.2.97.182] - 2026-12-18

### Security
- **Test-run data routes check that the caller can see the run.** The routes under `/test-runs/:id/` that read a run's tracing, Pyroscope, Dynatrace or dashboard data (connected sources, slow and error traces, trace detail, flamegraph, hotspots, dashboard snapshot, Dynatrace problems) used the SUT's stored credentials for any signed-in user who knew the run id. They now apply the run page's access check first and answer 404 to a caller who cannot see the run, the same answer as for a missing run.

### Added
- **Trace summary and run comparison in the API and MCP.** `GET /test-runs/:id/traces/summary` summarises one run's traces for one request, optionally for one window of the run. `GET /test-runs/:id/traces/compare` compares them against a baseline run. The MCP server gains `get_trace_summary` and `compare_traces`, which the Ask Perfana agent uses in its analysis.

### Changed
- **The trace summary checks its window.** `startTime` and `endTime` on `GET /test-runs/:id/traces/summary` must be ISO 8601 date-times with an offset, such as `2026-12-18T10:00:00Z`, and `startTime` must be before `endTime`. Anything else is a 400, instead of a window the caller did not ask for or a silently empty answer.
- **The trace routes' input checks have controller tests.** Missing filters, a missing baseline, malformed or inverted windows and the empty-sampler case are covered.

## [0.2.97.181] - 2026-12-18

### Added
- **Distributed-tracing comments keep the card's state.** A root comment posted on the Distributed tracing card records the card's filters, the open tab, the Summary slider window and, on Traces Diff, the compare mode with its baseline run or within-run windows and per-run ranges. Opening the comment restores that state. The Compare Traces result is not stored; it is recomputed on demand.

## [0.2.97.180] - 2026-12-17

### Added
- **Clicking a traced point opens it in Grafana Explore.** A point on the trace summary or the Traces Diff chart opens that trace in Grafana Explore in a new tab, over its own time range padded by an hour each side. It needs the tracing instance's new **Tempo datasource UID** (for example `tempo`), set in the integration form; without one, points are not clickable. Stored in a new nullable `tempo_datasource_uid` column (migration 1863).
- **The trace summary says which traces it is built from.** Durations come from every trace the search found; spans, errors and the chart's dots come from the traces analysed. The chart captions say so.

### Changed
- **Open in Tempo uses the range you picked.** The link (and the embedded view) follows the range slider on the trace summary instead of the whole run. It applies to Tempo, Jaeger and Elastic.
- **The trace summary plots the traces it analysed.** It used to plot every trace the search found.
- **The spans table drops the Total self column.** Avg self and Calls remain; the API still ranks spans by total self time.

## [0.2.97.179] - 2026-12-16

### Added
- **Run-against-run trace comparison has response-time graphs.** Traces Diff in run mode draws each run's response times (avg, p90 and max) with its own range slider, so the baseline and the current run are each shown over their own time. The traces compared from each run are plotted in that run's colour.

### Changed
- **The trace comparison returns the traces it compared.** `POST /trace-analysis/compare` adds `currentSamples` and `baselineSamples`, the start and duration of each trace the comparison used, so the graphs can plot them. Older clients ignore the new fields.

## [0.2.97.178] - 2026-12-16

### Added
- **Fetches at once per tracing service.** Each tracing service has a **Fetches at once** setting, from 1 to 20, blank for 5. It caps how many trace bodies Perfana requests from Tempo in parallel. The fetch used to run 10 at a time with no setting. Lower it if Tempo rate-limits the analysis. Stored in a new nullable `fetch_concurrency` column (migration 1862).
- **Trace bodies are cached in Redis.** A summary and a comparison over the same sample fetch each trace from Tempo once. Entries are keyed by instance, Tempo URL and trace id, and expire after `TRACE_CACHE_TTL_SECONDS` (default 300, five minutes). The short lifetime bounds how long a trace fetched while its last spans were still arriving can be served. Set `TRACE_CACHE_ENABLED=false` to turn the cache off. A Redis outage falls back to fetching from Tempo.

### Changed
- **The trace summary runs when you ask.** Pressing **Summarise traces** starts the request, and a changed filter no longer sends one. The shown summary is marked out of date until you summarise again, so filter changes do not re-fetch and re-analyse traces.

### Fixed
- **Malformed trace ids are rejected before they reach Tempo.** An id containing anything but hex characters, such as a path segment, is refused before the cache is read or the request to Tempo is made. It counts as a failed fetch, so the rest of the sample still loads.

## [0.2.97.177] - 2026-12-16

### Added
- **Trace sample size per tracing service.** Each tracing service has a **Traces to analyse** setting, from 5 to 100, blank for the default of 20. Trace summaries and Traces Diff analyse that many traces. Stored in a new nullable `sample_size` column (migration 1861), validated by the API on create, update and both analysis requests.

### Changed
- **Duration percentiles come from every trace found.** The summary's p50, p95 and max use all search candidates. Span and error figures still use the analysed sample, so a large search no longer narrows the percentiles.
- **"Sampler" is now "Request"** in the request filter on the Distributed Tracing and Dynatrace cards and in the error drill-down. Stored data is unchanged.

## [0.2.97.176] - 2026-12-16

### Changed
- **"Share of slowdown" in Trace Analysis adds up to 100%.** Each slowed span's share is now its part of the own-time growth across all slowed spans, not of the duration increase. Duration shares overlapped, because a parent's duration includes its children's, so they summed past 100%. Confidence still uses the duration share, so verdicts do not change. Trace analysis is computed on each comparison, so the next one shows the new shares.
- **Trace summaries and Traces Diff sample across the whole window.** Tempo returns only the first matches it scans, so one search saw whichever traces it reached first. Each side's window is now searched in 8 time slices of up to 50 traces each, the results are deduplicated, and 20 traces are sampled across them by duration. Each summary makes 8 Tempo searches per side, and a comparison makes 16.

### Fixed
- **Traces Diff says when its result is stale.** A result that no longer matches the selection gets a "Compare again" banner and is dimmed, the current range is labelled, and the disabled tab explains what to select.
- **Root-cause rows read more plainly.** Each says whether it is a likely cause and why, where its slowdown sits, and names its numbers per call. A negative change shows one minus sign (`-2.27ms`), not `+-2.27ms`.

## [0.2.97.175] - 2026-12-16

### Fixed
- **Traces Diff works with a Tempo behind Grafana or an authenticating gateway.** Perfana called Tempo's API with no `Authorization` header, so a Backend API URL through Grafana's datasource proxy answered 401 to every trace search and Summarize/Compare failed with "Tempo search failed: 401". A tracing instance now takes an API key (sent as a Bearer token, e.g. a Grafana service account token) or a username and password (basic auth), stored encrypted (migration 1859). They are sent on trace search, trace fetch, the health check and the run page's slow- and error-trace searches. A 401/403 now names the instance and says whether it has no credentials or they were refused.
- **Editing a tracing instance no longer switches its proxy off.** The API did not return `use_proxy`, so the edit dialog loaded it as off and saved it that way.

### Security
- The tracing instance's API key, username and password are never loaded unless asked for: `GET /tracing-services` returns tracing services with their instance attached, and plain columns would have sent the decrypted secrets to the browser.
- Moving the Backend API URL to another host while a secret is stored is refused unless the secrets are entered again, so an editor cannot redirect the stored key to a server of their choosing.
- A trace id must be hexadecimal before it reaches Tempo, so a crafted id with `../` cannot walk a request carrying the stored key to another path on the Grafana host.
- The run page's slow- and error-trace searches now apply the same URL check and **Use proxy** setting as the rest of the Tempo calls.
- The edit dialog can remove a stored password, so moving the API URL to another host never forces one to be kept.

## [0.2.97.174] - 2026-12-15

### Fixed
- **The "Grouping rules changed" notice no longer sticks after a recalculation.** A panel with no data gets a placeholder `default` statistics row from the SLO check, and a dashboard-wide grouping rule then counted that panel as one the run had not been grouped for. The worker groups from the raw data, where the panel has none, so recalculating could never clear the notice. The placeholder row is no longer counted.
- **A pod that stops early no longer reads as "reporting at different timestamps".** The alignment check averaged the pods per timestamp over the whole run, so a pod lost to a restart, scale-down or rollout looked like a misaligned source. It is now judged only where two or more pods were running at the same time, and only once there are at least 10 such timestamps; a sparse panel below that is not judged. Each pod's span comes from a second grouping set in the same scan of the raw rows, and the pods alive per timestamp from a running sum, so the check adds no read of `ds_metrics` and no join that grows with pods x timestamps. Existing runs keep their stored result until their statistics are recalculated.

### Changed
- **The misaligned-group warning sits on the anomaly rows it applies to.** It was a banner above the table that named groups and panels; it is now a warning icon beside each affected series' name, whose tooltip says what goes wrong: its pods are rarely measured at the same moment, so the total shows one pod instead of all of them, the pod count reads 1, and the value is unreliable. The series grouping dialog uses the same explanation.

## [0.2.97.173] - 2026-12-15

### Fixed
- **A Loki panel whose dashboard was deleted says so instead of "No data for this run."** The worker skips a Loki panel with no `application_dashboards` row and only logs it, so the card showed an empty panel that read like a quiet application. It now says the panel was not collected because its dashboard was deleted, and how to restore it.
- **Saving a Loki panel recreates its dashboard when it is missing.** The collector's error says to re-save the panel in the Loki tab, but saving an existing panel never recreated the row. It does now, under the same id, so data collected before the delete is found again. A run already analysed needs a force re-fetch re-evaluate afterwards.

## [0.2.97.172] - 2026-12-15

### Changed
- **The web, worker, grafana-sync and report images are about 200 MB smaller.** The Claude Code CLI that the in-app agent's claude-code provider runs (about 430 MB unpacked) was copied into the shared `/app` every image is built from. It is now copied into the api image only, the one image that runs it.

## [0.2.97.171] - 2026-12-15

### Fixed
- **A Grafana 401 is reported as a 401.** When Grafana refused a whole request (bad credentials, 403, a proxy error), every panel was logged as "No result found for query A", the same words as a panel with no data. Each panel now carries `Grafana answered HTTP 401: Unauthorized`, and the worker logs one error line naming the instance and whether the stored API key or the username/password was refused.
- **A stored Grafana API key can be removed in the edit dialog.** A blank API Key field keeps the stored key, and a stored key is always used instead of username/password, so an instance could not be moved to basic auth without SQL. The edit dialog now offers "Remove the stored API key and connect with username/password".

### Changed
- **The Grafana dialog asks for username and password before the API key**, and says a key takes precedence. With the key field first, a browser password manager could fill the login password into it, and that key then replaced the working username/password.

## [0.2.97.170] - 2026-12-14

### Fixed
- **Loading a Compare preset now shows its dashboard, panel and metric in the picker.** The series were added, but the Dashboards, Panels and Series columns showed nothing selected. The picker now walks to the preset's first series and ticks it, without adding anything again.
- **Unticking a dashboard or panel in the Compare picker removes its series from the Compare section**, as unticking a metric already did. The Clear buttons on those two columns do the same. Graphs and Trends use the same picker and get the same behaviour.

## [0.2.97.169] - 2026-12-14

### Fixed
- **Comparisons band chips hide a panel with no matching row, heading included.** Ticking regressions, warnings or within range in a report's Comparisons section hid the metric rows, but a panel left with none kept its heading and empty column header. The panel block now goes with its rows.

## [0.2.97.168] - 2026-12-13

### Changed
- **Text blocks edit in one view.** The report builder's text block editor shows the markdown source by default. **Preview** replaces the source instead of showing a second copy below it. The editor is 12 rows tall, and Font size and Alignment sit in its header.

### Fixed
- **Clearing the text block's font size no longer snaps back to 11.** The box keeps what is typed until a number is entered, and shows the stored size again on blur.
- **The text block preview no longer renders on every keystroke** while the editor is in Edit view, and it is the same height as the editor, so toggling does not move the sections below.

## [0.2.97.167] - 2026-12-13

### Security
- **Compare presets in a report are read only from the report's organization.** A background report render has no caller, so the preset lookup had no organization filter, and the baseline run a preset named was read without a check. A section could draw another organization's series. A preset of another organization is now dropped, and so is a baseline run of another organization, which leaves the preset with no baseline.

### Added
- **Chart types in reports.** A graph or compare preset in a report's Custom Graphs section is drawn with its saved chart type: line, step, area, bars, points or run mean. A run mean in a report is one bar per series over the whole test, and a compare preset's run mean puts the baseline's bar beside the current run's.
- **Chart type on the Compare card is saved with its preset**, and the MCP `save_comparison` tool accepts `chartType`.
- **Bars in reports show a tooltip on hover** with the series, time and value (or the mean and point count for a run mean), and highlight their legend row.
- **Compare presets can be added to a report's Custom Graphs section**, through `comparePresetIds` in the report builder and the MCP tool.


### Added
- **Chart types on the Graphs and Compare charts.** Line, step, area, bars, points, and a new **run mean** view. Run mean draws the whole-test mean of each series as one bar: on Graphs, grouped by transaction with one bar per panel (for example the percentiles); on Compare, a baseline bar beside the current run's bar. The Graphs choice is saved in presets and the agent can set it with `save_graph`. The Compare choice is shared by every row and is not saved in presets.

## [0.2.97.165] - 2026-12-13

### Security
- **Critical undici advisories closed.** `@perfana/shared` now resolves undici 6.29.2 (SNYK-JS-UNDICI-23775807, SNYK-JS-UNDICI-23775839, both critical, plus SNYK-JS-UNDICI-23775829 and SNYK-JS-UNDICI-23775836).
- **Patch and minor bumps for Snyk findings:** axios 1.22.0 (SSRF, prototype pollution, confused deputy), ws 8.23.2, multer 2.5.0, msgpackr 2.1.4 (via bullmq), engine.io 6.6.13 (via socket.io), tar-fs 3.1.4 and tar-fs 2.1.6 under dockerode.

## [0.2.97.164] - 2026-12-13

### Added
- **Ask Perfana drawer docks beside the run page.** The drawer no longer covers the page content; the content narrows to make room on wide windows, and the chat width can be dragged between 320 px and 80 % of the window.
- **Charts in chat.** The agent can draw a line or a bar chart in its answer. Bar charts are used for comparisons of named things (spans, transactions, runs); lines are for a series over time.
- **Graphs state reaches the agent.** The Graphs card publishes its current series and settings, so the agent answers about what is on screen.
- **Links from the chat open in the same tab** by default. Links to other sites still open in a new tab.

### Changed
- **Tool calls collapse to one line per message** ("Used 3 tools ▾") instead of a chip per call.
- **The agent stays quiet about unconfigured sources.** A source a run does not have is not mentioned; only a connected source that fails is reported.

### Fixed
- **The Reports card updates when the agent creates a report.** The Reporting tab re-reads the report summary every 5 seconds while it is shown, and reloads the list when a count changes. Reports created from another browser appear the same way.

## [0.2.97.163] - 2026-12-13

### Fixed
- **Back to viewer keeps the edits.** Leaving the report builder with **Back to viewer** after changing a section now generates the report's next version, and the viewer opens on it. An untouched report just returns to the viewer. The template-changes prompt no longer says changes are lost.
- **The report viewer always fills the window.** The smaller dialog and its Fullscreen toggle are gone.
- **The report no longer reloads when you scroll.** The viewer refetched the report whenever its parent re-rendered with new callbacks, and the reload blanked the iframe.

## [0.2.97.162] - 2026-12-13

### Added
- **Report versions.** Editing a generated report and generating again now saves a new **version** of that report, not a separate report. Every version of one report is listed together under its newest row, which has an expand control for the older ones. **Versions** opens the history of a report: who generated each version and when, and the content changes from the version before it, as `-`/`+` lines in git diff style with a little context. Styling is not compared. Reports generated before this version have no earlier versions to diff against.
- **Edit a section from the report viewer.** Each section of a report shows an edit icon in the viewer. Clicking it closes the viewer and opens the report editor on that section. The icons are added in the viewer only, so downloads and printed copies do not carry them. A report generated before this version has no icons until it is generated again.
- **Report templates can be edited from the viewer.** The viewer's **Edit report** button opens the report in the editor, as the card's edit action does.
- **`report_count` on the Reports card summary.** The collapsed card's number counts distinct reports, and a **versions** badge shows the total when a report has more than one version.

### Changed
- **Report HTML marks each section's position.** Section markers (`data-section-index`) carry the section's place in the sorted order, so the viewer and the editor agree on which section is which.

## [0.2.97.161] - 2026-12-12

### Added
- **Distributed Tracing summary for the current test run.** The first tab, renamed from **Visualise** to **Summary**, shows what this run's traces say for the selected scenario, transaction and sampler: trace count, duration p50, p95 and max, error spans with their rate, the spans where the time goes (ranked by self time) and the most frequent error spans. It does not compare runs; **Traces Diff** still does that, unchanged. The trace viewer stays below the summary. Tempo only, as Traces Diff is.
- **`POST /trace-analysis/summary`.** The single-run counterpart of `compare`, with the same tracing-instance access check. Its numbers come from the same fetch and span analysis, so they match Traces Diff for the same window.

## [0.2.97.160] - 2026-12-12

### Security
- **Ask Perfana no longer shows a chat user the address a model endpoint resolved to.** When a chat could not start, or failed mid-stream, the API returned the raw error, and a refused or unreachable `openai-compatible` base URL names the address its host resolved to (or the port that refused the connection, or the hosts on a TLS certificate). An organization admin could use the base URL setting to probe the API's internal network that way. A chat now shows only an error the model provider answered with an HTTP status (an invalid API key, an overloaded model), looked up through retries; everything else reads "The agent could not reach the model, or the model endpoint is not allowed", and the full error is still in the API log.

## [0.2.97.159] - 2026-12-12

### Added
- **`get_tracked_regressions` MCP tool.** Lists a run's tracked regressions (metrics ADAPT has flagged across runs) with their status, unresolved first by default. Paged with `limit` (default 20, max 100) and `offset`, and `status` can be `RESOLVED`, `ACCEPTED` or `ALL`.

### Changed
- **`get_adapt_results` carries tracked regression counts only.** It returns `trackedRegressions: { unresolved, total }`; the items moved to `get_tracked_regressions`. The list was the largest and unbounded part of the answer, and on the claude-code agent runtime an answer past the MCP output limit is written to a file the agent has no tool to read. The Ask Perfana skill points the agent at the new tool when unresolved items exist.

## [0.2.97.158] - 2026-12-12

### Changed
- **An investigation step reads in the bar alone.** Each step used to open the card's comments drawer on its own, so the step's text showed up twice beside the bar, and the card's other comments competed with it. The drawer now stays closed until **Open thread** is pressed. The bar's **Open thread** and the comment links still open the thread.

## [0.2.97.157] - 2026-12-11

### Fixed
- **`NEXT_PUBLIC_GRAFANA_HTTP_HOSTS` entries written as a URL or `host:port` now match.** The allowlist compared each entry with the iframe URL's hostname, which never carries a port or a scheme, so `http://grafana.internal:3000` or `grafana.internal:3000` silently never allowed the dashboard. Each entry now reduces to its hostname; the bare-hostname form is unchanged.

## [0.2.97.156] - 2026-12-11

### Changed
- **JTL upload is off unless switched on.** The **Upload JTL** button and dialog on the Test Runs list appear only when `NEXT_PUBLIC_JTL_UPLOAD_ENABLED=true` (read at container start like the other runtime keys), and `POST /api/test-runs/jtl-upload` answers 403 unless the API's `JTL_UPLOAD_ENABLED=true`. The API check is a route guard that runs before the upload interceptor, so a refused upload is never buffered. A deploy that uploads JTL files must set both. Documented in the operator configuration page.

## [0.2.97.155] - 2026-12-11

### Added
- **Ask Perfana: an AI performance engineer on the test run page.** A chat panel (Vercel AI SDK v7) that analyses the run through the Perfana MCP server with the user's own token, so it can do exactly what the user can. It writes findings back as comments and an investigation draft, labelled as AI-written and never announced to chat channels, and it cannot delete, mark read or publish. The model is set per organization (Anthropic, OpenAI, Google, an OpenAI-compatible endpoint, or a Claude Code login), with the `AGENT_*` variables as the deployment default (migration 1856). The **Ask Perfana** button appears only when an agent is configured for the run. A conversation is kept per run in the browser until **New conversation**.
- **The agent can create things to look at.** New MCP tools `save_graph`, `save_comparison` and `save_trends` save a Graphs, Compare or Trends preset for the run, marked as AI-made and scoped to that run only (migration 1857 adds `author_kind` to the three preset tables and report templates). Its links open the card with the preset loaded (`?card=…&preset=…`). `generate_custom_report` builds a report from text, graph, comparison and built-in sections, and `get_log_analysis` reads the Loki, Splunk and Elasticsearch log cards.
- **A comment on Anomaly detection records the table's filters.** "Show in context" and the investigation reader reopen the card with them, so a comment about the run's regressions shows those rows. Agents anchor such a comment with the new `adapt-filter` anchor.
- **Report text sections render Markdown pipe tables**, in the report, the PDF and the editor preview.

### Changed
- **`get_adapt_results` lists ADAPT's unclassified changes**: significant increases and decreases on panels with no direction set, which the agent now judges itself, collapsing closely linked ones (p90/p95/p99 of one series). It also explains that `controlGroupId` names the baseline built for the run, not a flag that the run is a baseline.
- **A comment can no longer be anchored on the bare Graphs, Compare or Trends card** through the MCP tool, which linked to an empty chart.

### Fixed
- **The in-app agent gets an API key's limits on investigations and comments.** It writes with the user's own token, so the checks that keyed on an API key missed it: it could publish its own draft investigation and edit the user's own comments and investigations. It now can neither publish nor unpublish, and edits only what it wrote.
- **Creating a Trends preset checks the run's organization, creating a report template checks the system's, and generating a report from a template refuses another organization's template.**

## [0.2.97.154] - 2026-12-11

### Added
- **A Grafana instance on plain `http://` can be opened by the dashboards card.** The iframe check refused any `http:` URL outside a development build, so a trusted internal Grafana without TLS showed "does not meet security requirements" with no way out short of TLS. `NEXT_PUBLIC_GRAFANA_HTTP_HOSTS` (comma-separated hostnames, exact match, read at container start like the other runtime keys) lists the hosts allowed over `http://` in production. Other protocols and other hosts are still refused. The browser's frame policy still has to allow the address: add it to `NEXT_PUBLIC_CSP_FRAME_SRC`. Documented in the operator configuration page.

## [0.2.97.153] - 2026-12-10

### Added
- **A Splunk source can carry an event filter.** An index that holds many applications' events can now be narrowed per source with search terms, such as `objStore IN ("store-a", "store-b")` (the **Event filter** field in a source's dialog). The filter is AND-ed inside that source's own `$entities` clause, so every panel and the card's latest log lines, top patterns and applications table follow it, and nothing can read outside the mapped index. It is refused with a 400 when it holds a pipe, a subsearch, a macro, a time modifier, `$entities` or unbalanced parentheses, since a stray `)` would close the source's clause. Migration 1855 adds the nullable `splunk_entity_mappings.event_filter`; an empty filter reads every event, as before.

## [0.2.97.152] - 2026-12-09

### Fixed
- **Deleting a system, test run or application dashboard that was deleted once before works again.** A SUT import keeps ids, so an entity deleted earlier and imported again had its delete silently dropped: the queue still held the old finished job under the same job id, BullMQ ignores an add for an id it holds, and the row stayed `queued` with nothing logged. All three deletion queues now remove a finished (completed or failed) job of that id before queueing; a job still waiting or running is left alone, so a double click is still one delete.
- **A Splunk force re-fetch re-takes the card's snapshot.** The per-application table, sampled lines and patterns kept what the run's first analysis stored, so a changed level or application field never reached them. The Loki and Elasticsearch re-fetches already did this.
- **A Splunk force re-fetch removes the series it no longer produces.** Splunk series are upserted, so a series renamed by a changed search, split field or level field kept its old rows beside the new ones and was counted twice. After a clean re-fetch, a row is deleted only where the re-fetch rewrote its panel at its timestamp under other names; buckets Splunk no longer holds keep their stored rows.

### Changed
- **Splunk panels read the level from the event text when the level field is missing.** An error rate panel, a panel split by the level field, and its OTHER series now use the same rules as the per-application totals: the level field, else a `level=` / `lvl=` / `severity=` pair, else a standalone level word such as `ERROR`. Logs whose level is only a word in the line no longer count every event as `(none)` in those panels. Analysed runs need a force re-fetch to pick it up.

## [0.2.97.151] - 2026-12-09

### Changed
- **Reports work on a run past data retention.** Generating, previewing and retrying a report no longer answers 409 for a run whose raw samples or metric series were removed. Transaction response times, Apdex, run-wide scalars and the run-wide baseline comparison read the stored transaction statistics (approximate percentiles) for a samples-purged run, and their charts read the 1-minute aggregates until `AGGREGATE_RETENTION_DAYS` passes. Error Analysis is replaced by a note, and the sections that lost something end with one. Peak throughput reads "—" rather than 0 once the aggregates are gone too. The **Generate New Report** button is no longer disabled on such a run.

## [0.2.97.150] - 2026-12-09

### Fixed
- **The User guide coverage check passes again.** The Elasticsearch card, configuration tab and integration (#841) had a user-guide page but no entries in `docs-user/coverage.yml`, so the check failed on every pull request that touched `docs-user/`. They are now mapped to `integrations/connect-elasticsearch.md`, the same way as Splunk and Loki.

## [0.2.97.149] - 2026-12-09

### Added
- **Splunk log fields per system.** A system's Splunk tab has a **Log fields** section for the field that holds the log level and the one that names the application (migration 1854, `systems_under_test.splunk_level_field` / `splunk_service_field`). One Splunk instance serves systems with different log formats, so the connection's fields are now the default for systems that set none. A run's sources are searched together, so the fields are per system, not per source. Set through `GET`/`PUT /api/splunk/systems/:id/log-fields`; collection, the per-application snapshot and the Splunk card all read them.
- **The connection's default fields can be edited.** The Splunk connection dialog has inputs for the default level and application fields, which the API accepted but no screen could set.
- **A Splunk source can be edited in place.** A pencil icon on each source opens the source dialog filled in; `PATCH /api/splunk/entities/mappings/:id` changes its level and scope, index, sourcetype, host and labels. The connection and the system stay fixed.
- **The Splunk card hides panels with no data for the run.** A **Show panels without data (N)** switch, off by default, lists them again.

### Changed
- **An event without the level field takes its level from its text in the per-application totals.** The totals search now applies the same two rules the sampled lines already used (a `level=` / `lvl=` / `severity=` pair, else a standalone upper-case level word such as `ERROR`), so logs whose level is only a word in the raw line get an error rate and per-application error counts. Panels that split by the level field still need a real Splunk field.

### Fixed
- **A missing Splunk level field no longer reads as a 0% error rate.** With no panel split by the level field and every line at level `(none)`, the card showed 0% beside sampled error lines. It now shows the "no level field" warning and no rate, and the warning points at the system's Log fields. A level panel that reads only `(none)` no longer hides the rate when the snapshot knows the levels.

## [0.2.97.148] - 2026-12-09

### Added
- **Copy buttons on configuration values.** Each baseline and current value in the Environment Configuration comparison has a copy button, so a value can go to the clipboard in one click.
- **Commit links for GitHub and Bitbucket tagged values.** On an item tagged `github` or `bitbucket`, the SHA opens that commit in a new tab: `/commit/<sha>` on GitHub, `/commits/<sha>` on Bitbucket Data Center. Keys that are not http(s) get no links.

### Changed
- **The configuration status filter shows one view at a time.** The multi-select is replaced by Needs attention (the default), All, Changed, New, Removed and Unchanged, each with a count that follows the key and tag filters. Removed items are now visible by default, where they were hidden before.
- **Ignored changes have their own switch.** *Include ignored changes* shows each ignored row in its own view. *Reset view* returns to the default, and a summary line states what is shown and what is hidden.

## [0.2.97.147] - 2026-12-09

### Added
- **A manual test run can record a start and end time.** The *Create test run* dialog takes an optional start and end (a test that already ran). With neither, the run starts now, as before. With both, the planned duration is taken from the window. The API refuses a window that ends in the future, ends before it starts, or lasts longer than a week, before it reserves a run id.
- **A manual test run is analysed after auto-config has seen it.** Stale detection held every run until its quiet period passed, so analysis could start before grafana-sync had created the dashboards and SLOs for its tags. A manual run now waits for grafana-sync's next auto-config pass (`test_runs.auto_config_pending`, migration 1853). If that pass never comes, the run is closed and analysed after 10 minutes.

### Fixed
- **A run created with a backdated end is recorded with that end.** The create path always wrote the end as now, so a run given an end time in the past was stored as ending now. The CLI's first create goes through the same path, but it sends an end of now, so its behaviour is unchanged.
- **Auto-config picks up runs whose end is in the past.** The grafana-sync finder selected runs by end time only, so a backdated run was never configured. It now also selects runs created in the last five minutes.

## [0.2.97.146] - 2026-12-08

### Fixed
- **Organization and team cards show their real member and team counts.** The Settings organization card always read *0 members, 0 teams* and the team card *0 members*, because neither page passed the counts down. The list endpoints now return `member_count` (one grouped count per list, `OrganizationsService.findAll`, `TeamsService.findAll` / `findByOrganization`), and the organization card's team count comes from the teams the list already returns.
- **API keys show their creation and expiry dates.** The list and single-key reads returned the camelCase entity (`validUntil`, `createdAt`, `lastUsed`) while the client reads snake_case, so *Create* and *Expires* both showed *N/A*. Every key read and the create response now go through one mapper (`toApiKeyResponse`, `api-keys.controller.ts`).
- **API key list no longer returns the bcrypt hash of each key.** `GET /api-keys` and `GET /api-keys/:id` serialized the whole entity, including `apiKey`, to any caller with `ApiKeyRead` in the organization. The hash is no longer in any response. The Swagger `ApiKeyDto` now documents the wire field names.

## [0.2.97.145] - 2026-12-08

### Fixed
- **The analysis progress names the log collection stages.** *Splunk collection*, *Loki collection* and *Elasticsearch collection* showed as raw ids (`loki-collection`) in the run's progress indicator, because `PIPELINE_STAGES` (`packages/shared/src/types/job-progress.types.ts`) had no entry for them.

### Documentation
- **User guide: reporting rewritten against the UI.** *Generate and share a report* sent readers to a "Report card" with a "Generate Report" button; it now walks the real flow (expand the **Reports** card, **+**), the report builder, report options, the viewer, the share menu, every section type, pipelines and troubleshooting. *Manage reporting templates* lost a false "Reporting integration" prerequisite and gained real create/edit/copy/default steps and section settings.
- **User guide: *How a test run is analysed* covers Splunk, Loki and Elasticsearch.** Their analysis stages are in the stage table: a whole-run re-read for late-indexed events, the Loki/Elasticsearch pattern and error-line snapshot, the 24-hour rule and that a failing log source does not stop the analysis.
- **User guide: *Understand ADAPT verdicts* shows the collapsed Anomaly Detection card,** which is what its text describes.
- **User guide: ADAPT and log metrics.** *Understand ADAPT verdicts* says Splunk, Loki and Elasticsearch log metrics are compared like any other metric, which starter panels can fail a run out of the box, and that other log panels need a **Direction** first. *Concepts* lists the three log sources under metrics sources.

## [0.2.97.144] - 2026-12-08

### Added
- **Reports in Dutch.** A report can be generated in English or Dutch (Nederlands). An organization sets its **Default report language** on its Settings tab, and the generate dialog's **Report language** field overrides it per report (its section previews follow the choice). Pipelines pass `"language": "en" | "nl"` to `POST /api/reports/generate`, `/generate/ad-hoc` and `/preview-section`; without it the organization's default applies, and a retry keeps the language the report was generated in. Everything Perfana writes is translated: headings, table headers, status pills, empty states, captions, the cover, the footer, the table filter and dates. What users and systems wrote stays as it is (template titles and text, metric, transaction and dashboard names, comments), numbers keep the English format, and section anchors stay English so prose links work in either language. Migration 1851 adds `organizations.report_language` (default `en`) and `generated_reports.language` (NULL = the organization's default). Renderers call `t('English text')` (`apps/api/src/modules/reports/renderers/i18n/`), with the Dutch in `i18n/nl/*.ts`; a string without an entry falls back to English.

## [0.2.97.143] - 2026-12-08

### Added
- **Elasticsearch logs, the same way as Loki.** A new **Elasticsearch** integration reads log documents through a Grafana Elasticsearch datasource (no direct connection to the cluster, so the Grafana service account's Viewer role is enough). Map a system's environments and workloads to the services that write its logs, pick the starter panels (log volume, errors, error rate, top messages), and Perfana collects them per run, live and at analysis, into series that ADAPT, SLOs, Graphs, Trends and Compare treat like any other. The test run page gets an Elasticsearch logs card and reports get an **Elasticsearch logs** section. Profiles can provision the connection and its panels. Migration 1850 adds six tables (the connection, its mappings and panel queries, and three per-run insight tables), with row-level security and foreign-key indexes. Operator guide: `docs-user/docs/integrations/connect-elasticsearch.md`.

### Security
- **A panel query cannot leave its service filter.** Each panel query is sent as `(<mapping filter>) AND (<panel query>)` in Lucene `query_string` syntax, and the API refuses a query that could close that bracket early: an unbalanced quote, regex, range or parenthesis, a quote or `$testRunId` inside a range, `$entities` or `$testRunId` inside a `/regex/`, a backslash in a regex other than `\/`, and a backslash before `$`. Every `/` starts a regex, as it does in Lucene. Mapping values are escaped before they reach the query.

## [0.2.97.142] - 2026-12-08

### Changed
- **Hovering a legend row in a report chart tints the row.** The row under the pointer takes the same tint as a hovered row in the Graphs card's series table, alongside the existing dimming of the other lines. It works in the series table, the transactions table that keys Response times over time, and the inline legend. Reports generated earlier keep their stored HTML; regenerate one to get it.

## [0.2.97.141] - 2026-12-08

### Added
- **Set an event's time with a slider.** Once a run has started, **Add Event** on the Events card shows the run's throughput, average response time and errors per second, as the analysis time range dialog does, with a slider below them that sets the timestamp to the second. An amber line marks the chosen moment, and the caption says how far into the run it is, or that a typed timestamp is outside it. A live run's slider ends at the moment the dialog was opened.
- **Show or hide events on the Graphs and Compare cards.** An **events** button above the chart toggles the run's event lines. On Compare it covers every row's graph, which now draws the current run's events too (only those within its samples).
- **Events in report graphs.** The Graphs and Comparisons report sections draw the run's events as labelled vertical lines, with **Show events** and **Show events on the row graphs** switches, both on by default. Labels that would overlap step down up to three rows; past that the line keeps its title on hover.

## [0.2.97.140] - 2026-12-07

### Changed
- **Only an organization admin can delete a test run.** Deleting runs now needs `test-run:delete`, which only organization admins (and Perfana administrators) hold, the same bar as deleting a whole system. Organization members can still edit, re-evaluate and annotate runs. API keys are unaffected. The **Delete** item in a run's actions menu and the **Delete** button in the test runs list's batch toolbar are greyed out for anyone else; in the batch toolbar you must be an admin of every selected run's organization.
- **A refused delete answers 403 and changes nothing.** `DELETE /api/test-runs/:id` and `POST /api/test-runs/bulk-delete` used to queue the deletion with a 202 before any permission check, so a refused run read **queued**, then **failed**. They now check first: 403 without `test-run:delete`, 404 for a run that does not exist or that you cannot see, and in either case `deletion_status` is left alone and nothing is queued. A bulk delete is all-or-nothing: one refused run refuses the request. A missing run now answers 404 on both routes, where it was a 400.

### Security
- **A test run could be deleted by id from another organization.** Neither delete route checked anything beyond sign-in: the only permission check sat in a service method no route called, and the queued job reads the run outside any request, so row-level security never applies to it either. Any signed-in user, an org viewer included, could delete any run whose UUID they knew. Both routes now authorize every run before queuing it.

## [0.2.97.139] - 2026-12-07

Fixes from the review of 0.2.97.138, which was merged before they were pushed.

### Fixed
- **A result analysed under the defaults after a revert reads as outdated once the same settings are saved again.** An analysis now records which settings it used, or that it used none, instead of keeping the hash from the settings before the revert (migration 1849).
- **Revert refuses a mapped Dynatrace host's own CPU or memory settings.** Only remapping the host would recreate them, so the form says to edit and save them instead.
- **The shared test suite is green again.** The auditable-fields snapshot now lists `PyroscopeInstance.username`, which 0.2.97.137 made auditable.

## [0.2.97.138] - 2026-12-07

### Added
- **A metric's ADAPT settings can be reverted.** The settings form on an Anomaly Detection row has **Revert to template / defaults**, which removes the settings saved for that series or panel. The metric goes back to the panel's settings or the defaults, its results are marked outdated, and a matching ADAPT template applies again on the next completed run.
- **Minimum samples on the settings form.** It sets the fewest data points a series needs before ADAPT compares it; empty keeps the deployment default.
- **No direction on the settings form.** **Direction** offers Lower is better, Higher is better and No direction (informational, never fails a run), where the old switch could only save one of the first two.

### Fixed
- **An empty percentage threshold is no longer saved as 0%.** The field is required (0 or more). Settings saved empty before this version show 0%.
- **The settings form opens on what ADAPT used.** A metric with no settings of its own opens on ADAPT's defaults (median, 15%, IQR 2, no direction) instead of Mean, and a stored 100% no longer reads as 1%.
- **Saving the settings form no longer drops a stored minimum sample count**, which put the performance-test Error Count and Active Threads panels back to incomparable.
- **The first save of a metric's settings marks its results outdated**, and so does a later edit of settings saved by hand, which the stale check missed because it compared against a hash nothing wrote (migration 1848). Settings stored for every environment now mark results in every environment.
- **One message per save.** It says what was re-analysed; a failed save no longer starts a re-analysis.
- **"Update analysis for all test runs" describes what it does:** it re-analyses every finished run of the workload since the latest changepoint, or every finished run if there is none.

## [0.2.97.137] - 2026-12-07

### Security
- **Only an organization admin can delete a system under test.** Deleting a system removes every test run it holds, and until now any member or viewer of its organization who could see the system could do it. `DELETE /api/systems-under-test/:id` and its `delete-preview` now need the new `sut:delete` capability, which organization admins and global admins hold; everyone else gets `403`, and **Delete System** is greyed out for them with the reason on hover. API keys can still delete a system. Organization members can still delete single test runs.

### Fixed
- **The systems list shows each system's description.** `GET /config/systems` left it out, so every row read "No description provided".
- **A failed test-run deletion can be retried.** Deleting the run again, alone or in a batch, queued nothing and answered "already queued". A failed run now shows **Deletion failed** in the test runs list, and deleting it again queues it, as the run page's banner says.
- **The run page's delete message says the run was queued for deletion**, not that it was deleted: deletion runs in the background.
- **The deep-link variable `{perfana-system-under-test}` is labelled "System under test name"** in **Available Variables**. It always filled in the system's name, not its id.
## [0.2.97.136] - 2026-12-07

### Changed
- **Every service now finds Redis the same way.** `REDIS_URL` wins when it is set, and `REDIS_PASSWORD` / `REDIS_DB` fill in what the URL leaves out; otherwise `REDIS_HOST`, `REDIS_PORT`, `REDIS_PASSWORD` and `REDIS_DB` are used. Until now the API's job queues read `REDIS_URL` while its live updates read the separate settings, the worker's queues read only the separate settings, and perfana-report ignored `REDIS_PASSWORD`, so one deploy could send jobs and live updates to two different Redis servers, or fail to log in to a Redis that has a password. The worker logs which Redis it uses at start-up, with the password masked. **Check your env files when you upgrade:** an older example file shipped `REDIS_URL=redis://localhost:6379` next to `REDIS_HOST`, and that `REDIS_URL` now wins in every service, the worker's queues included.
- **The worker connects to a `rediss://` Redis over TLS**, and sends a user name in the URL as the Redis ACL user, like the API and perfana-report.
- **grafana-sync and perfana-report honour `DB_SSL`**, and the migration container treats `DB_SSL=require` as TLS, like the API and worker already did. If your database refuses plain connections, upgrade them together. With `DB_SSL=true` they now verify the database certificate, so give them the same `DB_SSL_CA` or `DB_SSL_REJECT_UNAUTHORIZED` the API has.
- **`LOG_LEVEL=verbose` no longer stops the worker at boot.** The worker reads `verbose` as `debug` and `log` as `info`, so one env file works for every service, and the API now honours `verbose`.
- **`CORS_ALLOWED_ORIGINS` falls back to `FRONTEND_URL` when unset**, for HTTP and live updates alike, as documented. A schema default made the fallback unreachable before.
- **`JOB_PROGRESS_STALE_THRESHOLD_MS` takes effect.** A value set in the environment was ignored until now.
- **The API refuses to start on a malformed `ENCRYPTION_KEY`**, and logs a warning when it is unset, instead of failing on the first credential it saves.
- **New operator page: Configuration**, in the user guide, listing which variables each service reads and their known limitations.

### Fixed
- **A `REDIS_URL` with the wrong scheme or a raw `%` in its password stops boot with a message naming `REDIS_URL`**, and never prints the password.

### Removed
- **Settings nothing read**: `KEYCLOAK_CLIENT_SECRET`, `KEYCLOAK_POLICY_ENFORCEMENT` and `KEYCLOAK_TOKEN_VALIDATION` on the API (`KEYCLOAK_CLIENT_ID` is now optional), the Grafana database, interval and concurrency settings on grafana-sync and the worker, and `CUSTOM_KEY` / `NEXT_PUBLIC_APP_URL` on the web app. A deploy that still sets them boots normally.

## [0.2.97.135] - 2026-12-07

### Fixed
- **Average All Values and Use Default If No Data now take effect on SLOs added or edited on the system page.** The Add and Edit SLO dialogs saved both options, but the API stored them where the evaluation never read them, so every such SLO was judged as if both were off. Only SLOs inherited from a profile honoured them. The API now writes them to the columns the checks read (`POST`/`PUT /benchmarks` take `averageAll`, `validateWithDefaultIfNoData` and `validateWithDefaultIfNoDataValue`, and still accept the same keys inside `configuration`), and the Edit dialog shows what is actually applied. Migration 1846 copies the options already saved on existing SLOs into those columns. It skips SLOs that came from a profile, and any SLO where the copy would make it identical to another enabled SLO on the same panel (logged as a NOTICE). **Results already stored for past runs do not change**: re-evaluate a run to apply the options to it. "Use Default If No Data" now needs a value, and the API answers 400 without one.
- **An aggregated SLO can be switched back on.** Its dialog had **Disable SLO** and nothing to undo it. It now shows **Enable SLO** for a disabled one, plus an **Enabled** switch that **Update SLO** saves.
- **The Apdex "Too few" tooltip prints the number the minimum is checked against.** It showed the scored executions, while the minimum counts every execution, failed ones included. Results stored before this version still show the old number until the run is re-evaluated.

### Removed
- **The "Apply to analysis timerange only" checkbox in the system page's metric SLO dialogs and in a profile's SLO form.** A metric SLO is always evaluated over the analysis time range, so the box never did anything. The profile form now leaves the field out of its save, so a stored profile SLO keeps its value. Aggregated and Apdex SLOs keep their switch.
- **The View Details button in the SLO table.** It only opened a "not yet implemented" alert; Edit shows the same SLO.

### Changed
- **The "Average All Values" help text says what the option does**: it adds a check on the average, and any single series that misses the threshold still fails the SLO.

## [0.2.97.134] - 2026-12-07

### Changed
- **Only an event's creator, an admin of its team or organization, or a Perfana administrator can change or delete it.** Until now any member of the organization could delete any event, including another user's notes and recorded alerts. Alerts are recorded by Perfana itself, so only an admin can delete them. Everyone else gets a 403 naming who may.
- **An event that names a workload shows only on that workload's runs.** `GET /events/by-test-run/:id` now keeps events of the run's own workload plus events with no workload; the **Add Event** dialog sends the run's workload. Events created earlier carry no workload and still show on every workload of their system and environment.
- **An alert is recorded once per workload, not once per running run.** Two runs of one system and environment used to each list every copy.

### Fixed
- **The Events card is always on the Results tab**, so the first event can be added from it; it shares the page's event list, so adding or deleting an event also updates the Graphs card's markers. Its collapsed view names the most recent event, where it named the oldest.
- **The Create Event dialog's default timestamp is your own wall clock**, where it was UTC shown as local time.
- **A run that has not started shows no events**, instead of every event of its system and environment.
- **Grafana unified-alerting events link to Grafana.** Alertmanager-format alerts carrying a panel or dashboard URL now get **View in Grafana**.
- **Editing an event's title, description or tags updates its Grafana annotations**, not only a timestamp change.
- **Environment Configuration with no baseline run shows "—" instead of the total item count in orange**, and its **ignored** badge counts only ignored keys whose value changed.
- **The Ignore toggle works when the page URL has no `system`/`environment`/`workload` parameters**; the scope comes from the test run.
- **`{perfana-previous-test-run-id}` resolves to the run before this one** (the latest completed run of the same scope that started earlier). It resolved to the newest completed run, so it stayed unresolved on the newest run and pointed forward on older ones.
- **Grafana dashboard links use the connection's Organization ID** instead of `orgId=1`, and the fallback `var-system_under_test` / `var-test_environment` values are URL-encoded. A Tempo trace link keeps an `orgId` written in the tracing URL instead of overwriting it with 1.
- **The collapsed Dashboards card no longer says "Click to load"**; dashboards load on their own, and it says "No dashboards configured" when there are none.

## [0.2.97.133] - 2026-12-03

### Added
- **Open a card's series in another card with one click.** The Graphs, Compare and Trends cards on the Reporting tab have an **Open in…** button that hands every series the card is showing to one of the other two, opens that card and adds them there. Build a set of metrics once in Graphs and see the same set compared against a baseline, or as a trend across runs. The series are added to what the target card already shows; series it already has are not duplicated. On Compare the button appears once a baseline is chosen, because the series list only shows then.

### Fixed
- **A series handed to Compare from Graphs or Trends keeps its Dynatrace host chips.** Those two cards do not store a host dashboard's host labels, so Compare now fills them in from its own Dynatrace dashboard list, including when the series arrives before that list has loaded.

## [0.2.97.132] - 2026-12-03

### Changed
- **Comment and investigation notifications now quote what was said.** A "new comments" post quotes the latest comment, shortened to about 280 characters, with its context: its tag, the item it is about, and, for a reply, the earlier comment's author and an excerpt. An "investigation published" post quotes the conclusion and the first three steps, each with its tag, card and item, and the step's note (or its comment). Slack, Teams and Mattermost all show it. Until now these posts carried no comment text, because a chat channel is often wider than the people who can see the run; everyone in a channel that has **Notify when test run comments are added** on now reads the quoted text, so turn that setting off for a channel where that is not acceptable. Deleted comments are never quoted, and neither is a deleted comment's author when the new comment replies to it.

## [0.2.97.131] - 2026-12-02

### Added
- **`AGGREGATE_RETENTION_DAYS` on the worker: the continuous aggregates behind the run graphs now follow a setting instead of a fixed 90 days.** Default 90, which is what they had; `0` keeps them forever, and the value is never below `SAMPLES_RETENTION_DAYS`, so `SAMPLES_RETENTION_DAYS` above 90 no longer empties the 5-second graphs while their samples still exist. Migration 1845 replaces the native retention policies on the 11 aggregates with a `perfana_drop_aggregate_chunks` wrapper the daily 05:00 UTC retention job calls. It leaves the old policies in place on a database without the `perfana_system` role. Deploy the worker at this version together with the migration: an older worker does not drop aggregate chunks, so once the native policies are gone the aggregates grow until it is upgraded. Aggregate buckets the old 90-day policy already dropped do not come back.

## [0.2.97.130] - 2026-12-02

### Added
- **Data retention can now be switched on for a deploy with users.** The API refuses, with `409 Conflict` and a message naming the purge date, every action that would rebuild a run from raw data that retention has removed: changing its analysis time range or its start/end time, a force re-fetch, and generating, previewing or retrying a report. A bulk analysis-window change skips such runs and lists them as "past data retention", and so does recalculating after a series grouping rule change. The test-runs list's bulk re-fetch shows the API's reason when it refuses. **Recalculate baseline statistics** skips a baseline run whose metric series are gone instead of queuing a job that would do nothing. Stored reports, SLO results, ADAPT verdicts and statistics stay readable, and a plain re-evaluate still works.
- **A run past retention says so.** The test-run page shows a banner naming what was removed and when; Re-fetch and Generate report are disabled with the reason, the analysis-window and start/end-time edits are hidden, and Error Analysis says the error samples were removed instead of "No errors detected". The test-run API returns `samples_purged_at` and `metrics_purged_at`.
- **Operator documentation:** "Set up data retention" under Administration in the user guide.

### Changed
- **Expanding a transaction on a run past retention no longer queues a transaction-rollup repair.** The worker already skips the rollup for such a run, which keeps its stored transaction statistics; the API now stops asking.

## [0.2.97.129] - 2026-12-02

### Added
- **Raw-data retention, off by default.** `SAMPLES_RETENTION_DAYS` (`requests_raw`, `transactions`, `requests_error`) and `METRICS_RETENTION_DAYS` (`ds_metrics`) on the worker drop whole chunks older than that many days, daily at 05:00 UTC, through a new `perfana_drop_chunks` wrapper (migration 1844) that only accepts those four tables and refuses anything within 14 days or past where the continuous aggregates have materialised. Nothing is marked when that wrapper cannot be called. Runs that started before the cutoff are marked (`test_runs.samples_purged_at` / `metrics_purged_at`) before anything is dropped. Their SLO results, ADAPT verdicts, statistics, transaction rollup and generated reports are kept: the statistics, rollup and perf-test rebuilds skip a marked run instead of rebuilding from what is left, a re-evaluate keeps the run's stored SLO results instead of re-checking them against missing data, a force re-fetch skips a metrics-purged run and leaves a samples-purged run's perf-test metrics alone, and the sanity check no longer calls such a run "No metrics data collected". Leave it off on a deploy with users until the follow-up that adds the API guards and the expired states in the web app, and keep `SAMPLES_RETENTION_DAYS` at 90 or below: the continuous aggregates still expire at 90 days.

### Changed
- **Migration 1844 must run before the services start**, because `TestRun` gains two columns and every test-run read selects them.

## [0.2.97.128] - 2026-12-02

### Changed
- **The continuous aggregates are compressed, and four that nothing reads are dropped (migration 1843).** On production the 15 aggregates held 82.5 GB uncompressed, more than the raw tables. `requests_raw_passed_1m/5m` and `transactions_passed_1m/5m` are dropped (~8.1 GB); neither Perfana nor the Grafana TimescaleDB templates read them. The other 11 are compressed once their data is 14 days old (first run at the next 04:00 UTC; 59 MB to 2.8 MB on a dev database), and get 7-day chunks instead of the 70 days they inherited, so the 90-day retention drops a week at a time. Grafana dashboards and the API keep reading them unchanged. Existing 70-day chunks keep their range and age out under the current retention.

## [0.2.97.127] - 2026-12-02

### Changed
- **The transaction and sampler time-series charts take their scenario names from the transaction rollup.** `GET /test-runs/:id/transactions/:name/timeseries` and `.../samplers/:sampler/timeseries` used to read raw `transactions` to find which scenarios the transaction ran under. They now read `test_run_transaction_stats` and `test_run_sampler_stats`, and fall back to raw only for a run that has no rollup rows at all. The charts keep working for runs whose raw data has been removed.
- **The report's Trends section reads each run's averages, percentiles, error rate and count from `test_run_transaction_stats`** instead of aggregating raw `transactions` for every historical run. A run with no rollup rows still uses the raw read. P95 and P99 are now tdigest approximations, within about half a percent of the exact values on the runs checked. A report generated earlier keeps its numbers until it is regenerated.

## [0.2.97.126] - 2026-12-02

### Fixed
- **Links in comment and investigation notifications name the run by its test run id, not its internal uuid.** They now have the same shape as the finished-run link: `/test-runs/<test run id>?system=…&environment=…&workload=…`.
- **The finished-run notification link now opens the right run when the same test run id exists in another system, environment or workload.** It sent `systemUnderTest` and `testEnvironment`, which the test-run page does not read, so the page looked the id up without a scope. All notification links now carry `system`, `environment`, `workload` and `organizationId`.

### Changed
- **Notification links take their host from the API's `FRONTEND_URL`, and `PERFANA_URL` and `NEXT_PUBLIC_APP_URL` on the API are no longer read.** `FRONTEND_URL` is already the web app's address for CORS and Socket.IO. A deploy that set `PERFANA_URL` on the API to an address other than `FRONTEND_URL` should move that value to `FRONTEND_URL`.

## [0.2.97.126] - 2026-12-02

### Security
- **`cross-spawn` updated from 7.0.6 to 7.1.2** for GHSA-ghv9-86vm-4v8m (critical; command injection on Windows when spawning batch files). The advisory failed the web image build's `npm audit --audit-level=critical` gate on main. Lockfile only.

## [0.2.97.125] - 2026-12-02

### Added
- **A notification channel can be copied to another system under test.** The channel's row on the Notifications tab has a **Copy to another system** button; the copy keeps the webhook URL and settings, which the browser never sees, so the copy is done by the API (`POST /api/notifications/channels/:id/copy`). A same-named channel on the target is skipped unless overwrite is chosen. Needs `sut:manage` on both systems. Channels are scoped to a system, so there is no environment or workload to copy to.

## [0.2.97.124] - 2026-11-30

### Added
- **A Loki "Error rate by service" panel: each application's error lines as a share of its own lines.** It is a new starter panel; on a workload that already has the Loki starter panels, press **Add starter panels** again to get it. Error and total line counts are added up across stream mappings before dividing, a minute with lines and no errors reads 0%, and a minute with no lines has no point. Anomaly detection treats a rise as a regression. The panel reads incomparable until baseline runs have collected it.

### Changed
- **Every Loki panel now keeps one series per application, so an application's tab on the Loki card shows that application's own numbers.** A series is named `<application> / <value>` (for example `checkout / error`); a panel split by the connection's service label keeps its plain names, and a panel without a split is named by the application. The merged all-application series are no longer written. Series under the old names, and SLOs, graph presets and report sections that name them, stop matching on new runs, and anomaly detection reads those series as incomparable until the baselines have been collected again. To rebuild an older run with the new names, force a re-fetch while Loki still holds its logs. A level panel with more series than its cap folds the rest per level (`OTHER / error`), so the card's error rate still counts every error line.
- **On "Error lines by service", an application that logs errors when no baseline run did is now a regression rather than incomparable.** Migration 1842 adds that setting to existing workloads' panels. A panel added to a workload that already has runs is judged against 0 on its first runs.

## [0.2.97.123] - 2026-11-30

### Changed
- **The anomaly card shows one short warning for series groups whose members report at different timestamps, not one warning per group.** On a run with several such groups the warnings filled the top of the expanded card and pushed the table down. One group now reads its own message on a single line, several read as a count ("2 series groups have members that report at different timestamps."), and **Details** lists each group with the explanation given once.

## [0.2.97.122] - 2026-11-30

### Fixed
- **Anomaly detection now applies per-series compare settings to series whose names contain a colon.** Most Prometheus legends do (`pod: api`, `api, class: …`). On those series ADAPT ignored the series' own settings and used the panel's: classification, direction, thresholds and Ignore saved for one series had no effect, and the unclassified member-count and sum series that series grouping writes were judged with the panel's direction, so a pod scale-out was reported as a regression while the card showed the series as Unclassified. Runs analysed earlier keep their stored verdicts until they are re-evaluated; a plain re-evaluate is enough.

## [0.2.97.121] - 2026-11-30

### Fixed
- **Importing a SUT that has a tracing service no longer fails.** The export left out the tracing instance a tracing service points at, so the import stopped with a foreign key violation on `tracing_services` and wrote nothing. The instance now travels in the bundle; when this environment already has an instance with the same label, the service uses that one. A bundle exported before this fix still imports, without its tracing services (logged as dropped); re-export it to bring them along.

## [0.2.97.120] - 2026-11-30

### Fixed
- **Deleting an application dashboard with collected metrics no longer fails.** The delete also removed the dashboard's rows from `ds_metrics`, filtering on a column inside the compressed data, so TimescaleDB had to decompress whole chunks and refused once that passed its per-transaction limit (`tuple decompression limit exceeded by operation`). Those rows are now left in place: nothing can reach them once the dashboard is gone, and reclaiming the space is a follow-up sweep.

## [0.2.97.118] - 2026-11-30

### Fixed
- **Report charts with many series show every series' value on hover.** The hover box on a Graphs, Comparisons or Trends chart in a report named at most ten series, always the first ten in legend order, so on a 40-series chart thirty lines had no value anywhere. A chart with more series than one box holds now splits each hover column into up to four stacked areas, and the series are shared across them top to bottom as drawn: pointing lower reads the lower lines, and every series is in one box. Reports generated earlier keep their old charts until regenerated.
- **Saving a graph preset no longer fails on a long description.** The save dialog pre-filled the description by naming the panel once per series, so a busy chart produced more than the 1000 characters the API accepts and the save failed with only a generic toast. Each panel is now named once, the suggestion is cut to fit, and the name and description fields stop at the API's limits with a character counter.

## [0.2.97.117] - 2026-11-30

### Fixed
- **Hovering a chart with many series now shows which line you are on, even when its row is off screen.** On the Graphs, Trends and Compare cards the line nearest the pointer stays bright while the others fade, its name and value appear in the card header beside the time, and its row in the series table is highlighted and scrolled into view. The series table scrolls inside its own box past about ten rows, so the chart and the table fit on one screen. The table's cursor column used to be the only hover readout, and with dozens of series the row for the hovered line sat below the screen; scrolling to it moved the chart away.

## [0.2.97.116] - 2026-11-30

### Changed
- **The request table under an expanded transaction in Performance Analysis can be sorted by any column, and is sorted by request name by default.** Click a header to sort, again to reverse. Controller bands (loop, parallel, conditional) stay one block: their requests sort inside the band, and the band sorts by its controller name, or by where its first request lands for a numeric column. It used to show the requests in test-plan order with no way to re-sort.

## [0.2.97.115] - 2026-11-28

### Added
- **A Loki Logs report section.** It puts the Loki Logs card's findings in a report: the error rate against the baseline (control group, else previous runs) with log, error-line and new-pattern counts, then per-application error rates, the top log patterns marked NEW, and optionally the latest error lines and the Loki panel totals. Levels, rows per table and an application filter are set per section. It reads the analysis snapshot, not Loki, and publishes to Confluence as tables with status lozenges and Explore links.

### Fixed
- **Publishing a report to Confluence no longer fails on a coloured log line.** Control characters and ANSI colour codes, which Confluence's storage format rejects, are stripped from every section on the way out; one such character used to make Confluence refuse the whole page.

## [0.2.97.114] - 2026-11-28

### Fixed
- **The Add Dynatrace Entity dialog no longer locks up after a tag is picked.** Picking a tag re-fetches the hosts carrying it; when that came back empty, the Tag and Value fields disabled themselves while still holding the filter, and only Cancel got out. The picked tag and value now stay selectable and clearable. Tags with a Dynatrace context (`ENVIRONMENT`, `AWS`, `KUBERNETES`, ...) are now offered and filtered as `[CONTEXT]key`, the only form Dynatrace's `tag()` selector matches; the bare key matched no host, which is what emptied the list on instances with imported tags.

## [0.2.97.113] - 2026-11-28

### Added
- **Comment on rows in the Performance Analysis Top 10 lists and Error Analysis tab.** Every row in Top 10 Lists Transactions, Requests and URLs, and every transaction · sampler group in Error Analysis, takes a comment like an Overview transaction row. A Top 10 comment is tied to its list, not just the transaction. A tab holding commented rows shows a comment icon in its label, and **Show in context** opens that tab and scrolls to the row. No API or schema change: the anchors are item keys on the existing `performance` card.

## [0.2.97.112] - 2026-11-28

### Fixed
- **The Loki Logs and Splunk Logs cards show their settings cog only when expanded,** like every other card.

## [0.2.97.111] - 2026-11-27

### Added
- **The Loki Logs card names every log level per application.** On an application's tab, the "Log lines by level" panel shows that application's own lines per level (`info 4,768`), from the run's log snapshot, rather than every application's. Migration 1841 adds `loki_run_services.level_lines`; runs snapshotted earlier show error, warn and "other levels" until they are force-refetched.
- **Panel Explore links follow the application tab.** On an application's tab, each panel's Grafana Explore link queries that application only: its own stream when it has one, otherwise every stream narrowed to it with a label filter. A new `GET /loki/runs/:testRunId/panel-links?service=` route serves them.

### Changed
- **The Loki Logs card shows the whole test run everywhere,** ramp-up and ramp-down included. Panel totals and the error rate now count the run's full window, the same window as the patterns, the latest lines, the Applications table and the Explore links, so an application's tab no longer shows more errors than the All tab. The baseline error rate is the average of each baseline run's own full-run rate (with a control group: all its runs), so the "vs baseline" figure on an existing run changes after this release.

### Fixed
- **Grafana Explore links from the Loki Logs card open the right lines.** They used only the first stream selector, so an application on another stream opened an empty Explore view and panel links counted one application only. They now query every stream in one selector, or the application's own stream. Links from the "(no service_name)" row select the lines without that label instead of every line.
- **Explore links for a sampled log pattern find its lines.** Perfana's own grouping shortens lines and collapses their whitespace, which `|>` can never match; those patterns now link with a regex built from their literal parts. Patterns from Loki's patterns API keep `|>`.
- **The header "Open in Grafana Explore" button opens every stream** of the connection, not just the first.
- An application with no error patterns says "No patterns for this application" instead of "No pattern snapshot for this run".
- The card no longer reads `ds_metrics` without a time bound for a run with no start time, and reads each baseline run within its own window.

## [0.2.97.110] - 2026-11-27

### Added
- **A Loki connection can take its log level from the line itself.** A new **Level parser** setting (None, json or logfmt) sits beside the level label. With json or logfmt, Perfana extracts the level field from each line before counting or filtering on it. That covers JSON or logfmt logs on a Loki that does not attach `detected_level`. The starter panels, the card's error rate, the per-application error rates and the error and warning lines all apply it.
- **Test connection finds where the level is.** It checks the last hour of lines: the configured label first, then `detected_level`, then `| json` and `| logfmt` with that field or `level`. It names the first source on which most lines carry a level, and **Use it** fills in the parser and label. A label carried only by the newest lines, as on a Loki that has just turned on level discovery, does not beat a parser that finds the level on every line.
- **One tab per application in the Loki Logs card.** A tab bar (All, then each application with its error-line count, worst first) replaces selecting a row of the Applications table, which nothing showed was clickable. An application tab shows only that application's KPIs, patterns, lines and service-split panels. The Applications table stays on the All tab, and a row there opens its tab. The 20 applications with the most errors get a tab; the others open from the table.
- **A Baseline picker in the Loki Logs card**, with the Compare card's choices: the run's control group (the default when it has one) or any run of the same workload. The card names the runs it compared with. The error rate, new patterns and per-application baselines all follow the pick. Without a control group and with nothing picked, the card compares with the five previous runs, now for the error rate too, and says so. The Compare card's picker moved into a shared component; it looks and behaves as before.
- **ADAPT classifies the Loki "Error lines by service" panel out of the box** as USE Errors, lower is better, so more error lines than the baseline is a regression that can fail the run. The other starter panels stay unclassified. A row someone already saved, or a template's, is never overwritten; the row appears on the workload's next Loki collection.
- **Cogs on the Loki Logs and Splunk Logs cards** open the system's configuration on the Loki or Splunk tab, scoped to the run's environment and workload, like the other cards.

### Fixed
- **The Loki Logs card no longer reports a 0% error rate it cannot know.** When every line of the level panel is `(none)`, the level label is on none of the run's lines. The card now says so, shows no error rate, and explains how to set the parser. Before, it showed 0% error lines while listing the run's error lines a few rows down.
- **A real Grafana dashboard whose uid starts with `loki-` stays a Grafana dashboard.** Perfana's own Loki placeholder dashboards now use the uid prefix `perfana-loki-`, so dashboards from the Loki mixin (`loki-reads`, `loki-logs`, ...) are no longer hidden from the add-dashboard picker, read as Loki sources by auto-config, or left out of the Refresh dialog's Grafana option. A profile SLO on Loki panels defaults to `^perfana-loki-`.
- **A re-analysis that partly fails keeps the run's stored Loki patterns and lines** instead of replacing them with what the failing pass found. A long log level from a json or logfmt line no longer stops the patterns and lines from being stored.
- **The Loki card's error-rate baseline over the previous runs averages each run's own rate,** so a run with longer buckets no longer counts for more. A baseline picked on one run no longer carries over to the next.
- Loki label-value lookups accept only label names, and creating a panel whose id is taken leaves no dashboard rows behind.
- Migration 1840 adds `loki_configs.level_parser` (default `none`, so existing connections are unchanged). Run it before the API reaches this version. Panels created earlier keep their LogQL, so re-add the two level starter panels after changing the parser, then re-analyse the run.

## [0.2.97.109] - 2026-11-27

### Added
- **Applications in the Loki Logs card.** The card lists every application in the run, by the connection's new **Application label** (default `service_name`), with its lines, error lines, error rate against the same application in the baseline runs, and the number of patterns not seen there; an application missing from every baseline run is marked NEW. Selecting an application narrows the KPIs, the top log patterns, the latest error and warning lines, and the panels split by that label to it. The collapsed card names the application whose error rate rose. A workload with no "Log lines by level" panel now gets its error rate from the same per-application counts.
- Patterns and lines are taken per application at analysis for the 20 applications with the most errors (then most lines). Per-application patterns need the application label to be a stream label, which `service_name` is in Loki 3; lines and counts work with structured metadata or parsed labels too.
- Migration 1839 adds `loki_configs.service_label`, a `service` column on `loki_run_patterns` and `loki_run_samples`, and `loki_run_services`. Run it before the API and worker reach this version; runs analysed earlier show no Applications table until they are re-analysed while Loki still holds their window.

## [0.2.97.108] - 2026-11-27

### Added
- **Loki logs become metrics per test run,** reached through the Loki datasource on a Grafana instance Perfana already has: no Loki address or credentials, and a Viewer service account is enough. A connection is added on the Integrations page by picking the Grafana instance and its Loki datasource; each system maps its streams with label matchers at system, environment or workload level and collects panels written as `$entities` plus LogQL pipeline stages (count, bytes, or sum/avg/max/min/pNN of an unwrapped field, split by a label). Starter panels count lines by level, error lines by service and log volume by service. The series are stored in `ds_metrics` like any other metric, so they take part in ADAPT, SLOs, Graphs, Trends, Compare and reports, and a profile can add an SLO on a Loki panel to every workload through **Loki — all panels**. Collection runs live, at analysis, on gap fill and on force refetch, and the refresh dialog has a Loki checkbox.
- **Loki Logs card in Root Cause Analysis.** Shows the run's error rate against its baseline, the top log patterns with the ones not seen in the baseline runs marked NEW, the latest error and warning lines with their labels, and each panel's series with Grafana Explore links and Open in Graphs / Compare / Trends. Patterns and lines are snapshotted when the run is analysed, so the card keeps them after Loki's retention has dropped the window. Patterns need Loki 3 with the pattern ingester and Grafana 11; without them Perfana groups sampled error lines itself and says so.
- Migration 1838 adds `loki_configs`, `loki_stream_mappings`, `loki_queries`, `loki_run_patterns` and `loki_run_samples`. Run it before the API reaches this version.

## [0.2.97.107] - 2026-11-26

### Fixed
- **A Loki metric query split by a label is stored as one series per label value.** A query such as `sum by (detected_level) (rate({...}[$__interval]))` was stored as a single series. Grafana returns Loki metric results with every value field named `Value` and the series identity only in its labels, and gives it a display name only when the panel has a `legendFormat`; the worker named the series after the field, so every level merged into one. A series with labels and no display name is now named after its labels, e.g. `{detected_level="info"}`. Panels with a `legendFormat` keep their names. A run that already finished needs a **force-refetch** re-evaluate, while Loki still holds its window, to store the split series.

## [0.2.97.106] - 2026-11-26

### Fixed
- **The series pickers recognise a renamed series group again, so Graphs lists its pods.** Since v0.2.97.44 a grouped panel's series are named `<group> (avg)`, `(sum)`, `(max)` and `(count)`, but the pickers looked a group's pods up under the bare group name, which is never listed. So no series was known to be a group: Graphs showed only the group series and none of the pods that v0.2.97.104 was meant to add, and the `N pods` badge and **show pods** switch were missing in Compare and Trends. "Open in Graphs" on a grouped anomaly row now finds that group's pods too.

## [0.2.97.105] - 2026-11-26

### Fixed
- **Grafana panels on a Loki datasource now collect.** The worker sent every Grafana query with a numeric `step`, which Grafana's Loki plugin cannot read, so every Loki query failed with HTTP 500 and the panel stayed empty with nothing in the worker log. The field is no longer sent; Prometheus and InfluxDB queries are unaffected because they never used it. A run that already finished needs a **force-refetch** re-evaluate, while Loki still holds its window, to collect the missing data.

## [0.2.97.104] - 2026-11-26

### Fixed
- **The Graphs card draws a grouped panel's individual pods.** Since v0.2.97.98 the Graphs series picker listed each pod of a panel with a series grouping rule, but a pod you added drew nothing and only the group lines showed. Graphs now loads the pod's own data. Compare, Trends and anomaly detection are unchanged and keep using the groups.

### Changed
- **Graphs lists a grouped panel's pods and its groups together.** You can add a pod such as `api-66547f8465-68wd4`, a group such as `pod: api (avg)`, or both, without the **show groups** switch, which is gone from Graphs. **Select all** on such a panel adds both.
- "Open in Graphs" on a grouped row in anomaly detection still adds that group's pods, and adds nothing once they are all on the chart. A link to a whole dashboard adds the pods and ungrouped series, not the groups.

## [0.2.97.103] - 2026-11-26

### Changed
- **An extra monitored system now picks its profiles by tags, not by profile name.** Each `additionalSutMonitoring` entry in `perfana.yaml` takes an optional `tags` list in place of `profile`. With `tags`, the entry gets the profiles those tags match in the run's organization, the same way a run's own tags work. Without them it keeps the run's profiles. To add dashboards without SLOs, tag a profile that holds only dashboards and use that tag. Needs perfana-cli with `tags` support (perfana-cli#4).
- **A run with no tags of its own still gets its tagged entries.** Before, a run without tags was skipped entirely, extra systems included.
- **The older `profile` key is skipped, not widened.** An entry that still sends `profile` without `tags` (perfana-cli v0.9.0) is accepted, so the test run still starts, but it is skipped with a warning in the grafana-sync log rather than given all of the run's profiles. Replace `profile` with that profile's tag.
- The API rejects a blank tag, an empty `tags` list and an empty `profile`. Each entry takes at most 50 tags of 1 to 100 characters.

## [0.2.97.102] - 2026-11-26

### Added
- **One test run can monitor more systems than the one it is named after.** List extra system-under-test and test-environment pairs in `perfana.yaml` under `test.additionalSutMonitoring` (perfana-cli), for example a shared database or a message broker the test also loads. Perfana adds their profile dashboards, SLOs and series grouping rules to the run's own system and environment, labelled `<dashboard> - <system> <environment>`. No system or environment is created for them.
- **Each entry can name the profile to apply.** Without `profile`, an entry gets the same profiles as the run (the ones its tags match). With `profile`, it gets that profile only, which need not share a tag with the run but must belong to its organization. To add the dashboards without the SLOs, point the entry at a profile that holds only dashboards.
- The names follow the same rule as the run's own: letters, digits, `.`, `_` and `-`, at most 100 characters each. The API rejects a test-run call with an entry that breaks it.
- Removing an entry leaves the dashboards it added, and they keep being collected for later runs of that system and environment until deleted under the system's dashboard settings.
- **Deploy note:** migration 1837 adds `test_runs.additional_sut_monitoring`; run it before deploying the new API and grafana-sync, which fail every test-run read until it has run.

## [0.2.97.101] - 2026-11-26

### Added
- **The MCP server publishes an "analyse a test run" skill.** `@perfana/mcp` serves `skill://perfana/analyze-test-run/SKILL.md` through the MCP Skills extension: a playbook that takes an agent from the verdict (SLO checks, Adapt) through the baseline, config diff and errors to root cause (metrics, traces, profiles, Dynatrace), and on to recording the findings as comments and an investigation. A client that supports skills loads it on its own; others see the tools as before.
- **Every MCP tool carries annotations.** The 25 read tools are marked read-only, so a client can approve them without asking; the five comment and investigation tools are marked as writes that are idempotent and never destructive.

### Changed
- **The MCP server runs on v2 of the MCP TypeScript SDK** (`@modelcontextprotocol/server` 2.4.0 with zod 4, replacing `@modelcontextprotocol/sdk` 1.x), which speaks the 2026-07-28 protocol. It also reports its real package version instead of a hard-coded `0.1.0`.

### Fixed
- **A hung Perfana API call no longer hangs the MCP tool.** Each call gives up after 30 s (`PERFANA_TIMEOUT_MS`) and the tool answers with an error saying which path timed out.

## [0.2.97.100] - 2026-11-25

### Added
- **Compare two time ranges within one test run in the Distributed Tracing and Pyroscope cards.** The tracing card's Traces Diff tab and the Pyroscope card's Diff View gain a **Two time ranges in this run** option beside the baseline-run picker: two range sliders pick a baseline window and a compare window of the same run, which is how to see what changed as a run went on (a slow leak, a cache warming up, a degradation after a ramp). Both sides of the comparison are the current run, so no API change was needed.
- **A comment on a diff tab says what it compared.** A new comment on the tracing card's Traces Diff tab or the Pyroscope Diff View records the baseline run, or the two time ranges of the run, and on the tracing card a short summary of the Compare Traces result on screen (trace counts, average duration against the baseline, likely root causes, new and missing spans, new errors) with the request it was computed for. It shows under the comment, in the report's Comments section and to agents reading the comment. Comments on the other tabs record nothing new.

### Fixed
- **Opening the Pyroscope Diff View in Grafana shows the compared time ranges.** With the Grafana Pyroscope app (2.x), both panels used to open on Grafana's default range (the last 30 minutes), with the compared windows outside them, The link now sets the baseline panel's range (`from`/`to`) and the comparison panel's (`from-2`/`to-2`, `comparisonFrom`/`comparisonTo`) to the two compared windows, for a comparison against another run and for two ranges of one run alike. Verified against app 2.3.1.

## [0.2.97.99] - 2026-11-24

### Fixed
- **Publishing to Confluence under a page path that already exists no longer fails with "A page with this title already exists".** A level of a system's page path, such as `Perfana / reports`, was reused only when it sat directly under the level above, so on Data Center a `Perfana` page made in the UI (which sits under the space homepage) was missed and created again. The space's only page with that title is now used, as long as it sits below the connection's parent page. A report whose title already names a page Perfana published under the same parent updates that page instead of failing; a page written by hand is never overwritten.
- **Charts attached to a Confluence Data Center page load again.** Uploading several charts in one request failed with "Must have the same number of attachment files and minorEdits flag".

## [0.2.97.98] - 2026-11-24

### Changed
- **Graphs plots a grouped panel's individual pods, not its groups.** On a panel with a series grouping rule, the Graphs card's series picker now lists the raw series (each pod) by default, with **show groups** to pick a group such as `pod: api (avg)` instead. Groups exist so runs with different pod names can be compared, which is what Compare, Trends and anomaly detection keep using; one run's chart shows what each pod did. "Open in Graphs" on a grouped series in anomaly detection adds that group's pods. Graph presets saved with a group name still draw the group.

## [0.2.97.97] - 2026-11-24

### Added
- **Publish each system's reports under its own Confluence page.** A new **Confluence** tab in a system's configuration, shown once a Confluence connection exists, takes a page path per connection, such as `Performance / Payment API / Load tests`. Reports of that system are then published under that path, below the connection's own parent page, and levels that do not exist yet are created on the next publish. A level is reused only when it sits directly under the level above, so a same-titled page elsewhere in the space is never taken over. Leaving the field empty publishes under the connection's parent page as before. A report that was published earlier keeps its page where it is, and republishing it creates no pages. CI can set it with `PATCH /api/systems-under-test/:id` and `confluence_parent_pages`.

### Fixed
- **Publishing to Confluence Data Center no longer fails with "Confluence answered HTTP 405".** The charts were uploaded with a call only Confluence Cloud accepts; Data Center now gets its own upload, which also replaces the charts of a page published before. A Confluence error that carries no reason of its own now names the request that was refused.
- **Reloading a system's configuration page on the ADAPT Settings tab opens that tab again** instead of Grafana dashboards. A `?tab=` link to any tab now opens it.
- **A system settings change the API refuses now says why.** `PATCH /api/systems-under-test/:id` returns the refusal's own status and message, such as a 400 naming the invalid field, instead of a 500 reading "Failed to update system under test".

## [0.2.97.96] - 2026-11-23

### Added
- **Change a test run's start and end time from the UI.** "Change start / end time" under Timing Information in the expanded test run details takes a corrected start, end or both, for a run whose recorded window is wrong (a load generator clock that was off, a late completion call). Saving updates the run's duration and re-collects every metric source for the new window, then re-runs statistics, SLO checks and anomaly detection. Only a completed run can be changed, and it needs permission to edit the run. While an analysis is running for the same workload the change is refused with 409, so try again when it has finished. CI can do the same with `PUT /api/test-runs/:id/time-range`.

### Changed
- **Metrics outside a run's start and end no longer count in its metric statistics.** A dashboard metric sample (Grafana, Dynatrace, Splunk or the performance test panels) recorded before the start or after the end of a run is now always left out of the run's metric statistics, the SLO checks built on them and anomaly detection, whatever the analysis start and end offsets are. Before, a sample after the end still counted when no end offset was set, which is what a run whose end time was moved earlier, or a run closed by stale detection, would carry. Transaction totals in Performance Analysis and percentile or Apdex SLOs still read the raw requests with an hour of tolerance either side of the run for late-arriving data, so a run narrowed by less than an hour still counts its old tail there. Runs are affected the next time their statistics are recalculated, so on a workload with no end offset the figures and verdicts of older runs and their baselines can shift slightly until those runs are recalculated.

## [0.2.97.95] - 2026-11-23

### Added
- **Publish a generated report to Confluence.** "Publish to Confluence" in a report's share menu turns the report into a Confluence page, with its charts attached as images, tables kept as tables and collapsible groups as expand sections. Publishing the same report again updates that page as a new version, and "Open Confluence page" takes you there. CI can do the same with `POST /api/confluence/reports/:reportId/publish`. It needs the same permission as sharing the report.
- **Connect Confluence Cloud or Data Center on the Integrations page.** A connection names the site, the space and optionally a parent page. Cloud uses an Atlassian account email with an API token, and Data Center 7.9 or later uses a personal access token. The token is stored encrypted and shown masked, the connection can go through the organization's proxy, and "Test connection" checks that the space is reachable. A report can only be published with a connection of its own organization.

### Changed
- **Integration card titles wrap** instead of pushing the expand button off the card.
- **Upgrading: run the database migrations before starting the new API.** Migration 1835 adds the Confluence connections table and four columns on generated reports; an API started first fails every report read until it has run.

## [0.2.97.94] - 2026-11-21

### Fixed
- **No empty slot on the Root Cause Analysis tab for an integration that is not set up.** A run without Dynatrace, Distributed tracing or Splunk left a blank card-sized gap with a comment button where that card would be. The slot is now gone and the remaining cards close up.

## [0.2.97.93] - 2026-11-21

### Added
- **An AI agent can pin a comment to an Anomaly detection row, a tracing service or a Pyroscope diff.** Through the Perfana MCP server an agent's comment can now name one Adapt result, a Distributed tracing service with its scenario, transaction and request filters, or a Pyroscope application and profiler in single or diff view. Opening the comment, or a step of an investigation built from it, opens that card on that row, tab or comparison instead of only on the card. The server checks the item exists for the run and answers with an error that lists what it does have, for example the series on that panel or the services that run traces.
- **The MCP Adapt results name the row to comment on.** `get_adapt_results` now returns each regression's dashboard and panel id, which is what the new Anomaly detection anchor takes.

## [0.2.97.92] - 2026-11-21

### Added
- **Tag a comment thread with its role in an analysis.** A root comment can be tagged Symptom, Hypothesis, Evidence, Ruled out, Root cause or Action. The tag shows as a chip on the thread, filters the run's comments, and is printed in the report's Comments section.
- **Comment on a single configuration item or dashboard tile.** The Configuration and Dashboards cards take comments per row. Opening such a comment shows only that item, whatever filters were set, with "Show all" to get your own view back. A configuration comment remembers which run it was compared with, can put that comparison back, and the report prints it under the comment.
- **Walk a reader through an analysis as an investigation.** "Add to investigation" on a comment collects comments into an ordered walk with a title, a note per step and a conclusion. Reorder steps by dragging or with "Suggest order", then publish. A reader steps through it from a bar at the bottom of the page. Each step opens its card, row or chart view and its thread, and Exit puts every card back as it was. Investigations show unread badges, are announced once to the system's comment channels when published, can be printed in a report with the Comments section's new "Investigations" layout, and travel with an exported system. A comment that is a step in an investigation is hidden rather than removed when deleted, and the delete confirmation names the investigations it is in.
- **Let an AI agent leave its analysis on the run.** An API key created with "Allow writing comments (for an AI agent)" can post, reply to and edit its own comments through the Perfana MCP server, pinned to a transaction, configuration item, dashboard, SLO result, card or numbered graph marker, and can draft an investigation from them. Everything an agent writes carries an AI chip with the key's description as author, is never announced to chat channels, and is capped at 100 comments, 200 replies and 10 investigations per key per run; a retried call does not post twice. An agent's investigation is labelled "AI draft · not reviewed" until any user who may comment on the run reviews and publishes it; it then reads "proposed by <agent>, published by <reviewer>" on the page, in reports and in the channel post. An agent can never delete or publish anything.

### Changed
- **A run's comments open from an icon in the header instead of a Results card.** The comments icon shows the total and turns red while there are comments you have not read, for example "5 unread (3 from AI)". It opens a dialog with all comments, filters, Next unread and Show in context, and a second tab for the run's investigations.
- **Upgrading: run the database migrations before starting the new API.** Migrations 1829 to 1834 add the columns and tables these features read; an API started first fails every comment and investigation read until they have run.

## [0.2.97.91] - 2026-11-20

### Fixed
- **Systems exported by an older Perfana import again.** Importing a bundle exported before a column was added failed with "null value in column … violates not-null constraint" and imported nothing. Since 0.2.97.89 that was every older bundle that contained a notification channel. A column the bundle does not have now takes its default value.
- **Top 10 throughput matches the throughput graph.** With the analysis time range on, the Top 10 transactions, requests and URLs lists divided the window's executions by the length of the whole run, so a run with a long ramp-down read about a third too low (133/s for a transaction the graph shows at 199/s). The report's Top 10 Lists section and the MCP performance rankings had the same problem, and the report's URL and transaction throughput columns left the ramp-down in the divisor. All of them now divide by the analysis window. A report generated earlier keeps its old numbers until it is regenerated.

## [0.2.97.90] - 2026-11-20

### Fixed
- **Profile SLOs on performance-test scenarios now follow the scenarios the run actually has.** A profile SLO that targets the performance-test scenario dashboards used to be added for every scenario any earlier run of the system had used, because those dashboards are kept after the run that created them. It is now added only for scenarios the current run has data for. A scenario that starts reporting later in the run gets its SLO on the next sync, within a few minutes. SLOs already created for old scenarios are left in place.

## [0.2.97.89] - 2026-11-20

### Added
- **Get a chat message when someone comments on a test run.** A Slack, Teams or Mattermost channel of a system can now be set to "Notify when test run comments are added". Comments that arrive close together become one message, sent about two minutes after the first, saying how many there are, who wrote the latest and on which card, with a link straight to it. The message never contains the comment text. Deleted comments are not announced, and neither are comments that existed before this version. If the chat service is down, Perfana tries again every 5 minutes for up to an hour.
- **Put a run's discussion in a report.** A new "Comments" report section lists the run's comment threads grouped by card, with author and time, optionally limited to some cards. Each numbered graph marker is printed on its chart, drawn over the range its author was looking at, with the marker's number at its moment.
- **Exported systems carry their comments.** Exporting a system now includes the comments on its test runs. Imported comments are never announced to the target's chat channels, and who has read what stays behind.

### Fixed
- **Organization admins can delete other people's comments from the comment panel.** The API already allowed it, but the panel only offered Delete on your own comments. Edit stays with the author.

## [0.2.97.88] - 2026-11-20

### Added
- **Pin a numbered marker to a moment on a Graphs chart.** "+ add marker" on the Graphs card drops a pending pin you move by clicking the chart, or one bucket at a time with the arrow buttons, and posts it with a comment. Each marker gets the next number for its run, is drawn as a dashed line with a numbered pin above the chart, and stacks with others on the same moment. Clicking a pin opens its thread; a deleted marker stays greyed with its number.
- **Comments on Graphs, Trends and Compare remember the view they were written on.** A new comment records the card's series, plus the zoom and axis mode on Graphs, the time range and aggregation on Trends, and the baseline on Compare. "Restore view" in the thread, or a link to the comment, puts that view back, with Undo. A Trends comment written on "Last week" restores the week its author saw, not the week before today.

### Changed
- **A collapsed comment shows its text on up to three lines.** The author, time, marker time or row, the text and the reply count each get their own line, instead of one line cut off after a few words.

### Fixed
- **Opening a card's comments no longer resets the card.** The card lost its own state as the panel opened: the Graphs chart emptied, and any card dropped expanded rows or picker choices.
- **Graph presets with Splunk series can be saved.** A preset that included a series from a Splunk panel was refused.

## [0.2.97.87] - 2026-11-20

### Added
- **Comment on any card of a test run, and reply in threads.** Every card on the test-run page has a comment panel that opens beside the card when it is expanded. Comments can be replied to, edited by their author, and deleted by their author or an organization admin; a comment with replies keeps its thread when deleted. Other people's new comments arrive live while the page is open.
- **See unread comments at a glance.** A card with comments shows a badge, also when collapsed: red with the number of comments you have not read yet, grey with the total once you have. The test-run list shows the same badge per run, and clicking it opens the run on the first card with unread comments. A button beside the tabs jumps to the next card with unread comments.
- **Comment on a specific row or section of a card.** SLO rows, anomaly-detection rows and Performance Analysis transactions, Dynatrace hosts and services, distributed-tracing services, Pyroscope profilers and Splunk panels take comments of their own. Opening such a comment switches to the right tab, page or host, expands the row and scrolls to it. A distributed-tracing comment also restores the scenario, transaction and sampler it was written under, and a Pyroscope comment the single or diff view.
- **Link straight to a comment.** A link to a comment opens the run on that card with the comment highlighted.

### Changed
- **Live test-run updates are limited to the people who can open the run.** The live channel for one test run now refuses organization members who are not in a team that restricts its resources, the same rule that already applied to opening the run.

## [0.2.97.86] - 2026-11-20

### Added
- **Open a Splunk panel in the Graphs, Compare or Trends card.** Each panel on the Splunk Logs card that has data now has a ⋮ menu with Open in Graphs, Open in Compare and Open in Trends, the same menu the other cards offer. It adds every series on that panel to the chosen card, on the same page or, with the trailing icon, in a new tab.

### Changed
- **The System, Environment and Workload filters on the test runs list are sorted A–Z ignoring case, and you can type to narrow them.** Each filter is now a search field: start typing to find a system, environment or workload, and clear it to go back to all. A filter set from a shared link shows straight away, before the list of values has loaded.

## [0.2.97.85] - 2026-11-19

### Fixed
- **A Splunk panel whose search returns rows now plots them, whatever format Splunk would otherwise send its timestamps in.** Perfana read each timechart row's `_time` as Splunk formatted it, and dropped every row whose timestamp it could not parse. A panel could therefore get hundreds of rows back from Splunk, collect nothing, and log only `returned no data`. Perfana now asks Splunk for `_time` as epoch seconds on every search, and still reads an ISO timestamp. A run that collected nothing for such a panel needs a force-refetch re-evaluate while Splunk still holds the data.
- **When Splunk's `_time` still cannot be read, the log says so.** If a Splunk instance ignores the requested time format, the worker warning and the Splunk tab preview now quote the `_time` value Perfana could not read, instead of reporting an empty window.

## [0.2.97.84] - 2026-11-19

### Fixed
- **Notification webhook URLs saved before encryption are now encrypted too.** When notification channels were scoped to organizations (#752), a channel's webhook URL started being encrypted, but only when someone saved the channel, so every existing Slack, Teams or Mattermost URL stayed readable in the database, in backups and in system exports. The API now encrypts them when it starts. It first checks that `ENCRYPTION_KEY` can decrypt a credential Perfana already stores (a Grafana, Dynatrace, Splunk or proxy credential, or an encrypted channel), because encrypting under the wrong key would make the URL unreadable for good. When nothing can confirm the key, the URLs are left as they are and encrypted the next time each channel is saved. Every start logs how many URLs it found and encrypted.
- **Saving a notification channel without a usable `ENCRYPTION_KEY` says so.** Creating or editing a channel on a deployment where the key is missing or malformed failed with a generic 500. It now answers 503, saying the key is missing or invalid on the API. This applies to every edit, renaming or switching a channel on or off included, because the save re-encrypts the stored URL.
- **A notification whose webhook URL cannot be decrypted fails with a reason.** After a change of `ENCRYPTION_KEY`, or a system imported from an environment with a different key, Perfana posted the unreadable value and the send failed as "Invalid URL", with the real cause logged only at debug level. The send, and the channel's test button, now report that the key is missing or differs and that the URL needs to be re-entered or the key restored.

## [0.2.97.83] - 2026-11-19

### Added
- **"Splunk — all panels" profile SLO.** The profile's Service Level Objectives tab can now add a check to a Splunk panel on every workload, the way "Performance test metrics — every scenario" and "Dynatrace — all hosts" do for scenarios and hosts. Pick the entry, pick a panel title from the Splunk panels already in use in your organization (or a starter panel), and set the threshold. Each matching test run adds the check to that workload's Splunk panel with that title, including panels added later. A workload with no panel of that title gets no check. Provisioning accepts it as `source: splunk-panels`, keyed on `panel.title`.

### Changed
- **The profile SLO dialog offers "Dynatrace — all hosts" only when a Dynatrace connection exists, and "Splunk — all panels" only when a Splunk connection exists.** An SLO that already targets one of them stays editable after its connection is removed.

## [0.2.97.82] - 2026-11-19

### Fixed
- **A Splunk panel that gets rows but nothing to plot now says why.** A timechart split by a field the events do not have (for example a log-level field Splunk does not extract for that sourcetype) returns one row per time bucket with only the time columns, so the panel collected nothing while the log said only `returned no data`. The worker now logs a warning naming the field and the columns Splunk returned, and the panel preview on the Splunk tab shows the same explanation instead of "No events in the last hour". The debug line for each search also lists the returned columns.

## [0.2.97.81] - 2026-11-18

### Fixed
- **Zabbix panels collect data when a dashboard variable is set to All.** Perfana substitutes a panel's template variables itself before it asks Grafana for the data, and Grafana does not apply the Zabbix plugin's own rule on that path. So a Zabbix filter such as `$Group` reached the plugin as the literal `$__all`, or as `.*`, and the plugin read either as an exact group name and matched nothing. Perfana now applies the plugin's rule to Zabbix queries, as Grafana does in the browser: "All" (stored as `All` or `$__all`) matches everything, a concrete value matches only itself even when it contains dots, and a filter with text around the variable, such as `$Disk: Disk read rate`, works too. Each query on a Mixed panel is handled according to its own datasource. A run that collected nothing for these panels needs a force-refetch re-evaluate, while Zabbix still holds the data.
- **A repeating panel over an "All" variable** now uses the variable's own *All value* as well, rather than always `.*`.

### Changed
- **"All" uses the variable's custom *All value* when the dashboard sets one, for every datasource.** Before, a variable set to All in Perfana was always sent as `.*`, and one stored as `$__all` was sent literally. Grafana uses the custom All value, and Perfana now does the same. On a Prometheus or InfluxDB dashboard whose variable has a custom All value other than `.*`, the queries for new runs change accordingly, which can change the series that anomaly detection compares against older runs.

### Notes
- A value already written as a regex in the application dashboard (`/.../`, or `.*`) is passed to Zabbix as written, so dashboards set up that way keep working.
- "All" without a custom All value is sent as `.*`, which can match more hosts or items than the variable's option list in Grafana.
- A Grafana 8 dashboard that names its Zabbix datasource by name rather than uid is not recognised as Zabbix, and keeps the old behaviour.

## [0.2.97.80] - 2026-11-18

### Fixed
- **Splunk collection sends the time range the way Splunk Web does.** Live and analysis collection asked Splunk for each panel with the run window written into the search text as epoch seconds (`earliest=… latest=…`). A real Splunk answered with no rows, so every tick logged `returned no data` and the run stored nothing, while *Open in Splunk*, which passes the same window through the time picker, showed the data. Perfana now sends the range as the export endpoint's `earliest_time` / `latest_time` parameters. This has been checked against the local Splunk mock only; confirm on the next live run that the `returned no data` lines stop. The panel preview's field list uses the same parameters. A run that was collected empty needs a force-refetch re-evaluate, while Splunk still holds its logs.

### Changed
- **Saving a panel refuses more ways of setting a time range.** Perfana sets each panel's time range from the test run, so the Splunk tab already refused `earliest=` and `latest=` in a panel filter. It now also refuses `_index_earliest`, `starttime`, `endtime` and Splunk's older `*ago` spellings, and the message names the one it found: `Leave out the time modifier "<name>"`. The check runs when a panel is saved or previewed, on the search part of the filter only, so `| eval endtime=...` and dotted fields such as `json.latest=` are allowed (saving used to refuse `earliest`/`latest` anywhere in the filter). Panels that are already saved keep collecting as before.

### Added
- **Splunk in the user guide.** docs.perfana.io now has a *Connect Splunk* page under Integrations. It covers connecting Splunk for the organization (management URL on port 8089, token or username and password, Splunk Cloud prerequisites), choosing log sources and panels on a system's Splunk tab, where the log metrics show up, and troubleshooting.

## [0.2.97.79] - 2026-11-18

### Fixed
- **The series grouping dialog warns about the right SLOs.** Since v0.2.97.78 SLOs on a grouped panel judge each pod, so the dialog's warning that an SLO matching pods "will match nothing after grouping" was false. It now warns about the SLOs that do break: a match pattern that selects only group names, such as `^api$` or `\(avg\)$`, which matches no pod and judges nothing.

## [0.2.97.78] - 2026-11-18

### Fixed
- **SLOs on a series-grouped panel are judged per pod again.** On a panel with a series grouping rule (for example per-pod series grouped into `pod: api (avg/sum/max/count)`), every SLO was evaluated against the grouped series instead of the pods, so a threshold meant for one pod was compared with a sum or a pod count and failed. SLOs now judge each raw series, as they do on an ungrouped panel, while anomaly detection keeps comparing the groups. A re-evaluate scoped to a single group series (`pod: api (avg)`) still judges that series.

### Notes
- Stored SLO results change only when a run is evaluated again: re-evaluate a run to replace its grouped-series verdicts.
- The per-pod statistics are computed during the SLO check from the run's metrics, in one read per run however many SLOs sit on grouped panels.
- An SLO whose *match pattern* was written against group names (`\(avg\)$`) now sees pod names and matches nothing, which reads as "could not be evaluated". Update such a pattern to match the pods.

## [0.2.97.77] - 2026-11-18

### Added
- **Series grouping rules on a profile.** A profile dashboard now has a *Series grouping* section, like a system's Grafana dashboard: pick a panel (or all panels), a pattern and the series each group should produce. Perfana creates the rule on every system the profile applies to, for the workload of each matching run, so per-pod series line up across deployments without setting up each system by hand.
- **Profile rules stay in step with their copies.** Editing, disabling or deleting a profile rule changes every copy nobody has edited on the system's own dashboard settings. A copy someone edited there keeps their version and is marked *From profile (edited)*; an untouched one is marked *From profile*. A rule already on a panel, made by hand or by another profile, is never replaced.
- **Re-pointing a profile dashboard at another Grafana dashboard** (or the same dashboard on another Grafana instance) removes the copies its rules made and disables its single-panel rules, whose panel ids came from the old dashboard. Re-enable each after checking its panel.
- `GET/POST/PUT/DELETE /api/profiles/:id/dashboards/:dashboardId/grouping-rules`, for provisioning rules from CI. Writes need org-admin in the profile's organization.

### Changed
- **Deleting a profile now also deletes its dashboards' series grouping rules**, so a profile created later under the same name starts without them.

### Notes
- Run the database migration before rolling out the API: an API on this version fails the series grouping endpoints until migration 1826 has run.
- A profile rule applies from each run's next analysis, and nothing is recalculated for you; use the anomaly card's recalculate notice if earlier runs should be compared with it. To keep a profile rule off one workload, disable its copy rather than deleting it: a deleted copy comes back on the profile's next matching run.

## [0.2.97.76] - 2026-11-18

### Fixed
- **Grouped series appear in the series pickers again.** Since v0.2.97.44 the Compare, Graphs and Trends pickers offered a grouped panel's raw pod series (`pod: api-66547f8465-68wd4`) instead of its grouped series (`pod: api (avg)`, `(sum)`, `(max)`, `(count)`). The raw pods have no statistics, so the Compare card had nothing to compare them with. Anomaly detection was unaffected: the worker computes and stores the grouped series itself. The cause was a stray comma in the API's group lookup query, which Postgres rejected, and the lookup read the error as "nothing grouped". Charts and report sections that draw a group from its pods were affected the same way.
- **A failed group lookup is now logged at ERROR and names the panel.** It used to log a WARN with no context, which is how this went unnoticed for weeks.
- **With `DB_ENABLE_RLS_ROLE=true`, a failed group lookup no longer fails the whole request.** The failed statement used to abort the request's transaction, so the next query answered 500 with `current transaction is aborted`. Lookups in a request now run one at a time, each under its own savepoint, and fall back to ungrouped series as intended. This also covers the report's Comparisons section, which reads the current and baseline runs at the same time. Deploys with the setting off (the default) were not affected.

## [0.2.97.75] - 2026-11-18

### Fixed
- **A run collected live is re-read from Splunk at analysis.** Splunk indexes events minutes late, and the analysis of a run whose Splunk data was collected live used to skip Splunk entirely, so anything that arrived after the live ticks' 5-minute lookback was never collected. The panels read empty while the same search in Splunk Web showed events. Analysis now runs one whole-run search per panel and overwrites the live buckets with complete counts. It does this only for a run that ended in the last 24 hours, because an older run's chunks may be compressed. Recover an older run with a force re-fetch.
- **A Splunk export whose answer is marked preview is no longer read as no data.** A transforming search streams interim preview result sets, and the parser kept only rows marked final. When no final row arrives, it now uses the last preview set instead of dropping everything.

### Added
- **Every Splunk search is logged at debug level**, with the exact SPL sent and what came back (lines, final rows, preview rows, duration). This covers both the worker's collection and the API's panel preview. Set `LOG_LEVEL=debug` on the worker to see it. A panel whose search returns no points also logs its window and search at info level.

## [0.2.97.74] - 2026-11-17

### Fixed
- **A failed Splunk connection test now says why.** It used to answer with Node's bare `fetch failed` plus a Splunk Cloud hint, even for an on-prem host. It now names the network error code with a hint for it: a hostname that does not resolve, a refused port, a timeout behind a firewall or a missing proxy, an untrusted certificate (Splunk ships a self-signed one on 8089; add the CA through `NODE_EXTRA_CA_CERTS`), or plain http against a TLS port. The Splunk Cloud hint appears only for `splunkcloud.com` and `cloud.splunk.com` hosts.
- **A failed connection test is now logged.** perfana-api writes a WARN naming the host and the cause, and the worker logs the cause per failing Splunk panel. The full cause, including the resolved address, goes to the server log only. The response carries just the error code and hint, so testing a connection cannot be used to map internal addresses. Logged hosts drop any `user:password@`, and the cause is built from structured error fields, never message text.

## [0.2.97.73] - 2026-11-17

### Changed
- **Auto-config no longer adds a template dashboard whose datasource has never heard of the run's system or environment.** A template that only uses `$system_under_test` and `$test_environment` used to be added to every system its profile's tags matched, even when its panels could never return data for it. Before adding a template, grafana-sync now runs the template's own `system_under_test` / `test_environment` query variables and skips the template, with a warning naming it, when the datasource answers and the run's value is not in the answer. The comparison ignores case.
- **The check only ever skips on a clean answer.** It lets the template through, as before, whenever it cannot trust what it got back: a Grafana error, a datasource it cannot query, a Prometheus variable that is not `label_values(<metric>, <label>)`, a query that still references another variable such as `$namespace`, a variable with a Grafana regex, a hardcoded override with several values, `All` or pattern characters, or a variable that is not a query at all. Templates whose system and environment variables are constants, or absent, are unaffected.
- An application dashboard that already exists for a skipped system/environment is left alone: it is not removed, it just stops receiving variable updates while its template is skipped.

### Fixed
- A Prometheus template variable written with spaces around its label, such as `label_values(up, system )`, now gets its values in auto-config. The padded label name matched no series, so the variable came back empty.

## [0.2.97.72] - 2026-11-17

### Added
- **Splunk log metrics.** Splunk log events now become per-run metrics in `ds_metrics`, so ADAPT, SLOs, Graphs, Trends, Compare and reports cover them like any other source. Add a connection on Integrations (token or basic auth). On a system's new Splunk tab, map indexes, sourcetypes and hosts to the system, an environment or a workload, then add panels with a one-hour preview. Collection runs on the live ticks, in gap retries, as a full-path analyze stage and in force-refetch / missing-data re-evaluates. A Splunk Logs card on the Root Cause Analysis tab shows error events, per-panel totals, the peak per bucket and Open in Splunk links. It reads stored statistics only and never queries Splunk. Every search runs the mapped sources first and your filter after `| search`, so a filter can only narrow it. Filters go through a quote-aware command allowlist. Migration 1825 adds `splunk_configs`, `splunk_entity_mappings` and `splunk_queries`, all with RLS. Spec: `docs/reference/Features/Splunk Log Metrics (spec).md`.
- **Splunk in Re-fetch Missing Data.** The dialog has a Splunk checkbox, and `POST /data/refresh/available-sources` returns `splunk`.

### Fixed (found in review, before release)
- A panel that uses a labelled `$entities[backend]` reference can be saved. The filter check used to read its brackets as a subsearch.
- A single-quoted field name can no longer hide a pipe from the command allowlist.
- One failing Splunk panel no longer fails the whole live tick. Failing it re-searched the whole run every minute and left the source at 0% coverage. The force refetch still refuses to mark the source complete while any panel errors.
- A Splunk failure no longer aborts the whole analysis. The full-path stage no longer creates the first collection-status row, which would have made later re-analyses skip Grafana and Dynatrace collection.
- The Splunk bucket size comes from `planned_duration`. It used to come from `end_time`, which moves during a live run and left rows on mixed time grids.
- Renaming a Splunk query's dashboard is no longer accepted. The rename used to detach the panel from its dashboard.
- Changing or deleting a connection clears its cached source discovery.
- Copying another organization's mapping answers 404 instead of a skip count.
- Splunk placeholder dashboards no longer count as Grafana in the refresh dialog.
- The Splunk tab shows an error instead of spinning forever when loading connections fails.
- SUT export and import include the Splunk tables.

## [0.2.97.71] - 2026-11-12

### Added
- **A profile's description and tags can now be edited.** Every profile that is not provisioned has an edit action on the Profiles settings page, so changing what a profile provisions no longer means deleting it and creating it again. The tags field suggests tags your other profiles already use. The three tags the profiles page has always hidden (`perfana`, `perfana-template`, `no-anomaly-detection`) stay hidden and are kept on save, so an edit cannot drop a tag the dialog never showed you — and every tag is kept exactly as stored, because Perfana matches a run's tags against a profile's character for character, so `ACME` and `acme` are two different tags. Only a tag you type yourself is tidied up.
- **A new profile can be given tags as it is created**, in the same dialog. Until now a profile could only be tagged through the API.
- **A profile's name is read-only when editing, and says why.** Its dashboards and deep links reference a profile by name with no database link between them, so a rename would leave both behind with nothing pointing at them and no error at all. Renaming needs server-side work and is tracked as follow-up.

## [0.2.97.70] - 2026-11-11

### Fixed
- **Live metrics collection no longer stops dead on a dashboard whose panels have no legend format.** A Grafana panel that gives its queries no `legendFormat` is named by Grafana after the query's whole label set, which on an ordinary Kubernetes scrape runs past the 255-character limit Perfana stores a series name in. The live collector rejected the whole batch for that source and retried it every scheduler cycle for the rest of the run, collecting nothing — while the same dashboard collected fine during an analysis, because only that path shortened the name. Both now shorten it the same way, from one definition, so a run keeps collecting.
- **Perfana now tells you which panel to fix.** Shortening a series name can merge two series into one, because the name is part of what identifies a data point — so the worker log names the panel and the column instead of truncating in silence: `Give these a legendFormat in Grafana: metric_name on panel 26 "Configured Maximum Heap Size" of "Open Liberty - acc"`. It lists up to ten panels and says how many more it did not list.
- **A panel whose series only differ past that limit no longer fails an analysis.** Shortening such names makes them identical, and two identical data points in one write are rejected outright by the database. The writers now keep one of each — the last value wins — instead of losing the whole batch. This is reachable on a `topk()` panel whose distinguishing label is a long method signature or URL.
- A series name containing an emoji or other astral character is no longer stored mangled when it has to be shortened; the character is dropped whole rather than cut in half.

### Changed
- Documented the legend-format requirement where you set a Grafana integration up, with the log line to look for when a name was shortened. Series grouping gained the same note, because a rule can only group a pod out of a name that contains one.

## [0.2.97.69] - 2026-11-11

### Fixed
- **A variable value typed in the Add or Edit dashboard dialog is no longer lost when you don't press Enter.** Text left in a templating variable's field was dropped, so clicking **Add Dashboard** or **Update Configuration** straight after typing stored the variable empty. The value is now kept as soon as you leave the field.

- **A variable that depends on another one gets its values.** A query such as `label_values(jvm_uptime_seconds{namespace=~"$namespace"}, job)` was sent to Grafana with a literal `$namespace`, because the dialog asks for every variable's values before anything is picked, so it matched nothing and the dropdown stayed empty. A variable with no value yet, or set to All, now matches anything (`.*`), as Grafana does for an All variable, and `${var}`, `${var:format}` and `[[var]]` references are filled in too.
- **Constant and interval variables offer their value.** Their values come from the variable's `query` when no options list was stored, which is the usual case, so a constant such as `maxHeapUsageProjection` no longer comes up empty.

### Changed
- **The dashboard dialogs say why a variable has no values to pick from.** When Perfana cannot look values up in Grafana, the field now shows the reason under it (for example "Grafana refused the request (HTTP 401); check the instance's credentials", "Grafana could not be reached", "the variable has no datasource configured in Grafana", or "values cannot be looked up from a datasource of type \"elasticsearch\"") instead of the same "No options found" text for every case. A variable that Grafana answered with no values says that instead. `POST /api/grafana/dashboards/variable-values` now answers 400 with the reason in `message` for these cases, where it used to answer 200 with an empty list. The message carries only Perfana's own wording: Grafana's response body is logged, never returned, and a dashboard you cannot access is reported the same as one that does not exist. A picked value that could break out of the variable's query (a quote, backslash, `;`, `|`, brace or control character) is refused with a message instead of being sent to Grafana; it was pasted in raw before, with Perfana's Grafana credentials.


## [0.2.97.68] - 2026-11-11

### Added
- **Perfana can connect to Grafana with a username and password.** The Grafana integration dialog has always offered Username and Password beside API Key, and has always stored them (encrypted, and masked when read back) — but nothing ever sent them, so an instance configured that way could not be reached at all and its panels collected nothing. They work now, everywhere Perfana calls Grafana: metrics collection and the worker's panel queries, dashboard discovery and push, folder creation, variable values, datasource lookups and event annotations. An API key still wins whenever one is set, so nothing changes for an existing instance; a username and password are used only when no key is configured. Prefer a service-account token where you can: basic auth puts a reusable account password on every request, where a token is scoped and can be revoked on its own, so use it over `https` only.
- **An instance with no credentials now says so.** Such a row used to be sent without usable authentication and came back as an unexplained 401 from Grafana. It now fails as a configuration error naming the instance and telling you to set an API key, or a username and password. On the worker it is also reported per instance, so one misconfigured Grafana no longer decides anything for the others.

### Fixed
- **A username/password instance is no longer treated as misconfigured by the worker.** It was classified invalid on `api_key` alone, which skipped every Grafana stage for any run whose dashboards live on it.

### Known limitations
- **Test Connection does not contact Grafana.** It checks that the URL, organization and one credential are present and then reports success, which it has always done. It cannot tell you that a username and password actually authenticate — configure the instance and let a run collect, or check the worker log.
- Clearing a credential needs the API: leaving a field blank in the dialog means "keep the stored value", so blanking the API key on an instance that also has a username and password does not retire the key.

## [0.2.97.67] - 2026-11-10

### Added
- **Save as template from the anomaly card.** The ADAPT settings form of an anomaly-card row (the gear, **Configure Metric**) has a **Save as template** button. It makes the values in the form an ADAPT template, so a panel you tuned on one run is judged the same way on every workload that has it, from that workload's next completed run. Choose where it goes (a profile this run matches, all runs in the run's organization, or, for a global admin, the whole install) and which dashboards it reaches: this dashboard, or every dashboard with a panel of this title, which is the default for Dynatrace host and performance-test scenario dashboards because those have a dashboard per host or scenario. On a row with a series name you also choose between the whole panel and that one series. The row itself is not changed and stays a hand edit.

## [0.2.97.66] - 2026-11-10

### Added
- **ADAPT can compare a series that has no baseline with a value you set.** A series that no baseline run has (a new transaction, a new pod) was always reported as incomparable, so it could never fail a run however far it moved. Set **When the baseline has no data → Compare against** in a panel's or series' ADAPT settings on the anomaly card, or `defaultValueIfControlGroupMissing` in an ADAPT template, and ADAPT compares the run with that value instead: for example 0 for an error count that should stay at zero. The percentage and absolute thresholds apply; the IQR threshold needs a baseline and is skipped. A baseline that has the series with too few samples is still reported as incomparable. The anomaly table and the report's Regressions section mark such a control value as configured.

### Changed
- **Configs no longer carry a default of 0 for that setting.** The anomaly card, the ADAPT template applier and the performance-test pipeline wrote `defaultValueIfControlGroupMissing: 0` on every config, though nothing read it. Leaving it out now means off. Migration 1824 removes the stored 0s, so existing panels keep reporting a series without a baseline as incomparable; it does not mark any ADAPT result stale, since no verdict changes. A value other than 0, set through the API, and a template that names the setting, are kept and take effect from this version. Run the migration before the new worker: a worker that runs first compares new series on those panels with 0 until it does.

## [0.2.97.65] - 2026-11-10

### Fixed
- **Editing a profile SLO now changes the SLOs it created.** Profile SLOs ("every scenario", "Dynatrace — all hosts" and Grafana templates) used to be written once: after a change to the profile SLO, every system kept judging the old panel or threshold. A change to the threshold, operator, aggregation, unit, match pattern or panel is now written to those SLOs straight away. For "Dynatrace — all hosts", each host gets its own panel for the new metric, and a host without that panel has its SLO switched off.
- **Deleting a profile SLO switches off the SLOs it created.** They used to keep evaluating forever. They are disabled, not deleted, so past results stay readable.
- **Changing what a profile SLO covers** (its source, dashboard pattern or workload pattern) switches its SLOs off. Each one is switched back on, with the new settings, the next time a test run of that workload finishes and the profile still covers that dashboard.
- **An SLO you edited by hand stays yours.** None of the above touches an SLO someone has saved in the system's SLO list since it was created: it keeps its values and stays on, even when the profile SLO is deleted.
- **Renaming a Dynatrace query no longer leaves its SLOs with nothing to evaluate.** A rename gives the query a new panel id. Its SLOs and ADAPT settings now move to that id with it. Previously they read "No targets found", which counts as a pass.
- **Unmapping a Dynatrace host, or deleting one of its queries, switches off the SLOs on it.** If the host is mapped again, its profile SLOs come back on the next run.
- **A profile SLO change that would put a second enabled SLO on a panel is refused with a 409**, and nothing is saved. Change the match pattern or disable the other SLO first.

### Known limitations
- The system's SLO list does not show which SLOs come from a profile, and does not warn that editing one stops it following the profile.
- A changed source or pattern takes effect from the next test run. Until then that profile SLO is not evaluated on the dashboards it covered.

## [0.2.97.64] - 2026-11-10

### Removed
- **`ignoreMeanDiffSmallerThan` is gone from ADAPT templates.** ADAPT never read it, and an absolute threshold (`absThreshold`) is how a small mean difference is ignored. The template dialog no longer offers "Ignore mean difference below", and the API refuses the field with a message naming `absThreshold`. In `template_ds_compare_configs.yaml` an item that still sets it is provisioned without it and the API logs a warning, so existing files keep loading; delete the line to silence the warning. Templates that set it stop writing it into the panels' anomaly detection configs, so on the next completed run those panels' configs change once and their earlier ADAPT results are marked stale. Verdicts do not change, since nothing read the value.

## [0.2.97.63] - 2026-11-10

### Fixed
- **A completion call that leaves out `tags` no longer clears the run's tags.** The test-run update endpoint (`POST /api/test`) treated a missing `tags` field as an empty list, so a CI step that posted `completed: true` without repeating the tags wiped them. Since v0.2.97.57 the completing run's tags choose its profile ADAPT templates, so such a call also reverted every profile-configured panel of the workload and marked its earlier results stale. An omitted `tags` now keeps the stored tags; sending `"tags": []` still clears them.
- **The Default Organization can be named when creating a team, an API key, a system under test, a metrics source, an event or an alert tag filter, and in the audit log filter.** Its seeded id (`00000000-0000-0000-0000-000000000001`) is not a version-4 UUID, and these fields used the strict UUID check, so naming it answered 400. Organization and team ids are now checked the loose way, as profiles already were.

## [0.2.97.62] - 2026-11-10

### Security
- **`profiles.yaml` no longer takes over a profile that belongs to another organization.** Provisioning matched profiles by name alone and, when the file named an organization, moved an existing profile of that name into it with the file's tags. Its dashboards, SLOs and, since v0.2.97.57, its ADAPT templates moved with it, so an admin of one organization could create a profile under a name about to be added to the file for another organization, attach templates that hide regressions, and have them applied to the other organization's runs after the next restart. Such a profile is now left alone and the API logs an error naming both organizations. For the rest of that boot, the files' dashboards, SLOs and templates for that name are skipped too, rather than being attached to the other organization's profile. Rename one of the two profiles to resolve it. A `profiles.yaml` without `organizationId` still takes a profile over by name and leaves it in its own organization.

## [0.2.97.61] - 2026-11-09

### Added
- **"Dynatrace — all hosts" profile SLO.** The profile SLO form has a new dashboard entry beside **Performance test metrics — every scenario**. Pick it and a host panel (CPU Usage, Memory Usage, the disk latency, IOPS and queue panels, Network Traffic, or the older Disk Utilization), and every Dynatrace host mapped on a system gets that SLO on its next test run, including hosts mapped later. Each host's SLO is an ordinary Dynatrace SLO on that host's own panel, so it shows, edits and evaluates like one you made by hand. Only enabled host queries in the run's own workload and organization are covered.
- **`source: dynatrace-hosts` in the profile API and `profile_benchmarks.yaml`.** `dashboardUid` is a regex over the host dashboard uids (default `^dynatrace-dynatrace-host-metrics-`), and it can only ever narrow the Dynatrace host dashboards. `panelId` must be one of the host panel ids listed in `@perfana/shared/constants` (`DYNATRACE_HOST_PROFILE_PANELS`). Any other id is refused by the API, including on an update that changes only the panel, and skipped with a warning by provisioning.

### Known limitations
- **Host SLOs are written once.** As with the "every scenario" option, changing or deleting the profile SLO later does not change or remove the host SLOs it already created; edit or delete those on the system. Renaming a host query's panel in the Queries tab leaves its SLO with nothing to evaluate.

## [0.2.97.60] - 2026-11-09

### Fixed
- **Editing an SLO saves its threshold in the same unit the dialog showed it in.** The Edit dialog showed the value in one unit, checked and converted it against another, and saved it under a third label, so a threshold could be stored in one unit and read in another: an SLO that always passes or always fails, with nothing logged. One unit now drives all of it. Cases this fixes:
  - A Grafana panel whose unit changed after the SLO was made: the SLO keeps its own unit, and the dialog now says the panel shows something else.
  - A former trend SLO edited as an average no longer keeps `%/h` as its unit, so a typed `0.5s` is converted again.
  - **Duplicate** onto a different panel takes that panel's unit: `90` on a 0-1 percentage panel is saved as 0.9, not 90.
  - A trend with no stored unit switched to an average on a 0-1 percentage panel is converted the same way.
  - Dynatrace SLOs keep their unit whether or not the dialog finds their metric, so `1s` is still saved as 1000 ms.
- **An SLO with no stored unit on a 0-1 percentage panel now opens as a percentage.** It used to show the raw 0.9; it shows 90 and saves 0.9, the same number, under the panel's unit. If you type over the value before the panel has loaded, your number is saved as typed, never scaled twice.
## [0.2.97.59] - 2026-11-09

### Security
- **Creating or editing an SLO no longer reads another organization's dashboard.** `POST /api/benchmarks` and `PUT /api/benchmarks/:id` looked up the `applicationDashboardId` in the body by id alone, and copied that dashboard's Grafana instance label (since v0.2.97.56), its tags and its metrics source into the SLO, where the caller could read them back. Nothing checked that the dashboard belonged to the system under test the request was authorized for, and a default deploy has no row-level security to catch it (`DB_ENABLE_RLS_ROLE` is off). The lookup is now limited to the SLO's own system and environment.
- **An SLO can no longer point at a dashboard outside its system and environment.** Such an id used to be stored as given, so the response told a caller whether another organization's dashboard existed: 201 when it did, 500 when it did not. Both now answer the same 400, as does an id that is not a uuid. The Add and Edit SLO dialogs only offer dashboards of the SLO's own system and environment, so they are unaffected.
- **A new SLO's `metricsSourceId` has to be its dashboard's.** `POST /api/benchmarks` stored any `metricsSourceId` it was sent. Another organization's id was saved and readable back, and while it was referenced that organization could not delete its own metrics source; a missing id hit the foreign key (500). Anything other than the metrics source of the SLO's `applicationDashboardId` now gets one 400, including an id sent without a dashboard. The web client never sends this field.
- **Moving an SLO to another system checks that system.** `PUT /api/benchmarks/:id` accepted any `systemUnderTestId`, so an SLO could be moved into another organization's system, where its runs would be checked against it. The target system now has to be one the caller can access, and the SLO takes that system's organization and team, as a new SLO does. The UI never moves an SLO between systems.
- **A refused system id no longer reveals whether it exists.** Creating, copying and duplicating SLOs answered "System under test X not found" for a missing system and "You do not have access to this system" for another organization's. Both now give the same 403.

## [0.2.97.58] - 2026-11-09

### Fixed
- **SLOs on performance-test panels show their unit in the SLO list.** An SLO created on a panel such as Request RT Avg read "Less than 0.5" with no unit, because the Add and Edit dialogs dropped the panel's unit. They now keep it, so the list reads "Less than 500 ms", and a threshold typed with a unit is converted to the panel's: `0.5s` on Request RT Avg is saved as 500 ms. Error-rate panels use percent (0-100), and a suffix that cannot apply (`5%` on a ms panel) is refused.
- **Existing performance-test SLOs pick up their unit on the next save.** An SLO saved before this release has no unit stored. Open it with **Edit** and save: it takes the panel's unit, and a value typed with a unit is converted into it. The stored number is not changed by a save you make without retyping it, so check that the threshold still means what you intended (a value entered as `0.5` meaning seconds is 0.5 ms on a ms panel).
- **Edit finds the right panel for SLOs created in the Add dialog.** It looked the panel up by a field the Add dialog never writes and fell back to matching titles, so a panel sharing a title could be picked. It now matches the panel id first.
- **A typed `90%` is converted on a percentunit panel in Edit.** For an SLO with no stored unit it was saved as 90 against 0-1 data, an SLO that could never fail. A bare number on such a panel is still left as shown, so 0.9 is never saved as 0.009.

## [0.2.97.57] - 2026-11-09

### Added
- **ADAPT (anomaly detection) templates on a profile.** A profile's page has a new **ADAPT templates** tab. A template there applies only to runs whose tags match the profile, in the profile's organization, so JVM and .NET services in one organization can get different template sets. For the same dashboard match it comes before the organization's and the install-wide templates; two matching profiles are decided by profile name. A run with no matching tag gets only the organization and install-wide templates, so a workload whose runs carry different tags from one run to the next switches between the two sets. Templates can be added under a provisioned (read-only) profile too. Templates of every scope now carry a **Profile**, **Organization** or **Install-wide** badge, and **Copy to another scope** offers your profiles as targets.
- **`profile` in `template_ds_compare_configs.yaml`.** An item with `profile: <name>` is a profile template, resolved by name like `profile_benchmarks.yaml`. An item naming a profile that does not exist is skipped with a warning, and while it is in the file the provisioned templates of every profile that no other item resolves are not pruned. An item whose `organizationId` (on the item or the file) is not its profile's is skipped and its template kept. `profileId`, `profileName` and `profiles` are refused rather than ignored, because ignoring a misspelt scope key would provision the item for a whole organization or the install; like any item whose identity cannot be read, it stops the prune for that boot. **Export YAML** writes profile templates last, by profile name, as `profile: <name>`; in a file spanning several organizations each profile item also names its profile's organization, so a profile name another organization takes later cannot claim the template.
- **`/api/profiles/:id/compare-templates`.** List, create, replace and delete a profile's templates, with the same rules as `/api/compare-templates`: the body is one file item, validated by the file's own parser; a profile outside your organizations answers 404; changing templates needs the SLO management permission in the profile's organization; a provisioned template answers 409 on edit and delete. Writes are audit-logged. `GET /api/profiles` and `GET /api/profiles/:id` report `adaptTemplateCount`.

### Changed
- **Deleting a profile deletes its ADAPT templates, and the confirmation says how many.** That includes templates provisioned from the file; they come back on the next boot only if the file still names the profile and a profile of that name exists again, in the same organization when the item or the file states one (an export spanning several organizations always does).
- **Profiles are scoped to your organizations.** `GET`, `PUT` and `DELETE /api/profiles/:id`, and a profile's dashboard and SLO routes, used to check only that you were an organization admin somewhere, so an admin of one organization could read, edit or delete another organization's profile, which with this version would also have deleted or retargeted its ADAPT templates. A profile outside your organizations now answers 404 (a missing profile's dashboards and SLOs too, which used to answer an empty list), and changing a profile or its dashboards and SLOs needs organization admin in the profile's own organization. `GET /api/profiles?organizationId=` lists nothing for an organization you do not belong to, where it used to list that organization's profiles. A new profile is created in the organization the profiles page is showing (`organizationId` on `POST /api/profiles`, which needs organization admin there), or without one in the first of your organizations where you are an admin, in a stable order. A malformed profile, dashboard or SLO id now answers 400 instead of 500.
- **A panel no ADAPT template claims any more goes back to ADAPT's own defaults.** When a template is deleted, or a profile template's run tags stop matching, a compare-config row the template system inserted is now removed (and the panel's earlier results marked stale) instead of being kept with the template system's starting values, so untagged runs are compared exactly as before the template existed.
- **grafana-sync matches profiles to runs with the same rule as the template applier, which fails closed on a missing organization.** A profile with no organization no longer matches every organization's runs, and a run with no organization no longer matches every profile. Both columns are NOT NULL in the database, so no real row changes behaviour.
- **Upgrade notes.**
  - **Migration 1823** adds `profile_id` to the template table and rebuilds its unique index with the profile in the key. It needs no data fix-up: no existing template changes identity.
  - **Do not roll back below this version while profile templates exist.** An older API reads a profile template as an organization template of the profile's organization and applies it to every run there. Migration 1823's `down()` deletes profile templates before restoring the old index. **Remove every `profile:` item from `template_ds_compare_configs.yaml` before rolling back**, with or without `down()`: an older API ignores the key and provisions the item for its stated organization, or for the whole install when none is named.
  - **The profiles pages and every template read need migration 1823.** Until it has run, the profile list, the template pages and `classify-metric` answer 500, a profile's page answers 404 (Profile not found), template provisioning fails, and completed runs skip the template applier. The pages and the applier recover once the migration has run; template provisioning runs only at API start, so restart the API after the migration (nothing orders the API behind it) or file templates stay unapplied until the next restart.

## [0.2.97.56] - 2026-11-09

### Added
- **The report builder offers to save your changes back to the template.** When a report started from a template has sections added, removed, moved, retitled or reconfigured, **Generate Report** first asks whether to save those changes to the template: *Save and generate*, *Generate without saving*, or *Keep editing*. The template is saved before the report is queued, so a failed save (no permission, say) leaves you in the builder with the error and nothing generated. Turning on **Save as template** skips the question, since the report is being saved as a new template.
- **Leaving the builder with unsaved template changes asks first.** Cancel, Escape, a click outside the dialog, **Back to Template** and the browser's Back button all show the same question, with *Save to template*, *Discard changes* or *Keep editing*. A reload or tab close gets the browser's own "leave site?" prompt. A change that is put back counts as no change, and a report started from scratch is never asked about.

## [0.2.97.55] - 2026-11-08

### Added
- **Manage ADAPT (anomaly detection) templates in the UI.** Settings → Profiles has two new entries at the top: **All runs in &lt;organization&gt;** and **All runs on this install**. Each opens a page listing that scope's templates with what each one forces, and lets you add, edit, copy and delete them. A template applies on the next completed run of matching workloads, to panels nobody has edited by hand. In the dialog you tick each field the template should force; a field left unticked keeps each panel's own value, and direction can be set to "no direction". Organization templates can be changed by org admins and members; install-wide ones by global admins. The reference page "Compare Config Templates" describes both.
- **Export the templates as `template_ds_compare_configs.yaml`.** Global admins get **Export YAML** on the install-wide page. It produces the whole provisioning file, every template in every organization, ready to commit in place of the installed one. After the commit, the next restart takes the templates created in the UI over as provisioned (read-only), and a second restart changes nothing.
- **Templates from the provisioning file are shown locked.** They can be viewed and copied to another scope for editing, but not changed or deleted in the UI; change them in the file.
- **`/api/compare-templates` and `/api/provisioning/compare-templates/export`.** CRUD for organization (`?organizationId=`) and install-wide (`?scope=install`) templates, in the YAML item's own shape, validated by the same rules as the file. A duplicate answers 409 naming the template it collides with. Writes are audit-logged.

### Changed
- **Profile-scoped templates are not in this release.** The design's per-profile templates (a template that applies only to runs whose tags match a profile) follow in a later release.

## [0.2.97.54] - 2026-11-08

### Added
- **Changing a compare-config template now reaches the panels it already configured.** A template in the provisioning file (`template_ds_compare_configs.yaml`) used to be applied once, when a panel first got its anomaly detection config, and never again. Now each run that reports its completion re-applies the template to every panel it owns: edit a threshold in the file, restart the API, and the next run of each workload uses it. A run closed by stale detection does not apply templates yet. A panel someone has edited by hand is never touched, and ADAPT results are marked stale only where the configuration actually changed. The page "Compare Config Templates" in the reference docs describes the file, the precedence rules and what a template owns.
- **Templates removed from the provisioning file are removed from the database.** Each boot prunes the provisioned templates the file no longer declares. Nothing is pruned when an item in the file cannot be identified or a write failed on that boot, so a typo cannot wipe your templates.
- **The provisioning file is checked as it is read.** An unknown key is reported with a suggestion when it looks like a misspelling (`absoluteThreshold` for `absThreshold`), out-of-range values are refused (`percentageThreshold` is a fraction, so `15` is rejected), a regex that could hang the matcher is refused, and an `organizationId` that is not a UUID makes the item unidentified instead of silently matching nothing.
- **Two API replicas booting together no longer write duplicate templates.** Provisioning runs under a lock and waits up to 30 seconds for the other replica.

### Changed
- **Upgrade notes. Read these before deploying.**
  - **Migration 1822 refuses to run while duplicate template rows exist** and names them. The reference page gives the query to find them; delete all but the oldest of each group and deploy again.
  - **Restart the API once after the migration** if it started before the migration finished. Provisioning only runs at boot, and that boot skips it.
  - **The first boot prunes every provisioned template your file no longer declares.** Before this version they stayed in the database.
  - **A file that sets `organizationId` now scopes its templates to that organization.** Before, the value was only recorded and the template reached every organization. A single-organization install is unaffected; on one with several, remove `organizationId` to keep a template install-wide.
  - **A template that leaves out `higherIsBetter` no longer clears a panel's direction.** A row seeded by the worker or by a Dynatrace host mapping keeps the direction it was seeded with, so a regression on it can now fail a run. Write `higherIsBetter: null` on the item to keep the old behaviour.
  - **Panels the template applier configured before the upgrade start following their template, where the template agrees with them.** Before v0.2.95.42 saving a compare config did not record who saved it, so such a panel can hold a hand edit under the template's name. One the template would change is left alone, as before, and counted in the run's log line. Delete that config to hand the panel to its template.
  - **Until migration 1822 has run, the anomaly card cannot read or save compare configs.** Run the migration before the API takes traffic; it recovers by itself once the migration lands.
  - **Do not roll back to an older API with a template file that uses `metricName` or a per-item `organizationId`.** The older API ignores both and can write a series-level template's values over the panel-level one.

### Fixed
- **Saving an anomaly detection config for one series no longer overwrites the panel's config.** When a panel had only a panel-level config, saving a config for a single series on it rewrote the panel's row with that series' settings, which then applied to every other series on the panel. The save now writes a row for that series and leaves the panel row alone.
- **Applying templates on test completion is safe alongside other writers.** A compare config someone saves while templates are being applied keeps their save. A config another process creates at the same moment no longer aborts applying the rest. A stored regex template that could hang the matcher is skipped instead of run.

## [0.2.97.53] - 2026-11-08

### Security
- **The perfana-report image picks up Alpine security fixes again.** CI restores image layers from its build cache, so the report stage's `apk upgrade` kept replaying the package set from when that layer was first built. v0.2.97.51 shipped glib 2.86.3, with 17 open Snyk issues including a critical Integer Underflow (SNYK-ALPINE323-GLIB-22281442), eight hours after Alpine 3.23 had published the fixed 2.86.5. The stage now declares `BUILD_DATE`, which CI sets to the commit timestamp, so every release resolves its packages fresh. The `openssl-patch` stage, the source of the patched `libssl3` in the api, web, worker and grafana-sync images, had the same gap and gets the same fix, as does its copy in the migration image, whose CI job now passes `BUILD_DATE` too.

## [0.2.97.52] - 2026-11-08

### Fixed
- **Compare card: switching the baseline no longer leaves a stale graph open.** Moving from the control group to a run kept the open graph, which then read "Baseline (null)" with no baseline line until it was closed and opened again. An open graph now closes when the baseline changes. A slow comparison request can also no longer overwrite a newer one. Before, picking a run while the control group was still loading could fill the table with the group's numbers under the run's name.
- **Report: a control-group comparison where nothing pairs says so, instead of reporting everything within range.** When the group's pooled statistics were missing, held another source, or the section selected only series anomaly detection does not pool (the URL panels and "All aggregated"), every row read "vs –" and was counted as within range, and a stored CI report kept that. The section now shows an empty state saying why. When it is the run itself that has no statistics, the message names the run instead. A row graph whose section leaves out the Avg column now says that is why no mean is drawn, and the mean line uses the control group's own unit.
- **Control-group rows now pair the way anomaly detection does: by metrics source as well as dashboard, panel and series.** A series anomaly detection calls incomparable, for example because its metrics source changed since the group's runs, showed a delta and a coloured band in the report. The Compare card could pair one dashboard's value with another's when two dashboards share a metrics source. Both now leave such a series without a baseline.
- **Smaller control-group fixes.**
  - A graph that was still loading when the baseline changed no longer reopens under the new baseline.
  - The group's run count no longer reads 0 beside a list of runs.
  - A control value with no unit takes the series' unit instead of being scaled as unitless.
  - An out-of-range `panelId` is answered with a 400, not a 500.
- **API docs.** `GET /api/metrics/control-group/:testRunId` is documented as answering a 200 with an empty body when there is no group. It never sent `null`. `count` from `GET /api/metrics/control-group-statistics/:testRunId` is documented as the mean per-run sample count. The compare preset API documents the `control-group` baseline value. The user guide's "Compare test runs" page now explains the Control group option.

## [0.2.97.51] - 2026-11-07

### Added
- **Compare against the control group.** The Compare card's baseline picker and the report Comparisons section's baseline picker now offer **Control group** next to the single runs. It compares the run against the earlier runs anomaly detection judges it against, using their pooled statistics: the same control values the Anomaly Detection card shows, and less noisy than one other run. The option is offered only when the run has a control group. A first run, or one whose analysis has not finished, has none.

  In the Compare card, the caption under the picker names the group's runs. A row's graph draws the group's mean as a flat dashed line, because a pooled group has no time series of its own. A compare preset saved against the control group restores it on any run. It is saved as a generic preset by default, because every run has its own control group.

  In a report, the section names the group's runs under its heading, because a group is rebuilt on every re-evaluate. A section with no dashboard selection compares Transaction RT Avg per transaction, the panel anomaly detection reads, rather than raw response-time percentiles. A row graph draws the group's mean as a flat line, which needs the `avg` metric. The dashboard mapping does not apply, because a control group shares the run's environment. Templates and the ad-hoc API take it as `"baselineTestRunId": "control-group"`.

  The synthetic "All aggregated" series and the URL panels have no control-group statistics, so they are listed with the current value only.

  New endpoints: `GET /api/metrics/control-group/:testRunId` and `GET /api/metrics/control-group-statistics/:testRunId`. `GET /api/metrics/ds-metrics-comparison` now accepts a request without `baselineTestRunId` and returns the current run alone.

## [0.2.97.50] - 2026-11-07

### Changed
- **A generated report is private until someone shares it.** Every report used to get a public link the moment it was generated. Its row in the Reports card now has a share menu: **Create share link** turns the link on and copies it, **Stop sharing** turns it off, and turning it back on restores the same link. Changing this needs `test-run:update` on the report's run, so an org viewer can read a report but not publish it.

  **Existing reports keep the setting they have, which is on.** Pipelines that fetch `/html/download` or `/pdf/download` with an API key are unaffected, but a script that builds a public link from `share_id` now has to call `PUT /api/reports/:reportId/share` first, or the link answers 404.
- **The report's Apdex section now excludes the ramp-down as well as the ramp-up**, so it reads the same window as the Performance Analysis card and the report's own graphs. Its Apdex table, averages, percentiles, throughput and virtual-user figures all move on a run with a ramp-down configured, so a report generated after this version can differ from an earlier one of the same run; stored reports keep their numbers. A run too short for its offsets is read whole rather than coming out empty, and that applies to every report section using the analysis window.

### Fixed
- **The Performance Analysis P95 and P99 are now real percentiles.** The tiles and scenario rows showed an average of the transactions' percentiles, which reads far too low when a slow minority forms the tail: 383 ms against a real 844 ms on the demo run. They now come from `GET /test-runs/:id/transactions/percentiles`, which merges the digests behind those rows over the same window, including for any selection of scenarios. If the API cannot answer, the old figure stays and is labelled as an average. Figures can differ from the report's by a couple of percent, because the digests are approximate.
- **The report's Apdex section prints real percentiles too.** Its overall and per-scenario P95 and P99 had the same averaging problem, printed as "95th percentile". The average and the Apdex score stay weighted, because for those the weighting is exact. Regenerate a report to get the new figures.
- **A report template can be deleted once a report has been made from it.** A report generated straight from a template, which is the CI path, made that template undeletable: the delete answered 500 and the page said nothing. Reports now outlive their template (migration 1821), and only regenerating one needs it, so `POST /reports/:id/retry` answers 400 for those.
- **A public share link no longer redirects to the sign-in page**, and the links Perfana copies point at the web app's real default port.
- **A stopped or expired share link's PDF answers 404.** The public PDF route answered 400, where the HTML route and the route's own docs say 404.
- **The report's Header section uses its settings.** Header Text, Header Level and Section Title were ignored. The text also accepts `{perfana-…}` values now, and a collapsed Header card names itself rather than showing the raw placeholder.
- **A section preview of the Header looks like the report.** The preview had none of the cover or summary styling.
- **The report's Anomaly Detection badge no longer claims NO REGRESSIONS for a run ADAPT did not compare.** A first run, a changepoint or a run with nothing comparable now reads NOT EVALUATED.
- **The report's response-times chart no longer draws a false zero.** A transaction with no samples in a bucket dropped to 0 and back; the line now breaks there. A chart with a single bucket no longer produces invalid coordinates.
- **A SUT import keeps a report with no template**, rather than dropping it as a row with a missing parent.
- **The Performance Analysis card's Apdex no longer leaves out transactions that ran fewer than 50 times.** That sample floor is for one transaction's own rating, but the card also applied it to the overall and per-scenario scores, so they dropped exactly the slow transactions that run less often. On the demo run it removed 6 of Checkout's 8 transactions, including the two slowest at 0.500, and showed the run as **0.993 Excellent** where every execution scores **0.935 Good**. The overall tile, the scenario rows and the collapsed card now count every transaction, weighted by its successful executions, and match the report's Apdex section. A transaction row still reads "Too few" on its own, and so does a whole scope with fewer than 50 successful executions. **This can lower the headline Apdex shown for existing runs**, most on short runs.
- **A run too short for its analysis offsets is now analysed whole everywhere, not only by the statistics.** Before this, with the analysis window on, the Performance Analysis card showed nothing for such a run, and a transaction Apdex SLO failed with `NO_DATA` when the ramp-up alone was longer than the run. The card, the report, the Graphs card's analysis band, and the Apdex and aggregated SLOs now read the whole run, as ADAPT and the metric SLOs already did. Per-second throughput over those runs divides by the whole run too. **This can change an SLO verdict on such a run when it is re-evaluated**, from `NO_DATA` or "Too few" to a real pass or fail. A run analysed before this version needs its rollup rebuilt: re-save its analysis start offset with the same value, then re-evaluate.

## [0.2.97.49] - 2026-11-07

### Added
- **A how-to for checking the UI with Vibium.** `docs/reference/Operations/Vibium.md` covers installing it, a scripted sign-in on the demo stack, opening Perfana pages reliably, reading chart values, checking what Copy produces, and the known issues. Vibium is installed per user and is not a repo dependency.

## [0.2.97.48] - 2026-11-07

### Fixed
- **A graph preset now brings back the title you gave the chart.** The title was never saved, so loading a preset replaced it with a name generated from the series, whatever you had typed. It is now stored with the preset. A preset saved before this version shows its preset name, which the save dialog defaults to the title on screen.
- **A Trends preset now titles its chart.** The chart stayed at `Trends (avg)` whichever preset was loaded. It now reads `<preset name> (avg)`, and saving a preset retitles it the same way. Removing every series goes back to `Trends (avg)`. Compare is unaffected: its charts are titled by the metric they show, not by a preset.
- **The copy button on an emptied Graphs or Trends chart is disabled.** It used to stay active and put a blank titled image on the clipboard.
- **A chart copied or downloaded from the Compare or Trends card now carries its title and legend.** Both exported only the plot, so a pasted image had unnamed lines and nothing saying what it showed. Their copy and download are now buttons in the card header, as on the Graphs card, replacing the buttons that floated over the plot.
- **A title you type on the Graphs card survives adding or removing a series.** Any change to the series used to overwrite it. Removing every series still resets it, and a chart whose title you never touched keeps naming itself after its series.
- **Split-by-unit lanes no longer get squashed together.** After a window resize, a tab switch or a panel opening, the next hover shrank the chart to 300px and squeezed every lane into it, overlapping their captions and axis labels. The Trends card could do the same, until its next hover.
- **A line can no longer run off the top of a chart's y-axis.** The axis stopped at the tick nearest the largest value, which could be below it: a series peaking at 466 ms was drawn on a 0-400 axis with its peak cut off. The axis now always reaches the data. This affects the Graphs card over a whole run, and Compare.

## [0.2.97.47] - 2026-11-05

### Changed
- **Perfana's Grafana service account no longer needs the org Admin role.** Viewer is enough to collect metrics and to pick up `perfana`-tagged dashboards; Editor covers dashboard push, folder creation and test-run annotations. One call was forcing Admin on everything: `GET /api/datasources/uid/:uid`, which Grafana gates on `datasources:read` and grants only to Admin, and which answers with a datasource type the dashboard JSON already carries. Both grafana-sync and the API now read the type Grafana embedded beside the uid — the same source the worker's collection path has always used.

  **An InfluxQL variable query now goes through `POST /api/ds/query`** instead of the datasource proxy, because `/query?db=` needs the datasource's `database` field and reading that was the second Admin call. Grafana resolves the database itself on that route, which is where Flux variable queries already went, so the two paths are now one. Verified against InfluxDB 1.8: the values are identical, and a `$timeFilter` in a variable query is now interpolated instead of being sent through literally.

  The minimum role per feature is in `docs/reference/Features/Integrations.md`, along with the minimum Grafana version (9.0) that uid-only query resolution implies.

  **A Grafana 8 schema dashboard is the exception.** A panel or query variable that names its datasource with no `type` beside it still falls back to the Admin-scoped lookup. On a Viewer or Editor token that dashboard is skipped with a `Skipped dashboard "<title>" (UID: …)` warning in the grafana-sync log and does not appear in Perfana; re-saving it in Grafana 9+ adds the embedded type. Dashboards already stored are unaffected.

- **The pre-push gate works on this repo for the first time.** `gstack-pregate` failed `PREGATE_NO_LANE` on every ship that touched a doc, the changelog or VERSION, and the remedy it names was unreachable: `.gitignore` hid `.gstack/`, and the gate reads its policy from the base-branch committed copy. That policy is now committed and declares the paths that cannot carry a test lane. Fixing it surfaced a second defect — runner detection was picking `bun test`, because the root `package.json` declares no test runner and bun is on PATH, so 422 of 518 jest specs "failed" on NestJS decorators alone. `scripts/pregate-runner.sh` routes each spec to the test script of the workspace that owns it (jest in most, vitest in `apps/worker`) and refuses by name a workspace whose script does not take paths.

### Fixed
- **A `SELECT`-shaped InfluxDB variable query no longer fills its variable with timestamps.** Moving InfluxQL variable queries onto `POST /api/ds/query` also changed the response shape, and the new reader took the first dataframe column for both InfluxQL and Postgres. First is right for Postgres, whose variable convention is a `__text`/`__value` pair, and right for `SHOW TAG VALUES`, which answers a single field — but anything `SELECT`-shaped answers `Time` then `Value`, so grafana-sync stored epoch milliseconds as the variable's values and the dashboard then collected nothing for every series those values select. The column is now the caller's choice: last for InfluxQL, matching both the proxy parser this replaced and the API's own reader, and first for Postgres.
- **A dashboard-supplied datasource uid is encoded into the Prometheus proxy path.** Reading the type out of the dashboard JSON means the uid beside it is author-controlled where it used to be a value Grafana had handed back, and apps/api interpolated it into `/api/datasources/proxy/uid/…` raw while encoding the metric and label next to it. A `/` or `?` in that uid could retarget the request at another Grafana endpoint.
- **A failed Grafana query is reported instead of reading as an empty variable.** `/api/ds/query` answers 200 with a per-query error inside `results`, so an auth or syntax failure was indistinguishable from a variable that legitimately has no values. Both readers now log it with the refId and the message.
- **An unsafe variable regex can no longer stall an API request.** A dashboard-supplied pattern reached a bare `new RegExp` on two apps/api paths, while the grafana-sync twin has validated through `validateRegexPattern` all along. The second of those paths was also a hand-rolled copy of the first and is gone.

## [0.2.97.46] - 2026-11-04

### Added
- **Drag a section into the report at the place you want it.** In the report builder and the template designer, sections in the Available Sections list can now be dragged onto the layout. A dashed slot shows where the section will land, above or below the card under it, and it lands there. Letting go anywhere outside the layout adds nothing, and so does a drag let go on the row it started from. A click still adds to the end, and on the keyboard Enter or Space does the same. On a touch screen, tap a row to add it.

  **Escape cancels a drag** and leaves the dialog and the report you are building alone. While a drag is in hand nothing else in the dialog reacts to the mouse, and only the layout still scrolls. A keyboard reorder now shows its keys on screen (arrows to move, Space to drop, Esc to cancel). Screen readers hear sections named by title and position rather than internal ids.

### Fixed
- **A card keeps its own expanded form when another card moves.** Cards were keyed by position, so a card's open form and its unsaved state stayed at that position and landed on whichever section moved there. Each card now has a stable key.
- **The report builder no longer throws you back to the template list** when the test-run page re-renders. A websocket update or a toast re-ran the template fetch, because the page passes a fresh scope object each time, and that discarded the report in progress.
- **Reopening the dialog starts at the template list straight away.** It used to show the previous report's builder, live, until the template list arrived, where a drop would be thrown away. It also no longer mounts that builder and fires its requests. A template picked just before closing can no longer land later and replace the report built since.
- **A stored template opens in the order it renders in.** A template's stored array can disagree with its `order` values, and the first edit renumbered from the array, silently reordering it. The report builder and the template settings dialog now both sort on load.
- **A new Test Comparisons section starts on the shared baseline** when one is in use, instead of blocking Generate while the picker reads "Applied to all". This applies to reports only: a template may still be saved unpinned.
- **One pinned and one unset Test Comparisons section can be repaired from the shared picker.** It read "Applied to all" over a blocked Generate button, and re-picking the value it showed did nothing. It now shows no value, so picking one applies to every section.
- **The template list can be reached by keyboard.** Its options were plain clickable boxes, so a keyboard user could not get past that screen. They are real buttons now.

## [0.2.97.45] - 2026-11-03

### Fixed
- **Series grouping stopped every run's statistics from being written, silently.** On any database with one enabled series-grouping rule, the `statistics-calculation` stage failed for every run in the batch with `column s.track_member_count does not exist`. The grouped statement still projected `bool_or(s.track_member_count)` and `MIN(s.member_count_name)` — two columns that went away in v0.2.97.44 when the member count became an ordinary aggregation. Both were dead code, read by nothing, and both still had to resolve, so Postgres rejected the whole statement.

  **The symptom was a number that never moved.** The `DELETE` that precedes the `INSERT` rolls back with the failed transaction, so each run kept the statistics it already had; the stage logged `query failed:` with the cause on a separate line and nothing at error level named the column. Found by deploying v0.2.97.44 and being handed the other end of it: Kubernetes Pod Metrics dashboards collected and populated, but absent from anomaly detection and the compare card, with `ds_metric_statistics` frozen at 889 rows across six aggregation attempts in 40 seconds.

  **Fixed, and the class is now checked rather than reasoned about.** `npm run check:grouped-sql` (in `preflight`) asks Postgres to `PREPARE` all 11 statements the two statistics modules export, including the ungrouped statement every analysis sends. No unit test in this repo could catch this: a text guard checks a statement's shape, only Postgres resolves its names — and the snapshot test passed throughout, because the snapshot had been regenerated over the broken SQL and recorded it as golden.

- **The series-group entity named a column the table does not have.** `DsMetricSeriesGroup.member_count_name` was a real `@Column` while migration 1820 drops it and 1819 never creates it. TypeORM names every declared column in its `SELECT`, so the first read of that table would have failed the same way, and `SCHEMA_DRIFT_CHECK` logs it at ERROR (`strict` refuses to boot). Dormant only because nothing imports the entity yet — the same way the two dead projections were dormant until a grouping rule existed. The `/ds-metrics/available` response field and its Swagger description had drifted with it, and now say `aggregations`.

### Known limits
- **The grouped statement had never executed before this release**, so its cost is new information rather than a regression. Measured with `EXPLAIN`: it is planned at `rows=1` whatever the membership size (28 and 2000 bound members give byte-identical plans), which buys a `Sort` over every matched raw row that goes external past roughly 215k rows at `AGGREGATION_WORK_MEM=128MB`. The 272MB spill already recorded in a comment at `StatisticsPipeline.ts:446` and blamed on a merge join is in fact this node. **Before enabling a dashboard-wide rule on a large system, run `EXPLAIN (ANALYZE, BUFFERS)` on a real grouped run and read `Sort Method:`.** Filed as two P0 items in TODOS.md with the measurements and the named fixes.

## [0.2.97.44] - 2026-11-03

### Added
- **A series grouping rule emits the series you pick, not one.** A rule combined its members one way — average, total or highest — so a Kubernetes panel showed one row of the table that tells a scale-out apart from a regression: `avg` flat with `sum` up is more pods at the same cost each, `avg` up with `sum` up is a real regression. A rule now carries a **set**: one **Series per group** control with four boxes (Average per pod, Total, Highest pod, Number of pods), each emitting its own series named `api (avg)`, `api (sum)`, `api (max)`, `api (count)`. Default on a new rule is average plus the pod count. Design: `docs/design/2026-11-02-series-grouping-multi-aggregation.md`.

  **Every series is suffixed, and that is what makes a rule safe to edit.** Ticking a box adds a series and unticking removes one; no edit ever changes what an existing series measures. The alternative — keep one "primary" unsuffixed so stored baselines go on matching — buys nothing on a feature with no stored data yet, and costs a three-part control, two naming rules and a warning about changing which one is primary. A series the rule does not rename still passes through under its own name: it is a group of one, where all four aggregations are the same number.

  **The pod count is an aggregation now**, not a separate switch, and its series is `api (count)`. One suffix rule beats a friendlier word that has to be spelled identically in two languages, and "pod" was wrong for the IP-address and trailing-ID presets anyway. The dialog still calls it "Number of pods".

  **Totals and counts are reported, not judged — averages and maximums are judged.** A total and a pod count both double when you scale a Deployment from two replicas to four, so each gets an *unclassified* comparison setting and anomaly detection reports a change in one as a difference that cannot turn a run red. An average and a maximum do **not** move with the replica count, so they inherit the panel's classification and a genuine regression in either still flags the run — which is the point of grouping. Those settings are written when a run's statistics are recalculated, so a run analysed earlier keeps its stored verdict until it is re-evaluated with "recalculate statistics".

  **A per-series setting is not a panel default.** `applyGoldenPathClassifications` skips a panel's provisioning template when the panel "already has a setting", and it counted settings at *any* level. That was harmless while almost nothing wrote per-series rows (one in 420 on our development database) and series grouping makes them routine, so the first grouped analysis of a workload disabled that panel's template permanently, logging only `0 compare configs created` — and with no template the panel's own series fell back to a default that cannot report a regression. Only a panel-level setting counts now. One existing behaviour changes with it: a panel whose only setting is a per-series one will receive its panel-level template on the next completed run, where before a single per-series tweak blocked it for good.

### Changed
- **Migration 1819 now creates `aggregations` directly, and 1820 converts a database that already ran the old shape.** The one column replaces `aggregation`, `extra_aggregations` and `track_member_count` on the rules table and `aggregation`, `extra_aggregations` and `member_count_name` on the membership table. A fresh install gets the collapsed shape from 1819 and 1820 finds nothing to do; a deployment that ran v0.2.97.43 — which is released, so this is the normal case — is converted in place, with each rule's set built from its old primary, its extras and its count switch. **Nothing has to be dropped by hand**, which an earlier draft of this release required. One asymmetry: a membership row for a group the rule never renamed converts to an *empty* set, because such a group passes through under its own name and emits no derived series; carrying its old `aggregation` forward would offer a phantom `name (avg)` beside the real series.
- **Both grouping migrations restore the `lock_timeout` they captured on entry.** The runner uses one transaction for the whole batch, so a 3-second timeout left in place leaked into every later migration, where it surfaces as "canceling statement due to lock timeout" (55P03) instead of a wait.
### Fixed
- **A fresh install stopped dead partway through its first migration batch.** Migration 1799 (`WidenCaggRefreshWindows`) isolated each of the 15 continuous-aggregate refresh policies behind a `SAVEPOINT`, so that a deploy without TimescaleDB, or without those aggregates, warns and keeps booting instead of aborting the batch. `SAVEPOINT` is a hard error outside a transaction block (`25P01 SAVEPOINT can only be used in transaction blocks`), and on a greenfield database there is no transaction at that point: the runner uses `transaction: "all"`, and migration 1791 issues a bare `COMMIT` — it needs `CREATE INDEX CONCURRENTLY`, which forbids a transaction — which ends the whole **batch's** transaction several migrations earlier. The install failed at 1799 with 20 later migrations unapplied, including every index and constraint added since, and the services then ran against a half-created schema.

  Each policy is now one self-contained `DO` block whose plpgsql `EXCEPTION` handler is an implicit subtransaction, which is legal both inside and outside a transaction block, so the same statement works on a fresh install and on an incremental deploy. The per-policy isolation it was written for is unchanged — a missing aggregate still raises a warning and the remaining policies still apply.

  **Only a fresh install was affected.** An existing deployment applied 1799 in a batch of its own, long before 1791 existed, so it never saw the combination; nothing needs re-running. The guard is a spec that refuses any `SAVEPOINT` in this migration and asserts one well-formed block per policy — the previous spec asserted the savepoint contract against a JS mock, which a real database would have rejected, and after the fix one of its cases passed vacuously (zero savepoints opened, zero closed). 1799 was the only migration pairing a `SAVEPOINT` with a later-numbered `COMMIT` escape; `ConsolidatedSchema` also uses savepoints but runs first, before any `COMMIT`.

  **Found by deploying this release.** Wiping the development stack to install the collapsed `aggregations` shape from empty is what first ran migrations 1 through N in one batch, which is the only condition that reproduces it.

## [0.2.97.43] - 2026-11-02

### Added
- **Series grouping: Kubernetes pod series can be compared across deployments.** Kubernetes resource dashboards name series after pods, and pod names change on every deployment, so two runs of one build shared no series name and ADAPT read every pod as `incomparable` — a CPU or memory regression on those panels was never reported. A per-workload `series_grouping_rules` row (migration 1819) rewrites raw names to a group name with built-in presets (Kubernetes Deployment/ReplicaSet pods, DaemonSet/Job pods, IP address and port, trailing id) or a custom regex, and combines the members per timestamp with `avg` (default), `sum` or `max`, optionally with a per-group pod-count series. Design: `docs/design/2026-11-01-series-grouping-design.md`.

  **Grouping happens at the statistics layer and `ds_metrics` is never written.** `StatisticsPipeline` records each run's raw → group membership in `ds_metric_series_groups` and writes the grouped panels' statistics in a second `INSERT`, so ADAPT, the Compare table, SLO checks and tracked regressions see group names with no change of their own, and old baselines can be regrouped by recalculating statistics without re-fetching from Grafana. A batch with no grouping issues byte-identical SQL, pinned by a snapshot taken before the change. Rules load before the analytics transaction and never throw, so a worker deployed before the migration aggregates exactly as before.

  **Every raw `ds_metrics` reader expands a group name.** The series pickers, the panel and time-series reads, the Compare chart, report graphs and the MCP tools (through the same routes) answer a group by combining its members, and accept `?members=true` for the raw per-pod series. Without this, a group name saved in a preset or a report would draw an empty chart. An ungrouped panel keeps its SQL, also pinned by snapshots.

- **The rules API.** `/series-grouping-rules` lists, creates, updates and deletes per-workload rules, and can create the same rule for other workloads of the system in one call (`copyTo`; a copy never overwrites an existing rule and reports what it skipped). `POST /series-grouping-rules/preview` returns a run's and its baseline's raw names per panel, the SLOs whose match pattern would judge nothing after grouping, and raw baseline names that collide with a new group name. `GET /test-runs/:id/series-grouping-suggestions` lists panels whose series read `incomparable` because their names changed between runs and that a preset would match, and `GET /test-runs/:id/series-grouping-status` lists panels whose stored grouping no longer matches the current rules. `POST /series-grouping-rules/apply` re-evaluates the run and its baseline (or the workload's latest 100 completed runs) with recalculated statistics, which is when a rule takes effect. MCP reaches all of it through the same routes.

  **Who may do what.** Reads are scoped to the caller's organizations like every owned resource (another organization's rule is a 404, never a 403). Writing a rule needs `benchmark:manage` — the SLO capability, since a rule changes ADAPT verdicts the way an SLO does — and apply needs `test-run:update` on the run, as the analysis-window apply does. Both are org-member capabilities; an org viewer can read and preview but not write or re-evaluate. Every write is audited. Note `GET /series-grouping-rules` requires a `systemId` query parameter.

- **Grouping from the UI: the anomaly card, a dashboard's settings and the series picker.** The anomaly-detection card shows a banner per panel whose series read `incomparable` because their names changed between runs and that a built-in preset would line up with the baseline (*"6 series on "CPU usage per pod" have no baseline, because their names changed between runs"*), with **Group series…**, **Show rows** and **Dismiss** (remembered per panel, in this browser). A second notice appears when the run was analysed under other rules than the ones now in force, with a button that recalculates the run and its baseline, and a warning per group whose members never report at the same timestamps. A dashboard's *Edit* dialog in the system configuration gains a **Series grouping** section listing its rules for the selected workload, with add, edit, enable/disable and a confirmed delete.

  **The dialog shows the run's real series before anything is saved**: each group with its members in this run and in the baseline, and *"Before: 0 of 6 series match the baseline · After: 2 of 2 groups match"*. The names are fetched once and regrouped in the browser with the same function the worker uses, on every keystroke. The preset that lines up the most names is preselected as *(detected)*; an unsafe custom regex shows the guard's reason and disables Save; it warns about SLOs that would match nothing after grouping, group names that equal a raw baseline series, and unaligned members. It can create the same rule for other workloads of the system and reports which it skipped and why, and **Save and recalculate** re-evaluates the run and its baseline runs so the rule takes effect at once.

  **The series picker badges a group.** In Graphs, Trends and Compare a grouped series carries an `N pods` badge whose tooltip lists the pods it combines in this run, and **show pods** switches its panel to the raw per-pod series and back.

- **`GET /metrics/ds-metrics/distinct-series`** — `distinct-names` plus what each group among the names stands for (`{ metric_names, series_groups }`), with the same reads and access check. The picker needs it: it asks `/ds-metrics/available` only when a performance-test dashboard is selected, and those never get a rule, so a Kubernetes panel's groups had no other way to the client. A web build ahead of its API falls back to `distinct-names` and loses only the badge.

- Grouping rules travel in a SUT export/import and are removed by SUT and test-run deletion.

### Fixed
- **The grouping dialog reported every existing group as misaligned.** The alignment query applies no threshold — it returns every group of two or more members — and the dialog renders each one as a warning that the members report at different timestamps and that the values are mostly single pods. So a healthy three-pod group was accused while printing "3.0 per timestamp" in the same sentence, and a real warning could not be told from the default state. The preview now applies the same threshold the status endpoint always did.
- **The preview endpoint 500'd on a deploy whose API started before migration 1819.** It read the two grouping tables without the `to_regclass` probe its two sibling endpoints use, and a statement on a missing table inside the request's row-level-security transaction aborts the whole request. It now previews against a run that simply has no grouping yet.
- **The analysis-window dialog could promise a scope the save then refused.** The run you are looking at was exempt from the "offsets do not fit this run" check when the scope was counted, but not when it was written, so a run shorter than its two offsets was counted as applicable and the save answered 400. The count could also read one too high at the 100-run limit.
- **The grouped statistics statement spilled to disk on any sizeable run.** Measured on TimescaleDB with 1.87 M compressed rows and a dashboard-wide rule over 432 k of them, the planner estimated the join to the rule's member list at one row, chose a merge join and spilled a 272 MB sort: 8.5 s. It now runs with merge joins off for that one statement: 3.0 s, bit-identical output. That setting is also saved and restored in two statements rather than one, because PostgreSQL does not specify the order in which a single statement's output columns are evaluated — read beside the write that overwrites it, the saved value could come back already-off and leave merge joins disabled for the rest of the analysis.
- **`GET /series-grouping-rules` answered a missing `systemId` with "The value passed as UUID is not a string".** That is the framework's stock text for an absent value; it names no parameter and reads like an internal fault, and `systemUnderTestId` is the spelling most of the rest of the API uses, so the wrong guess cost a reader an hour. It now names the parameter.
- **The system delete dialog showed a blank label for transaction statistics.** The delete preview has always returned `transactionStats`; the dialog had no label for it.

### Known limits
- **Not measured at production scale.** A dashboard-wide rule over a quarter of a 1.87 M-row run added ~3 s to a ~5.8 s statistics stage; re-measuring on a ~20 M-row run is filed in TODOS.md.
- **Not yet walked through a browser.** Verified with unit and component tests, and the routes against a running API with an API key. The end-to-end walk on a full local stack (analyse, group, recalculate, compare, export, delete) needs a Grafana Kubernetes dashboard or seeded `ds_metrics`; a mock pod-metrics exporter and a dedicated workload for it now exist on an uncommitted `perfana-demo` tree. Filed in TODOS.md.
- **Not in v1, by design:** the Compare card's inline hint and the *"avg of 3 pods · baseline 5"* affordance in the anomaly, Compare and SLO tables (design v1.1), and a badge in the report section picker, which lists group names unbadged.
- **The dashboard settings list names a panel rule `Panel <id>`**, not by its title: the list has no run to read titles from.
- **Found while verifying, not caused by this release:** a fresh install that runs every migration in one batch stops at migration 1799 (`SAVEPOINT can only be used in transaction blocks`), because 1791 ends the batch transaction with a bare `COMMIT`. Existing deploys are unaffected; running the migrations with per-migration transactions works. Filed in TODOS.md.

## [0.2.97.42] - 2026-11-01

### Added
- **You can choose how often Performance Analysis refreshes while a test is running.** A **Refresh** dropdown, in a row of live controls under the card title, offers Off, 10s, 30s, 1m and 5m, defaulting to 30s. A rate you pick is remembered in this browser, so a tab switch or the next run keeps it; **Off is not remembered**, so the next run refreshes again. A stored value the dropdown no longer offers falls back to 30s rather than leaving the control blank.
- **The card now says when its figures were fetched and whether they are still refreshing.** An "Updated hh:mm:ss" caption moves on every refresh, so a refresh is visible even when the numbers do not change. When auto-refresh is Off, or paused because a fetch took 5 s or more, the caption says so ("· auto-refresh off" / "· auto-refresh paused"), the LIVE tooltip agrees, and a manual refresh button appears. Picking a rate, including the one already shown, resumes a pause.

### Changed
- **Live refresh follows the rate you pick instead of the test-run WebSocket.** The card used to refetch whenever the run's record changed over the socket — in practice the load generator's ~30 s keep-alive. It now runs its own timer; Off means no automatic refetch at all.
- **A run that finishes while you watch ends on freshly fetched figures.** Completion now triggers one more fetch of the whole-run figures, where previously a card already showing the whole run kept whatever its last refresh had fetched. (A "Last N minutes" window already switched to the whole run on completion, and still does.)
- **An older answer can no longer overwrite a newer one.** When a window or filter change overtakes a slow transactions request, the late answer is dropped instead of replacing the newer figures. Background refreshes wait for the request still out rather than piling up behind a slow server.
- The manual refresh button is announced by its own name to screen readers; it used to be read as an unlabelled button.
- The refresh timer pauses while the Results tab is hidden. Since 0.2.97.41 the details page keeps a visited tab loaded behind the others, so the card would otherwise keep polling while you look at Root Cause Analysis or Reporting; it now stops there and refreshes once when you come back.

### Known limits
- Only the transactions request is ordered and timed; the virtual-users and throughput tiles still show whichever answer arrives last, and the 5 s pause measures transactions only.

## [0.2.97.41] - 2026-11-01

### Added
- **Click the tab you are on to collapse its cards.** On a test run's details page, a single click on the already-selected Results, Root Cause Analysis or Reporting tab collapses every expanded card on that tab, and only that tab. The other tabs keep what you left open, and a double-click on another tab or pressing Enter on a tab never collapses anything by accident.
- **"Open in Graphs / Compare / Trends" no longer has to open a new browser tab.** A plain click on the menu item stays on the page: it switches to Reporting, expands the card and adds the series, without reloading anything or changing the address bar. Every click adds its series, including one you removed a moment ago. To get a new tab, use the ↗ icon at the end of the item, Cmd-click (Ctrl-click on Windows/Linux), Shift-click, middle-click or Copy link; keyboard users hear how (Cmd/Ctrl+Enter). Links opened in a new tab carry the page's system, environment, workload and organization along.

### Changed
- **The details page's tabs keep their state.** A tab loads the first time you open it and then stays loaded while you look at another one, so added series, a selected comparison run, filters, searches and inner tabs are all still there when you come back. A tab you are not looking at no longer refreshes on every live-run update; the AWR report list and the "statistics are still being calculated" check pause while their tab is hidden and check straight away when you return. A "View in Dynatrace / Distributed Tracing" drill-down still lands on a freshly loaded card showing just that drill-down's filters.
- **A card that fails to render no longer takes the whole page down.** The error stays inside that tab, with a "Try again" button; the other tabs keep working.

### Fixed
- **The Reporting tab's report card refetched its summary on every page update** once a report had finished generating — every keystroke, toast or live-run update. It now refreshes only when a report settles.
- **"Open in …" from the Dynatrace hosts table also opened that host's detail view**, because the click reached the table row behind the menu.

### Known limits
- **Two "Open in …" clicks into the same card in quick succession**, before the first series has loaded, add only the second one.
- **A link to a dashboard that appeared after the card first loaded its list** (a new scenario mid-run, a host mapped meanwhile) does nothing until the page is reloaded.

## [0.2.97.40] - 2026-10-31

### Added
- **A report's Comparisons groups collapse, and the section can be filtered, with no script.** Each dashboard or scenario group is a native `<details>`: collapsed by default, except the section's only group and any group holding a regression — those rows are what a reader came for, and a closed group is out of reach of find and select-all. The heading keeps its counts as plain chips, so a collapsed group still says whether it needs opening.

  Two filters, both radios or checkboxes plus `:has()` (`REPORT_GROUP_FILTER_CSS`), because the in-app viewer and the public share page render the report in an iframe with no `allow-scripts`: a script-built control would have existed only in a downloaded file. **Show only** (All / Regressions / Warnings / Within range) sits above the groups and hides every group that holds no row in the chosen band; its counts are groups, and a band no group holds is disabled rather than offered as an empty view. **Show rows**, at the top of a group with two or more bands, filters that group's rows — and each row's graph with it. Both are screen-only, so a filter left on still prints whole.

  The band chips used to sit in the heading and do nothing in the viewer; once the heading became the `<summary>`, a click on one opened or closed the group instead. They moved into the group's content for that reason, and a fast double-click can no longer open and filter a closed group at once.

### Fixed
- **Per-row comparison graphs were missing from every PDF.** The print rule that opens collapsed disclosures styled their children, but Chromium hides a closed `<details>`' content with `content-visibility` on an internal slot, which no child rule reaches. It now targets `details::details-content`, verified by PDF text extraction against Chromium 149 (the PDF service's). The PDF service also opens every `<details>` itself before printing, so a report never depends on its unpinned Chromium supporting that pseudo-element.
- **A downloaded report's row counter ignored the band chips.** It said "37 rows" with four on screen. It now counts only the rows the ticked chips leave visible, and the chip counts copy with the rest of a selection again.

### Known limits
- **Printing from Firefox before 143** (from the share page's Print button or a downloaded file) shows a closed group's heading and no rows: it has no `::details-content`. Chromium, current Safari and Firefox, and the PDF download print every row.
- **Reports generated before this version keep their stored HTML**, including the old print CSS — regenerate the report, not just its PDF, to get the groups, the filters and the per-row graphs in print.

## [0.2.97.39] - 2026-10-28

### Fixed
- **Six groups of org-blind lookups that would each have crossed tenants on the first multi-org deploy.** A second organization is planned this quarter, so the `TODOS.md` release gate was raised to P1 and then closed. Every one of these is correct on a single-org deploy and wrong on a multi-org one, silently, with no error and no log line. **There is no RLS backstop** — `DB_ENABLE_RLS_ROLE` defaults to `'false'`, grafana-sync sets no RLS context anywhere, and `ds_metrics` / `ds_metric_statistics` carry no policy at all.

  **grafana-sync resolved a Grafana instance by label, six times, org-blind.** `grafana_instances.label` has no unique constraint, and duplicate labels across organizations are not an edge case — they are *required*, since one auto-config profile configures several tenants by naming the same label in each. `insertApplicationDashboard` org-scoped its system-under-test lookup and then resolved the instance org-blind, so org A's system could be handed org B's `grafana_instance_id`, and the dashboard builder org B's `server_url` **and its API key**. There is now one `resolveGrafanaInstanceByLabel` — in its own file, used by both services that need it, because a second hand-written copy of the fail-closed branches is the shape that drifts back to a bare `findOne`. It **refuses on ambiguity** rather than picking, and asks for two rows so the ambiguity is visible at all; a single match still resolves without an organization, which is what keeps every existing deploy working.

  Separately, the four `*ByLabel` / `*WithLabel` methods on `GrafanaApiService` were **replaced** by instance-taking ones rather than scoped. Every caller already held the resolved entity and was passing `.label` only because that was the public method — so the round trip could come back with a *different* instance than the one in hand and then query it with its API key.

  **Eleven system-under-test-by-name lookups.** `uq_system_under_test_name_org` scopes the name per organization, and the names are things like `billing` and `webshop`. Eight in `test-runs-config.service.ts` now share one `resolveSystemIdByName` (two of them DELETE against the id, so org-blind they were cross-tenant *writes*); `alerts.service.ts` is the sharpest, because matched runs reach `checkAbortConditions`, which can **abort a running test** — so one tenant's Grafana or Alertmanager could abort another tenant's run by naming its system; `events.service.ts` needed it on **both** arms, since a caller-supplied uuid is a request-body value and `can_access_resource`'s `created_by` fallback means RLS does not refuse an INSERT referencing another tenant's system; and `systems-under-test.service.ts` `findByName` authorizes *after* resolving, which made it a false **negative** rather than a leak — it picked an arbitrary row and the membership check then rejected it, so a user's own system became invisible while plainly existing.

  **The plumbing was half of the story.** Four facade delegations in `test-runs.service.ts` **took** the caller as `_userId` / `_roles` and **discarded** them — underscore-prefixed, so lint was satisfied while the controllers were already passing real context. `events.service.create` had `roles` as `_roles` for the same reason. `config.controller.ts`'s three endpoints had no `@UserCtx()` at all.

  **`getDefaultTeam()` had no organization predicate.** `SELECT id, name FROM teams ORDER BY created_at ASC LIMIT 1`, stamped on every auto-created system under test: organization from the caller, team from whichever organization was created first in the deployment. `systems_under_test` RLS reads `can_access_resource(org, team, created_by)`, so members of the owning organization lost access to a system their own CI just created. Its unreachable "create a Default Organization" branch is gone with the fix.

  **`metrics.service.ts` authorized against a row the query did not read.** `getDistinctMetricNames`' no-run branch resolved one arbitrary dashboard from the metrics source and checked that, while the query filtered on the caller-supplied `applicationDashboardId` — one source backs many dashboards across systems, environments and teams, so the two were routinely different rows with different owners. The subject is now what the query reads; with no dashboard named, `validateSourceAccess` requires **every** dashboard the source backs, because filtering `ds_metrics` on `metrics_source_id` spans all of them.

  **The worker's Grafana gate was the oldest row in the whole table.** `PanelsPipeline` and `MetricsPipeline` were gated on `tryGetGrafanaConfig()`, which throws `invalid` when that row is missing `server_url` or `apiKey` — so **one misconfigured legacy instance failed both stages for every run in the deployment**, including runs whose dashboards live on a healthy second instance. The gate is now `hasUsableGrafanaForRun`: a count over the run's own dashboards' instances, each resolved through the per-instance `getGrafanaConfigById`. It returns **true** on a lookup error, deliberately — a transient database fault must not read as "this run has no Grafana", which would record the run as analysed with no panels.

  **The teams page guessed an organization.** `organizations[0].id` when the filter is "all" and none is selected, which is exactly the state `organization-context` leaves a multi-organization user in. A user with one organization still needs no extra click; a multi-organization user is asked, through a Select in `CreateTeamDialog` that is deliberately **not** defaulted — defaulting it would reintroduce the silent first-row pick behind a control that looks deliberate.

  **One trap worth carrying forward:** `withOrgFilter` does **not** short-circuit on an empty `userId`. It calls `isGlobalAdmin` and then `getAccessibleOrganizations('')`, which answers with an empty list — so every new resolver needs an explicit system-call arm or ingest breaks, and without it every CI pipeline posting to `/api/config` would 404. That arm has its own test, because it is the one that breaks ingest rather than security.

  Verified: full suites green (6,341 api / 4,820 web / 1,935 worker / 360 grafana-sync), and mutation-verified — removing the org predicate or the membership comparison fails the new cases in each group.

### Changed
- The multi-org `TODOS.md` item moved to Completed. Its residue is filed as a new P3: the lint rule that would close the *class* (an index-0 access, `take: 1`, `findOne` or `LIMIT 1` with no `ORDER BY`, on a query whose `where` omits a column of the table's unique key), plus the two unique indexes — `grafana_instances(organization_id, label)` and `dynatrace_queries(application_dashboard_id, label)` — that would make most of it unrepresentable rather than merely checked. Both need a dedupe migration first, on the 1812 model.

## [0.2.97.38] - 2026-10-28

### Fixed
- **The job-progress gateway had no tenant isolation at all, and a Comparisons report section could read another organization's test run.** Two unrelated cross-tenant reads, both closed. Neither was a weak check — each was the absence of one.

  **`job-progress.gateway.ts` authorized nothing beyond "is authenticated", on three paths.** `subscribe:scope` validated that the three scope fields were present and then joined the room, with no organization comparison and no admin branch, and returned that scope's active job for whatever ids the caller sent — and unlike the test-run room v0.2.97.37 was about, these rooms carry live traffic: `job:progress`, `job:completed`, `job:failed`, `job:stuck` and `job:blocked`. `handleConnection` put `getAllActiveJobs()` — **every tenant's** — into the connect acknowledgment for every authenticated socket, admin or not, with no subscribe needed to receive it. `query:job` answered on a caller-supplied job id with no check. `client.organizationId` was set and then read nowhere.

  Subscribing now resolves the caller's memberships through `AuthorizationService.getAccessibleOrganizations`, looks up the system under test's organization and requires it to be among them, failing closed on a non-uuid id, an unknown system, a NULL organization, an empty membership list and any error in either lookup. `query:job` is gated on the job's **own** scope, and a job in another organization answers exactly like a job that does not exist — `progress: null` either way, so it cannot be used to probe for ids. The connect acknowledgment's job list is **dropped rather than scoped**: nothing in the repo ever read it (the only client, `apps/web/hooks/useJobProgress.ts`, subscribes and reads `activeJob` off the authorized `subscribe:scope` ack), and admins keep the whole picture through the `job:all` room they already join.

  **`GET /api/data/jobs/active` is the same leak over REST and is now `@AdminOnly()`.** It returns every active job across all scopes, so across all tenants; no client in the repo calls it. An API key carrying an admin role still reaches it — `isAdmin` checks roles, not auth type. The per-scope route below it is live for every user and needs the organization check instead, not a role gate; that and `jobs/:jobId/progress` are filed in TODOS.md.

  **`report-data-fetcher.service.ts`'s baseline-comparison statistics read was neither org-filtered nor under RLS.** `baselineTestRunId` is arbitrary caller-supplied section config and only the *current* run id is access-checked, so a member of org A could preview or generate a Comparisons section with a guessed run id from org B and read back that run's dashboard labels, panel titles, metric names and mean/q90/q95/q99 values. It now inner-joins `test_runs` and carries the org clause, exactly like the sibling transactions branch ~100 lines above. The background report job (empty `userId`) still bypasses the filter — that convention is what makes scheduled reports render at all, and a spec case pins it. The read stays on the plain pooled connection rather than `withRequestEm`, because the API's login role is `rolbypassrls` so RLS adds nothing today; marked at the call site with the condition that would change it.

  Both fixes are mutation-verified: reverting either makes the new specs fail (6 of 13 in the new gateway spec, 3 of 5 in the new report describe). `job-progress.gateway.spec.ts` is new — the gateway had no spec.

## [0.2.97.37] - 2026-10-28

### Fixed
- **A test run event could be delivered to every signed-in user, whatever organization they belong to.** The realtime gateway puts all tenants on one Socket.IO namespace and relied on its callers to say which organization an event belongs to. When that information was missing it did not stop — it broadcast the event to every connected client, and said so in its own code: *"This ensures non-admin users receive events when org/team info is not available."* Two of the three delivery paths ended in a server-wide emit, one of them reached simply by a caller omitting an optional argument, which committed code already does (`broadcastTestRunDeleted` passes nothing for all three).

  Unresolved targeting is now a failure rather than a broadcast. Nothing in the file can reach a server-wide emit any more — there is no longer one in it.

  **The organization is resolved from the test run itself, not from the request**, and that is the part worth knowing about. `UserCtx.organizationId` is filled only from an API key or `request.user.organizations`, and `keycloak-enhanced-auth.guard.ts` never populates the latter — so it is `undefined` for every ordinary Keycloak login, and nine of the fourteen emit call sites pass `undefined` for the organization unconditionally. Routing on the caller's organization alone would therefore have delivered almost every HTTP-initiated change to the actor and the admin room only, and colleagues in the same organization would have stopped seeing each other's test runs. `organizationId` and `teamId` now travel on the event payload, set by the mappers from the entity's own ownership columns, and the gateway falls back to them. An event with no targeting at all is logged at ERROR and reaches the global admin room only.

  Two traps in that, both now commented at the seam. There are **two** `TestRun` interfaces in `apps/api/src/modules/test-runs` — one in `types/test-run.types.ts` that the mappers return, one in `test-runs.service.ts` that the event payload is typed against — and a field has to be added to both or the mappers do not compile. And there are **four** entity-to-API mappers, not one: the shared `entity-mapper.ts` plus private copies in `create-test-run.handler`, `update-test-run.handler` and `test-runs-mapper.service`; a copy that does not carry the fields silently loses the fallback for its own call sites.

  `emitTestRunCreated`/`Updated`/`Deleted`/`StatusChanged` pre-resolve rooms and hand the result to `emitTestRunEvent` as an explicit, non-empty list, which skips that method's own fallback — so the first version of this fix put the fallback in a place no real caller reaches. A test caught it. All five now go through one `targetRoomsFor`.

  While in there: the fan-out is one `server.to(rooms)` for the whole set instead of a loop of one `to()` per room. Socket.IO unions the rooms and delivers once per socket, so an admin sitting in user + org + team + global receives one copy instead of four, in one Redis publish instead of four.

- **Subscribing to a specific test run was not checked against the caller's organizations.** `subscribe:test-run` compared the run's organization to the one on the caller's token, but only when the token carried one — and the code 70 lines above it resolves organization membership from the database precisely because *"Keycloak JWTs don't carry Perfana organization_id/team_id claims"*. For an ordinary login the comparison therefore never ran, and the subscription was granted. A run with no organization, or any error in the lookup, also fell through to the join.

  The check now resolves the caller's actual memberships through `AuthorizationService.getAccessibleOrganizations` — the same authority the HTTP side authorizes on, Redis-cached with explicit invalidation, and carrying the `api-key:` carve-out that a raw `organization_members` query misses, since a key's organization lives on `api_keys` and keys frequently have no membership row at all. An unknown run, a run with no organization, a caller with no memberships and a failed lookup all deny. Admins are unaffected.

  The run lookup is also two statements rather than one: `WHERE id::text = $1 OR test_run_id = $1` casts the uuid primary key, which makes that arm non-indexable and sends the OR to a sequential scan of `test_runs` with a per-row cast. It now branches on the shape of the id, so each arm is a single-row index scan — on a path that decides access and must not be the thing that times out.

  No data was reachable through this today: nothing currently emits to a run-specific room, so the subscription granted membership of a room that receives nothing. It is fixed as an access-control defect, before something starts emitting there.

- **A JWT claim could put a connection into another tenant's room, which is where events are actually delivered.** `handleConnection` unioned the unverified `organization_id` claim into the set of rooms it joined, and joined the `team_id` claim with no check at all. `org:{id}` is the room every test run event lands in, so a token carrying another organization's id received that tenant's whole event stream without ever calling `subscribe:test-run` — the same hole as the one above, on the path that matters more. The claim may now only narrow, never widen: it is honoured if and only if it is already in the verified set, and otherwise logged at WARN and dropped. A `team_id` claim is joined only when that team's `organization_id` is one the caller is a member of.

  **No audience check was added, and that was deliberate on the second pass.** The first version of this change enforced `audience: KEYCLOAK_CLIENT_ID` in both WebSocket verifiers and refused a token it could not audience-check. That would have taken realtime updates out for every logged-in user: the browser authenticates against the `perfana-web` client, so its token's `aud` never contains `perfana-api`, and the shipped realm defines no audience mapper. Worse, silently — the rejection lands in a debug-level catch. Both verifiers are back to issuer and signature only, matching the two other authorities in the repo (`KeycloakJwtService` on the REST path and `job-progress.gateway`, whose comment records the same finding). Tightening it needs a realm change and all four verifiers moved together; filed in TODOS.md.

  Note `WebSocketAuthGuard` is dead code — nothing references it in a `@UseGuards` and the gateway authenticates in its own Socket.IO middleware — but it is a copy of the gateway's verifier and the two drift, so it gets the same treatment and a spec that pins it.

  Found by `/cso`; 29 tests, with the two load-bearing changes verified to fail against a mutation that reverts them.

## [0.2.97.36] - 2026-10-28

### Fixed
- **Seventeen in-range version moves clear 45 advisories, 34 of them in the production tree, without touching a single manifest.** Every fix here was already permitted by a range the repo declares, so this is a lockfile refresh: `npm update` on named packages, no `package.json` edited, `overrides` untouched, no package added, and the three entries that disappear do so because an upgraded parent stopped depending on them.

  | | critical | high | moderate | low | total |
  |---|---|---|---|---|---|
  | production, before | 0 | 18 | 7 | 0 | 25 |
  | production, after | 0 | **12** | **3** | 0 | **15** |
  | dev included, before | 5 | 24 | 16 | 9 | 54 |
  | dev included, after | **4** | **15** | **10** | 9 | **38** |

  Sixteen packages had their advisories cleared entirely; `iconv-lite` moved too but carried none. Zero new advisories in either scope.

  **The one critical is `handlebars` 4.7.10**, a development dependency that nonetheless runs in CI: two critical JavaScript injections — an own-property-check bypass and an AST type confusion in `compile` that bypassed the earlier fix — plus a moderate on unsafe inline embedding of precompiled templates.

  **`ip-address` 10.7.5 is the biggest single haul at eight advisories** (leading-zero octets decoded as decimal, a CIDR suffix suppressing special-use classification, IPv4-mapped and NAT64 misclassification, cross-family `isInSubnet` comparison, `isLinkLocal` recognising fe80::/64 rather than /10, and two parser-complexity issues). Worth knowing that it is production-classified but has no shipped-image exposure: its only dependents are `express-rate-limit`, declared solely by `@modelcontextprotocol/sdk` — the `apps/mcp` tree that `.dockerignore` excludes — and `socks`, inside the puppeteer proxy chain. The API rate-limits with `@nestjs/throttler`, which depends on neither.

  Also production: `follow-redirects` 1.16.2, `body-parser` 2.4.0, `probe-image-size` 7.5.0, `source-map-js` 1.2.2, `@modelcontextprotocol/sdk` 1.32.2, `hono` 4.13.14, `@hono/node-server` 2.1.5, `fast-copy` 3.1.0, `fast-uri` 3.1.9. Development: `handlebars` 4.7.10, `@faker-js/faker` 10.6.0, `immutable` 4.3.9, `smol-toml` 1.9.1, `moment` 2.31.0, `postcss-selector-parser` 6.1.5.

  **Two of these are hardening rather than a closed hole here, and the distinction is worth stating.** `follow-redirects`' two advisories are about credential headers surviving a cross-origin redirect, which sounds like the most serious item in the list. Neither shape is reachable through axios as this repo uses it: the array-form header path is dead because `axios/lib/adapters/http.js:789` normalises headers to an object before handing them over, and the `sensitiveHeaders` regex-escaping path needs a custom `sensitiveHeaders`, which nothing first-party sets. Likewise `body-parser` 2.4.0 changes nothing the API depends on — request-size enforcement lives in `raw-body` 3.0.2, which did not move, so `API_BODY_LIMIT` behaviour is bit-identical, and nothing in the repo keys on a body-parser error code or sends `Content-Encoding`.

  `@hono/node-server` crossing a major (1.19.14 → 2.1.5) is in-range for its only declarer, `@modelcontextprotocol/sdk` (`^1.19.9 || ^2.0.5`), and cannot reach an image at all: `.dockerignore` excludes `apps/mcp/`, and the `build-deps` stage never copies that workspace's `package.json`, so `npm ci` never installs its tree. Nothing else imports hono.

  **What is left, and why none of it is free.** Twelve production highs remain and they are four decisions, not twelve problems. Nine fall to one `puppeteer@25.16.0` major and all nine hang off a browser-download path that `PUPPETEER_SKIP_CHROMIUM_DOWNLOAD=true` (`Dockerfile:478`) disables — the biggest number is the least reachable. Two (`@nestjs/platform-express`, `multer`) need a clean but major `platform-express@12.3.2`; the root `overrides` pin of `multer: ^2.4.0` sits at the top of the vulnerable range and is what blocks a transitive-only fix. One (`zod`) has no 3.x fix and is declared by four workspaces. The four remaining criticals are the vitest toolchain in `apps/worker`. Each is filed rather than rushed.

  Verified where it counts: `docker build --target build-deps` followed by `NODE_ENV=production npm audit --audit-level=critical --production` inside that Alpine image exits 0. Full suite green on Node 24 — shared 509, grafana-sync 360, api 6276, worker 78 files, web 4820; preflight 13/13.

## [0.2.97.35] - 2026-10-27

### Fixed
- **No Docker image has published since v0.2.97.31 on 2026-10-19, because a critical advisory fails the build's own audit gate.** Every image build runs `npm audit --audit-level=critical --production` *before* it compiles anything (`Dockerfile:159`, right after `ENV NODE_ENV=production` at `:143` and before `npm run build` at `:169`). Two releases have now been lost to it: v0.2.97.33 on 2026-10-23 and v0.2.97.34 on 2026-10-27, neither of which ever shipped an image. On 2026-10-23 one critical matched `next` 15.5.25 — [GHSA-2464-fhr4-w9xw](https://github.com/advisories/GHSA-2464-fhr4-w9xw), unauthenticated remote code execution in the Image Optimization API when SVG files are used — and **five of the six image builds stopped there**: API, Worker, Grafana Sync, Perfana Report and Web. Only the Migration Runner survived, and not because it avoids the web dependencies — `Dockerfile.migrations:28` copies `apps/web/package*.json` and `:34` installs from the same root lockfile, so it carries `next` too. It survived because it has no `npm audit` step at all.

  That is the mechanism worth remembering: the gate lives in one shared ancestor stage (`Dockerfile:159`, in `builder`), so a single critical anywhere in the monorepo's production tree stops every target derived from it. It is stage-scoped, not image-scoped.

  **Next.js 15.5.25 → 15.5.28**, which clears it. `eslint-config-next` moves with it, and the coupling is real rather than ceremonial: `apps/web/.eslintrc.json` extends `next/core-web-vitals`, whose `index.js:81` names `parser: './parser.js'`, and that file's line 4 is `require('next/dist/compiled/babel/eslint-parser')`. ESLint resolves a referenced parser while normalizing the config, so plain `eslint` reaches into Next's internals exactly as `next lint` would — which is the module this repo's own CHANGELOG records as the error text the last time these two drifted. They have to stay in lockstep whichever command runs them.

  This deployment was not exposed to the advisory in practice: `apps/web/next.config.js` configures no `images:` block, so `dangerouslyAllowSVG` stays at its default `false`, which is the precondition the RCE needs, and no application code imports `next/image`. The gate is severity-based and does not know that, which is correct — it is a floor, not a judgement.

  The root `sharp` override moves **^0.35.4 → ^0.35.5** in the same change, because the Next advisory is not a Next bug. Its own text says so: the flaw is in libvips, reached through `sharp`, and the workaround is "ensure the version of `sharp` used by Next.js is greater than or equal to 0.35.5". Next 15.5.28 is "patched" only in the sense that it declares `sharp: "^0.34.3 || ^0.35.5"` — a range whose lower branch is still vulnerable. The override is what pins resolution, and at `^0.35.4` its floor sat one patch below the advisory's. Nothing was exposed (resolution lands on 0.35.5), but a pin or a yank could have reached 0.35.4 with the build gate still green, since `sharp`'s own advisory is rated high and this gate only fails on critical. Raising the floor costs nothing: the lockfile is byte-identical either way.

  Eighteen high and seven moderate advisories remain in the production tree. They are below this gate's threshold and are not addressed here.

  The lockfile delta is larger than the three version lines suggest and is all mechanical: 45 entries added, 16 removed, 13 changed — of those 13, two are version moves, ten are `@unrs/resolver-binding-linux-*` entries that gained a `libc` field, and one is the `apps/web` workspace's own dependency ranges. The `libc` additions are not cosmetic: that is the field npm filters optional platform packages on, so a Linux install now reifies only the matching binding where before, with no `libc` field, both the `-gnu` and `-musl` variants matched. Every removal is a relocation — `next`, its `@next/swc-*` binaries and `eslint-config-next` hoist out of `apps/web/node_modules` to the root — and the only two additions that are neither optional nor dev-only are `next` and `@next/env`, both of them those same hoisted copies. The rest is Next's new optional image stack: `sharp` 0.35.5, 26 `@img/sharp-*` platform packages and `@img/colour` — of which only the platform-matching pair plus `@img/colour` ever install, the last having no `os`/`cpu`/`libc` fields to filter on. That is the three entries observed in the built Alpine image. Two incidental moves: `semver` 7.8.1 → 7.8.5 (forced by `sharp`) and the dev-only `napi-postinstall` 0.3.4 → 0.3.7. No package was dropped and the lockfile version is unchanged.

## [0.2.97.34] - 2026-10-25

### Fixed
- **Deleting a system under test failed after five minutes with nothing deleted. It now runs in the background, and the database work behind it is no longer quadratic in the size of the installation.** Reported from production on 2026-10-23: the request ran for 300 seconds and returned an error, and the system was still there. The system in question had no test runs at all, so there was almost nothing to delete — all five minutes went into one step.

  That step was removing the system's dashboards. Every table that refers to a dashboard has to be checked before one can be removed, and for ten of the thirteen such tables the database had no way to look the reference up directly, so it read each table from end to end — once per dashboard. The same was true, and worse, for the metrics connections removed later in the same operation: seventeen tables, none of them searchable by the reference. Eighteen lookup indexes were added, covering every table whose size grows with the amount of measurement data held. On the development database — a fraction of production's size — the same step went from 582 ms to 15 ms, with 93% of the old cost coming from a single reference checked once per storage chunk.

  The measurement table itself could not be fixed that way. It is stored compressed, and the value being searched for sits inside the compressed data where an index cannot reach it — verified by building the index and watching the database ignore it. The two references it carried have therefore been removed. They were enforcing something nothing in the product relied upon, and they cost a full scan of the compressed data for every dashboard and every connection removed; the four other tables of the same kind never had them. The trade is that measurement rows belonging to a deleted dashboard are no longer rejected by the database, only by the code that deletes them, which already does.

  Separately, the whole operation no longer runs inside the request. It is queued, the system stays in the list marked **Deleting…** until it finishes, and says **Deletion failed** if it does not — the same treatment test runs and dashboards already get. The old behaviour was bounded only by how long the client would wait for a reply: when that ran out the client hung up while the database carried on working on a deletion nobody would hear the result of. A system with hundreds of test runs can legitimately take minutes, however fast the lookups are.
## [0.2.97.33] - 2026-10-23

### Fixed
- **Applying a saved comparison preset left the comparison empty until you re-picked the run it was already saved against.** Every compare preset records which test run it was comparing to, and prints it in its own description — "Baseline: …-00003". Applying one restored its series and said so in a toast, then left the "Select Test Run for Comparison" box blank, so the card showed nothing at all. The only way forward was to open that box and choose the exact run the preset had just named. Nothing was logged; it read as a preset that had lost its data.

  The restore was there, but it only ran for presets locked to one specific run. Presets saved the ordinary way are not locked, so for them it never ran at all.

  Both kinds restore their baseline now, and they differ only in who wins. A locked preset still overrides whatever is selected, because being pinned to that one run is the point of it. An ordinary preset fills the box only when it is empty — if you set up a comparison by hand and then apply a preset, your choice stands. A baseline whose run has since been deleted leaves the box alone rather than clearing it, so the series still load and you can pick any other run.

  Verified against a live test run: applying a preset now draws all 22 series against the stored baseline in one click, and applying a second preset over a hand-picked run keeps that run.

  Note the version skips 0.2.97.32, which was claimed by a change that ended up shipping as 0.2.97.34. That number is permanently unused.

## [0.2.97.31] - 2026-10-19

### Changed
- **Every runtime image now runs under OpenShift's default security policy, as a random user id, with no exception needed.** OpenShift's `restricted-v2` policy ignores the user an image asks to run as and picks an arbitrary one per namespace, with no account entry for it and no privileges. The web container ran, but it could not do either of the two things it does at startup: write the file that carries the runtime settings to the browser, and tighten the content security policy for this environment. Both are warnings rather than errors, so the page came up and looked healthy while quietly serving the looser, build-time policy — which is the kind of failure nobody notices.

  The fix is the convention OpenShift documents: the two directories the startup script writes are given to group 0 with the same permissions as their owner, so whichever user id the platform picks can write them through its group membership. Nothing else in the image becomes writable, and the image still asks to run as its own non-root user, so plain Docker and Kubernetes are unchanged.

  The deployment can now drop its `runAsUser` pin and its dedicated service account for the web container.

  The report service additionally pins a home directory for Chromium, which has nowhere to look for one when the user id has no account entry. The other four images — api, worker, grafana-sync and the migration runner — write nothing to disk and needed no change; all four were verified under an arbitrary user id.

### Added
- **A build-time check that this cannot regress unnoticed.** `scripts/check-openshift-uid.sh` starts the freshly built web image as a random user id with every privilege dropped, and fails the build unless both startup writes actually happened and carried their runtime values. It runs in CI on every web image build. Checking only that no warning appeared would have passed if the writes stopped happening at all, so it asserts the writes, not the absence of a complaint.
## [0.2.97.30] - 2026-10-19

### Security
- **Seven new vulnerabilities were disclosed overnight in the HTTP library the API and the worker use to reach Grafana, two of them rated critical. All seven are fixed by moving one patch release.** The library is `undici`, Node's HTTP client; it reaches us twice, once because `@perfana/shared` asks for it directly to make its Grafana calls, and once underneath the HTML parser the report renderer uses. The two critical ones both weaken who the client believes it is talking to: a certificate check that can be bypassed (CVE-2026-109383) and an origin check that can be fooled (CVE-2026-109829), both scored 9.1. The remaining five are ways a hostile or broken server can make the client throw an uncatchable error or consume memory without a ceiling.

  Every affected copy was exactly one patch behind the fix, and both moved: 6.29.0 to 6.29.1 where the shared package asks for it, 7.30.0 to 7.30.1 under the HTML parser. No code changes, no behaviour changes.

  Three findings from the previous release are still open and still need a decision, all of them major-version or pre-release upgrades: `csv-parse`, `zod` and `ioredis`. A fourth, inside the Docker client library's own pinned `uuid`, is unchanged.

## [0.2.97.29] - 2026-10-18

### Security
- **Twenty-nine of the thirty-three vulnerabilities Snyk reports against the API were already fixed upstream; we were just not picking them up.** Every one of them sits inside the version range the project already asks for, so nothing was blocking the upgrade and no code had to change. Refreshing the locked versions takes them: axios (twenty-two findings, including a server-side request forgery and a denial-of-service rated high), the gRPC client (the one critical, a certificate-validation flaw reached through the Docker client library), the query-string and body parsers behind Express, and the websocket engine behind Socket.IO.

  Four are left and none of them is a lockfile refresh. Two need a major-version upgrade of a library we use directly (`csv-parse`, `zod`), one is only fixed in a beta release of a library we deliberately pin (`ioredis`), and one sits inside the Docker client library's own pinned dependency. They are tracked rather than fixed here.

  The reason they went unpicked is worth recording, because it will do it again otherwise. Automated security updates are switched off for the repository, and the routine dependency-update lane has been at its ten-open-pull-request ceiling since April, five of those proposing versions the project has long since passed. Nothing could open a pull request for any of this.

## [0.2.97.28] - 2026-10-16

### Fixed
- **A job that was turned away no longer disturbs the one that turned it away.** When two analyses of the same workload arrive together, the second is refused and waits its turn. On its way out it was tidying up after the *first* one: putting its data back into compressed storage while it was still writing to it.

  Two things could follow. Usually the tidy-up simply waited for the first job to finish, holding the second job open for up to nine minutes doing nothing useful. Occasionally it won the race, and the running analysis then failed on data it had just prepared, taking a multi-minute calculation down with it. It retried and recovered, but the retry re-ran the whole calculation, which is slow for everyone else using the system at the time.

  The analyse path was worse than it looked. A refused analysis does not give up immediately; it steps aside and tries again every minute for up to an hour, and each of those attempts was doing this. A job now tidies up only if it actually got the go-ahead to work.

  Nothing about the stored data changes, and a job that was refused was never going to produce results anyway.

## [0.2.97.27] - 2026-10-16

### Changed
- **The one slowdown v0.2.97.26 introduced is gone.** That release asked every query on the raw sample tables which days of data it needed, which stopped them locking the whole table. For queries that look something up — clicking into an error, expanding a transaction — that was a large speed-up. For queries that total a whole test run it was a slowdown of roughly 1.9x, because the database could no longer answer them from its compressed summaries and had to unpack the timestamps instead.

  Those whole-run queries now round their window out to the edges of the storage blocks it already touches. The database recognises that it needs all of each block and skips the check entirely. On a 2.5-million-row run the count that regressed went from 16,186 page reads back to 8,513 — slightly better than before any of this work — while keeping the reduced locking in full.

  This is applied only to the handful of whole-run queries that were affected. Resolving the block edges costs a small lookup, which is free next to a query that reads a whole run and would be the dominant cost of a query that reads ten rows, so the lookups stay off those.

  No numbers change. The rounded window is always wider than the one it replaces, never narrower.

## [0.2.97.26] - 2026-10-16

### Fixed
- **Error analysis no longer makes Postgres lock every day of stored samples to read one test run.** The six queries behind the Errors card filtered on the test run alone, with nothing to say which days of data to look at. Postgres answers that by locking the whole table — every daily slice of it, plus its compressed copy and the indexes on both — before it reads a thing. On the development database one of those queries took 136 locks where 21 were needed for the same rows.

  That did not matter when the raw sample tables were stored in week-long slices. Since v0.2.97.25 they are stored a day at a time, and nothing deletes old ones, so the count grows by roughly 365 per table per year and never comes down. The ceiling is a shared budget across the whole database, and running into it is not a slowdown — it is a query that fails outright with `out of shared memory`. The six queries now ask for the run's own window, which is the one thing that keeps the cost flat as data accumulates. The slowest of them, the drill-down that opens when you click an error, benefits most: it reads the ten most recent matching errors, which it could not stop looking for early.

  Results are unchanged. The window is padded by an hour either side of the recorded start and end, because samples can still be arriving up to about 36 seconds after a run is marked finished and a load generator's clock can run slightly ahead of the recorded start.

- **Report generation stops doing the same thing, in sixteen more places.** Every query the report builds over the raw sample tables — scenario tables, error analysis, Apdex, throughput, virtual users, the aggregate graphs, the trends table and the baseline comparison — now asks for the run's own window.

  Eleven of those sixteen looked bounded and were not. They carried a filter that applied *only* when the "exclude ramp-up" toggle was on, so on the default path — toggle off, which is what most reports render with — there was effectively no window at all. The toggle now decides how far the window is narrowed, never whether there is one.

  Two of them needed more than a filter. The trends table asked the database for each run's statistics separately, once per run inside a single query, which is a shape that cannot carry a window; it is now one query across all the runs it is comparing. The baseline comparison reads both runs under one window spanning the two. Both return the same numbers.

- **Performance Analysis follows.** The transaction table, the sampler breakdown behind a row expand, the errors modal, virtual users, throughput, the aggregate graphs and the analysis-window overview chart all ask for the run's window now. Eight of those sixteen had the same toggle-dependent filter the report queries had, so they were unbounded on the default path.

  Two were different. The chain decoration on a transaction expand is bounded by an index since v0.2.96.26, which makes it fast — but fast and cheap are not the same thing here, since the locks are taken before the query runs. And a background check that repairs a half-written rollup argued in its own comment for staying unbounded, because a sample arriving after a run is marked finished is exactly what it looks for; the hour of padding covers that, so it is bounded like the rest.

  What is deliberately unchanged: the pre-aggregated five-second summaries these queries prefer are already restricted to the run's own window, so nothing there needed a second bound.

- **And the worker, which closes it.** The rollup that makes a transaction expand fast, the Apdex and error-rate checks behind your SLOs, and three background probes all read these tables, and none of them said which days to look at. One of them is worth calling out: the rollup computes the full-run numbers and the analysis-window numbers in a single pass, and the filter that produces the second looked like a bound and was not — the query as a whole still had none.

  Five more API queries that the first pass missed are converted too, including the one behind "what will be deleted" when you remove a system. That one spans every run the system ever had, so there is no single window — it uses the system's own first and last run instead, which on a shared installation is still the difference between locking two months of data and two years of it.

  Nothing in any of this changes a number the product reports, and that was checked rather than assumed. On the development database the four tables return identical row counts for a 2.5-million-row run with and without the window, and the rollup's whole-run figures match across all 253 transactions. The report's Apdex, throughput and virtual-user readings keep exactly the window they had before — trimming their ramp-down band would have moved the default report's numbers on 58 of 60 runs, and that is a product change for its own release, not a side effect of a lock fix.

  One honest caveat on speed. Asking for a window is not free in every case: a query that totals a whole run now reads about 1.5 to 1.9 times as many database pages, because the database can no longer answer it from compressed summaries alone. A query that looks something up — clicking into an error, expanding a transaction — gets dramatically faster, by 70 to 470 times, because it can now skip whole days of storage it used to open. The trade is deliberate: running out of lock space is an outright failure with no warning, and this is a measurable slowdown on one kind of query.

## [0.2.97.25] - 2026-10-16

### Changed
- **Load-test sample data is compressed after 2 days instead of 7, and is stored in daily chunks.** The tables holding raw requests, transactions and errors kept a week of data uncompressed before TimescaleDB compressed it, and transactions and errors were stored in week-long chunks, so a week's data could sit uncompressed for up to a fortnight. They now follow the same schedule the metrics table has had since v0.2.95.18: daily chunks, compressed once they are two days old. On a system taking 3,000 requests a second that is roughly 115 GB of uncompressed data down to 44 GB, and about 370 GB down to 275 GB after a year. Virtual-user samples are unchanged — they are small enough that daily chunks would compress them worse.

  **If you run tests longer than two days, set `RAW_COMPRESS_AFTER` above your longest test.** Otherwise a soak test has its early data compressed while it is still running, which the live statistics still read correctly but more slowly. The first run of the new policy works through whatever backlog exists, so it is scheduled for 03:00 UTC by default — an hour after the metrics policy, so the two do not collide — and `RAW_COMPRESS_INITIAL_START` moves it if your quiet hour is elsewhere.

  Operators running their own Postgres should check `max_locks_per_transaction`: two more tables now accumulate a chunk a day, and a query for one test run locks every chunk it might touch. The migration warns at deploy time if the setting is too low, and the warning accounts for something easy to miss — the lock table is sized by `max_locks_per_transaction` multiplied by `max_connections`, so *lowering* `max_connections` makes it smaller.

## [0.2.97.24] - 2026-10-14

### Fixed
- **A report's SLO table no longer shows a number that contradicts its own verdict.** The ACTUAL column printed the stored panel average, which is only the value that was judged when the SLO averages its series. On an SLO that judges each transaction separately — the default — it is an arbitrary one: a Transaction Error Rate SLO that failed because two transactions were at 4.92 % and 6.56 % showed `0`, the first transaction in the list, which was fine, next to a red FAIL.

  The column now shows the value that produced the verdict. A failed SLO shows its worst failing transaction, a passing one shows the transaction closest to its threshold so the row still says how much room was left, and an SLO whose average is what failed still shows that average. This applies to averaged SLOs too: a check fails when any single transaction fails, whatever the averaging setting says, so one of those could read `1.5` beside "Average value should be less than 2" and a FAIL — it now names the transaction that caused it. An equals/not-equals SLO, which has no worst value, shows a transaction that actually failed rather than an arbitrary one. Apdex rows never had the column and are unchanged.

  The failing-transaction breakdown under a failed row is now ordered worst first, so the number in the ACTUAL column is the first row beneath it rather than somewhere inside the "and N more" tail.

  Two things the column now refuses to show, because the checker did not judge them: a series excluded by an SLO's match pattern, and a trend series the pipeline found to have no clear trend. Either would have put a number far past the threshold next to a PASS. The comparison operator is also read the way the checker reads it, so an SLO provisioned with `LT` rather than `lt` gets the same treatment as one created in the UI.

  **Reports generated before this version keep their old number** — the HTML is stored when the report is generated, so an affected report has to be regenerated. The SLO card in the app and the Slack/Teams summary still read the stored average, so they can still disagree with a freshly generated report; that is tracked separately.

## [0.2.97.23] - 2026-10-14

### Fixed
- **Trend graphs now scale their y axis to the data.** A trend is read for its shape: is this metric drifting up across releases. Every y axis was pinned to zero, so a run-over-run series sitting at 820-840ms was a flat line in the top tenth of a 0-900ms axis and a 20ms climb across ten releases was invisible. The Trends card now frames what is on the chart. The same applies in lanes mode, where each unit family gets its own lane, and to a second axis when two unit families share the chart.

  The cost is the same one the Graphs card accepted in v0.2.97.22: with two unit families the left and right axes scale independently, so their gridlines no longer line up. On Trends this is the default view rather than an opt-in one.

- **A report chart no longer flattens a metric that goes below zero.** Report charts framed every y axis from zero up, whatever the data did, so a series that dips negative — a temperature, a trend that is improving rather than degrading, any difference against a baseline — was drawn with the dip cut off at the axis floor. A series that is negative throughout came out worse than that: its axis ran from zero down to a number below zero, which put the line outside the plot area entirely and printed the gridline labels in reverse. Report charts now start at zero only when the data never goes below it, which is the same rule the app's charts follow, so a report and the Trends card tell the same story about the same metric.

- **A metric that is always zero no longer draws a negative axis.** With the axis following the data, a series whose value never changes — an error count of zero on a run of clean tests — was framed one unit either side of itself, so a count metric rendered an axis from -1 to 1 with ticks for values that cannot exist. Any axis whose data never goes below zero is now clamped at zero while still following the data above it. A metric that genuinely goes negative is unaffected and still shows its negative values.

  This applies everywhere the data-following axis is used, so the Graphs card's zoom and analysis-range-only views get it too.

## [0.2.97.22] - 2026-10-14

### Fixed
- **A zoomed graph, and the analysis-range-only view, now scale the y axis to what is on screen.** Both views already narrowed what the chart draws — a drag-zoom re-fetches just that window, and the **analysis range only** toggle clips each line to the analysis window — but every y axis was still pinned to zero, so a window of 800-850ms response times was drawn against a 0-900ms axis: a near-flat line at the top with all of its shape squeezed out. In both of those views the axis now starts where the visible data starts, so zooming into a band actually shows the band.

  The whole-run view is unchanged and still reads against zero, which is what lets a left and a right axis share one set of gridlines. The price in a narrowed view with two unit families is that the two axes scale independently, so their gridlines no longer line up — the same thing that already happened to any series with negative values.

  This also makes good on the v0.2.97.18 note that the analysis-range-only view scaled "each y axis to the data inside it": the points were clipped for it, but the zero-pinned range overrode the result, so the view narrowed horizontally and kept the full run's vertical scale.

## [0.2.97.21] - 2026-10-14

### Added
- **Zooming into a graph now sharpens it.** The Graphs card draws a panel at the resolution the whole run calls for: a panel's chart data is capped at 4000 points, shared out across every series on it, so a 40-series panel gets 100 points per line and a two-minute spike inside a three-hour run is a couple of samples wide. Drag a box on the chart and Perfana now re-fetches **just that window** — the point budget is spent on what you are looking at, so the same spike comes back at up to the full detail the data was stored with. A **reset zoom** button appears in the chart header while a window is in force (double-clicking the plot does the same), and a series added while zoomed arrives already scoped to that window.

  What zooming cannot do is invent detail that was never collected: the bucket size is fixed when a run is analysed — sized from the run's length, so 15s on a one-hour run and 60s on a three-hour one — and that is the floor. On a panel small enough that nothing was ever dropped, a zoom returns the same points it already had, so the chart simply narrows.

  While zoomed, the min, mean and max beside each series describe the visible window. Those figures are the analysis window only — they exclude the ramp-up, so they are the numbers anomaly detection compared — and they were previously measured from the edges of whatever the chart happened to hold, which a zoom changes.

  Chart data is also fetched **once per panel** now instead of once per series. The request has always returned every series on the panel, so a chart with 40 lines off one panel was asking for the same answer 40 times; adding a whole dashboard of transactions in one click was hundreds of identical requests. That is one request now, on the zoom path and on the add-series path alike. While a window is being fetched the chart you just drew stays on screen and fully readable, with the header saying it is updating, rather than being replaced by a spinner.

## [0.2.97.19] - 2026-10-14

### Added
- **Errors are now a time series, not just a total — and the response codes are broken out over time.** Until now a run's errors were one cumulative number per scenario: you could see how many requests failed, and since v0.2.97.16 which codes they were, but not *when*. Three panels change that. **Transaction Errors/sec** and **Request Errors/sec** sit beside the existing error-rate panels and carry the absolute count per bucket rather than a percentage — a rate cannot tell 1 failure in 2 requests from 5,000 in 10,000, and these can. **Errors/sec by Response Code** draws one line per response code across the run, so a burst of 503s at the ten-minute mark is visible as a burst at the ten-minute mark, next to the throughput and response-time panels on the same dashboard. All three are compared by ADAPT like any other metric, appear in the Graphs, Trends and Compare pickers, and can carry an SLO; the per-code panel also shows up on the all-aggregated dashboard with the run-wide totals for each code.

  **Existing runs do not gain the panels by being re-analysed.** A run that has already been analysed is marked final, so a plain re-analyse returns before the metrics are rebuilt; use a **force re-fetch** re-evaluate on any older run you want the new panels for. The same applies to the baseline: ADAPT has no history for these panels yet, so the first runs after the upgrade report them as *incomparable* until enough runs have accumulated, exactly as any newly added metric does.

  Values are stored per second rather than per bucket, so two runs of different lengths stay comparable (Perfana sizes buckets from run length, so a raw per-bucket count would double when a run crosses a size boundary). The per-code panel keeps the 20 busiest codes per scenario — JMeter writes whole exception messages into the response-code field, so the distinct count is not bounded by HTTP — and it is written once per analysis rather than during the run, which is what keeps that cap meaningful. While a test is running you still get errors/sec over time on the two new transaction and request panels, and the cumulative per-code totals on Error Count; the per-code breakdown appears when the run is analysed. Quiet minutes are written as explicit zeros across the whole run, so a chart never draws a straight line over a gap and an SLO on the series measures the run rather than only the minutes that happened to fail.

## [0.2.97.18] - 2026-10-13

### Added
- **The Graphs card can now draw the analysis time range only.** A run's chart covers the whole run, so a ramp-up spike sets the y axis scale and flattens everything that happened inside the window anomaly detection actually judged. An **analysis range only** toggle now sits in the chart header beside the overlay / split-by-unit switch: turn it on and the chart covers the analysis time range plus a small margin, with each y axis scaled to the data inside it — the same view the Custom graphs section of a report produces with its own "Show analysis time range only" setting. The toggle appears only on runs that have an analysis window to show, starts off, and is per chart rather than saved, so nothing about existing graphs or presets changes. The min, mean and max in the series table were already the analysis window only and are unaffected by it.

## [0.2.97.17] - 2026-10-13

### Fixed
- **The scenario-level performance-test panels — Error Count, Avg Active Threads and Max Active Threads — are measured again on any workload with a ramp-down offset.** These three panels hold a single value per run, and that value was recorded at the exact moment the run ended. Any workload configured to exclude a ramp-down period treats that moment as outside the analysis window, so the value was discarded before it reached statistics: no SLO on those panels could ever pass or fail, anomaly detection had nothing to compare, and the panels did not appear in the list the SLO dialog offers. Every workload with a ramp-down has been affected since v0.2.95.23. The value is now recorded at the end of the analysis window instead, and the three panels are selectable in profile SLOs again. Runs already analysed keep the old placement until they are re-evaluated with a force re-fetch.
- **A graph series holding a single point is visible.** A one-point line has no length, so the Graphs card drew nothing for it while still scaling the axes to its value — the chart looked loaded and empty, which read as missing data. This is the normal shape for the Error Count and Active Threads panels, so every series added from them appeared blank. Such a series is now drawn as a point.

## [0.2.97.16] - 2026-10-13

### Added
- **The performance-test Error Count panel now shows a series per response code, beside the existing total.** A run's error count told you how many requests failed but not what they failed with, so every investigation started with opening the error analysis. Each scenario dashboard's Error Count panel gains an `error_count.<code>` series (`error_count.500`, `error_count.404`, and so on, with `unknown` for an error that recorded no code), and the all-aggregated dashboard gains the same breakdown summed across scenarios. The `error_count` total is unchanged, so existing graphs, SLOs and baselines keep working exactly as before.
- On a scenario's own dashboard the new series are classified as errors — lower is better — so ADAPT compares each response code against the baseline on its own, wherever the existing `error_count` total is compared: the breakdown is written at the same timestamp as the total and is included or excluded from analysis on exactly the same terms, so a workload where the total already reaches anomaly detection gets the per-code series too, and one where it does not gets neither. A code that appears in a run but not in its baseline is reported as incomparable rather than as a regression, which is the same treatment a new transaction gets. On the all-aggregated dashboard the breakdown is for looking at rather than for judging: like the `All aggregated` total that is already there, those series hold a single point per run, which is below the minimum sample count anomaly detection requires, so they are reported as incomparable instead of being given a verdict.

### Fixed
- **A test run whose scenario name was missing for some requests and literally `default` for others could fail its own analysis.** The error-count and active-thread queries grouped on the raw scenario column while labelling the result with a substituted name, so those two groups came back as separate rows carrying the same name — which the metrics write then rejected, failing the whole performance-test stage for that run on every analysis. Both queries now group on the substituted name. Latent on the Error Count panel and on Avg/Max Active Threads; no deployment is known to have hit it.

- **A run's anomaly-detection verdict now has more ways to turn red.** Each response code is judged on its own against the baseline, and per-code counts are small, so a rare code going from one error to two is a 100% increase and can push the run to REGRESSION on its own even when the total error count is flat. If that is noisier than you want for a particular panel, lower the breakdown's sensitivity on it, or disable the per-code series you do not care about.

### Note for existing installations
- Nothing to do. The breakdown appears on runs analysed from this release onwards; re-analysing an older run produces it. The first runs after the deploy have no baseline for the new series, so expect them to read as incomparable until the control group fills.
- A response code longer than 120 characters is shortened to that length before it becomes a series name, and two codes that are identical up to that point are counted as one series. Real status codes and tool exception names are far shorter, so this is a safety bound rather than a limit you are expected to meet.

## [0.2.97.15] - 2026-10-13

### Changed
- **An SLO on the average or maximum response time of a whole test run is now answered from the pre-computed per-transaction summary instead of re-reading the run.** Those two evaluated by scanning every single request or transaction the run recorded — on a large run, tens of gigabytes — which on a bulk re-evaluation of many runs could spend the entire SLO stage doing nothing else. The summary already holds what they need, and both values come out of it exactly: the average can differ in the fourth decimal because the stored per-transaction averages are rounded to two, and the maximum is identical. A run whose summary was never written still falls back to reading the run itself, so no verdict can disappear.
- Percentile SLOs (p50 / p90 / p95 / p99) deliberately keep reading the run, and are still slow on a large one. The summary answers a percentile from a compressed sketch whose error is bounded on the *position* of a value, not on the value itself, and an SLO is a pass/fail gate on the value. On test data where response times jump sharply just past the 95th percentile, a p95 of 410 ms read as 732 ms through the sketch — enough to turn a passing SLO into a failing one — while thirty-three other runs agreed to within two percent. Making those fast needs a different kind of sketch in the summary, which is a stored-data change rather than a faster query, and is tracked in the issue this came from.

### Note for existing installations
- Nothing to do. Existing stored SLO results keep their values until the run is re-evaluated; an average re-evaluated after this release can differ in the fourth decimal.

## [0.2.97.14] - 2026-10-12

### Fixed
- **A re-evaluate no longer disappears from the UI while a stage is still running.** The job's progress record expires after five minutes, and while the orchestrator waits for a stage it only republished the record when that stage was *queued* behind something — so a stage that was genuinely working for longer than five minutes had its record expire, the page stopped showing the job, and new runs of the same workload were still refused because the job did in fact hold the lock. The record is now kept alive while the stage runs as well. The stage this reaches in practice is the SLO evaluation, which on a run whose transaction rollup is missing reads the raw data once per transaction.
- **The stuck-status reset log says which test run it reset.** It read `test run undefined` on every line, which is the one thing it exists to say — it is the only statement that can mark a run's analysis FAILED without the run itself failing.
- **Three worker log lines no longer report "0 rows" on work that succeeded.** The ADAPT results upsert, the conclusion write and the tracked-result re-evaluation all logged a row count of zero, however many rows they wrote. Same cause as the control-group statistics line fixed in 0.2.95.26.

### Changed
- **A run's `lastUpdate` timestamp is now compared in UTC when deciding whether its analysis is stuck.** The comparison dropped the timezone and read the stored time as local, so on a deployment whose database is not set to UTC every in-progress run looked hours stale and could be marked FAILED by the next control-groups job — including a run another job was evaluating at that moment. Deployments on the shipped compose files run their database in UTC and were not affected.

### Note for existing installations
- Nothing to do. If your database's `timezone` setting is not UTC (`SHOW timezone;`), the stuck-reset bug above was live for you; runs it marked FAILED can be re-evaluated.

## [0.2.97.13] - 2026-10-08

### Security
- **The remaining two container images now carry the fixed Node.js runtime as well.** 0.2.97.11 updated the runtime for the API, web, worker and Grafana sync images, but missed the other two, and the automated scan of the 0.2.97.12 release is what showed it. The migration image is built from its own file, which had its own copy of the old setup; the report image cannot use the same minimal base at all, because it needs a browser to render PDFs, and the variant it was pinned to had stopped receiving Node updates at a version below the fix. Both are now on Node 24.21.0. The report image reports no known vulnerabilities at all; the migration image is left with the same single Debian GCC finding as the others, for which no fix exists.
- The Alpine base of the report image moves from 3.22 to 3.23 to get that Node version, which also updates its bundled browser. Report rendering was verified end to end on the new base.

### Fixed
- **The automatic Snyk registration no longer fails on its second step.** Registering the application dependencies needs the project's own Node version to install them, and the build runner defaults to an older one, so that step stopped before it began. It now selects the right version, and a dependency-install problem is reported as a warning instead of failing the step — the images are already published by then. Registration of the images themselves was unaffected and has been working since 0.2.97.12.

### Note for existing installations
- Nothing to do; the next release carries both runtimes.

## [0.2.97.12] - 2026-10-08

### Changed
- **The automatic Snyk registration added in 0.2.97.10 now always files its reports in the same place.** It previously relied on whichever organisation the configured credential happened to default to, so with a personal credential the reports could land in a different organisation than the one being watched. The destination is now set explicitly in the build configuration.
- **It can also be checked without cutting a release.** Running the image build manually with pushing enabled performs a read-only check that the credential works and the images can be read, and reports which organisation it reached. It records nothing, so a manual check cannot overwrite the report for a released version.

### Note for existing installations
- Nothing to do.

## [0.2.97.11] - 2026-10-08

### Security
- **The Node.js runtime in the container images is no longer four months out of date.** The images are built on Google's distroless Node 24 base, and that base was still shipping Node 24.14.0 — four months after 24.18.1 closed a critical path-traversal flaw and eight further high-severity ones. Because the base is referenced by a moving tag, rebuilding did not help: there was nothing newer to pull. The fixed Node binary is now taken from the official Debian Node image and laid over the base, which is exactly what this project already does for OpenSSL for the same reason. For the API image this takes the report from 1 critical, 12 high and 15 medium findings to 1 high and none of the others.
- The one remaining high-severity finding is in Debian 12's GCC runtime libraries, and Debian has published no fix for it — the version in the image is the newest that exists. Nothing can be done about it here.

### Note for existing installations
- Nothing to do; the next release carries the newer runtime. Node moves from 24.14.0 to 24.21.0, a maintenance update within the same major version, so application behaviour is unchanged.

## [0.2.97.10] - 2026-10-08

### Changed
- **Released container images are now registered with Snyk automatically.** After a build from `main` or a version tag publishes the six images, they are sent to Snyk so the vulnerability report for the version that is actually running stays current. Until now this was done by hand, and the registered images had been left at 0.2.61.21 since June — every report shown was for that build, not for anything since. The same step also registers the application dependencies of each app, which were not covered at all: only the repository root and the documentation site were.

### Note for existing installations
- Nothing to do, and nothing changes for anyone who does not use Snyk. The step needs a `SNYK_TOKEN` repository secret; without one it is skipped and reported as skipped in the build summary. It never fails a build — the images are already published by the time it runs.

## [0.2.97.9] - 2026-10-08

### Fixed
- **Metrics are now collected from dashboards whose panels pick their datasource from a dropdown.** Importing them was fixed in 0.2.97.8, but every query still went to Grafana with the dropdown's name — `${datasource}` — where Grafana expects a datasource identifier, so Grafana rejected all of them and the run recorded nothing for the dashboard. The identifier the dropdown is set to is now read from the dashboard and used, which is what Grafana itself does — including when the dropdown allows several selections, in which case the first applies. A variable of that name on the dashboard's configuration in Perfana still wins, so the 0.2.97.8 workaround keeps working, and that override is now resolved completely rather than only in the query. A dropdown whose selection the dashboard does not record is now reported in the worker log, naming the panel and what to add, instead of failing silently.
- **An auto-configured dashboard now carries its datasource dropdown as an editable variable.** The dropdown's current selection is written onto the application dashboard alongside the other variables, so it can be changed per system and environment, or pinned from the auto-config profile — useful when the same dashboard is collected from more than one Prometheus. Variable discovery previously skipped the dropdown entirely and logged that its kind was not supported.
- **A dashboard whose first graph panel does not name a datasource now imports.** Such a panel takes whatever datasource the Grafana instance uses by default, which the dashboard itself does not name — so Perfana gave up on the whole dashboard. It now reads the kind from the first panel that does name one.

### Security
- **A datasource identifier taken from a dashboard can no longer rewrite the path of a Grafana API request.** Perfana asks Grafana about a datasource by putting its identifier into a URL, and the identifier comes from the dashboard — which anyone who can edit that dashboard controls. A crafted one could point the request at a different Grafana endpoint, using Perfana's own credentials, which are usually broader than those of the person editing the dashboard. Identifiers and names are now escaped before they go into the URL at every one of these calls. Nothing changes for an ordinary datasource.

### Note for existing installations
- Dashboards affected by the first item start collecting on the next test run. To fill in a run that has already finished, re-evaluate it with **force re-fetch** — a plain re-analyse will not help, because the run's own data collection was recorded as complete (Grafana rejected each query individually rather than failing the range) and the collection stages are skipped. Dashboards affected by the last item are picked up by the next sync, within a minute.
- Auto-configured dashboards gain the datasource variable the next time their system runs a test; the row is updated in place and no existing variable or SLO is touched.
- A dashboard on which *no* panel names a datasource is still not imported.

## [0.2.97.8] - 2026-10-08

### Fixed
- **Dashboards whose panels pick their datasource from a dropdown now import.** A Grafana dashboard can leave the datasource up to the viewer — community Kubernetes dashboards almost always do — and Perfana treated that dropdown's name as if it were a datasource and asked Grafana for it. Grafana answered that no such datasource exists, and the dashboard was not imported. The datasource kind is now read from the panel itself, which is where Grafana records it, and from the dropdown's own definition for older dashboards that do not carry it.
- **One dashboard that cannot be imported no longer stops the rest.** New dashboards were added in a single pass that gave up at the first failure, so a single unimportable dashboard silently kept every dashboard behind it from ever being added — which is how the problem above went unnoticed for so long. Each dashboard is now added on its own, and one that fails is reported and skipped.

### Note for existing installations
- Nothing to do. Dashboards that previously failed to import are picked up by the next sync, within a minute.
- Collecting metrics from these dashboards is a separate matter and does not work yet: the queries still carry the dropdown's name where Grafana expects a datasource, and Grafana rejects them. The dashboard and its panels will appear in Perfana and record nothing. As a workaround, add a variable named `datasource` to the dashboard's configuration in Perfana and give it the identifier of the datasource to use.

## [0.2.97.7] - 2026-10-07

### Fixed
- **Dynatrace and performance-test placeholders no longer appear in the Grafana dashboard list.** Integrations → Grafana → details listed every one of them beside the real dashboards — 131 of the 173 rows on a development database — and they cannot be opened in Grafana, because they do not exist there: Perfana writes them so its own metrics have somewhere to hang. They were meant to be hidden already, by a check for a metrics source that is not Grafana, but these rows are usually attached to no metrics source at all, so the check matched nothing. They are now recognised by having no Grafana dashboard definition, which every one of them lacks and no real dashboard does. Choosing an SLO on a Dynatrace host metric is unaffected: that path looks a dashboard up by its uid and still sees them.

### Note for existing installations
- Nothing to do.

## [0.2.97.6] - 2026-10-06

### Fixed
- **The series picker opens quickly again on systems with a lot of dashboards.** Choosing metrics for the Graphs, Trends or Compare card begins with a list of dashboards, and building that list meant reading the whole metric-statistics table every time it was opened — 1.2 million rows to answer a question about roughly 150 dashboards. On production it took between two and twenty-four seconds, and twice the browser gave up before the answer arrived. The same question is now asked of an index, one lookup per dashboard.
- **Picking panels on a performance-test run no longer fires hundreds of requests.** After choosing dashboards and panels, the picker asked the server for the list of series on each panel separately — on one run that is 625 requests, six at a time, for names the server had already sent with the panel list and the page then discarded. They are read from the answer that is already in hand. A panel the run recorded nothing for, and a dashboard whose name is shared with another, still ask individually, so nothing is guessed.

### Note for existing installations
- This release adds a database index to `ds_metric_statistics`. It is created during the normal migration step and needs no action. On a busy deployment the migration may have to wait for a running analysis to finish before it can build; it retries for up to half a minute and reports clearly if it cannot, in which case re-running the deploy is safe.

## [0.2.97.5] - 2026-10-06

### Added
- **A metric's settings can now be applied to the same panel on every dashboard at once.** The Configuration Scope choice in an anomaly row's settings view had two options, Single Metric and Entire Panel, and both stopped at the dashboard you opened. A third option, **This Panel On All Dashboards**, applies the classification and thresholds to every metric of every panel with that title across the workload — so one edit covers all forty hosts sharing a "CPU Usage" panel instead of forty. Panels are matched by title, because a panel id means something different on each dashboard. If some dashboards cannot be saved, the message names how many were saved and how many were not, and saving again is safe.

### Fixed
- **Provisioned classification templates now reach Dynatrace host panels.** A template covering, say, every `CPU Usage` panel on every `dynatrace-*` dashboard was written, matched the dashboards and resolved the panels, and then quietly did nothing: mapping a host already writes a placeholder configuration for each of its panels, and that placeholder looked like a configuration someone had edited by hand, so the template stepped around it. Measured on a development database, all 56 panels such a template targets were skipped on every run. The placeholder is now recognised for what it is and the template's thresholds are merged into it, while a configuration you actually edited is still left alone.

### Note for existing installations
- Nothing to do. The template fix applies the next time each run is analysed; host panels configured before this release keep their current thresholds until then, and re-analysing a run applies them immediately. Nothing changes for a panel whose configuration you edited yourself.

## [0.2.97.4] - 2026-10-04

### Fixed
- **A series opened from "Open in Graphs" or "Open in Trends" now shows as ticked in the series picker.** The link puts the series on the chart straight away, but the picker still drew an empty checkbox beside it, so opening the picker to add a second series said nothing was selected while the chart was already drawing one. An already-charted series is now ticked and greyed, the way it reads on the Compare card.
- **"Select all" in the series column no longer re-adds series that are already on the chart.** It staged every visible row, so pressing Add answered with "all selected metrics are already added" instead of adding the ones you wanted. With nothing left to select the button is disabled rather than offering a "Clear" that does nothing.
- **The series picker's footer counts what is on the chart as well as what you have ticked.** After following a link it read "0 series selected" under rows that were plainly ticked.
- **The chart and the table in a report's Response times section no longer disagree.** The legend under the chart reported a mean taken from the per-minute averages, so a quiet minute counted as much as a busy one, and the table a few centimetres below reported the real average over every request: two different numbers for the same transaction. There is now one table.

### Changed
- **The transactions table in a report's Response times section is the chart's legend.** Each row carries the colour of its line, and hovering a row still fades the others. Under the chart there is now a plain colour key naming each line — it stays complete when you filter the table, which the chart cannot follow. The legend that carried a second set of numbers is gone, and with it the per-minute minimum and maximum; the table's average, 95th and 99th percentiles, pass, fail and error rate are the numbers that remain.

### Note for existing installations
- Nothing to do. Reports generated before this release are unchanged; the new layout applies to reports generated from now on. No configuration, stored data, collection or analysis behaviour changes.

## [0.2.97.3] - 2026-10-03

### Added
- **A report's charts now answer the pointer.** Hovering anywhere on a chart shows a crosshair with the time and every series' value at that point, and hovering a row in the table below a chart fades the other lines so you can follow one series through a crowded plot. This works in the report viewer, in a downloaded HTML file and on a shared link — all three render the report with scripts switched off, so the whole thing is done in CSS and pre-rendered marks. A printed report and a PDF are unchanged: paper has no pointer.

### Changed
- **A chart's series table moved below the chart**, where a legend belongs, in every report section that draws one: Graphs, Comparisons, Trends, Errors over time and Response times over time.

### Note for existing installations
- Nothing to do. Reports generated before this release are unchanged; the new behaviour applies to reports generated from now on. No configuration, stored data, collection or analysis behaviour changes.

## [0.2.97.2] - 2026-10-03

### Changed
- **Report charts now look like the charts in the app.** Every chart in a generated report — Graphs, Comparisons, Trends, Errors over time, Response times over time — is drawn with the same palette, line weight and gridlines as the corresponding card on screen: one categorical palette instead of three, a thin line, hairline horizontal gridlines, no heavy box around the plot, and numbers set in the same monospaced face. The unit is named once above its axis instead of sideways down the left edge.
- **A chart's legend now carries its numbers.** Where a report used to show a row of coloured dashes, it shows the series table the app shows: the series, its unit, and its minimum, mean and maximum over the window the chart is drawing. Under "analysis range only" those numbers are the window's, not the whole run's.
- **The hovered run's release and annotations appear in the Trends card.** Hovering a point on a trend names the run, its application release and its annotations in the card header, so a jump in the line can be read against what changed. Clicking the point opens that run in a new tab.

### Fixed
- **Four "All aggregated" series on the Graphs card no longer share one name.** Adding Transaction RT Avg, P90, P95 and P99 from the "Performance test metrics all aggregated" dashboard produced four rows all reading "All aggregated", in the series table and in an exported image's legend, with no way to tell which line was which. Each row now names its panel.
- **A long annotation no longer pushes the chart card's header around**, and the full text is available by hovering the readout.

### Note for existing installations
- Nothing to do. Reports generated before this release are unchanged; the new look applies to reports generated from now on. No configuration, stored data, collection or analysis behaviour changes.

## [0.2.97.1] - 2026-10-03

### Fixed
- **"Open in Graphs" and "Open in Trends" work again.** The context-menu links on anomaly rows, SLO rows, Top 10 lists, Performance Analysis and Dynatrace hosts open the card with the series already on the chart, as they did before the new series pickers landed. The pickers moved behind a "+ add series" button in 0.2.97.0, and the part of the card that reads the link out of the URL only existed while that panel was open — so the link opened the right card and then did nothing. "Open in Compare" was unaffected and still works as it did.
- **A link now adds its series outright instead of leaving them ticked for you to confirm.** Previously the link filled in the dropdowns and waited for a click on "Add series", which made sense while the picker stood permanently above the chart. It no longer does, so the link finishes the job.

### Changed
- **A link that names a whole dashboard adds at most 50 series**, and says so, pointing you at the picker for the rest. That shape is produced by the Dynatrace host rows, which carry twenty or so series; typed by hand against a performance-test dashboard it would be one series per transaction — several hundred on a small run, each its own query — which locked the tab.
- **"Cancel" in the series picker now discards what you ticked**, rather than only closing the panel. The panel stays loaded in the background now, so without this a selection you abandoned would still be waiting, ticked, the next time you opened it.

### Note for existing installations
- Nothing to do. No configuration, stored data, collection or analysis behaviour changes in this release.

## [0.2.97.0] - 2026-10-02

### Added
- **Test comparison report sections can now carry a graph under each row.** Turn on "row graphs" and every row that moved outside the good band gets a collapsed graph of the current run against its baseline — current solid, baseline dashed, both measured from their own start so the two runs sit on top of each other rather than side by side. They stay closed until you click one, and a printed PDF opens every one of them. The twenty rows furthest outside the band are charted, worst first; a report of four hundred rows would otherwise be tens of megabytes. A row whose baseline has no matching series still draws the current run and says so.
- **Report sections now use the same three-column metric picker as the Graphs and Compare cards.** Dashboards, panels and series side by side, each column with its own filter and its own select-all, instead of a stack of dropdowns to open and reopen. The section says in a sentence what the selection covers, including what a partial selection leaves out.
- **Checking a series in the Compare card adds it immediately.** Unchecking removes it. The separate "added series" list is gone — the checkboxes are the picture of what is being compared, so there is one place to look instead of two.
- **Saved Compare and Graphs presets are named for what they contain**, as `dashboard · panel · metric`, instead of needing a name typed from scratch. A level that is the same across every series is not repeated, and more than two of anything is counted rather than listed.

### Changed
- **The Graphs, Compare and Trends cards now draw their charts the same way.** One palette, one set of type sizes, and a table of series beneath each chart carrying each one's unit, axis, minimum, mean, maximum and the value under your cursor. Colours are assigned per series and stay put: removing one series no longer recolours the rest. Series with different units get their own axes — up to two side by side, and above that the chart splits into stacked lanes, which is named under the chart rather than left to guess at. Hovering a row in the table fades the other lines so you can pick one out of a crowded chart. A series can be hidden without removing it, and its unit overridden per series.
- **The Trends chart is labelled with dates.** It previously showed run identifiers, which are long and tell you nothing about when a run happened. Runs stay evenly spaced, because they are events rather than samples on a clock; the time of day is added only when two labelled runs fall on the same day. The chart is also the same height as the Graphs card now, rather than a third of it.
- **The Performance Analysis charts match the rest of the app.** The transaction graph and the errors-over-time chart used three different greys on one surface and a fixed colour table that went muddy in dark mode. Error codes now take distinct colours from the shared palette rather than being hashed into one, which could give two codes the same colour.
- **The report specification dialog is much larger**, and its preview grows with the window rather than sitting at a fixed height. The three-column picker and the section list no longer share about 900 pixels between them.

### Fixed
- **The metric picker in the Compare and Trends cards was unreadable in dark mode** — a white panel with black text and invisible borders inside a dark card. It now follows the app theme wherever it is used.
- **Small text on and around charts was too faint to read in light mode.** The column headers, axis labels, unit captions and group headings in the new chart chrome sat below the contrast floor for text that size. They are darker now; dark mode is unchanged.
- **The dashed total line on the transaction graph was effectively invisible in dark mode** — near-black on a near-black plot. It takes the foreground colour of whichever theme is active, as the rest of that chart already did.
- **The report specification dialog overflowed the screen on anything narrower than about 1600 pixels**, putting a horizontal scrollbar on the page with part of the dialog unreachable.

### Note for existing installations
- Graph and Trends presets saved before this release keep working. They gain two new remembered details — which colour each series was drawn in, and whether it was hidden — and a preset saved earlier simply has neither, so it loads the way it always did.
- Hosts and panels are unaffected; nothing in this release changes what is collected or how it is analysed.

## [0.2.96.28] - 2026-10-02

### Changed
- **Perfana now runs on Node 24.** Node 20 stopped receiving security patches on 30 April 2026, so the runtime behind every service had been unmaintained for five months. Node 24 is the current long-term support release and is patched until April 2028. Nothing about how Perfana behaves changes; this is the platform underneath it.

### Note for existing installations
- The published images carry the new runtime, so a normal upgrade is all that is needed. If you build Perfana yourself, you now need Node 24 — the build refuses to start on anything else rather than producing an image that differs from the one that was tested. A `.nvmrc` is included so the right version is picked up automatically.
- The move also brings a newer OpenSSL (3.0 to 3.5), which is stricter about outdated TLS. If Perfana talks to a Grafana or Dynatrace endpoint over an old TLS configuration, check that connection after upgrading.

## [0.2.96.27] - 2026-10-01

### Fixed
- **Copying a graph to the clipboard works again, on every chart in the app.** The button had been failing everywhere — on every chart, in every browser — and reported it as a network error, which it never was. Rendering the picture produced a `data:` address, and the app's own content-security policy does not allow fetching one, so the step that turned the picture into something the clipboard could take was blocked before it started. The picture is now decoded directly instead of being fetched, and all eight copy buttons share one implementation. If the clipboard is unavailable or refused, every one of them now saves the image to your downloads and says so — two of them previously did nothing at all, with no message either way.
- **The Graphs card no longer lists presets that belong to a different system under test.** A preset saved with the default scope was stored with no test run attached, and the list treated anything in that state as belonging to every system — so one system's saved graphs appeared on all of them. A preset's scope is now read from the dashboards its series actually point at, so it appears only on the system and environment it was built for. The scope option is also named for what it does: "All runs of this system", not "Global".
- **A preset can no longer be saved against an arbitrary, unrelated system.** Saving without a test run looked up "any test run at all" and stamped the preset with whichever one came back, including its owner. Saving now requires the run it was built from.
- **Graph presets were visible across organizations.** Listing presets without naming a test run returned every shared preset in the database, including the names, descriptions and dashboard labels belonging to other organizations. The list is now always restricted to the organizations you belong to.
- **Editing a saved preset no longer fails silently.** The app has always sent edits to the server, but the endpoint that receives them did not exist, so saving over an existing preset did nothing. Editing also used to be able to overwrite a preset belonging to someone else whose name happened to match; it now only ever updates your own.
- **An invalid SLO no longer shows a chart of unrelated numbers.** When an SLO could not be evaluated, the panel still drew a bar for every series on it — figures that were not the SLO's, next to a table correctly reporting that it had no values. It now explains why there is nothing to show.
- **The Performance Analysis card shows the error rate at a glance.** The collapsed card now carries the share of transactions that failed, with the count behind it on hover. It stays green up to 5% and turns red above, matching the Transaction Error Rate figure you see when you expand the card, and it is left off entirely when nothing failed rather than reporting "0.00%".

### Note for existing installations
- A preset saved as "Test Run Specific" now appears on that run only. It previously
  appeared on every run of the same system, environment and workload, which did not match
  what the option said. Nothing is lost — such a preset is still on the run it was saved
  from — but it will no longer show up on a neighbouring run.
- Presets saved before this release keep working: a preset's system is worked out from the dashboards it already references, so nothing needs migrating. One case to be aware of — a preset whose first series points at a dashboard that has since been deleted will no longer appear in the Graphs card list, though it remains reachable directly. On the database shipped with this release there are none.

## [0.2.96.26] - 2026-10-01

### Fixed
- **Expanding a transaction in Performance Analysis to see its requests is no longer slow.** On a large run it could take the better part of a minute — measured at 49 seconds on a four-million-request test. The lookup that labels each request with the controllers it ran under was supposed to read only the first few thousand rows of that transaction, but nothing was actually holding it to that: for a transaction with only a few hundred requests it ended up reading every request in the database, from every test run, going back months. It now reads only the rows it needs, and the same expand takes about ten milliseconds.

### Note for existing installations
- This release adds a database index to the request table, the busiest table in the system. It is built a chunk at a time so that incoming test data keeps flowing, but each chunk is still locked briefly as the build reaches it, and removing a now-redundant older index needs exclusive access to the table for a moment. On a large installation the build takes minutes, so run the upgrade outside a test window if you can. If it cannot get the access it needs within five seconds it stops and fails the upgrade rather than finishing halfway — re-running is safe, but read the message it prints first: if the index was left incomplete it names the one command to run before you retry.

## [0.2.96.25] - 2026-09-30

### Fixed
- **SLOs, graph presets and metric pickers no longer read the wrong Grafana's panel list.** A dashboard's uid is only unique inside one Grafana, so a dashboard copied between a dev and a production Grafana shares its uid — and the panel lookup was not saying which one it meant. It took whichever copy came back first, so a panel chosen for an SLO could be a panel that does not exist on the dashboard the test run actually collected from, and the SLO then quietly measured nothing. Where the screen knows which Grafana it is working with, it now says so; where it genuinely cannot yet, the ambiguity is written to the browser console instead of being guessed at silently.
- **A Dynatrace query added to one workload no longer attaches itself to another workload's dashboard.** Reusing an existing dashboard was matched on the dashboard label alone, and labels repeat across workloads and systems by design — copying a host to another scope creates exactly that. The lookup is now scoped to the system, environment and workload it is being created in.

### Note for existing installations
- The Dynatrace fix above changes what an existing setup reuses. A query written before this release whose matching dashboard belongs to a *different* workload will no longer be matched, so the next query added in that workload gets its own dashboard rather than borrowing the other one. That is the point of the fix, but the old and new dashboards both stay, and their metrics are not merged. Nothing needs doing unless you want the two combined, in which case remove the stale one by hand.

## [0.2.96.24] - 2026-09-30

### Fixed
- **The Hosts tab of the Dynatrace card no longer comes up blank on systems that have a system-wide host mapping.** The tab worked out which environment and workload to ask about by looking at the first host in its own list, and a host mapped at system level has neither — it applies everywhere. When such a mapping happened to be the most recently created one, every request went out without an environment or a workload, was rejected before it reached Dynatrace, and the table showed nothing at all. It now uses the test run's own environment and workload, which is what the table is showing in the first place. Present since the Hosts tab shipped in v0.2.61.96; easier to run into since v0.2.96.22, because copying a host to another scope keeps it at the level it was mapped at.

## [0.2.96.23] - 2026-09-29

### Fixed
- **Copying Dynatrace entities or queries into a second workload no longer fails.** Copying a host into another workload of the same environment reported `null value in column "organization_id" of relation "ds_compare_config" violates not-null constraint` and copied nothing. The placeholder dashboard each workload needs could never be written: it was tagged with an arbitrary Grafana instance, which made the second workload look like a duplicate of the first, so the row was quietly dropped and everything built on top of it failed. Mapping a host by hand into a second workload of the same environment hit the same wall. Both work now, and the copy reports what it did.
- **Importing a system that only uses Dynatrace no longer fails.** Such a system's export was missing the Grafana record its placeholder dashboards point at, so the import stopped partway with a foreign-key error. The export now includes it.
- **Copying dashboards to another environment no longer fails on a system with a Dynatrace host.** The copy sent an empty value where the database expects a real identifier and the whole request errored.
- **Importing the same set of Dynatrace queries twice no longer leaves stray dashboards behind.** Each import used to create another copy of the same placeholder dashboard, which inflated the data-collection coverage a run is judged against. Repeat imports now reuse the one that is already there.

## [0.2.96.22] - 2026-09-29

### Added
- **Dynatrace entities and queries can be copied to another workload, environment or system.** Both tabs of a system's Dynatrace configuration now have a "Copy to..." button, the same one the deep links, SLOs, dashboards and report templates already had: pick a target scope, choose whether to skip or overwrite anything already there, and copy either everything in the current scope or just the rows you ticked. Copying a host brings its metric queries with it, so the host starts collecting in the target scope without any further setup; a host that already has queries there is left alone rather than given a second set. Copying into a system that belongs to a different organization is refused, because the Dynatrace connection behind the copied rows would not exist there.

### Removed
- **An unused internal table of Dynatrace host-metric definitions was deleted.** It described the metric set Perfana collected before this release and nothing referenced it; no API, configuration or stored data is affected.

### Changed
- **The Dynatrace hosts section of a report can show disk latency and disk IOPS.** Two new columns, each giving a read and a write figure, alongside the ones already there. The existing "Disk utilization" column is unchanged and still available — reports that already use it keep working exactly as before — but it measures the share of time a disk had any work outstanding, which reaches 100% on modern storage long before the disk is near its limit, so the two new columns are the better choice for anything you build from here.
- **The metrics collected for a Dynatrace host now describe disk performance instead of disk busyness.** Disk Utilization has been replaced by Disk Read Latency, Disk Write Latency, Disk Read Operations, Disk Write Operations and Disk Queue Length. The metric it replaces measures the share of time a disk had any work outstanding, which reaches 100% on modern storage long before the disk is near its limit and then cannot say how far past it you are — latency and IOPS are what actually move with load and what shows up in response times. **Existing hosts keep the old Disk Utilization query and are not changed**, so nothing you have built on it breaks; re-adding a host, or copying it to another scope, writes the new set. Queries can still be edited by hand afterwards.
- **The host detail graphs in the Dynatrace card now show every disk on the host.** They previously drew a single "Disk Utilization" line that was in fact one arbitrary disk out of however many the host has, labelled as though it were the host's — a host whose busy volume happened to sort second looked idle. The card now folds all disks into one figure per metric, and draws read and write on the same chart. The card and the stored collection queries are built from one list, so they can no longer drift apart.

## [0.2.96.21] - 2026-09-28

### Security
- **Updated the bundled libraries that carried known vulnerabilities.** Three were rated critical and around fifty more high, all of them in libraries Perfana depends on rather than in Perfana's own code: the proxy-address parser in the API's HTTP layer, an HTTP client bundled with the HTML parser that reads uploaded AWR reports, and the bundler used to build the web app. No configuration changes and no action on upgrade.
- **A malformed or deliberately oversized JTL upload can no longer exhaust the API's memory.** The zip reader that unpacks an uploaded JTL archive would allocate whatever size the archive claimed, so a small crafted file could declare an enormous one and take the API down. It now allocates only what the archive actually contains, and rejects archives whose entries run past the end of the file or repeat the same entry name. A valid archive is unaffected.

- **Image processing was dropped from the web app's dependencies.** It arrived as an optional part of Next.js for optimising images, carried four high-severity advisories, and was never used — Perfana renders no optimised images. Removing it also takes about forty platform-specific binaries out of the web image. A version floor remains in place so it cannot return at the vulnerable version.

### Fixed
- **An unreadable JTL upload now says so instead of failing as a server error.** A file that is not a zip, or a zip that was truncated in transit, produced a generic 500 with nothing useful in it; the same was true of a zip containing no `.jtl` files at all. All three now return a 400 naming what was wrong with the file, which is what the endpoint always documented.

### Changed
- **The database library moved to its latest patch release across all services**, along with the upload, validation and configuration-parsing libraries. These are maintenance updates; no behaviour that Perfana relies on changed.

## [0.2.96.20] - 2026-09-28

### Added
- **Open a Dynatrace host's metrics in the Graphs, Compare and Trends cards.** Every row of the Hosts tab, and the header of a host's detail view, now carries the same context menu the rest of the app uses. The links open that host's own dashboard with all of its panels and series already selected, since a host's panels are created per query and cannot be named in advance.

### Changed
- **Entities comes before Queries in a system's Dynatrace settings.** Entities are what you pick first — the queries hang off them.
- **"View in Dynatrace" only appears when Dynatrace *services* are mapped.** It was shown whenever any entity was mapped, including a system mapped to hosts alone, where the menu item led to a service view that did not exist.

## [0.2.96.18] - 2026-09-28

### Fixed
- **An analysis that gets stuck waiting on the database now gives up and retries instead of stalling for minutes.** Analysing a short or aborted test run could take four minutes where it normally takes seconds, with nothing in the log to say why and no sign of activity anywhere — the step that clears a run's old metrics before rebuilding them was queued behind unrelated database maintenance, and simply waited. It now waits at most 30 seconds, reports that it was blocked, and is retried automatically once whatever held it up has finished. The analysis itself was always correct; only the time it took was affected, and nothing was lost while it waited.
- **The log now says which part of that step was slow.** It previously reported a single total for three separate database operations, so a slow one could not be told from its neighbours without guesswork.

## [0.2.96.17] - 2026-09-27

### Fixed
- **Error details look the same wherever you open them from, and the drill-down works on every URL.** Opening an error from the Performance Analysis overview used to show a different, thinner view than opening the same error from the Error Analysis tab — an inline panel with a sample response body instead of the full detail dialog. Both now open the same dialog, with the transaction, sampler, response code, response time, timestamp, URL, message, body, request and response headers and captured session variables all in one place. Separately, that drill-down returned nothing at all for any URL containing an upper-case character: the error list handed back a lower-cased URL and the detail lookup matches the URL exactly, so the click did nothing and reported nothing. The URL now round-trips untouched, the button shows it is working while it loads, and a run with no stored occurrence of that error says so instead of staying silent. A row that groups thousands of errors now states which occurrence you are looking at.
- **The Apdex colour for a Poor score is the same in the error list as everywhere else.** The list had its own copy of the colour scale that had drifted to a red where the rest of the app shows dark orange.

### Added
- **Copy buttons on every field of the error details dialog.** Each one copies just that value — the URL, the response body, the request or response headers, the session variables as formatted JSON. The timestamp copies as ISO 8601, ready to paste into a Grafana time range, a SQL predicate or a log query, while still displaying in your local format.

## [0.2.96.16] - 2026-09-27

### Fixed
- **Dashboard sync starts again on 0.2.96.15.** The service quit immediately on startup and never synced a dashboard or provisioned a profile SLO, because one of its internal imports pointed at a file that is present in the source tree but not in the shipped build. Upgrade to get dashboard sync and auto-config back; nothing else in the deployment was affected, and no data was lost. A new check now runs before every push and refuses an import of this shape, so a build cannot reach a release with the fault again — the previous release passed every test and type check with it in place.

## [0.2.96.15] - 2026-09-24

### Fixed
- **The same SLO could appear twice on a test run, and neither copy would open.** Two SLOs pointing at the same panel, judging the same series the same way, produced two results the run view could not tell apart — so it drew them on top of each other and the expand arrow did nothing on either. The rows now open independently, and Perfana no longer lets the redundant pair be created: a second SLO on a panel has to differ in which series it watches, how it aggregates them, or be switched off. Existing duplicates are switched off on upgrade rather than deleted, and their history is left untouched.
- **The Add and Edit SLO dialogs now say why a save was refused.** Previously the Save button simply stopped responding and the reason never reached the screen. The message appears pinned to the bottom of the dialog, next to the button, and can be dismissed.
- **Performance Analysis no longer scrolls sideways.** On a 16" MacBook the Scenarios table ran past the edge of the page as soon as a scenario was opened, so the Apdex and Actions columns sat off-screen behind a horizontal scrollbar. All eleven columns now fit without one.
- **The scenario band in that table is readable in dark mode.** Its heading text and background were fixed colours drawn for a light page, so on a dark one the band nearly vanished.

### Added
- **An Enabled switch on every SLO.** A disabled SLO is kept but never evaluated, and the SLO list marks it. This is how a copied SLO is brought into service once it has been given its own series or aggregation to watch — copies now arrive switched off, so they cannot silently duplicate the SLO they came from.

### Changed
- **Duplicating an SLO now creates it switched off.** Edit the copy, then switch it on. Scripts calling the duplicate endpoint get the same behaviour.
- **Copying SLOs between systems reports a copy it had to leave out** instead of stopping partway through.
- **Profile-provisioned SLOs no longer fail silently against a manual SLO.** When a profile SLO would land on a panel a manual SLO already watches the same way, the sync now says so by name and carries on with the rest of the dashboard.

## [0.2.96.14] - 2026-09-23

### Fixed
- **The SLO and anomaly detail tables were hard to read, in both themes, and for two separate reasons.** Every other row was painted as a 30% black slab in light mode and a 30% white one in dark, rather than the faint tint intended: the helper that dims a colour *replaces* its transparency instead of scaling it, and the value being dimmed was already almost fully transparent. Separately, the text on those rows asked for the "dark" shade of each colour regardless of which theme was active — those shades are drawn to sit on a white page, so on a dark one they came out the same brightness as the background and faded into it. Both are fixed, and the tables now read the same way in light and dark.
- **The Apdex score in a series row stayed unreadable in dark mode even after the rest of the row was fixed.** It took its colour from a helper whose comment claimed to be theme-aware but which returned the same two fixed shades either way — about 3.3:1 against the surface behind it, below the accessibility floor for text that size.
- **The same washed-out text ran through the rest of the SLO and anomaly screens**: the anomaly table's own column headers (the worst of them, at 2.8:1, below the floor even for large text), the SLO list, the status chips, the tracked-regression tables, the scenario headers and the feedback labels. All of them now follow the active theme.
- **Expanding an anomaly row made it stand out less, not more.** An opened row was drawing a fainter background than an ordinary striped row sitting next to it. It now uses the same emphasis the panel beneath it already used.
- **A border meant to be a hairline was rendering five times too strong** around the empty-SLO panel and in the SLO list — the same transparency mistake as the row striping, in a different place.

### Changed
- **Row states now read in order.** With the heavy band gone, a striped row, a hovered row and a selected row had ended up within about 3% brightness of each other, and hovering a row could make it lighter or darker depending on whether it was odd or even. Each state is now distinctly stronger than the last, whichever row you are on.
- **Status chips are a flat tint instead of a gradient.** The gradient had three colour stops separated by two hundredths of a percent of transparency — invisible, but the browser still had to redraw it for every chip. The dark-mode error chip also had its tint lightened so its label clears the contrast floor, which it previously missed.
- Removed a frosted-glass blur from table rows, value chips and status chips. There was nothing behind them to blur, so it changed nothing on screen while still forcing the browser to treat every row as its own layer. It is kept on the one header that genuinely has content scrolling beneath it.
- Row transitions name the properties they animate rather than animating everything, so selecting a row no longer animates its border growing.
- Removed two unused exports from the SLO table helpers, and the duplicated copy of the column-header styling that had drifted from the shared one.

## [0.2.96.13] - 2026-09-23

### Fixed
- **The metric picker in report templates took the better part of a minute per panel, and offered names that could not match anything.** Asked without a test run — which is what the report-template path does — it answered "every series this panel has ever recorded", scanning a table with no index for that question: seven such calls on production averaged 54 seconds each and read 25 GB, where the same lookup scoped to one run averages 10 milliseconds. It now resolves the dashboard's most recent run and answers from that, which is both far faster and the more useful answer: the series the panel produces today, rather than names from runs whose naming has since changed. Those stale names were a real problem in their own right — the compare card would offer one, then draw a row with no values and no URL, because nothing in either compared run matched it.
- If that run turns out to have nothing for the panel — a dashboard added after it, or a run whose collection for it failed — the old unscoped search still runs, so the picker is never silently empty. It is now bounded by a ten-second database timeout, the same guard the live analysis queries already use, so a slow one releases its database connection instead of holding one of fifty for a minute.

## [0.2.96.12] - 2026-09-23

### Fixed
- **A test run with more than 3449 panels lost its whole panels stage.** Postgres accepts at most 65535 parameters in one statement, and the panel insert spends 19 of them per panel in a single statement covering every panel of the run — so past that count the statement was rejected outright rather than running slowly. Panel counts scale with dashboards per run, so this was reachable rather than theoretical. The insert now splits into as many statements as the parameter budget allows.

### Changed
- **Metric writes make about five times fewer round trips.** The same parameter budget was being spent 200 rows at a time against a hard-coded constant, using 3800 of the 65535 available. Both sites now derive their batch size from their own column list, so the number moves by itself when a column is added instead of drifting toward the ceiling unnoticed — which is what the panel insert did.
- Removed a dead Dynatrace method that stored panel documents. Nothing had called it since the pipeline moved to the shared batched upsert; its only remaining caller was a test reaching past the class to invoke it directly. The assertion that test made about the live panel insert moved to the pipeline that actually performs it.

## [0.2.96.11] - 2026-09-23

### Changed
- **Answered four open performance questions against the production database, instead of guessing at them.** Two were refuted, one confirmed and one re-diagnosed. The report generator is *not* what drives the unexplained reads on the metrics table — it sorts rather than using that index, and the index does not appear in its plan at all — so a candidate that looked convincing is now ruled out in writing. The lookup behind the report-template metric picker is confirmed pathological: a handful of calls averaging 54 seconds each where the same lookup scoped to one test run averages 10 milliseconds. The predecessor lookup everyone expected to be slow walks at most nine rows here, so it needs nothing. And the panel list slowed from 0.9 to 2.7 seconds for a reason the query cannot fix: the database is no longer able to answer it from the index alone. Notes and numbers are in TODOS.md so the next person starts from measurements rather than from the same guesses.

## [0.2.96.10] - 2026-09-22

### Fixed
- **The worker stopped re-reading a whole live test run every minute, which was the largest single consumer of database I/O on the deployment.** `upsertPerfTestStatistics` recomputes the perf-test `ds_metric_statistics` on every 60 s incremental tick, and it reads the *run*, not the tick — so on a long test its cost climbs with the run while the ticks stay a minute apart, making the total quadratic in run length. Profiled on production with `pg_stat_statements` ordered by blocks read (not by wall clock, which hides it), it was **7055 calls, 5509 GB read and 18.5 hours of database time — eight times the next entry**. That is what collapses the buffer cache while a long test is running — which makes it a candidate for the recurring API stall seen at nightly test end, though not for slow reads logged outside a run window, where `jobs=none` in the `SlowRequest` line rules a worker job out. The pass now runs on a geometric cadence: only once the run has grown by `PERF_TEST_STATS_MIN_GROWTH` (default 30%) of its own length since the last one, which makes the total across a 3-hour run roughly 4.3x a single pass instead of 93x. Nothing a tick writes survives the analysis it belongs to — `StatisticsPipeline` deletes and rewrites every one of these rows from `ds_metrics` at analyze time — so the only thing a skipped tick can affect is how fresh the live display is. Set the variable to `0` to restore the previous behaviour.
- **The virtual-user panel stopped reading three other tests' data to answer about one.** `virtual_users` carried TimescaleDB's default index on its time column, and Postgres preferred it to the `(test_run_id, time)` index on every query — then discarded most of what it read, because four nightly tests share a chunk's seven-day time range and the test id was only applied afterwards. On a 3-hour run the endpoint touched 592,940 buffers to return 261,597 rows; through the right index it touches 11,975. Deployment-wide that index had read 1.65 billion rows. It is dropped (migration 1811). This is not a statistics problem and no amount of `ANALYZE` would have fixed it: each test occupies its own slice of the night, so the two filters are strongly correlated and the planner costs them as if they were independent. Nothing in the product queries virtual users without naming a test run, and the remaining index carries time as its second column, so every existing query keeps a full index path.
- **The analysis time range dialog's overview chart no longer reads millions of raw samples to draw a hundred points.** `GET /test-runs/:id/summary-timeseries` aggregated raw `transactions` and `requests_raw` across the whole run — 5,041,887 rows for ~360 buckets on a 3h07m run, and second on the whole deployment by blocks read (525 calls, 686 GB). It now reads the `transactions_5s` and `requests_raw_5s` continuous aggregates, which already hold the count and mean response time per 5-second bucket, and falls back to the old scan for anything they cannot answer: SUT-imported runs, a system hidden by row-level security, or a deploy whose aggregate refresh policies are not running. Two behaviour changes that are deliberate: the bucket size is rounded to a multiple of 5 seconds so the aggregate composes exactly, and buckets are aligned to the run's 5-second-floored start rather than to its exact start, so they can sit up to 4 seconds earlier than before. Sample totals are identical (verified 5542 = 5542 against the raw query).

## [0.2.96.9] - 2026-09-22

### Changed
- **The repository guide an AI assistant loads is a tenth of its former size.** `CLAUDE.md` had grown to 1872 lines (198 KB, roughly 50k tokens) that were read into every session before a single question was asked — and almost all of it was worker-internal detail that an API or frontend task never needs. It is now 329 lines of what is true everywhere: quick start, the project index, the stack, the dual-authentication contract, the environment variables, the cross-app patterns, and the 33-entry symptom index. Everything else moved, verbatim, into a `CLAUDE.md` beside the code it describes — `apps/worker/` (ADAPT, the pipelines, `ds_metrics`, the SLO evaluation types), `apps/api/` (RBAC and row-level security, idempotent provisioning, the SUT export) and `apps/web/` (authenticated fetch, the Plotly container rule, the transaction time-series route) — each of which is loaded automatically when that directory is touched, and not otherwise. The four how-to tutorials moved to `docs/reference/tutorials.md`. Nothing was deleted: every "Common Issues" entry now names the file that explains its cause instead of pointing "above".

## [0.2.96.8] - 2026-09-22

### Fixed
- **A Trend SLO's chart is readable.** It opens on one series — the failing one, or the steepest drift if none failed — drawn with a dashed **fitted line** showing the drift the SLO judged, labelled with the series name and its `%/h` (`TX_HOME_01 · +28.5 %/h`). Clicking that series' row in the table returns to the all-series overview, and clicking any other row switches to it. The red SLO threshold line is no longer drawn on a trend chart: its unit is `%/h` while the axis is the panel's own, so the line sat at a meaningless height. A series is coloured from the verdict the worker reached rather than from comparing its values against a threshold in a different unit.
- **Any SLO chart mixing a single-point series with a time series drew an unreadable wall of date labels.** A series with one point was drawn as a bar keyed on its own name, which puts Plotly's x-axis into category mode — so every timestamp of every other series on the panel became its own tick label. Single-point series are now drawn as a point on the time axis whenever the chart also holds a real time series; a panel where *every* series has one point still draws bars. This affected average and maximum SLOs too, not only trend.
- **A trend SLO whose auto-picked series had no data rendered a blank chart.** The `validate_with_default_if_no_data` row is judged like any other series and can be the failing one, but no dashboard produced it, so selecting it matched no measurements. Such a row is no longer auto-picked, and any selection that matches nothing now falls back to showing every series instead of an empty box.
- **A drift of less than 0.05 %/h read as `-0.0 %/h` on the chart and `0.0 %/h` in the table below it.** Both now round before taking the sign.

## [0.2.96.7] - 2026-09-22

### Fixed
- **Performance Analysis rated a transaction that failed every execution "Excellent".** The Apdex sketch a row is scored from holds the response times of the failed executions too, and a failure is usually fast, so a 100% error rate read as a perfect score. A transaction, sampler or scenario with no successful executions now shows **No data** with "No successful requests to score" instead of a rating, and is left out of the scenario and overall weighted Apdex it used to lift.
- **Performance Analysis rated an Apdex computed over a handful of requests.** Below 50 successful executions — the same floor as an Apdex SLO's default `apdex_min_samples` — a single request moves the score by a fifth. Such a row now shows **Too few** and names the count it has, rather than an Excellent or an Unacceptable that means nothing. The threshold column, counts and error rate are unchanged; only the rating is withheld.
- **A Trend SLO no longer withholds a verdict when there is no clear trend.** A series whose slope fails the correlation floor (`|r| < 0.5`, or fewer than 10 points) is what the floor exists to *not* flag, so it now **passes** instead of being reported as unevaluated; the series row still says "No clear trend" and carries its `r`. A trend check in which every series is weak is a pass rather than "None of the N targets could be evaluated". Stored results keep their previous verdict until the run is re-evaluated.

## [0.2.96.6] - 2026-09-22

### Added
- **A profile SLO can now target the performance-test scenario dashboards.** The profile SLO dialog lists a **Performance test metrics — every scenario** entry beside the Grafana template dashboards. An SLO on it is provisioned onto every `Performance test metrics <scenario>` dashboard of a system that matches the profile — including scenarios that first appear in a later run — so the per-scenario `Transaction Error Rate < 2%` that had to be added by hand for each of a system's 22 scenarios is one row on the profile. The run-wide `all aggregated` roll-up and the no-scenario `default` bucket are left out; the pattern is a regex over the dashboard uid (`dashboardUid` on the API, `^performance-test-metrics-(?!all-aggregated$|default$)` by default) for anyone who wants a subset. The same works from YAML provisioning with `source: performance-metrics`. The regex is validated on save and cannot reach Grafana or Dynatrace dashboards.

### Fixed
- **Profile-provisioned SLOs were judged as an average whatever their evaluation type.** The provisioning step wrote the type into the SLO's configuration only; the worker reads the column, which was NULL, and fell back to `mean`. A `max` or `q95` SLO from a profile therefore passed or failed on the average. The column is written from this version and backfilled by migration 1810 for existing rows, so a profile SLO that used to pass as an average may fail as a maximum from its next evaluation on; stored results are not re-evaluated.
- **An SLO evaluated on the 50th percentile was evaluated on the average.** Both SLO dialogs offer `q50`; the worker had no mapping for it and fell back to `mean`. It now maps to the median.
- **A profile with only performance-test SLOs was never provisioned.** The auto-config pass skipped a system as soon as its organization had no Grafana template dashboards to sync, before it reached the profile SLOs.
- **Switching a profile SLO between Grafana and performance-metrics via `PUT` now re-resolves its dashboard columns** the way `POST` does, instead of leaving the old template's label or uid behind; a Grafana source without a `profileDashboardId` is a 400 on update as well as on create.

## [0.2.96.5] - 2026-09-22

### Added
- **Row menus now open a series in the Graphs, Compare or Trends card.** Every context menu on a row that names a series — the Performance Analysis overview (transaction and request rows), the Top 10 transactions and Top 10 requests lists, the Anomaly Detection table, and the SLO results (Grafana, Dynatrace and performance-metrics series rows, plus the Apdex transaction and request rows, which gain a ⋮ menu where they had none) — carries **Open in Graphs / Open in Compare / Open in Trends**. Each is a real link that opens the run in a new tab on the Reporting tab with that card expanded and its Dashboards → Panels → Series pickers already set to the row's series, so one click on "Add series" plots it. A link for a percentile RT panel lands on the Avg panel the Compare card keeps; a link applied once stays applied — collapsing and re-expanding the card does not put the picks back. The same menus on performance-test rows (Anomaly Detection and SLO results) also offer **View in Performance Analysis**, which jumps in the same tab to the Performance Analysis card's Overview with the row's scenario selected, expanded and its transaction filter set. The links compose the stored series name the way the worker writes it (`Performance test metrics <scenario>`, panel 101/201, `transaction.sampler` with the worker's prefix rule), so a request row lands on its own series, not its transaction's.

## [0.2.96.4] - 2026-09-21

### Added
- **Trend SLO.** A new `Trend` evaluation type judges how a series drifts *within* the run: `StatisticsPipeline` now writes `ds_metric_statistics.trend_pct_per_hour` (OLS slope of value against time, as % of the series mean per hour) and `trend_corr` (Pearson r), and an SLO such as `Transaction RT Avg — Trend < 10 %/h` fails the series whose response times climb during the steady state. It catches what neither a scalar SLO nor ADAPT does: a run that starts fine and degrades, on a workload whose baseline runs all degrade the same way (system-a-00011, `TX_SEARCH_10`: +26 %/h at r 0.66). A series with |r| < 0.5 or fewer than 10 points is reported with its slope but not judged — `No clear trend` in the series table, `meets_requirement: null` and `weak_trend: true` on the target — so an outlier-driven slope on a flat series cannot fail the run. The unit is always `%/h`, whatever the panel measures. Migration 1809 adds the two columns; rows written before it hold NULL until the run's statistics are recalculated (a re-evaluate with "recalculate statistics", or the Recalculate baseline statistics button), so a trend SLO on an old run reports no targets until then.

### Fixed
- A metric SLO's message counted every judged series as failed (`15 of 15 targets failed`) when only some did; it now counts the series whose `meets_requirement` is `false`.
- A metric SLO in which no series could be judged (every series weak-trend, or every series excluded by the match pattern) is now recorded as not evaluated (`meets_requirement: null`, "None of the N targets could be evaluated", a "No clear trend" / "Not evaluated" chip) instead of an affirmative pass. This also applies to an existing SLO whose match pattern happens to exclude every series on a run: it read Pass before and reads Not evaluated now; the run verdict is unchanged (an unevaluated SLO counts as a pass there).
- Switching an SLO away from Trend now restores the panel's unit (from the configuration sent with the update, or clears it), instead of leaving `%/h` on an average SLO; a Trend SLO created from a profile or via provisioning carries `%/h` as well.
- The requirement sentence for a Trend SLO reads "Drift over the analysis window should be less than 10 %/h" in the SLO card and in reports, and a Trend threshold on a `percentunit` panel is no longer divided by 100 on save.

## [0.2.96.3] - 2026-09-21

### Fixed
- **A profile benchmark's Match Pattern is now applied.** grafana-sync's auto-config stamped the profile's pattern into the `benchmarks.match_pattern` column only, while the worker's `RequirementChecker` reads `configuration.matchPattern` — so an SLO provisioned from a profile judged every series on the panel, and the edit dialog showed an empty pattern field. Auto-config now writes the pattern into `configuration` as well, and `BenchmarkMatcher` folds a column-only pattern into `configuration` for rows stamped before this version (the JSON wins when both are set). Runs whose profile-driven SLOs carry a pattern can change verdict on their next re-evaluate: series the pattern excludes become N/A instead of being judged.

## [0.2.96.2] - 2026-09-21

### Added
- **SLO dialog: "Exclude matching series" beside the Match Pattern field.** Excluding one series from an SLO used to need a negative lookahead (`^(?!.*TX_SEND_16).*`). The checkbox inverts the pattern instead: series that match are reported but not judged (`meets_requirement = null`), every other series is evaluated as before. Stored as `configuration.invertMatchPattern` on the benchmark — no schema change — and echoed into `check_results.requirement.invert_match_pattern` so the run page and the report read "For series not matching pattern". Existing SLOs are untouched; profile benchmarks do not carry the flag yet.

## [0.2.96.1] - 2026-09-21

### Fixed
- **Transaction / Request Error Rate SLOs on the performance-test dashboards now judge the run's real error rate.** An `avg` check on panel 105 (Transaction Error Rate) or 205 (Request Error Rate) used to average the per-minute error-rate series unweighted, so one failed execution in a quiet minute counted 100 % beside a busy minute's 0 % — on a sparse transaction the SLO reported 10.97 % where Performance Analysis showed 7.49 % for the same run and window (system-a-00011, `TX_SEND_16`). `DataAggregator` now reads `SUM(failed) / SUM(total)` from the `test_run_transaction_stats` / `test_run_sampler_stats` rollup — the same figure Performance Analysis and the Apdex fast path use — scoped to the dashboard's scenario (taken from the pipeline-written label on the statistics rows; the `all aggregated` dashboard pools every scenario), over the same ramp-up/ramp-down-excluded window the bucket mean was computed over, and only for dashboards backed by a `performance_test` metrics source. A series the rollup does not know keeps the old bucket mean and is named in a worker warning, and a rollup read that fails logs the cause and keeps the bucket mean too, so a missing or half-written rollup is visible rather than silent and never turns a verdict into "no result". `max`/percentile checks on these panels still read the per-bucket series. Existing check results keep their stored value until the run is re-evaluated. The request-level series-name rule is now one shared SQL fragment (`samplerMetricNameSql`) used by both the writer and this reader, so the two cannot drift.

### Changed
- `package.json` / `package-lock.json` version caught up with `VERSION` (0.2.95 → 0.2.96); they had been left behind by the 0.2.96.0 bump.

## [0.2.96.0] - 2026-09-21

### Added
- **"Dynatrace Hosts" report section** — the Dynatrace card's Hosts tab, in a report. One row per HOST entity mapped to the run's system / environment / workload, showing the host's labels and, per selected column, the average over the run window: **CPU** (usage % plus the host's CPU core count), **Memory** (usage % plus total memory) — both on by default — and optionally **Disk utilization**, **Network traffic** and **Problems** (count with worst-severity colour, as on the tab). Rows sort like the tab: hosts with problems first, then CPU descending. The config form lists the mapped hosts in a multi-select that shows each host's labels, with a separate label filter to narrow that list (AND across labels, like the tab) and a one-click "add all hosts matching the filter"; leaving the selection empty means every mapped host. A **Group hosts by label** switch renders one table per label instead (a host with several labels appears under each; unlabelled hosts go last under "No label"). `DynatraceService.fetchHostsReport` batches per Dynatrace instance — one `/metrics/query` per column, one `/entities` call for cores and memory, one `/problems` call — and fails soft per call, so a metric the tenant does not serve leaves a dash in that column rather than blanking the row. Section type id `dynatrace_hosts`; config `{ hostIds?: string[], columns?: ('cpu'|'memory'|'disk'|'network'|'problems')[], groupByLabel?: boolean }`.

## [0.2.95.43] - 2026-09-21

### Fixed
- **Saving a compare preset on a Dynatrace dashboard failed with `invalid input syntax for type uuid: "dynatrace-61"`.** The compare picker lists Dynatrace dashboards as synthetic rows with id `dynatrace-<n>` (they are grouped per host from `dynatrace_queries`, not read from `application_dashboards`), and `SavePresetModal` posted that id as `application_dashboard_id` on open and on every filter change — only the reset-on-close path looked at the metric's real uuid first. The three sites now share `resolvePresetDashboardId`: the metric's `applicationDashboardId`, else the picked dashboard id when it is not synthetic, else the first added series' `dashboardId` (which is the real uuid); a synthetic id is never sent.

## [0.2.95.42] - 2026-09-21

### Fixed
- **A provisioned compare-config template on a `performance-test-metrics-*` dashboard never applied.** `applyGoldenPathClassifications` runs in the API at run completion and skips any panel that already has a `ds_compare_config` row — but `PerformanceTestMetricsPipeline` seeds a default panel-level row for every perf-test panel during the run, before completion, so the template was reported as "already configured" on every run, forever, and an `absThreshold` in `template_ds_compare_configs.yaml` never reached ADAPT. The golden path now merges a template into a row the worker seeded and nobody has touched since (`updated_by = 'worker-pipeline'`): the template sets the classification and the overrides it names, the worker's `aggregation` / `minSampleCount` / percentage / IQR keys are kept, and the row is stamped `system:golden-path`. Rows a user edited are still left alone — `updateDsCompareConfig` now stamps `updated_by` with the caller, which it previously did not, so that distinction actually holds. Unchanged but worth knowing: a `^performance-test-metrics-` regex also matches the display-only `performance-test-metrics-all-aggregated` dashboard, which the worker deliberately seeds no compare config for — the golden path has always created one there from such a template; exclude it in the pattern if that is not wanted.

## [0.2.95.41] - 2026-09-17

### Changed
- **The Transaction/Request Impact panels are now Transaction/Request Concurrency, and the number is a plain count.** Panels 108/219 (v0.2.95.38) held `SUM(response_time) / bucket_seconds` in `ms/s`, a unit nobody could read at a glance. The same figure divided by 1000 is `throughput x avg_rt` — by Little's law the average number of requests of that transaction in flight, so `4.8` on a transaction means ~4.8 of its requests are always being served, and the sum over every transaction is the run's total concurrency (≈ the thread count in a closed-model test with no think time). The panels keep their ids, their `RED_duration` / lower-is-better / `mean` compare config and their place in every dropdown; only the title, the unit (now empty, like Apdex) and the stored value change. What the number is sensitive to depends on the load model: with a fixed arrival rate its percentage change is identical to RT Avg's, and with fixed threads and no think time it is pinned at the thread count and a regression surfaces on Throughput instead — its own signal is the absolute cost a shift adds to the run, which is why lowering `percentageThreshold` on this panel's compare config is still the way to catch a sub-15 % shift on a high-volume transaction.

  Rollout notes, since the ids did not change: a run analysed on v0.2.95.38–40 holds the panel in `ms/s` under the old title and pools into ADAPT baselines 1000x too large until it is **force re-fetched** — the tell is `ds_control_group_statistics.unit = 'ms/s'` on panel 108/219 (the new run's own ADAPT table reads `Concurrency` throughout), and a run that was live across the deploy or a regression tracked on the panel in that window needs the same repair. A graph or report preset saved against the `Impact` title matches no rows on a newer run (re-save it), and an `absoluteThreshold` entered in ms/s on that compare config is now 1000x too lax (divide it by 1000 or clear it). The incremental perf-test upsert now also refreshes `panel_title` / `dashboard_label` on conflict, so a tick's 60 s overlap no longer rewrites a bucket's value and unit while leaving its old title in place.

## [0.2.95.40] - 2026-09-17

### Fixed
- **The Top 10 requests / URLs tabs took ~17 minutes to load on a 314-transaction run.** Both tabs looped every transaction and called `GET /transactions/:name/samples` one at a time; each call answered its sampler rows from the rollup in milliseconds and then spent ~3 s (29 s cold) in `attachParallelGroups`, whose `requests_raw` walk has no index leading with `(test_run_id, transaction_name)` and so reads ~1.5 M rows per transaction to collect 5,000 — for a controller chain neither tab displays. New `GET /test-runs/:id/samplers?excludeRampUp=` returns every sampler of the run from `test_run_sampler_stats` in one indexed read (1,936 rows in 165 ms on the same run); the tabs use it through `fetchRunSamplers` and fall back to the old per-transaction loop only when the route answers 404 (a run with no rollup) or 202 (rollup being built). The transaction row-expand still pays the 3 s chain walk — one transaction at a time, where it is tolerable; see `docs/ops/2026-09-17-top10-requests-tab.md` for why the index is not the next step.
- **An aggregated `error_percentage` SLO was 81 % of a batch re-evaluate.** `AggregatedBenchmarkEvaluator` counted `success = false` over the run's `requests_raw`, a parallel seq scan of the whole 7-day chunk (~10 GB per run; 3–136 s each on six system-a runs, 377 s of a 465 s job). It now reads `SUM(failed_count) / SUM(total_count)` from `test_run_sampler_stats` for the SLO's `ramp_up_excluded` variant, which reproduced the stored value on all six runs to 4 decimals, and falls back to the raw count only when the run has no rollup rows. Known residue, unchanged from `ApdexCalculator`: the rollup window also trims ramp-down where the raw clause trims ramp-up only. The `transaction_response_time` / `request_response_time` aggregates are still raw scans. Evidence in `docs/ops/2026-09-17-reevaluate-checks-stage-investigation.md`.

## [0.2.95.39] - 2026-09-17

### Fixed
- **A duplicated SLO can be re-pointed at another dashboard/panel.** The Duplicate action (#610) opened the edit dialog on the clone, but that dialog has always locked Source, Dashboard and Metric ("cannot be changed when editing existing SLO"), so a duplicate could only differ in its threshold — not the one thing a variant usually changes. The dialog now takes `allowMetricChange`, set only when it opens on a fresh duplicate; a plain Edit stays locked, and Source stays locked either way. Under the hood two gaps made the pickers dead even when enabled: `PUT /benchmarks/:id` ignored `applicationDashboardId` (the column `ChecksPipeline`/`BenchmarkMatcher` match on), and the update payload sent `configuration.id` from a Grafana `id` only, so a Dynatrace metric (which carries `panelId`) kept the old panel id. The update now persists `application_dashboard_id` and moves `metrics_source_id` with it (the edit form re-matches on that first), the Dynatrace payload uses the metric's `panelId` and `applicationDashboardId`, and a performance-test dashboard picked in the edit dialog loads its panels from `ds_metric_statistics` like the add dialog does (the edit form fetched dashboards for `source === 'grafana'` only, so a `performance-metrics` or `custom` SLO fell into a read-only text branch; that branch is gone). The synthetic-panel upgrade no longer re-selects a panel by the old benchmark's title after the user has re-pointed the dashboard.

## [0.2.95.38] - 2026-09-17

### Added
- **The Top 10 performance-ranking figure is an ADAPT metric.** The perf-test pipeline writes two new panels on every scenario dashboard — **Transaction Impact** (108) and **Request Impact** (219) — holding `SUM(response_time) / bucket_seconds`, i.e. `avg_rt x throughput`: the `impact_score` the Top 10 lists rank on (`avg_rt x count`) per second of run, so two runs whose bucket sizes differ stay comparable (`SUM(value x bucket)` over the analysis window approximates `test_run_transaction_stats.impact_score`; they differ on NULL response times, which the rollup counts and `SUM` skips, and where the window edge falls inside a bucket). Both carry a classified compare config (`RED_duration`, lower is better, `mean`), so a small response-time shift on a high-volume transaction is judged by the total time it costs the run rather than by its percentage alone. Default 15 % / IQR thresholds apply, and ADAPT's percentage check is mandatory for a full `regression` label — an `absoluteThreshold` alone only yields `partial regression` — so the way to catch a sub-15 % shift on a high-volume transaction is a lower `percentageThreshold` on the Impact panel's compare config (the IQR check, when valid, must agree as well). Rollout caveats: the panels are written by the perf-test stage, which a finalised run **skips** — a run analysed before this version gains them only through a **force re-fetch** re-evaluate, not a plain re-analyse (do not force re-fetch a SUT-imported run that has no raw `requests_raw`/`transactions` — the force path deletes the perf-test rows before it finds nothing to rebuild from); a live run that straddles the worker deploy gets Impact series that start at the deploy (the tail path only aggregates the last tick), and force re-fetch is again the repair; and ADAPT compares Impact against whichever control runs already carry it, so the first runs after the deploy are judged on a 1-, 2-, 3-run baseline for this panel while every other panel uses the full group — expect Impact-driven verdicts to be noisier for the first few runs per workload. `isRequestPanel` (web + report) also accepts 219 so the request-impact rows get their URL; 210-218 stay the web's virtual URL panels, which is why the id is not 210.

## [0.2.95.37] - 2026-09-17

### Added
- **A golden-path template can select a panel by `panelTitle` (#611).** #609 made `dashboardUid` a pattern, but a Dynatrace host dashboard family gives the same panel a different `panelId` on every dashboard (`CPU Usage` is 15735 on one host, 19755 on the next — 28 ids for 28 hosts), so one stanza per (dashboard, panel) was still required and went stale on every new host. An entry may now omit `panelId` and give `panelTitle` instead; on test-run completion the title is resolved per dashboard against the panels its recent runs recorded in `ds_panels` (the SUT's last 10 completed runs, read once per run, index-bounded, and only when a title template exists). `regex: true` applies to `panelTitle` as it does to `dashboardUid`, so a literal uid can pair with a pattern title or both can be patterns. A title matching several panels on one dashboard seeds all of them; one matching none is a no-op for that dashboard; a dashboard whose panels have not been collected yet is picked up on the next completion. An exact `panelId` still wins over a title resolving to the same panel, after the exact > regex > wildcard uid precedence; an invalid title pattern is logged and skips that template only. The provisioning upsert keys a title-only row on `(dashboard_uid | NULL, NULL panel_id, panel_title, regex)`, and an entry with neither `panelId` nor `panelTitle` is counted as an error. Files that name every panel by id behave as before; `panelTitle` beside a `panelId` stays descriptive.

## [0.2.95.36] - 2026-09-17

### Fixed
- **The SUT config SLO list showed other systems' SLOs.** `useSLOManagement` queried `GET /benchmarks?systemId=…`, but the endpoint reads `systemUnderTestId`; the unknown parameter was ignored, so the list was filtered on environment and workload only and every system sharing those names (three systems on one environment and workload on the dev database) showed each other's SLOs. Selecting one of the foreign rows and copying it was then silently dropped by the API, which reads the source scope itself. The other three callers of the endpoint already used the right name.
- **Copying an Apdex or aggregated SLO to another scope skipped it, or overwrote an unrelated row.** `copyToScope`'s conflict probe spread `application_dashboard_id`, `generic_check_id` and `config_title` conditionally, and an Apdex or aggregated SLO has none of them — the probe was then the target scope alone and matched whatever SLO the target held first: `skip` skipped the copy, `overwrite` rewrote a random SLO with Apdex fields. The probe is now keyed per type (`transaction_name` for Apdex, `aggregate_metric` + `aggregate_stat` for aggregated, dashboard/check/title/panel for metric). The copy also dropped `aggregate_metric` / `aggregate_stat`, `match_pattern`, `validate_with_default_if_no_data_value`, `alert_on_breach` and `alert_channels`, so an aggregated SLO arrived with nothing to evaluate; the column list is one `cloneColumns()` shared by copy, overwrite and duplicate.

### Added
- **Duplicate an SLO in place.** A Duplicate action on every row in the SUT config SLO table (`POST /benchmarks/:id/duplicate`) clones the SLO into the same system / environment / workload and opens the edit dialog on the clone, so a variant no longer has to be re-entered field by field. The clone drops `generic_check_id`: it is the golden-path auto-config key and part of `uq_benchmarks_unique`, so keeping it would collide with the source and hand the clone to grafana-sync to manage.

## [0.2.95.35] - 2026-09-17

### Added
- **One golden-path template can classify a panel on every dashboard (#607).** `template_ds_compare_configs.yaml` entries were matched on exact `dashboardUid`, so a deployment with one dashboard per workload needed one stanza per workload for the same panel — 68 near-identical entries for "Request RT Avg", and every new workload silently unclassified until the file was regenerated. An entry may now omit `dashboardUid` (applies to every dashboard of the SUT that has the `panelId`) or set `regex: true` (`dashboardUid` is matched as a regular expression, e.g. `^performance-test-metrics-`). The entity already had both columns — `dashboard_uid` nullable, `regex` never read — so there is no migration. An exact-uid template still wins over a regex or wildcard one for the same panel and metric, so existing files behave as before; an invalid pattern is logged and skipped rather than aborting the run. The provisioning upsert keys on `(dashboard_uid | NULL, panel_id, regex)`, so wildcard rows on different panels and a pattern beside a literal of the same text do not collide. Seeding on test-run completion now loads the run's existing compare configs once and checks candidates in memory, instead of one `findOne` per template per dashboard — the wider matching would otherwise have multiplied that. Seeding stays create-only: existing `ds_compare_config` rows are untouched.

## [0.2.95.34] - 2026-09-17

### Added
- **An Apdex SLO no longer fails on a transaction that barely ran.** A transaction with two executions scored 0.0 and failed the whole workload SLO. Every Apdex SLO now carries a minimum sample count (`apdex_min_samples`, default 50, "Minimum samples per transaction" in both Apdex SLO dialogs): a transaction with fewer executions than the floor is reported with its score and counts but is neither a pass nor a fail (`meets_requirement: null`, `below_min_samples: true` on its target), so the run's overall verdict — `bool_and(COALESCE(meets_requirement, true))` — is unaffected by it. The floor counts **every execution**, failed ones included, not the success-only count that feeds the score: otherwise a transaction with 960 errors and 40 successes would read "too few samples" and pass, while one with 0 successes still fails on NO_DATA. The scenario table shows an amber **Too few** chip (tooltip: the count and the SLO's floor); a transaction-level SLO below the floor — and a workload SLO in which nothing at all was evaluated — shows **Too few samples** in the SLO list with the checker's message, and the workload message reads `All N evaluated transactions meet …` / `No transactions evaluated: all N have fewer than 50 samples`. `POST`/`PUT /benchmarks/apdex` take `apdexMinSamples` (integer 1..2147483647, 400 otherwise; `null` on update resets to 50); the check result stores `requirement.min_samples`. Migration 1808 adds the column **nullable** with `DEFAULT 50` and a `CHECK (>= 1)`: `benchmarks` travels in SUT-transfer bundles, and `json_populate_recordset` inserts NULL for a key an older bundle lacks, so NOT NULL would have rejected every pre-1808 import; readers COALESCE. Existing check results keep their stored verdict until the run is re-evaluated.

### Changed
- **The report and its summary treat an unevaluated SLO as neither passed nor failed.** `slo-renderer` drew a red FAIL pill for any row whose `meets_requirement` was not `true`, and `getSloSummary` counted it as failed; both now key on `false`, render `null` as a neutral N/A (or a warn ERROR pill when `status = 'ERROR'`), and the header chip is neutral rather than green when nothing passed. This also changes how rows written before this version render: an errored or NO_DATA aggregated check used to show FAIL and now shows ERROR / N/A, matching the worker's own verdict.

### Fixed
- **The Apdex SLO dialogs' minimum-samples field can be cleared while typing.** The first cut mapped an empty field to 1 on every keystroke, so clearing "50" and typing "75" produced "175". One shared `ApdexMinSamplesField` holds a text draft, forwards only valid integers, flags an invalid draft and snaps back to the last valid value on blur. Disabling an SLO in the same save as a min-samples edit no longer drops the edit; the apdex-config dialog resets the field on reopen like the other fields.

## [0.2.95.33] - 2026-09-17

### Added
- **The API logs every slow request with the two numbers that explain it.** Nothing timed a request before: the global pipeline was guards → audit context → RLS transaction, none of which measured anything, so "the UI freezes and calls are slow" left no trace in the log. `SlowRequestMiddleware` now logs `METHOD url status ms pool=total/idle/waiting jobs=<active worker jobs>` at WARN for anything over `SLOW_REQUEST_MS` (default 1000). It is a middleware rather than an interceptor so the clock starts before the guards — the API-key lookup in `KeycloakEnhancedAuthGuard` waits on the same pg pool, and a 401/403/429 never reaches an interceptor — and it fires on the response's `close`, so the status is the one the client got and a client that hung up first reads `aborted`. `waiting > 0` is pool exhaustion, not a slow query; `jobs=` names the BullMQ jobs active at that instant, so a burst of slow requests that lines up with a `statistics-calculation` / `control-group-statistics` / `adapt-analysis` job is the heavy aggregation evicting the buffer cache, where no single query looks slow. The pool is sampled synchronously at `close`, before the Redis round trip; the job list is one shared 2 s snapshot (`describeActiveJobs` is single-flight), so the burst the line exists to diagnose — or a slowly-read `@Public()` route — costs Redis one `getActive` pair per 2 s, not ~40 commands per response. SSE streams are skipped. `''`, `0`, negative and non-numeric thresholds all mean the default, never "log everything" (`''` is what a compose `${VAR:-}` produces).
- **Every TypeORM pool logs statements slower than a threshold.** `createTypeOrmConfig` sets `maxQueryExecutionTime` and keeps the logger on `warn` in every environment — `logQuerySlow` emits on `warn`, and production was `error` only, so a slow query was measured and dropped. `SLOW_QUERY_MS` on the API (default 1000); the worker pins both its pools to 5000 in code, since its aggregations and `ds_metrics` upsert batches routinely take seconds and 1 s would log every tick. TypeORM treats 0 as off, so 0/NaN/negative fall back to the default rather than silently disabling it. `grafana-sync` builds its own TypeORM options and is unchanged.
- **The worker logs one line per job exit with its cost.** `Job done|soft-failed|failed: <name> (ID) <run> in Nms (queued Nms)` from the factory's `completed`/`failed` listeners, using BullMQ's own `processedOn`/`finishedOn` stamps, so an API slow-request line naming a job can be matched against how long that job actually ran. A `softFail` pipeline that returns `{ status: 'failed' }` is not called "done"; a `DelayedError` re-park emits neither event, so a parked analyze never reads as a failure; a retried attempt has no `finishedOn` and is timed from now.

## [0.2.95.32] - 2026-09-17

### Changed
- **A workload-level Apdex SLO is evaluated in three database round trips instead of ~1,470.** `evaluateWorkloadLevelApdex` ran the full threshold priority chain per transaction (two queries), then the rollup fast path per transaction, each pair wrapped in `SAVEPOINT`/`RELEASE` — on a 294-transaction run about 1,470 statements for one check. It now loads every transaction-specific override for the workload in one query (`transaction_name = ANY(...)`), looks the workload-level threshold up once and only when the benchmark carries none, and answers all transactions from one rollup statement — `unnest(names, thresholds)` joined to `test_run_transaction_stats`, `GROUP BY transaction_name`, so each keeps its own threshold. Only transactions the rollup cannot answer (no row, or a pre-#298 row without `pct_agg_passed`) take the raw `transactions` scan, still under a savepoint each. The one bulk statement runs under its own `SAVEPOINT sp_apdex_rollup`, so a fatal Postgres error in it (the #326 bigint-overflow shape) falls back to per-transaction raw scans instead of failing the benchmark. Names are deduplicated before the call — a transaction that runs in two scenarios must appear once in the `unnest`, or the `GROUP BY` doubles its counts. Per-transaction results are identical to the old statement on a 294-transaction dev run. Unchanged and now tracked in TODOS.md: a multi-scenario transaction still contributes its name-wide counts once per scenario to the workload totals, exactly as before.
- **The sampler rollup aggregates into a temp table so Postgres can run it in parallel.** `INSERT ... SELECT` cannot use parallel workers, so `SAMPLER_ROLLUP_SQL` sorted every `requests_raw` row of the run serially and spilled even at its 512MB `work_mem` — `Sort Method: external merge Disk: 487,896 kB`, 7.9–8.0 s on a 2.53 M-row run. The same aggregate as `CREATE TEMP TABLE sampler_rollup_base ON COMMIT DROP AS ...` plans with 2 workers (2.65–2.8 s when the scan splits the run's rows evenly, ~6 s when one participant claims most of the run's blocks; `parallel_leader_participation = off` measured slower on the even case and is not set) and the `INSERT` from the 2,236-row temp table is 0.11 s. `last(url_hash, time)` replaces `ARRAY_AGG(url_hash ORDER BY time DESC)[1]`, which materialised every url_hash of a group to keep one. Output checked byte-identical (EXCEPT both ways over the key, both url_hashes and the counts: 0 rows); the statements run under `perfana_system` (TEMP privilege confirmed). `work_mem` is now charged per parallel worker, so the transaction pins `max_parallel_workers_per_gather = 2` and the ceiling is ~1.5 GB per rollup, not 512 MB.
- **The perf-test aggregates and statistics upsert run under the aggregation budget.** `insertDsMetricsFromAggregate` and `upsertPerfTestStatistics` issued bare `dataSource.query` calls at the pool default `work_mem` (4MB) with `statement_timeout` equal to the client `query_timeout` — the requests aggregate spilled 69 MB, the statistics CTE 143 MB, on every live tick. Both now run inside `withAggregationBudget` (own transaction, `set_config(statement_timeout / work_mem, true)` first), the same pair the heavy pipelines use, extracted from `BasePipelineTypeORM.setAggregationBudget` into `helpers/aggregation-budget.ts`. Measured on the 2.5 M-row run: the statistics CTE's outer sort moves in memory (11.6 MB spill gone, 5.99 s → 5.19 s) but its inner `percentile_agg` sort is 314 MB and still spills at 128MB — so the audit's "spills gone" holds for the smaller sorts only. The CLAUDE.md `AGGREGATION_WORK_MEM` budget note now counts these per-live-run statements, which run outside `HeavyStageMutex`. This does not close the TODOS.md "full perf-test collection is not atomic" item: each statement has its own transaction; the DELETE and the four processors are still not one.
- **The full Dynatrace collection writes `ds_metrics` in 200-row batches instead of one statement per point** — `DynatracePipeline.storeMetricsDocuments` issued one `INSERT ... ON CONFLICT` per data point, ~10⁵ round trips per config on a 100-host tenant; it now reshapes the documents (keeping the `timestep`/`ramp_up` DataProcessor computed) and hands them to the incremental collector's `MetricProcessor.upsertMetricsToDatabase`. That upsert now collapses rows sharing a conflict key to one, last wins: a multi-row `INSERT ... ON CONFLICT DO UPDATE` whose `VALUES` carry the same key twice is rejected by Postgres outright (`ON CONFLICT DO UPDATE command cannot affect row a second time`, reproduced on dev), and two enabled `dynatrace_queries` on one panel with the same metric name and no group-by — a shape the dev database already has — produce exactly that pair. The per-row loop tolerated it; the incremental tick path shared the latent bug. Known trade, tracked in TODOS.md: the run's points are flattened into memory beside the documents before the first statement.
- **`ds_panels` has an index on `(test_run_id, application_dashboard_id)`** (migration 1807). Every incremental Grafana tick, `getDsPanelsByTestRun` and the `DELETE` in `PanelsPipeline` sequentially scanned the table (dev: Seq Scan cost 2272 → Bitmap Index Scan cost 5.97). Plain, not `CONCURRENTLY`: a concurrent build cannot run inside the migration transaction, and the table has no retention (one row per panel per analysed run), so on a long-lived deploy the build takes seconds to low tens of seconds and blocks `ds_panels` writers — PanelsPipeline, DynatracePipeline — for that long; reads continue.
- **The tracked-results ADAPT query filters `ds_metric_statistics` by the bound test run ids.** Its `current_metrics` CTE joined on `ms.test_run_id = hr.current_test_run_id`, which is always one of the bound control-group ids, but the planner cannot see that through the CTE chain and scanned the whole table from `historical_regressions`. The redundant `WHERE ms.test_run_id IN (...)` gives it the predicate directly: 70 k rows per worker and 147 ms → 7 k rows and 37 ms on dev; with seq scans discouraged the plan takes `uniq_ds_metric_statistics`, which is what a production-sized table picks on its own.
- **The data sanity check answers "is every point in the ramp-up window?" with an `EXISTS` instead of counting the run.** The "metrics exist but no statistics" branch ran `COUNT(*)` / `COUNT(*) FILTER (WHERE ramp_up)` over every `ds_metrics` row of the run to decide one yes/no; `hasMetrics` has already proved rows exist, so `EXISTS (... ramp_up IS DISTINCT FROM true)` stops at the first steady-state row. `IS DISTINCT FROM true` keeps the old meaning for a never-baked NULL flag (not "in the ramp-up period"). The message loses its data-point count; nothing parsed it.

### Removed
- **The perf-test tick no longer rewrites `grafana_dashboards.panels`.** `updateDashboardPanels` scanned the run's whole `ds_metrics` twice per tick (211 ms parallel seq scan, per minute per live run) to rebuild the `panels` JSON of every dashboard the run wrote to, joined by `uid` unscoped by instance. A perf-test application dashboard has no `grafana_dashboards` row at all (75 on dev, 0 matches); for real Grafana dashboards it duplicated grafana-sync's work, and the artificial Dynatrace rows it also touched have no reader of `panels`. Deleted with its timing step; a test pins that the pipeline never issues a statement against `grafana_dashboards`.
- **`cleanupStaleApplicationDashboards` is no longer called on FK-backed tables.** `ds_panels`, `ds_metric_statistics`, `ds_control_group_statistics`, `ds_adapt_results`, `ds_adapt_tracked_results` and `ds_compare_config` all carry a validated foreign key on `application_dashboard_id`, so the helper's `NOT IN (SELECT id FROM application_dashboards)` can never match — each call was a full sequential scan of the table per job (54 ms / 62 ms on dev at 210 k / 349 k rows, growing with the table) to delete nothing. Removed from PanelsPipeline, DynatracePipeline, StatisticsPipeline, ControlGroupStatisticsPipeline and AdaptPipeline (with its `cleanup-stale-data` substage); ChecksPipeline keeps its call because `check_results` has no such FK.

### Fixed
- Review follow-ups on this branch: the batched-upsert conflict-key dedupe above; mock-only "the row does not echo the name" branches removed from `ApdexCalculator` in favour of fixtures that carry `transaction_name`; the single-transaction rollup wrapper inlined; `SAMPLER_ROLLUP_SQL` references in CLAUDE.md, the test-runs README and `test-runs-performance-query.service.ts` renamed to `SAMPLER_ROLLUP_BASE_SQL`; dead `cleanupStaleApplicationDashboards` spies and queued cleanup answers removed from the Adapt, Dynatrace and ControlGroupStatistics tests (the latter had been feeding the sketch-backfill lookup bogus ids).
- Tests added: bulk rollup failure falls back under the savepoint; workload-level threshold looked up once when the benchmark has none; multi-scenario names deduplicated before the rollup; `applyAggregationBudget` env branches (numeric override, non-numeric → 540000, never `'NaN'`); `upsertPerfTestStatistics` budget order; DynatracePipeline writes N points in one batched statement with the document's `timestep`/`ramp_up`; `MetricProcessor.upsertMetricsToDatabase` conflict-key dedupe and 200-row batching. Worker suite 1,749 passing.

## [0.2.95.31] - 2026-09-16

### Fixed
- **Two trend series with the same name no longer collapse into one zigzag line.** The Trends chart grouped its points by `metric_name`, so adding Transaction RT Avg and Transaction Error Rate from the *all aggregated* dashboard — every panel of which carries one series called `All aggregated` — drew one trace alternating between the two values, on one axis, and the unit picked for the second series never got its right-hand axis. Points are now keyed on the series they were added as (`series_id`), each series is a trace on its own unit's axis, and the legend disambiguates a repeated name with its panel title.
- **An SLO with a "not equal" (or "equal", "at most", "at least") requirement now evaluates it.** The worker implemented only `lt` and `gt`; every other operator logged an "unknown operator" warning and passed the check. On `system-a-loadtest-00001` the *Performance test metrics checkout* SLO required `TX_SEND_16 ≠ 26.25`, the measured value was exactly 26.25, and the result said it met the requirement. All six operators (`lt`, `lte`, `gt`, `gte`, `eq`, `ne`, plus their symbols) are now evaluated in one place shared by the requirement checker and the aggregated benchmark evaluator, and the threshold is compared as a number even though Postgres hands a `NUMERIC` column over as a string — `=` and `≠` could otherwise never match. Existing results are not rewritten; re-evaluate a run to see the corrected verdict.
- **Adding a Service Level Objective on a system with no Grafana dashboard listed the performance-test dashboards under "Grafana Dashboards", and picking one there left the Metric dropdown empty.** `/grafana/application-dashboards` also returns the artificial perf-test rows, and the dialog put every row in the Grafana group besides the perf-test one — the Grafana copy fetched its panels by Grafana uid, which a placeholder does not have. The Grafana group now holds real Grafana dashboards only (system-b, system-a).

- **A Trend Charts section that selects a whole performance-test dashboard no longer merges the four response-time panels into one row.** The report folded Transaction RT Avg / P90 / P95 / P99 under one display title and kept only the last one's values. Each stored panel is a row of its own, labelled with the stored panel title when several share a name.
- **Applying a saved Trends preset whose dashboard was deleted restores its series again** (it used to stop at "Dashboard not found"); the toast still says the dashboard is gone so the save context is known to be a stand-in.

### Changed
- **The Trends and Graphs cards pick series the way the Compare card does**: dashboards → panels → series, every level multi-select with a select-all, so several panels across several dashboards can be added in one click. The three cards share one `MetricSeriesCascade`; Trends and Graphs keep every RT percentile panel and skip the URL panels, which have no per-run statistics or time series behind them. A series added this way also carries its panel's unit, so a mixed-unit trend gets its second axis without setting units by hand.
- **The Custom Graphs report section can also draw Trends-card presets.** Each selected trends preset becomes one chart of its series' statistic (the preset's aggregation) per run, over the same window the Trend Charts section uses (since the last ADAPT change point, at most 10 runs), beside the graph presets. The chart values are the same numbers the Trends card shows: the per-run statistic is read from the transaction and sampler rollups, using the preset's own aggregation, so an aggregated series in a report and in the card agree. A template that lists panels and a trends preset that has since been deleted keeps its panel charts with an inline warning instead of an empty section.
- **Generating a report shows where it is.** The HTML generation job records which section it is rendering, `GET /reports/:id` carries it while the report is processing, and the test run page shows a progress panel ("Rendering section 3 of 8: Custom Graphs") until the report is ready — and waits up to 10 minutes rather than giving up on the viewer after 60 s. Several reports generating at once are each tracked. The progress lookup waits at most 300 ms on Redis, so a stalled Redis slows the report request rather than pinning its database connection.

## [0.2.95.30] - 2026-09-15

### Fixed
- **Opening a test run no longer downloads every ADAPT result just to draw the collapsed Anomaly Detection card.** The card only ever showed counts, yet `useAnomalyDetection` fetched the whole `/anomaly-detection` list on mount and again on every `evaluatingAdapt` status change — 21,231 rows (~19 MB) on `system-b-loadtest-00014`, 26,223 on system-a-00004, parsed and reduced in the browser while the page was loading. Found while investigating the 2026-09-15 08:00–08:15 UI stall: neither the worker log nor the API log showed a server-side stall, and the one thing that scaled with the runs being looked at was this payload. The collapsed card now reads a new `GET /test-runs/:id/anomaly-detection/summary` (`{ total, stale_count, by_conclusion }`, one `GROUP BY`, 148 ms on that run); the row list is fetched only while the card is expanded, and refetched on a status change only if it is open.
- **The expanded list is a third smaller.** `compare_config` was embedded on every row and read by exactly one consumer — the stale-result tooltip — so it is now returned only for stale rows (~4.8 MB of the 19 MB above). The API also builds its classification and config lookups as a `Map` keyed on (dashboard, panel, metric) instead of up to eight linear `find`s per row over the workload's compare configs (475 on that run): that was O(rows × configs) on the API event loop, in the same request every other browser tab was waiting behind.

## [0.2.95.29] - 2026-09-15

### Fixed
- **The collapsed Anomaly Detection card now follows a re-evaluate.** It fetched its results once on mount, so an ADAPT run that finished while the test run details page was open left the card on the old count until a reload — while the SLO card beside it already refreshed on the same realtime status update. The anomaly hook now refetches whenever `status.evaluatingAdapt` (or `status.lastUpdate`) changes, the same trigger `useSLOSection` uses.
- **The collapsed card no longer reads "0 regressions detected" on a running test.** ADAPT only runs after the test finishes, so that number was a verdict on an analysis that had not happened. While the run is live the card says the results will be available after the run has finished, in place of the count and the placeholder badges.

## [0.2.95.28] - 2026-09-15

### Fixed
- **ADAPT no longer passes a verdict on a metric with a single sample.** A metric needs at least `ADAPT_MIN_SAMPLE_COUNT` data points (default 2) on the test run and on average per control run, or it is labelled `incomparable`; a compare config can override the floor per dashboard, panel or metric via `thresholds.minSampleCount`, and the perf-test scenario panels (which hold one point per run by construction) write `1`. Found on a JMeter run where a sampler whose Transaction Controller parent chain broke in the last seconds of the test landed in `requests_raw` as a bare-named series with one bucket — 759 ms against a control group holding one sample of 436 ms — and was reported as a full `regression` beside the healthy `transaction.sampler` series it duplicated. Replayed on that run the label is now `incomparable` and 270 other one-sample results in the same run go the same way; every real series is unchanged. The listener side of the same defect (writing the detached row at all) is fixed separately in perfana-jmeter-timescaledb.
- **The floor is safe against the config it reads and the rows it counts.** `thresholds.minSampleCount` arrives from the API body under a bare object check, so a non-number is ignored rather than aborting the whole ADAPT batch with a cast error, a fraction is floored, and a zero or negative override is clamped to 1 instead of switching the floor off. A NULL `count` on either side reads as no samples, not as a NULL `control_exists` that would skip the `incomparable` branch and fall through to `no difference`.
- **Migration 1806 backfills `minSampleCount: 1` onto existing scenario-panel configs.** The perf-test pipeline inserts compare configs with `ON CONFLICT DO NOTHING`, so a workload analysed before this version would never have gained the opt-out and its Error Count / Active Threads panels would have turned `incomparable` for good on upgrade. The backfill adds the key once (210 rows on the dev database) without marking their ADAPT results stale, leaves any row that already carries a numeric `minSampleCount` alone, skips a `thresholds` that is not an object rather than corrupting it, runs on API boot so a worker rolled out ahead of it labels those panels `incomparable` on the runs analysed in between (re-evaluate them), and recognises a perf-test dashboard by its metrics source or, for dashboards restored from a SUT export that have none, by the `performance-test-metrics-` uid prefix.
- Two dead SQL builders that still emitted the un-floored `control_exists` (`ControlGroupProcessor.buildControlGroupJoinSQL`, `CompareConfigCache.buildDynamicStatisticsSQL`, no callers) are deleted so nobody can revive the bypass.

## [0.2.95.27] - 2026-09-14

### Fixed
- **Dynatrace host metrics that Dynatrace publishes a minute late are no longer missing from a live test run.** Some hosts' minute buckets only appear in the Dynatrace API more than a minute after the minute closes, so the once-a-minute incremental tick — which queried exactly `[last tick, now]` — found nothing for them, recorded the minute as collected because the other hosts had answered, and never asked again. On the deploy where this was found, 109 of 145 hosts across two runs were empty on 73% of ticks, and the only points they ever got came from ticks that happened to be two minutes wide; the sanity check then reported them as `1 points across a 1191s run`. Every live tick now re-queries the previous two minutes as well (clamped at the run's start), so a late bucket is picked up one or two ticks later; the `ds_metrics` upsert overwrites the overlap, which also replaces a partial current-minute bucket with the complete one. The lookback applies only while the run is live: the analyze-time gap fill and a re-evaluate's missing-data retry query windows whose data landed long ago, decompress exactly that window first, and count what comes back as new data — a lookback there would write outside the decompressed span and make an empty gap look like fresh data. The collected-range bookkeeping also refuses to record a range that ends before it starts, which the lookback could otherwise produce when Dynatrace returns only rows older than the cursor.

## [0.2.95.26] - 2026-09-14

### Fixed
- **The first analysis of a large run no longer fails ADAPT with `canceling statement due to statement timeout`, and re-evaluating such a run works again.** The orphan clean-up that runs right after the ADAPT upsert carried a whole-run "does this run have statistics at all" guard written against the row being deleted. On a first analysis the upsert has just inserted the run's rows in the same transaction, so the planner — whose statistics still say ~1 row — nested that guard inside the per-row loop and re-ran it once per row: cost grew with the square of the run's metric count. Across the four runs that finished together on 2026-09-14 it took 5 s, 25 s, 115 s and then, on system-a (26.5k metrics), more than the 120 s ADAPT budget; every re-evaluate of that run then failed the same way, because the rolled-back rows never landed and the estimate never changed. The guard is now keyed on the run list itself (`unnest`) and references nothing from the row, so it is evaluated once whichever join order the planner picks — 9.5 s → 87 ms on a 15k-row reproduction, and the same first-analysis shape that timed out in the real pipeline now completes in under 100 ms. It stays in the same statement as the anti-join so both read one snapshot.
- **`control-group-statistics` no longer logs `0 row(s) inserted or updated` and `No metrics were available to aggregate` on every run.** TypeORM returns the pg rows (`[]`) for an INSERT, so the row count read from `.rowCount` was always undefined while tens of thousands of baseline rows were being written. The upsert now ends in `RETURNING 1` and reports what it actually inserted or updated — exact, unlike a count of the group's rows, which would include rows an earlier aggregation left behind.

## [0.2.95.25] - 2026-09-13

### Fixed
- **Re-evaluating a run with a workload-level Apdex SLO no longer takes 45 s when its transaction rollup is missing.** The Apdex check reads `test_run_transaction_stats` on a per-transaction fast path; a run whose analyze died before the `transaction-stats-rollup` stage has no rows there, and a re-evaluate has no rollup stage, so every one of its transactions fell back to a raw `transactions` scan (317 scans plus a `DISTINCT` over the run on system-a-00002). A re-evaluate's checks stage now writes the rollup first when the run has `transactions` rows but no rollup, which also puts Performance Analysis on the rollup read for that run. Bounded on purpose: only on the re-evaluate path (the analyze path ran the same rollup three stages earlier), at most one run per checks job (the stage is not chunked and the orchestrator waits 30 min on it), and never for a run with no `transactions` rows (the rollup deletes all three tables before rebuilding, and such a run's sampler half must not be wiped on every pass). A rollup the pipeline skipped (`not-completed`, missing start or end time) is now logged at warn instead of being reported as done.
- **`ROLLUP_STATEMENT_TIMEOUT_MS` defaults to 540 s instead of 600 s, and a non-numeric value falls back instead of aborting.** The pool's client-side `query_timeout` is 600 s; at equal deadlines node-postgres tore the socket instead of letting Postgres cancel the statement, `Connection terminated` counts as transient, and `db.transaction`'s retry re-ran the whole DELETE+INSERT rollup up to three times while the orphaned statement kept running server-side. Same rule `AGGREGATION_STATEMENT_TIMEOUT_MS` already follows. The value is now bound through `set_config` rather than interpolated.

### Changed
- **The `checks-evaluation` job accepts a `repairRollup` flag** (set by the re-evaluate orchestrator) so the inline rollup repair is opt-in per enqueue rather than a property of the pipeline.

## [0.2.95.24] - 2026-09-13

### Changed
- **Worker docs: how to tell which path the perf-test stage took, and how to force a rebuild.** `apps/worker/README.md` now lists the log line for each of skip / tail / rebuild (with every rebuild reason), the two tick-lock warnings and what their residue looks like, and how to force a rebuild without deleting the collection-status row — deleting it puts the run on the full-collection path for Grafana and Dynatrace too. The scheduler README no longer calls the performance-test source "(future)" with a NULL `source_id`; the job is `incremental-collection` and keys come from `collectionSourceKey()`. Written for v0.2.95.23 and pushed after #596 had already merged.

## [0.2.95.23] - 2026-09-13

### Changed
- **A finished JMeter or Gatling run no longer rebuilds its performance-test metrics from scratch at analysis time.** The per-minute ticks that store metrics while a test is running now write exactly what the analysis rebuild used to write, so the rebuild has become a fallback. Buckets are sized from the planned duration the test posts at start (60 s when it posts none) instead of from the ~60 s tick window, which had produced 1-second buckets; each tick re-aggregates a trailing minute aligned to the bucket grid, so the bucket straddling a tick edge and a request row that arrives up to a minute late are both computed from all their samples; and the scenario-level error and thread counts are counted over the whole run so far on every tick rather than over that minute. At analysis, the stage finishes the ticks' work — aggregates the tail after the last tick and moves the scenario-level points to the run's end — instead of deleting and rebuilding 100 s (BMS) to 7 min (system-b) of metrics, and on a later re-analysis it skips entirely. It still rebuilds when the ticks could not have produced the final shape: a run that stopped short of its plan or posted none, a run whose rows predate this release (they sit off the final grid and are detected as such), or a run that was never ticked at all (SUT import, legacy run).
- **Finalisation is recorded on the perf-test collection status row and set only by the analysis stage and a force re-fetch.** The gap check that runs before every analysis no longer marks the perf-test row complete (it never has gaps by construction, so it was being certified before the stage that finalises it had run), and a run's collection is considered complete without that row, the same way coverage already ignored it. The stage also holds the live tick's lock while it runs, so a tick that started just before the run completed cannot land after it, and it resets the ticks' recorded ranges before a full rebuild so a rebuild that dies half-way is rebuilt again next time rather than "finished" from its last minute.

### Fixed
- **A run whose end time was not after its start now fails the perf-test stage with a clear error instead of silently deleting its metrics and writing nothing back.**

## [0.2.95.22] - 2026-09-13

### Fixed
- **A JMeter-only run no longer deletes and rebuilds its metrics twice over on every analysis.** The orphan sweep that runs first in `analyze-test` compared the perf-test collection-status row against the key `performance_test::null`, but since the April fix for the row explosion the row carries `''`, so the sweep deleted it every time. A run with a Grafana or Dynatrace source beside it still had a row left and skipped collection in about two minutes; a JMeter-only run had none, took the full path, and spent a minute deleting and seven rebuilding what its live ticks had already stored. On 2026-09-13 four large runs finished together and one of them, system-a, ran that stage past the ten-minute wall clock beside the other three; the job was recorded as completed with no statistics, no ADAPT and no checks, and its abandoned aggregation ran on until the connection was cut. The key is now built in one place for the whitelist and both sweeps.
- **The perf-test rebuild always runs at analysis time, on every run.** Fixing the sweep exposed why the "skip collection" path must not include it: the per-minute ticks write 1-second buckets and one point per minute for the scenario-level error and thread counts, while the rebuild writes run-sized buckets and one run-total point — which is what every baseline holds. Skipping the rebuild made ADAPT compare errors-per-minute against errors-per-run. Runs with an external source had been taking that path since the previous release and should be re-analysed. The rebuild's delete now preserves the Grafana and Dynatrace rows beside it, refuses to delete when a run has no raw request data to rebuild from (a SUT import without the raw group), and a tick that was still queued when the run completed no longer races it. Coverage no longer counts the perf-test row, which is 100% by construction. Making the ticks write the rebuild's shape, so the rebuild can be skipped, is filed as a follow-up.
- **Every analysis stopped spending three minutes deleting nothing.** `metrics-collection` opened with a delete of `ds_metrics` rows whose dashboard no longer exists, with no run predicate: on a compressed hypertable that is a decompressing scan of every chunk, measured at 175–187 s per analysis before it failed — and the failure was logged without its error text, because the log call had its arguments in the wrong order. The application-dashboard delete already removes those rows in its own transaction, so the sweep is gone. The same sweep on the small result tables also had a `NOT IN` over a nullable column, which one NULL row turns permanently false; it now excludes NULLs.
- **`performance-test-metrics` runs under the heavy-stage lock.** It rebuilds a run from `requests_raw` and then aggregates the whole run's metrics, the same shape as `statistics-calculation`; two of them beside a heavy stage is what pushed system-a past the wall clock. It now queues like the other heavy stages instead of racing a timer. The live per-minute tick is unaffected.

## [0.2.95.21] - 2026-09-12

### Added
- **The log viewer can download a container's complete log, not just the visible tail.** A new archive button next to the existing "download visible lines" one streams the whole log from Docker through gzip (`GET /logs/containers/:id/download`) as `<service>-<date>.log.gz`. On Chrome and Edge the browser writes it straight to disk through the same save-file picker the SUT export uses, so a container that has been up for weeks never has to fit in the tab; elsewhere it falls back to a Blob, exactly like the export. Errors show on the button and clear when you switch container.

### Fixed
- **Full logs no longer buffer in the API.** dockerode returns a non-follow log as one Buffer, and docker-modem's demuxer ignores backpressure, so either path would have held the entire log in the API's heap. Both routes now read the daemon through a streaming request and a small `Transform` that strips Docker's 8-byte frame headers, gets backpressure from `pipe()`, passes TTY containers through raw, and keeps a truncated trailing frame instead of dropping it. The two log routes also skip the per-request RLS transaction: they never touch Postgres and should not hold a pooled connection while a stream is open.
- **A streamed download that fails before its first byte now answers a JSON 500 instead of a corrupt archive.** `res.json()` keeps an already-set `Content-Type`, so the error body for both the log download and the SUT export left as an `application/gzip` attachment. The download headers are dropped before the error reply.

## [0.2.95.20] - 2026-09-12

### Fixed
- **A completed run no longer deletes and re-collects everything its incremental ticks stored.** `analyze-test` gap-fills the incremental collection at the start and was meant to skip the collection stages afterwards. It did, but only when *every* source came out complete; one source with a range that still failed sent the run down the full path — all four collection stages, opening with `DELETE FROM ds_metrics WHERE test_run_id` for the whole run and a re-fetch of the whole window from Grafana and Dynatrace. The gap fill had just retried each of those ranges per source, so the full pass could not return anything more; it only cost. On 2026-09-12 two large runs completing together did this at once: 30 M row-store deletes in a minute, 203 MB/s of WAL, a WAL-driven checkpoint every minute for eight minutes, and the API's keep-alive endpoint unreachable for long enough that a third, still-running test was closed by the stale detector. A source ends up incomplete when a tick's range failed outright — the collector threw (an upsert failure, a config row gone, the query load failing) rather than a panel or query answering with an error, which both collectors tolerate — and the retry at completion fails again or the range has already been retried five times. Now a run that had incremental collection keeps it, complete or not — which is what the `proceeding with partial data` warning has always claimed. The incomplete sources keep `is_complete = false`, so the sanity check still scores their coverage and a later re-analysis retries their failed ranges. The full collection path remains for runs with no incremental data at all (SUT imports, legacy runs).

## [0.2.95.19] - 2026-09-11

### Fixed
- **Re-analysing a run older than the compression window no longer sits at "Metric collection".** The window-change dialog without "apply to all" runs a full analysis, whose collection stage upserts every panel into a compressed chunk; TimescaleDB decompressed batch by batch as DML until the per-transaction limit stopped it, ten minutes in. The orchestrator now decompresses the run's span before a full collection (a no-op on a fresh run) and puts the chunks back when the job ends. The re-evaluate orchestrator's per-child running budget goes from 10 to 30 min for the same reason: a statistics batch on a legacy 7-day chunk now spends up to 9 min decompressing before it aggregates.

## [0.2.95.18] - 2026-09-11

### Changed
- **`ds_metrics` is compressed after 2 days instead of 7** (migration 1805). With 1-day chunks this leaves 2–3 days of row store — ~32–48 GB at the 16 GB/day seen on 2026-09-11, against the 227 GB that sat uncompressed in two 7-day chunks. Reads are unaffected (`test_run_id` is the segmentby column). The migration refuses to run unless migration 1804's decompress wrappers exist, since every rewrite of a run older than the window depends on them, and schedules the policy's first run at the next 02:00 UTC (`DS_METRICS_COMPRESS_INITIAL_START` to override) because that run compresses the previous 7-day chunk in one go. `requests_raw` and the other hypertables stay at 7 days to match their continuous aggregates' refresh window.
- **Two worker guards the shorter window makes necessary.** The `missing-data` re-evaluate now decompresses a run's chunks before its gap-fill upsert, as the force re-fetch already did — on a run older than ~3 days that upsert would otherwise stop at `tuple decompression limit exceeded`. And a worker process now keeps at most 8 `ds_metrics` chunks in row store at once (~128 GB at 16 GB/day): a bulk analysis-window apply over 100 runs on distinct days could otherwise inflate the volume by ~1.6 TB. Past the ceiling a run's write stage fails with a warning naming it (`re-evaluate fewer runs at a time`) instead of filling the disk.

## [0.2.95.17] - 2026-09-11

### Fixed
- **Four large analyses finishing together no longer take three of them down.** On 2026-09-11 four runs ended at the same minute; two analyses ran concurrently, each aggregating tens of millions of `ds_metrics` rows on the same Postgres, and evicted each other's pages (buffer cache hit ratio 16 %, 90 MB/s of temp files). Nothing waited on a lock — the jobs were blocking each other on the database itself. Two things were wrong on top of that:
  - The orchestrator raced every stage against a 600 s `setTimeout` that was documented as a pipeline total. When it fired it only abandoned the promise: the aggregation kept running on Postgres while the job reported `partial` (BullMQ *completed*, so the failed count never moved), released its scope lock and its concurrency slot, and the next queued analysis started on top of the orphan.
  - Both analyses' heavy statements then ran to the 540 s `statement_timeout` or the 600 s client `query_timeout`, whichever came first.

  Now the three database-heavy stages — statistics, control-group statistics, ADAPT — run **one at a time across the deployment**, behind a Redis lock (`HeavyStageMutex`: `SET NX PX`, 5 min TTL, 60 s heartbeat, per-acquisition token so a re-dispatched job with the same id cannot release the new holder's lock). The cheap stages still overlap. Those three stages no longer have a wall-clock race at all; Postgres bounds every statement they run. The same lock is taken by the re-evaluate orchestrator's child jobs — by the **child**, never the orchestrator, so a parked analysis can never pin both `perfana-analyze` slots behind a child that cannot be picked up.
- **A second run of the same workload is no longer dropped while the first is analysed.** The scope-lock refusal threw and relied on the job's retry policy (3 attempts inside 15 s); now that a holder's heavy stages queue behind every other analysis, a holder can sit on `sut:env:workload` for an hour, so the second run was failed for good ~15 s after pickup with no progress record ever created. It is now re-parked (`moveToDelayed`, no attempt consumed) a minute at a time for up to 2 h. A heavy-stage lock give-up, or a Redis error inside the acquire, is likewise rethrown into the retry policy instead of being recorded as `partial` — which BullMQ counts as completed.
- **A running heavy stage no longer vanishes from the UI after 5 minutes.** The progress record expires after 5 min and a heavy stage publishes nothing while it runs; the API then evicted the job while its scope lock still refused new analyses. The orchestrator now republishes the record every 60 s for the duration.
- **A re-evaluate no longer fails because its child job sat in a queue.** `waitForJobs` counted queue time against its 600 s budget, so a child behind two analyses was removed and the whole re-evaluate failed. It now polls the child every 10 s and charges the slice to a *running* clock (600 s) or a *parked* clock (1 h) depending on whether the child is in BullMQ's waiting list or active but queued behind the heavy-stage lock. A publish that lands after the wait resolved is dropped rather than leaving the record parked on "Queued".
- **The worker can decompress `ds_metrics` chunks for the first time.** It connects as `perfana_system`, which does not own the hypertables, and TimescaleDB refuses `decompress_chunk` with `must be owner of hypertable`. Every `decompressChunksForRange` since v0.2.93.2 was therefore a silent no-op logged as `skipped`, and the ramp-up `UPDATE` it exists to protect hit `tuple decompression limit exceeded` on any run past 100k rows older than `compress_after` — so an analysis-window change on a run older than a week failed. Migration 1804 adds `SECURITY DEFINER` wrappers (`perfana_decompress_chunk` / `perfana_compress_chunk`), owned by the hypertable owner, `EXECUTE` granted to `perfana_system` only and refused for anything that is not a chunk of the five compressed hypertables. Each decompression runs in its own transaction under a 540 s budget, and a chunk that fails is not retried by the same process — a legacy 7-day chunk is ~10 GB of row store, and every stale run overlapping it would otherwise pay the same failed attempt while holding the lock.

### Added
- **The progress indicator says "Queued".** A job parked behind the heavy-stage lock, or still in BullMQ's waiting list, shows a **Queued** chip with the reason ("waiting for another analysis to finish its database-heavy stage" / "waiting for a free analysis worker") in place of the stage line, in all three variants; the bar and border turn warning-coloured, and the compact variant reads "Queued" instead of "0 %". Jobs not yet picked up are announced every 30 s by `QueuedJobAnnouncer`, which skips a run whose workload already has a running analysis so it never displaces that job's live frame. The holder's job id stays in the worker log; the message users see is neutral, since it would otherwise name another organisation's run.

### Changed
- **`ds_metrics` and `requests_raw` use 1-day chunks from now on** (migration 1804; existing chunks keep their 7-day range until they close). Production had 227 GB of its 228 GB `ds_metrics` in the two open 7-day chunks, at ~16 GB/day of ingest, against 10 compressed chunks totalling 1.15 GB (85.8x). A run's aggregation now reads a ~16 GB chunk instead of ~113 GB, and a decompression converts one day of other runs to row store instead of a week. The cost is chunk count: every hot query filters on `test_run_id` with no time predicate and locks every chunk, so `max_locks_per_transaction` must be raised (256 in `docker-compose.infra.yml`; a deploy running its own Postgres has to do it too, restart required — the migration warns when it is lower, and so does the worker at boot). The same compose sets `client_connection_check_interval=10000` so an aggregation whose worker died is cancelled within seconds instead of running on under the next holder. `compress_after` stays at 7 days until the wrappers are proven on production; shortening it is the step that turns the 227 GB into ~40 GB and is filed in TODOS.md with its preconditions.

## [0.2.95.16] - 2026-09-10

### Fixed
- **A force re-fetch no longer decompresses whole shared `ds_metrics` chunks to delete one run's rows (#563).** `test_run_id` **is** ds_metrics' `compress_segmentby` column, so a `DELETE` filtered on it alone is segment-targeted and needs no decompression at all. The per-source delete carried one extra predicate — `metrics_source_id IN (...)`, not a segmentby column — which defeats that and forces TimescaleDB to decompress the run's segments as DML. The up-front `decompressChunksForRange` existed only to keep that from hitting `max_tuples_decompressed_per_dml_transaction`, and it paid the same cost: chunks are shared, so it rewrote every *other* run in the same time window too.

  Measured on one 2,453,285-row run sitting in a compressed chunk (TimescaleDB 2.28.3 / PG 15.18), each in a rolled-back transaction:

  | path | time | WAL |
  |---|---|---|
  | **before** — `decompress_chunk` + filtered delete | 162,743 ms (153.5 s of it decompression) | **11 GB** |
  | filtered delete alone, no up-front decompression | 54,233 ms, then `ERROR: tuple decompression limit exceeded` | 4,023 MB |
  | **after** — `DELETE WHERE test_run_id = $1` | **181 ms** | **41 MB** |

  ~900x faster and ~275x less WAL (11 GB against 41 MB; the ~900x is the time ratio, not the WAL one). `deletePerfTestMetricsForRun` takes that form **always** — no decompressing fallback is left in the force re-fetch at all. When the run holds nothing but perf-test rows it is that bare `DELETE` and nothing else; when it holds anything else, the survivors are copied into a `TEMP TABLE ... ON COMMIT DROP`, the run is deleted wholesale, and they are re-inserted — all three statements in one transaction, so they cannot be lost in between. Measured on a 625,184-row run in a compressed chunk: keep 9,282 rows (115 ms), delete (32 ms), restore (617 ms); Dynatrace rows intact, every perf-test row gone.

  **The survivors are every non-`performance_test` row, regardless of what is being re-collected**, and that is deliberately not a coverage question. Grafana and Dynatrace are external and may no longer hold the window — retention expires, tokens lapse — and Perfana exists to keep those metrics after the source has dropped them. The delete this replaces only ever removed perf-test rows and let the other sources upsert over their own, so a re-collection that returned nothing left the old rows intact; deleting them on the promise of a refetch would destroy the only remaining copy. Perf-test rows carry no such risk — they rebuild from `requests_raw`/`transactions` in the same database, and the old code deleted them unconditionally too. The keep-set averages ~3k rows per run (85k Grafana + 17k Dynatrace across a 14.4M-row table; 9,282 on the run measured above), so copying it is cheap. A row whose `metrics_source_id` is NULL belongs to no source, so nothing would re-collect it either: `getRunMetricsSourceTypes` reports it as `'unknown'` and it is preserved with the rest.

- **Decompression is one chunk per transaction, and the chunks are put back.** `decompressChunksForRange` ran a single `SELECT decompress_chunk(...) FROM timescaledb_information.chunks WHERE ...`, decompressing every matching chunk inside **one** transaction — 267 s and climbing in the original report, pinning the xmin horizon throughout, so none of the ~49M rows the caller then deleted could be vacuumed and unrelated tables sat at 2100% dead tuples. Discovery and decompression are now separate statements, one per chunk. A batch of runs sharing a time window still only decompresses each chunk once, because the `is_compressed` predicate no longer matches a chunk that was already decompressed — the dedupe is that predicate itself, not the tracking set `recompressTouchedChunks` keeps, so there is nothing to go stale against a policy run.

  `recompressTouchedChunks()` puts back exactly what this process decompressed, **once, in the re-evaluate's `finally`, after every stage** — not at the end of the force-refetch stage, and not inside `StatisticsPipeline`. Both of those are wrong: the statistics stage runs next in the same job and `refreshRampUpFlags` needs the same chunks uncompressed, so recompressing between them would make it decompress a second time — and with `REEVALUATE_CHUNK_SIZE` splitting a batch into several statistics jobs, once per chunk of runs. At the 153 s per decompression measured here that turns the saving into a regression. Best-effort by contract: the caller has already committed. Recompression was previously left to the columnstore policy, which during the original measurement had not run for 10.5 h — until it does, every query over those chunks scans row store.

- **The up-front decompression is kept on the path that still needs it.** Removing it wholesale was wrong: it guarded two statements, not one. Grafana and Dynatrace re-collect with `INSERT ... ON CONFLICT DO UPDATE` (`metric-processor.ts`, `DynatracePipeline.ts`), which decompresses matching segments as DML. When perf-test is not among the re-collected sources no delete runs, so nothing puts the run's rows into row store first, and a run over 100k rows in that segment would have died on `tuple decompression limit exceeded` — swallowed by the per-source catch, leaving a green job and stale data. `decompressChunksForRange` therefore still runs on that branch; the delete branch does not need it, because delete-then-restore already leaves the rows uncompressed.

- **The preserve/restore transaction runs at `REPEATABLE READ`.** The `CREATE TEMP TABLE ... AS SELECT` and the `DELETE` are separate statements, so at the default READ COMMITTED they take separate snapshots and a row committed between them would be deleted without ever being copied. Narrowing the `DELETE` to spare it is not available — that is the non-segmentby predicate the method exists to avoid — so one snapshot is what turns silent loss into a serialization error.

- **`StatisticsPipeline` is explicitly ruled out of the segment-targeting fix.** Its `refreshRampUpFlags` guards on `ramp_up`, which is neither segmentby nor orderby, so unlike the force-refetch delete it genuinely cannot avoid decompression. It already narrowed to each run's disagreeing-row span (v0.2.93.3) and now gets the per-chunk transactions; it deliberately does **not** recompress itself, for the reason above.

### Changed
- **The worker's connection pools report an `application_name`.** Both were `(unset)` in `pg_stat_activity`, so the heaviest WAL producer on the box was indistinguishable from any other backend while it ran. They are now `perfana-worker` and `perfana-worker-write`, via a new optional `applicationName` on the shared `DatabaseConfig`.

## [0.2.95.15] - 2026-09-10

### Fixed
- **Stale-detected test runs are analysed again (#584).** `TestRunsStaleDetectionService.triggerAnalysisForStaleRun()` published `analyzeTestRun` to `perfana-jobs` — a queue with **no consumer anywhere in the monorepo**. The worker only ever creates workers for `perfana-analyze` and `perfana-batch`, so every run that ended via stale detection rather than a clean completion `POST /api/test` was silently never analysed: no SLO check results, no ADAPT conclusion, and a queue that only grew. It now calls `BullMQClientService.analyzeTest(testRunId, { adapt: true, benchmarksOnly: false })`, exactly what `handleCompletedTest()` does. Enqueue failures are still logged and swallowed so the run stays marked stale/completed.

  This is not a rare path. `STALE_TIMEOUT_MINUTES` defaults to 2 and the cron ticks at `:00`/`:30`, so detection lands 2:00–2:30 after the last successful write. A client whose HTTP timeout equals its keep-alive interval spends ~60 s per failed cycle, so **two** slow responses during a three-hour test are enough to exhaust the window — after which the completion POST arrives to a run already marked complete and gets a silent 409. `system-b-loadtest-00010` was completed by the stale cron 2 m 24 s after its last keep-alive and never analysed.

  `QueueService`, the `BULL_QUEUE` provider and the `perfana-jobs` queue are removed rather than left as a producer-only queue; stale detection was their only producer. `QueueModule` stays — every other importer wants its `REDIS_CLIENT`, which is what the module now exports on its own.

- **Both performance-test SQL writers reported 0 rows written.** `insertDsMetricsFromAggregate` and `upsertPerfTestStatistics` read their row count as `result[1]`, on the comment "TypeORM surfaces a write as `[rows, rowCount]`". That holds for `DELETE`/`UPDATE` but not for the `INSERT ... SELECT` these two issue, which comes back as the rows array alone — so `result[1]` was `undefined` and the count silently read 0.

  Not cosmetic: the number becomes `totalDataPoints` → `testRunReceivedData` → `testRunsWithNewData`, which gates the statistics-recalculation stage in `simple-orchestrate-reevaluate-batch.ts:614`. Measured on a force-refetch of `system-b-loadtest-00010`: 1,946,825 rows written by the two SQL processors, reported as **0**; the pipeline logged `Saved 41 ds_metrics records`, the 41 being the errors/virtual-users JS path, which is the only reason the run cleared the `> 0` gate at all. A run with no error or virtual-user rows would have reported 0, skipped rebuilding `ds_metric_statistics`, and landed back on `No metrics data collected` behind a green job.

  Both statements now end in `RETURNING 1` wrapped in a `SELECT count(*)::int AS n FROM ins` CTE, so the count is computed in Postgres and nothing materialises per inserted row in JS.

## [0.2.95.14] - 2026-09-10

### Fixed
- **A force-refetch re-evaluate no longer collects performance-test metrics at 1 s resolution over the whole run.** The worker was OOM-killed mid-analysis on a three-hour run: `FATAL ERROR: Reached heap limit`, after `Processing 1822503 aggregated request buckets`.

  1.82 M is 4.5x more buckets than the full-collection path can produce for that run — 10,950 s at 60 s buckets is 183, and 2,236 distinct `(scenario, transaction, sampler)` series puts the ceiling at 409 k. The extra came from `simple-orchestrate-reevaluate-batch.ts`, which routes performance-test re-collection through the **incremental** pipeline with the run's **full** time range. `PerformanceTestMetricsPipeline` then saw `isIncremental` and hardcoded 1 s buckets, so a 3 h window produced 10,800 of them. The comment three lines above that call already says "Use full pipelines (not incremental) for force-refetch", and the `DELETE` above it exists specifically to avoid mixed-resolution data.

  The bucket size is now taken from the window actually being aggregated rather than from the flag. A live tick's window is ~60 s and still resolves to 1 s; the force-refetch's 3 h window gets 60 s, the same as the full path. A long catch-up tick can now write coarser buckets mid-run, which is deliberate: analyze-time full collection deletes and rewrites the whole run anyway, and 30x the intended rows is the worse outcome.

### Changed
- **The performance-test metrics pipeline writes `ds_metrics` from SQL instead of building the rows in the heap.** The bucket fix above removed the 4.5x amplification, not the shape that made it fatal. `RequestsProcessor` and `TransactionsProcessor` pulled their entire aggregate into Node and emitted one `DsMetricsRecord` per (bucket x panel) — nine per row for requests — then the pipeline held that array while `computeAndSaveStatistics` built a filtered copy and a grouping `Map` over the same objects, concurrently with the insert. Three live references to millions of objects, against a 2 GB heap.

  Both processors now hand their aggregate CTE to `insertDsMetricsFromAggregate`, which joins it to a VALUES table of resolved scenario dashboards and a constant panel table and issues one `INSERT ... SELECT`. Scenario dashboards are resolved up front by `resolveScenarioDashboards`; a scenario whose dashboard cannot be created is simply absent from the VALUES table, so its rows do not join — the same per-scenario resilience as before (issue #388), without the bookkeeping. The per-scenario "total" throughput series is a third `GROUPING SETS` entry rather than a JS `Map`. The errors and virtual-user processors are untouched: they emit a handful of points per scenario, and the virtual-user roll-up is deliberately JS arithmetic.

  `computeAndSaveStatistics` is deleted. `upsertPerfTestStatistics` recomputes `ds_metric_statistics` from the rows just written, scoped to the run and its perf-test dashboards. Two consequences, both improvements: it fills `pct_agg`, which the JS pass left NULL and whose absence forces `ControlGroupStatisticsPipeline` down a raw scan that ends in ADAPT reporting INSUFFICIENT_DATA; and percentiles now come from `percentile_agg`/`approx_percentile` rather than exact interpolation, which is what the analyze-time `StatisticsPipeline` has always overwritten them with — so a live run and its final numbers agree instead of shifting once analysis lands.

  The full-collection `DELETE FROM ds_metrics` moved out of `saveDsMetrics` into `execute()`, before the processors run: they now insert as they aggregate, so a later delete would take their own rows with it.

  Verified against production-scale data rather than as a string. Rewriting `system-a-loadtest-00001` (2,453,228 rows) into a shadow table and FULL JOINing it against what the old path stored for that run: **zero rows only in one side or the other**, `ramp_up` identical on every row, and values identical except the `total` series — 5,951 rows of 2.45 M, because the summed count is now rounded once instead of summing already-rounded per-sampler throughputs (max 0.47 req/s on a 13.5 req/s bucket with ~140 samplers; the rounded sum is the accurate one). Heap stayed flat at 8 MB across the whole rewrite, and the statistics pass produced 19,265 rows with no NULL sketches.

  One behaviour change beyond the parity check, and it is a fix: the statistics pass now reads the **run** rather than the tick. The JS version was handed only the current increment's records and upserted `count = EXCLUDED.count`, so for the whole duration of a live test `ds_metric_statistics` described the latest tick's slice instead of the run so far. It costs a scan that grows with the run rather than with the tick.

  `buildNewRequestMetricName` and `buildNewTransactionMetricName` are gone — the naming rules, including the collapse when the transaction prefix adds nothing, are now the SQL `CASE` that is the only implementation.

## [0.2.95.13] - 2026-09-10

### Fixed
- **An analysis that blows up now fails its job instead of being recorded as completed.** `simple-workers.ts` wraps every processor as `return await processor(job)`, so `analyze.ts`'s catch-all returning `{ status: 'failed' }` **resolved** that promise and BullMQ marked the job **completed** — no retry, no entry in the failed set, nothing for an operator to find. A run whose ten-stage pipeline threw looked exactly like one that succeeded.

  It also meant the retry policy this job type has always carried never once fired: `attempts: 3` with exponential backoff from 5 s, agreed on by both `SIMPLE_JOB_OPTIONS['analyze-test']` and the `perfana-analyze` queue default. Throwing activates it. Re-running is safe — every stage deletes and rewrites its own rows — and the `sut:env:workload` scope lock is released in the `finally` before BullMQ reschedules. That release is what the retry depends on, so it is now pinned by its own test: without it every attempt would hit the scope-lock refusal branch, which also throws, and the job would burn all three attempts without re-running a single stage.

  The original error instance propagates rather than a re-wrapped message, so the failed-set entry carries the real stack. A thrown non-Error is converted to an `Error` first, because that is what BullMQ records. Invalid job data throws too: it will never succeed on retry, but recording it as completed hides it entirely.

  The `partial` return above the catch-all is deliberately untouched — that is the orchestrator reporting a stage failure under `errorHandling: 'abort'`, a readable outcome rather than an unhandled exception.

## [0.2.95.12] - 2026-09-10

### Fixed
- **Switching a metric source off no longer fails the run with "Data collection coverage is 0%".** Disabling every `dynatrace_queries` row for a system, or tagging its Grafana dashboard `no-anomaly-detection`, is a config decision. It surfaced as a data-quality failure: `system-b-loadtest-00010` was marked invalid after a clean three-hour run.

  `calculateCoverage` divides the summed `collected_ranges` by (run duration x number of `ds_metric_collection_status` rows), so a source that can never return data drags the average down purely by existing. The incremental ticks cannot rescue it either — a tick that collects nothing deliberately records a **zero-width** range so its window is retried rather than skipped past data the API had not published yet. That run accumulated 179 of them against two dead sources and read 0%.

  Both switches are now honoured where a source is decided to exist, rather than only where it is queried. `dynatrace_queries.enabled` was already filtered in `DynatraceRepository` and the incremental collector but not in the scheduler; the Grafana `no-anomaly-detection` tag was honoured by the panel builder but nowhere else. The artificial `grafana_dashboards` placeholders that Dynatrace hangs its panels on are excluded alongside them — they carry a `grafana_instance_id`, so anything reading only that column mistakes them for Grafana dashboards.

  Three call sites answered "which sources does this run have" independently and disagreed: the scheduler, `PipelineOrchestrator`'s orphan sweep (which runs before every stage and had neither filter) and `DataSanityCheckPipeline`'s identically-named sweep (which runs after). They now share one implementation in `services/collectable-sources.ts`. Artificial rows are detected by `grafana_json`, never by a `grafana_id` range, and resolved through `grafana_dashboard_id` rather than `dashboard_uid` — a uid is unique only within one Grafana instance. The filter fails open in every direction, including when its own query throws: it runs inside the tick that also enqueues the Dynatrace and performance-test jobs, and dropping a live dashboard from collection is the worse error.

- **A failed Dynatrace collection is no longer recorded as a completed one.** `executeBatchQueries` catches per query and returns `{ result: null, error }`, and only error-free results become metrics documents — so "every query returned 401" and "everything succeeded with no data" arrive downstream as the same empty list. `is_complete` is sticky (only a force-refetch reevaluate clears it) and `PipelineOrchestrator` skips `dynatrace-collection`, `panels-processing`, `performance-test-metrics` and `metrics-collection` once every status row is complete. Marking that state complete would have made an expired token permanent: the operator fixes it, re-analyses, and nothing is collected.

  A Dynatrace config is now marked complete only when its batch actually ran and every query in it succeeded. Configs the loop skips entirely — the row is gone, no API token, a SaaS instance with no platform token — execute zero queries and are no longer marked complete either. `MetricsPipeline` likewise does not complete the Grafana source on its "no panel documents" path: an empty `ds_panels` is frequently transient (grafana-sync has not written `grafana_json` for a new dashboard yet, or an application dashboard's uid matches no `grafana_dashboards` row), and completing there let one bad analysis suppress collection for good.

## [0.2.95.11] - 2026-09-10

### Changed
- **Charts now load plotly's cartesian bundle instead of the full one, cutting the chart chunk by 70%.** Every chart went through `react-plotly.js`, whose entry point imports `plotly.js/dist/plotly` — the complete build, carrying the 3-D, map and polar trace families this app has never drawn, and `maplibre-gl` along with them. The charts are built from `plotly.js/dist/plotly-cartesian` instead, behind one shared module.

  The lazily-loaded chart chunk drops from **4.62 MB to 1.38 MB** — 3.24 MB less JavaScript to fetch and parse the first time a chart is opened. Route sizes are unchanged, because the chart component was already loaded on demand rather than counted in any route's first load.

  This also finishes what 0.2.95.10 could only paper over: the `maplibre-gl` XSS advisory ([GHSA-jrc7-96c5-q579](https://github.com/advisories/GHSA-jrc7-96c5-q579)) was answered there with a dependency override that satisfied `npm audit` without changing a byte of the shipped bundle, because the vulnerable code was inlined in that prebuilt dist. It is now genuinely gone from the build — no maplibre JavaScript symbols remain in the output, only its stylesheet, which plotly still injects. The override stays, since `plotly.js` continues to declare the dependency.

  Nothing about how charts look or behave changes. The bundle registers twelve trace families, including the two the app draws (`scatter` and `bar`). Two tests guard it: one checks those types against the bundle the component actually loaded, the other pins all twelve, sweeps the source tree for a chart asking for a dropped type or importing `react-plotly.js` directly, and asserts the module's own import line. Without that sweep the regression is silent — an unregistered trace renders an empty plot and logs nothing.

## [0.2.95.10] - 2026-09-09

### Security
- **Image builds are unblocked: the three critical advisories in production dependencies are cleared.** Every Docker image build runs `npm audit --audit-level=critical --production`, and all five failed once these landed.

  - **Next.js 15.5.18 → 15.5.25**, closing two criticals: unauthenticated remote code execution on Windows-hosted servers ([GHSA-p293-qw3h-jr36](https://github.com/advisories/GHSA-p293-qw3h-jr36)) and in the Image Optimization API when AVIF files are used ([GHSA-2xp9-vwfh-vxw4](https://github.com/advisories/GHSA-2xp9-vwfh-vxw4)). Also picks up eight high and moderate fixes in the same range. `eslint-config-next` moves with it — the two resolve each other, and leaving it behind broke `next lint` with "Cannot find module 'next/dist/compiled/babel/eslint-parser'".
  - **`maplibre-gl` pinned to ^6.4.1** via an override, for an XSS sanitizer bypass ([GHSA-jrc7-96c5-q579](https://github.com/advisories/GHSA-jrc7-96c5-q579)). It reaches the tree only as a transitive dependency of `plotly.js`, through map traces Perfana never renders — there is no `scattermap`, `choropleth` or `mapbox` trace anywhere in the app, so the vulnerable sanitizer is never called.

  Note what the override does and does not do: `react-plotly.js` loads `plotly.js/dist/plotly`, a **prebuilt** bundle with maplibre already inlined, so the override cleans the dependency tree without changing a byte of the shipped JavaScript. That is honest here only because the code is unreachable. Removing it from the bundle outright means switching to plotly's cartesian build, which is tracked in TODOS.md and would also cut a large amount of dead weight from the largest chunk.

## [0.2.95.9] - 2026-09-09

### Added
- **Custom Graphs sections can draw the analysis time range only.** A new "Show analysis time range only" toggle narrows every chart in the section to the run's analysis window, keeping a thin margin either side so the two amber offset lines stay visible against the plot edge rather than merging with the border. Each Y axis is then scaled to the data **inside** the window: a ramp-up spike the chart no longer shows can no longer set the scale and flatten the band you asked to look at. Off by default, which keeps the existing view — the whole run, with the excluded bands dimmed. A run with no analysis offsets has no window to narrow to and renders unchanged either way.

### Fixed
- **A report's comparison delta now agrees with the two numbers it sits beside.** Rows pair on dashboard, panel and metric name — not on unit — so a `percent` panel (42) could be paired against a `percentunit` one (0.4). The cell printed `42 vs 40` while the chip beside it read `+10400%`, and because that same figure drives the severity band, the row was ranked a severe regression. Each side is now scaled by its own unit before the delta is computed.

- **The "minimum absolute change" threshold now means what its label says.** It is documented as a change in the metric's own units, and the report prints `percentunit` values scaled to 0-100 — but the gate compared the stored 0.0-1.0 pair. A row showing `42 vs 40`, a change of 2, was tested as 0.02, so every `percentunit` row was suppressed unless the threshold was below 0.01, with nothing in the UI to say why. Both sides are now scaled before the comparison, in the report and in the test run's compare card. If you had set this threshold on a `percentunit` panel, rows previously hidden will reappear.

### Changed
- **The entity/migration pre-ship check now also audits already-merged columns.** It compared entity columns against migrations added *in the current branch*, so once a column reached `main` without an incremental migration the gap became invisible — which is how `dynatrace_entity_mappings.labels` shipped broken in 0.2.95.7. It now additionally audits every column in Phase 6 of the consolidated schema and fails when one has no incremental migration, whichever branch introduced it. Its output names what it checked either way.

- **Four columns that had the same gap now have their migration**: `benchmarks.aggregate_metric`, `benchmarks.aggregate_stat`, `test_runs.ramp_down` and `requests_error.session_variables`. Each was only ever added in Phase 6, so a database provisioned before that line was written never received it. The statements are `IF NOT EXISTS`, so this is a no-op wherever the columns already exist.

## [0.2.95.8] - 2026-09-08

### Fixed
- **Host labels now reach an existing database.** 0.2.95.7 added `dynatrace_entity_mappings.labels` to the entity and to the consolidated schema, which only ever runs on a new install — so on an upgraded deployment the column did not exist while the entity declared it, and every read of the table failed with `column mapping.labels does not exist`. The Dynatrace card and the SUT config entity list came back empty. Added as an incremental migration; existing rows get an empty label set.

## [0.2.95.7] - 2026-09-08

### Added
- **Dynatrace hosts can be labelled by role, and the labels follow the host everywhere it appears.** A host now carries any number of free-form labels — `loadgenerator`, `webserver`, `appserver`, `database`, `loadbalancer` and nine more are offered as suggestions, and anything typed becomes a label that is offered back the next time, across every system in the organisation.

  Labels are set from **System under test → Configuration → Dynatrace → Entities**: on the whole batch while adding hosts, or per host afterwards from the tag button on its row. The entity table gains a Labels column and a "Filter by label" box.

  They then show up wherever that host is used: the test run's Dynatrace card (Hosts tab, with its own label filter, and in the host detail header), the run comparison card (dashboard dropdown, added-series list and comparison table headings), the report configuration dropdown, and the generated report itself — as chips on the Trends and Comparisons group headings, and in brackets in a Custom Graphs chart title.

### Changed
- **Deleting a Dynatrace host now deletes the metric queries created for it.** Adding a host auto-creates four metric queries (CPU, memory, disk, network) plus their ADAPT comparison configuration; deleting the host left all of it behind, so Perfana kept collecting and comparing metrics for a host nobody had mapped any more. Both are now removed with the host. The host's existing measurement data and its dashboard are deliberately kept — they are that host's history, and other tables reference them.

### Fixed
- **The Dynatrace card no longer waits on a slow query to show what it already knows.** Both the collapsed card and the expanded Hosts tab sat on a spinner until the run's request-name list came back — a scan that takes seconds on a large run, and that neither view needs to draw its hosts. The card now renders from Perfana's own rows as soon as they land, the two queries it does need are issued together rather than one after the other, and the request-name list fills the drill-down filters in whenever it arrives. The per-host CPU, memory and problem figures continue to appear as Dynatrace answers for each host.

## [0.2.95.6] - 2026-09-08

### Changed
- **A report's Custom Graphs section now marks the analysis time range the way the Graphs card does.** Each chart covers the whole run, with the leading and trailing bands the analysis excludes dimmed and their boundaries drawn as amber dashed lines — the same overlay the Graphs card and the comparison charts use, so a chart in a report and the same chart on screen read alike.

  The section's own "Start Offset" and "End Offset" fields are gone with it. They trimmed the chart by a number of minutes that had nothing to do with the run's analysis window, so a report could silently disagree with the run it described. The window now comes from the test run itself, and changing it on the run changes what the next report draws.

- **The legend follows the "Show Legends" toggle for single-series charts too.** With the toggle on, a chart with one series showed no legend at all — the toggle only ever reached charts combining several series.

## [0.2.95.5] - 2026-09-08

### Fixed
- **A report's Custom Graphs section now draws a graph preset built on "All aggregated".** Selecting such a preset produced an empty section reading "No ds_metrics data found for the selected graph presets", on a run whose Graphs card drew the same preset without complaint. The "All aggregated" entry in the metric dropdown is synthetic on the per-scenario performance metrics dashboards — it has no stored measurement rows anywhere, and the card computes it on the fly. The report only ever looked for stored rows, so it found nothing and said so. It now recognises the entry and computes it the same way the card does.

  Two things that made the report's line differ from the card's were fixed with it, both of which would have rendered a plausible but wrong chart. The percentiles are now computed with the same estimator the card uses rather than an exact sort — the exact figure is the better number in isolation, but it is a different number, up to 21% apart on a spiky bucket, and the point of the section is to reproduce what you saw in the card. And the run-wide series is now trimmed at the END of the analysis window as well as the start, so a preset combining an "All aggregated" series with an ordinary metric no longer draws two lines that stop at different points on the x-axis.

  The empty-state wording changed from "No ds_metrics data found" to "No metrics data found", which is what a reader of a report can act on.

## [0.2.95.4] - 2026-09-08

### Added
- **A "Performance test metrics all aggregated" dashboard, rolled up across every scenario.** The trends, compare and graphs cards and every report configuration section now list it alongside the per-scenario performance metrics dashboards. It carries the same panels as any other performance metrics dashboard — response times, throughput, error rate, Apdex, latency, connect time, error count and thread counts — with a single series on each, named "All aggregated", covering every scenario, transaction and sampler in the run at once. Previously the only way to see a run-wide figure was an "All aggregated" entry in the metric dropdown, which existed on four of the response-time panels and nowhere else.

  The roll-up is computed where the rest of the run's measurements are, so the percentiles are real percentiles over every sample in the bucket rather than an average of per-transaction percentiles, and the Apdex counts each request against its own transaction's threshold. It appears on runs analysed from this version onwards; re-analyse an older run to get it.

  It is deliberately excluded from anomaly detection. A run-wide average moves whenever the traffic mix shifts, so trending it would fail runs in which no individual transaction had regressed.

## [0.2.95.3] - 2026-09-08

### Fixed
- **The metric and panel dropdown endpoints now check who is asking.** `GET /metrics/ds-metrics/distinct-names` and `GET /metrics/ds-metrics/panels-by-dashboard` took a dashboard identifier straight from the query string and returned its metric and panel names without checking whether the caller's organization owned that dashboard. The tables behind them carry no row-level security policy, so nothing else was checking either: any signed-in user or API key could read another organization's metric names, which on the performance metrics dashboards are the transaction names. Both endpoints now verify access to the test run or the dashboard before querying, and refuse an unrecognised identifier rather than assuming it is safe.

### Changed
- **The panel dropdown opens faster on runs with many transactions.** Picking a performance metrics dashboard in the trends, compare and graphs cards built the panel list by counting and collecting metric names across every measurement point the run recorded, which on a large run is millions of rows to describe a few hundred panels. The list is now assembled from the distinct panel/metric combinations instead, which is the same answer from the same data: measured 2.0 seconds down to 0.9 on a 12.8 million row run, returning an identical list. The metric dropdown was measured too and left alone — it was already fast.

## [0.2.95.2] - 2026-09-08

### Fixed
- **Hover tooltips in the anomaly detection charts line up with the point again.** On Chrome under Windows the tooltip text drifted away from its background box, leaving the text over the chart title and an empty box near the data point. Plotly measures the tooltip once against the chart's size and never re-measures it, and the charts in an anomaly detection row change size after that measurement: the statistical analysis drawer animates the chart narrower over 0.3 seconds, and a Windows scrollbar takes about 15 pixels off the container the moment it appears — something macOS overlay scrollbars never do. The charts now watch their own container and re-measure whenever it changes size, so the tooltip is drawn against the size the chart actually has.


## [0.2.95.1] - 2026-09-06

### Fixed
- **The collapsed Dynatrace card no longer calls Dynatrace.** It shows a count of services and hosts, which comes from Perfana's own database, but the expanded content behind it was already mounted and had started fetching CPU, memory and problem data for every host — so on a system with many hosts the collapsed card sat on a spinner waiting for Dynatrace. The expanded content is now built only when the card is actually opened.

- **The Dynatrace hosts list appears immediately instead of after every host has been measured.** The list itself comes from the database and was being held back until one request covering all hosts returned. Hosts are now listed straight away and each row's CPU, memory and problem figures fill in as they arrive, queried per host with at most five requests in flight so a large system cannot rate-limit the Dynatrace tenant. Rows keep their position while the figures stream in, and a host Dynatrace does not answer for leaves its own row blank rather than the whole table.

## [0.2.95.0] - 2026-09-05

### Added
- **An analysis time range can now be applied to every test run of a workload at once.** Changing one run's analysis window in isolation quietly breaks the comparison it feeds: ADAPT measures a run against a baseline of earlier runs, and those runs keep whatever window they were analysed under, so a trimmed run ends up compared against untrimmed history. The dialog now offers to apply the same offsets across the workload and re-evaluate everything affected.

  Before anything is written, Perfana says exactly what will change — how many runs of that environment and workload will take the offsets, and how many will be left alone and why. Three reasons a run is left alone: it is still running (its measurement data is flagged as it arrives, so moving the window mid-run would leave it flagged two different ways), it is shorter than the offsets being applied, or it belongs to a team the user cannot write to. A workload-wide change then takes a second, explicit confirmation that names the count.

- **A bulk apply is limited to 100 test runs.** Applying an analysis window across a workload is real work for every run it touches — statistics recalculated, baselines rebuilt, comparisons re-run — and it holds that workload's processing slot for the duration, refusing other re-evaluations meanwhile. Beyond 100 runs the request is refused with the count and the limit, rather than accepted and left to run for hours. The preview says in advance whether the limit would be exceeded.

- **Offsets that leave no analysis window are now rejected instead of quietly ignored.** The existing check only compared the leading offset against the run length and never looked at the trailing one, so a combination that overlapped either forced the run to report that no baseline could be found, or silently fell back to analysing the whole run — neither reported as a misconfiguration. The check now uses both offsets together, which is what actually defines the window, and measures the run the same way the analysis itself does (from its start and end timestamps) rather than trusting the duration a test reports for itself. It applies to the run being edited, which is rejected outright, and to every other run in a bulk apply, which is listed as skipped.

### Fixed
- **Recalculating statistics for several runs at once could delete the statistics of the ones whose measurement data had aged out.** The check for "is there anything to recalculate" was answered once for the whole batch while the deletion it guarded was applied to every run in that batch. One run with data present therefore authorised deleting the statistics of every other run alongside it, and only the runs that still had raw data were rebuilt. For an older run this is not recoverable: the measurements it would be rebuilt from are gone, and its baseline comparison goes with them. The check is now made per run, and the deletion only ever covers the runs that passed it.

  Harmless while batches were small and hand-picked. Applying a change across a whole workload mixes recent and old runs in one batch by construction, which is what made it reachable.

- **A large re-evaluation no longer runs into the database's statement time limit.** Both the baseline comparison and the statistics recalculation do their work for every run they are given in a single database transaction, and each has a ceiling that grows with the number of runs — a time limit for one, a limit on how much compressed data may be rewritten for the other. A workload-wide request exceeded both. Work is now split into batches of five (configurable), processed one after another inside the same job. It has to stay a single job: a second job for the same workload is refused rather than queued, because only one may work on a workload at a time.

- **Asking to recalculate statistics while also refreshing data no longer does nothing.** The recalculation was tied to whether the refresh actually returned new data, so a request to recalculate because the *analysis window* moved — which no data fetch can detect — was skipped, while the progress display still showed the step running and completing.

- **Every run changed in a bulk edit is recorded in the audit trail with what actually changed**, and each one that is complete has its transaction statistics rebuilt. Previously only the run the user had open was rebuilt, and because that data is only ever built once, the rest would have served figures from the previous analysis window indefinitely with nothing reported.

## [0.2.94.7] - 2026-09-05

### Fixed
- **A test run no longer reports regressions on transactions that fall outside its analysis time range.** Narrowing a run's analysis window is supposed to drop the excluded transactions from the comparison. The statistics were recalculated correctly and those transactions did disappear from them, but their earlier verdicts were left behind: the step that writes the comparison results only added and updated rows, and never removed one it had stopped producing. The overall verdict counts every row it finds, with no check on whether the row is still current, so a single leftover "regression" held the whole run at REGRESSION indefinitely — on a transaction with no measurements inside the window at all. The results are now cleaned up in the same step that writes them.

  The cleanup refuses to act on a run that has no statistics whatsoever. "Every transaction is out of range" is never a real result; it means the statistics calculation produced nothing, which happens for reasons that have nothing to do with the analysis window. Treating that as a reason to delete would throw away comparison history that cannot be rebuilt once the underlying measurements have aged out. Where a re-analysis is limited to one dashboard, panel or metric, the cleanup is limited to the same scope, so re-analysing a single metric cannot disturb the others.

  This does not cover a second, separate cause of the same symptom: a transaction that keeps its statistics but loses its baseline row also keeps a stale verdict. That is the known baseline-timeout case and is unchanged here.

## [0.2.94.6] - 2026-09-04

### Fixed
- **Recalculating a run's statistics no longer writes gigabytes of temporary files to disk.** This step runs when a re-evaluate is asked to re-fetch data (the "force" and "missing data" modes); a plain re-evaluate does not run it. On a large run it was measured at 157 seconds, reading about 34 GB and writing 5.2 GB of temporary files.

  Most of that traced to one bad guess. Before running a query PostgreSQL estimates how many distinct groups it will produce, and it had no way to know how the four grouping columns combine, so it predicted 8.4 million groups where there were 20,598. Believing the result far too large to hold in memory, it sorted on disk instead of grouping in memory, and declined to use more than one CPU. Raising the memory limit could not help, because the decision is made on the prediction rather than on what the work actually needs.

  Perfana now records the real combined figure. Measured on the actual query, the prediction went from 741,991 to 21,372 against 17,882 real groups. A daily database job keeps the figure current, because the database's own automatic maintenance never updates this particular kind of statistic.

  Not changed: how measurement data is divided into storage blocks. An earlier draft of this change also made those blocks smaller, which would reduce how much has to be read. That has its own consequences — many more blocks, no limit on how many accumulate, and more load on a part of the database that is already short of capacity on this deployment — so it was separated out to be decided on its own.

## [0.2.94.5] - 2026-09-04

### Fixed
- **Re-evaluating a large test run is roughly six times faster.** The step that compares a run's metrics against its baseline was spending most of its time not comparing anything. PostgreSQL can compile a query to machine code before running it, and decides whether to bother based on how expensive it estimates the query to be. That estimate is a poor guide for this particular query: it is driven by how many rows are involved, while the compilation cost is driven by how large and deeply nested the individual calculations are. This query builds unusually large nested values for each row while touching only a moderate number of rows, so it gets compiled at the highest optimisation level for no return. The result was 64 seconds of compilation on a step that takes 13 seconds to run without it.

  Measured on a production-sized run of 20,598 metrics, PostgreSQL reported 64.2 seconds of compilation on a step whose total was 87.3 seconds; with compilation switched off the same step took 13.3 seconds. The 64.2 seconds is read directly from the database's own compilation timer and is the reliable figure. The two totals were measured one after the other, so the second benefited from a warmer cache and the difference between them should be read as "several times faster", not as an exact saving.

  This also removes a failure that was close to happening rather than only slowness. This step runs under a two-minute limit. At 87.3 seconds a single run was already using 73% of that budget before doing any real work, and the two-run batch that prompted the investigation was at 109 seconds — 91%. A slightly larger run would have been cancelled outright, rolling back the whole baseline comparison.

  Compilation is switched off only for this one step. The two neighbouring steps that share the same database session setup were measured as well and deliberately left alone: the statistics calculation is genuinely faster with compilation on (157 seconds against 175, because there it pays off across millions of rows), and the baseline aggregation never triggers compilation at all. Turning it off across all three would have cost about 18 seconds on every statistics run to save 64 seconds here.

## [0.2.94.4] - 2026-09-04

### Changed
- **Documented why a SUT export is big and which browsers can stream it.** The export always includes a system's measurement data — the "include raw sample data" checkbox does not cover it — and only Chrome and Edge can write the bundle straight to disk. CLAUDE.md now carries both, plus how to tell the three causes of an export "Network error" apart, and CONVENTIONS.md records why a streamed response cannot report its own failure once the body is in flight. No behaviour changed.

## [0.2.94.3] - 2026-09-04

### Fixed
- **Exporting a system with a large test run no longer fails with "Network error".** The export bundle is streamed as a compressed file, and the browser used to hold all of it in the tab's memory before the download could start — first as a list of pieces, then copied again into a single file, so roughly twice the size of the bundle. A system's measurement data is always included in an export (it is not covered by the "include raw sample data" checkbox), so a large test run produces a bundle big enough to run the tab out of memory. The browser reports that as a bare "Network error", which looks identical to a genuine connection failure and gave no hint about the real cause.

  Perfana now asks where to save the file before starting, then writes each piece straight to disk and keeps nothing, so the size of the export is no longer limited by the tab's memory. This uses a browser feature available in Chrome and Edge; Firefox and Safari have no equivalent, so they still buffer in memory, and the dialog now says so while the export runs instead of letting it fail unexplained. The progress counter also reads in GB rather than four-digit MB, and is now announced to screen readers.

  Three related fixes. Cancelling or failing an export now closes the connection as well as the file. Previously only the file was released, so the server carried on producing an export nobody was reading, holding a database connection and an open query open until the browser tab was closed. The server now tells a reverse proxy in front of Perfana not to buffer the export, so the periodic keep-alive the export already sends actually reaches the browser — without it a proxy can hold the whole response back, leaving the browser with nothing to show for minutes and a load balancer free to cut the connection. And an export that fails before it has sent anything now reports the failure properly instead of dropping the connection: the previous code set a 500 and then tore the connection down in the same breath, which discards the status, so every server-side export failure reached the browser as an unexplained connection error no matter what went wrong.

## [0.2.94.2] - 2026-09-03

### Fixed
- **Expanding a transaction in Performance Analysis is fast again on runs whose per-request summary was never written.** Opening a transaction row shows the requests inside it. Those figures are normally pre-calculated once when a test run finishes, and reading them takes about a millisecond. When the pre-calculation is missing, Perfana silently falls back to working the numbers out from scratch on every click — on a run of 1.4 million requests that was measured at 95 ms when the data was warm in memory and 737 ms when it was not, against 0.95 ms for the pre-calculated read. Nothing failed and nothing was logged; expanding a row just felt slow, forever.

  The pre-calculation is written in two halves that read from different places: the per-transaction half from the transaction records, the per-request half from the raw request records. It runs within a second of the run being marked finished, and raw request data can still be arriving at that moment — measured on affected runs at up to 36 seconds later. When that happens the first half succeeds, the second half summarises an empty table, and the result is stored looking perfectly healthy. Nothing retried it, because every readiness check looks at the half that did get written. Six of the ten most recent runs on the deployment this was found on were in that state, including the two most recent.

  Perfana now notices the mismatch the first time someone expands a row on such a run and asks for the summary to be recalculated in the background. That request is served from the slower path as before, and every expand after it is fast. The recalculation is only requested when the run's underlying records are all still present, because rebuilding a summary replaces it wholesale — asking for one on a run whose source data has since been cleaned up would have thrown away the working half along with the missing one. Runs that cannot be repaired, including those that never recorded per-request data, are left alone rather than re-checked on every click.

- **The stats backfill script no longer skips the runs that need it most.** The maintenance script that rebuilds missing run summaries decided what to work on by looking only at the per-transaction half, so a run with that half present and the per-request half missing — exactly the runs above — was passed over every time. It now checks both halves. On the deployment this was found on, that changed the number of affected runs it offers to repair from none to six.

## [0.2.94.1] - 2026-09-03

### Fixed
- **Analysing a test run no longer reads the whole run's measurement data twice over to write a warning.** The data sanity check that runs at the end of every analysis looks for metrics with very few data points, so it can warn that a dashboard is probably misconfigured. To find them it grouped every measurement in the run by name — a question the stored data is not arranged to answer, so the database had to read all of it. Measured across a re-evaluate of four large runs, that single query read 103 GB to return about six thousand rows, and accounted for 92% of all the reading the database did in that window. The counts it needs were already calculated and stored earlier in the same analysis, so it now reads those instead. A second query in the same check counted every measurement in the run only to ask whether there were any at all; it now stops at the first one it finds.

  The visible symptom of this was a deployment that felt slow for reasons no single slow query explained. Because the work was reading rather than computing, it pushed everything else's data out of the database's memory cache on its way past, so unrelated pages and queries got slower while it ran.

  One consequence worth knowing about before you upgrade: the sparse-metric warning now counts only the measurements that actually fall inside the analysis window, where before it counted everything including the warm-up period. A metric with a thousand measurements of which nearly all are warm-up used to pass silently and will now be flagged. If a workload is configured with a long warm-up, expect new warnings on runs that were previously quiet. They are not new problems; they were always there and were being hidden by measurements the analysis discards anyway.

- **The ADAPT comparison step no longer re-checks the same short list of dashboards for every metric it looks at.** Two queries asked whether a metric's dashboard still exists by testing it against one list or another. Written that way, the database cannot resolve the two lists once and reuse them, so it rebuilt the answer for each candidate row. It is now a single combined list, resolved once. The result is identical; the same shape was corrected elsewhere in 0.2.93.1 and this closes the two remaining places it survived.

## [0.2.94.0] - 2026-09-02

### Changed
- **The progress bar for a batch re-evaluate now says which test run it is on.** Re-evaluating several runs at once showed a stage and a percentage, and named a single test run for the entire batch — always the first one, because that is the run the progress tracker was created from. So a batch of seven sat on "Force refetch, 43%" against run 1 while it was actually working on run 4, and there was no way to tell from the screen how far through the batch it had got or which run was slow.

  The stages that walk the batch one run at a time — re-fetching data, finding gaps, filling them, and the final sanity check — now report the run they are on, shown as "run 4/7" alongside its name. The stages that take the whole batch in one go, such as the ADAPT analysis, deliberately show nothing there rather than repeat a run they are not working on. The sanity check reported no progress at all before, which is why a batch could appear frozen at 80% for minutes; it now advances per run.

## [0.2.93.3] - 2026-09-02

### Fixed
- **Re-evaluating several test runs at once no longer stalls and then gives up.** The previous two releases each removed one reason the baseline step ran out of time; this one removes the rest, found by reading the logs from a batch that still failed after upgrading.

  Most of the time was being spent answering questions nobody asked. Before aggregating a run, Perfana counted its measurements twice — once for a total and once for a distinct count — purely to write two numbers into the log. On a run of 20.6 million measurements those two counts took 16 and 32 seconds, and both had to read through compressed data to do it. The first is now a yes/no check that stops at the first row it finds, and only exists to protect statistics belonging to a run whose measurements have since aged out; the second is gone entirely, because the number it produced is one the aggregation already reports. A third count of the same kind, in the control-group step, was reading raw measurements for every baseline run — and it did so on the fast path as well, which is the one path built specifically to avoid that read.

  The time limit was also wrong for the work. Heavy background aggregation was sharing a limit meant to stop a runaway query from crowding out everything else, and that limit is two minutes. It now has its own, nine minutes, which can be tuned per deployment and is deliberately kept below the point at which the connection itself would be dropped — losing a clean error is worse than waiting. The limit is now raised for the whole unit of work rather than just the final step, because the step before it, which refreshes each measurement's ramp-up marker, was the one most likely to exceed it.

  Separately, a test run **shorter than its own analysis window** was being emptied. The analysis range trims a warm-up period from the start and a wind-down from the end; nothing checked that those two trims fit inside the run. When they do not — a short run against offsets configured for a long one — they overlap, and every measurement falls inside one or the other, so the whole run is treated as outside the window. The consequences all read as missing data rather than as a misconfiguration: no statistics, an Apdex that falls back to the slow path and reports nothing for most transactions, and ADAPT concluding it has insufficient data for a run that plainly has some. It also made the ramp-up refresh described below rewrite every measurement in the run instead of a narrow band. Perfana now analyses the whole run when the offsets do not fit, on both the ingestion path and the recalculation path.

  Finally, that refresh was doing far more work than it needed to. Perfana stores measurements older than seven days compressed, in blocks covering a span of time rather than a single test run, and updating a marker requires unpacking a block first. The refresh was unpacking every block the run touched — several hours' worth, containing every other run in the same period — and a batch of runs spanning months unpacked the months between them. It now unpacks only the span in which markers actually disagree, run by run, which for the usual case of a stale trailing marker is minutes rather than hours. Everything left unpacked stays fast to read; everything unpacked unnecessarily was slowing down every later query over that period until the compression schedule caught up.

## [0.2.93.2] - 2026-09-02

### Fixed
- **Repairing a baseline no longer fails on older test runs.** The previous release fixed one statement timeout while ADAPT builds a baseline; the repair step that runs just before it hit two more, so analysing a run still ended with ADAPT reporting that it could not build a baseline. Both come from the same place. Perfana compresses measurement data older than seven days, and a compressed run is stored as a single block per test run that cannot be opened part-way — and every baseline run is older than seven days by definition, so the repair met this every time.

  The first problem was reading. Recalculating a run's statistics finishes by recording each metric's last measured value, and it looked that value up with a separate query per metric — around twelve thousand of them on a large run. For a metric that was still reporting when the test ended that lookup is quick, but one that went quiet early forces a search back through the whole run, and enough of those exhaust the time limit. On a run of 2.6 million measurements that step took 60.1 seconds; it now takes 1.2 seconds, because the last value is read in the same pass that already computes the averages and percentiles.

  The second was writing, and it was the larger of the two. Before aggregating, Perfana refreshes each measurement's ramp-up marker so that editing a test's analysis window is reflected in the results. That update was written to touch only rows whose marker actually changes, which reads as safe and is not: deciding which rows those are is itself enough to make the database unpack the entire run. On the same 2.6 million measurement run — where not one marker needed changing — it spent 53.7 seconds unpacking 2.6 million rows and then gave up. Perfana now asks the question with a read first, which leaves the data compressed and takes 0.9 seconds, and only does the work when something genuinely needs updating.

  The figures written out are unchanged, checked metric by metric across 13,047 of them.

## [0.2.93.1] - 2026-09-02

### Fixed
- **ADAPT stops timing out while building a baseline.** Analysing a run could spend nine minutes on the "control group statistics" stage and then fail with `canceling statement due to statement timeout`, leaving the baseline empty and ADAPT reporting that it had nothing to compare against. The stage picks which dashboards belong to the test's organisation, and it was asking that question once per measurement instead of once per test run. On a baseline of 2.9 million measurements across 163 dashboards that is roughly 473 million repeated lookups. It now resolves the organisation's dashboards a single time up front. The same baseline that took 17.8 seconds locally now takes 3.2 seconds, and the aggregation produces byte-identical results — 12,370 baseline metrics, same values. Deployments whose database user does not bypass row-level security were hit hardest, because every one of those repeated lookups also ran a permission check; the giveaway in the error was `PL/pgSQL function can_access_resource`.

## [0.2.93.0] - 2026-09-01

### Fixed
- **The transaction time-series graph opens quickly again on a long test run.** Opening "View Time-Series Graph" from the performance analysis card on a three-hour test took about twenty seconds. The wait was not the query — that took 40 ms — it was the size of the answer. The graph draws each request within a transaction as a stacked band, and the server was filling in every five-second slot for every request, including the slots where that request did not run. On a three-hour run with nineteen requests that is 41,420 rows of which 560 carried any data; the rest were empty padding, and the response came to 11.8 MB. The chart already fills those gaps itself, so the padding is gone and the response is now 734 KB. The graph looks exactly the same.

### Changed
- **The transaction graph now picks a sensible time resolution for the length of the test.** It always used five-second buckets, which on a three-hour run is 2,160 points per line — more detail than the chart can show, and it had to be sent and drawn regardless. The graph now starts at a resolution matched to the run: five seconds for a short test, one minute for a three-hour one, aiming for a readable number of points either way. The Aggregation menu shows what was chosen and still lets you change it, and it has gained 15 seconds, 20 seconds, 2, 3 and 5 minutes alongside the existing choices — enough steps that a test lasting a second longer never costs you a large chunk of the chart's detail. Together with the fix above, opening the graph on a three-hour run now transfers 188 KB instead of 11.8 MB.

## [0.2.92.0] - 2026-09-01

### Added
- **A Dynatrace configuration can now carry a separate client URL for deep links.** Until now Perfana opened Dynatrace at the same address its own server uses to call the Dynatrace API. On a deployment where those differ — a reverse proxy in front of Dynatrace, or split DNS where the internal name does not resolve from a laptop — every link out of Perfana landed on an address the browser could not reach. The Dynatrace integration dialog now has an optional **Client URL** beside the server URL, set up the same way as the Grafana pair. When it is filled in, every link that leaves Perfana for Dynatrace uses it: the service deep links, service flow, multidimensional analysis, the run comparison, and the host details view. Leave it empty and nothing changes — the server URL is used, as before.
- **The Dynatrace host details view now shows which host you are looking at.** Drilling into a host from the hosts list showed a "Back to hosts" button and three unlabelled cards, with the host's name nowhere on the page. The name from the hosts list is now shown beside the back button.

### Changed
- **The Dynatrace server URL is no longer editable after creation.** It never was — the field accepted typing but the change was discarded on save. It is now read-only in the edit dialog and says why.

### Fixed
- **Renaming a Dynatrace configuration now works.** The label was editable in the edit dialog but was never sent, so a rename appeared to save and then reverted the moment the page reloaded.
- **The Dynatrace edit dialog can be saved without retyping the API token.** The dialog says "leave blank to keep the existing token", but a blank token failed validation and the Save button silently did nothing — so changing a label, a request attribute or the new client URL was impossible without pasting the token in again.
- **Dynatrace configurations can no longer be created in an organization you do not belong to.** Creating a configuration accepted whatever organization was named in the request and did not check membership, so a configuration — including the address its links point at — could be planted in another organization's view. Creating one now requires membership, and a request that names no organization uses your own.

## [0.2.91.0] - 2026-08-31

### Changed
- **The request table in Performance Analysis now only groups requests by controllers that explain their numbers.** A JMeter plan organises itself with Module Controllers, Test Fragments and Simple Controllers, and a real script nests three or four of them above every single request. All of them were drawn as grouping bands, so a transaction's requests sat several levels deep inside boxes labelled "Module Controller" and "Test Script" that were identical for every row and said nothing about how the requests ran. Those bands are gone. What remains are the controllers whose presence actually explains what you are reading: a parallel group, because its requests overlap and their response times do not add up to the time the user waited; a loop, because its requests repeat and their counts are a multiple of their neighbours'; a conditional, because its requests only sometimes ran and their counts are lower and ragged; an alternating controller, because it runs one of its requests per pass rather than all of them; and a sub-transaction. A run whose plan holds none of these now shows a flat list, which is what it always was underneath. The same applies to the request tables in a generated report.
- **A Once Only Controller is now recognised.** It runs on the first iteration only, so the requests under it show a count of one against neighbours showing hundreds. It is now labelled as a conditional, which is what explains that count.

## [0.2.90.0] - 2026-08-30

### Fixed
- **ADAPT no longer dead-ends on a baseline whose statistics were built by an older version.** Opening a test run could show "ADAPT requires valid baseline data. The 1 control run contained insufficient metrics — they may have been too short or aborted", pointing you at running another full-duration test. On a baseline that ran a full hour and holds over a million data points, every part of that was wrong, and neither Re-evaluate nor Re-fetch could ever change it. The real cause was that the baseline's stored statistics were missing a summary that a later version began saving, so building the comparison figures fell back to reading every raw data point and gave up after two minutes. Perfana now rebuilds that missing summary from the data it already holds — seconds of work, no re-fetching from Grafana or Dynatrace — before building the comparison, so the run reaches a real verdict on its own.
- **The ADAPT message no longer blames a baseline that is fine.** When comparison figures cannot be built, Perfana now checks whether the baseline actually has statistics before deciding what to say. If it does, the message names the real cause and offers the action that fixes it, instead of asserting the test was too short or aborted.
- **A failed baseline-aggregation step is reported instead of passed over.** The step could fail while still being recorded as completed, so the run walked on into ADAPT with nothing to compare against and the log showed a tick. It is now reported as failed and ADAPT does not run on an empty baseline.
- **The statistics log no longer reports deleting zero records when it deleted many.** The count was read from the wrong place and was always zero.

### Added
- **Recalculate baseline statistics.** When ADAPT reports that it could not build a baseline, a button now appears next to that message to repair it. It recomputes the statistics for the baseline runs — the runs that actually need it, not the one you are looking at — from measurements already stored, so it fetches nothing from Grafana or Dynatrace and works on old runs whose dashboards no longer cover the time window. The button appears only for that one cause; the other reasons ADAPT can decline have no remedy it could apply.

## [0.2.89.1] - 2026-08-30

### Fixed
- **The 409 a delete can return is now described in the API docs.** It was returned but never declared, so `/api/docs` listed only success and not-found for that endpoint.
- **Deleting a Grafana dashboard is no longer refused for work another instance is doing.** 0.2.89.0 started counting the application dashboards that point at a dashboard so it could explain itself instead of failing with a server error, and counted them by name as well as by link. A dashboard's name is only unique within one Grafana, and the same name routinely exists in several, so the count picked up dashboards belonging to a different Grafana entirely: a dashboard nothing referenced could be refused as "still used by 65". The count now looks only at the Grafana the dashboard actually belongs to.

## [0.2.89.0] - 2026-08-30

### Fixed
- **The dashboard sync stops trying to restore dashboards that were never in Grafana.** Dynatrace host metrics and performance-test metrics are held as placeholder entries so Perfana's own metrics have somewhere to live; there is no Grafana dashboard behind them. The sync compared everything it had against what Grafana held, decided these placeholders had gone missing, and tried to put them back every thirty seconds, forever. Each attempt was refused, and each refusal was logged twice per entry, which on a system with a handful of them is well over a thousand lines an hour of a problem that does not exist. An entry with no dashboard definition behind it, or one belonging to a source other than Grafana, is now left out of the sweep, so the log is quiet and a dashboard that genuinely went missing is easier to spot. A dashboard whose stored definition is corrupt says so once instead of disappearing from the sweep silently.
- **The sync no longer reports work it did not do.** A dashboard that was skipped, or that Grafana refused and was dropped instead, was still counted as restored: the run summary claimed "6 restored" while restoring none. The count now only includes dashboards Grafana actually accepted.
- **Deleting a Grafana dashboard that is still in use explains itself.** The delete failed with a bare "Failed to delete Grafana dashboard" and a server error, with nothing to say why or what to do about it. It now says how many application dashboards still point at the dashboard, so you can remove those first. Nothing is deleted on your behalf — a Grafana dashboard is shared between systems, and removing what depends on it would take configuration away from systems you were not looking at.

## [0.2.88.1] - 2026-08-30

### Fixed
- **Panels from a synced Grafana dashboard now carry their unit.** The unit was only picked up from dashboards stored in Perfana's own simplified shape; anything written by a Grafana sync — which is most of them — served its panels with no unit at all. Nothing failed visibly, so the effect was simply that values went unlabelled wherever the app relies on the panel's unit, including the Compare card. Units defined the way current Grafana writes them, and the way Grafana 6 wrote them, are both understood now.
- **The "add Grafana dashboard" picker no longer offers dashboards that do not exist in Grafana.** Dynatrace host metrics and performance-test metrics appear in the dashboard list as synthetic entries so Perfana's own metrics have somewhere to live. They were offered alongside real dashboards when adding one to a system, where choosing one gets you a dashboard that resolves to nothing. They are configured from the Dynatrace section instead. The SLO dialog is unchanged and still offers them, since an SLO on a Dynatrace host metric is exactly what that dropdown is for.

## [0.2.88.0] - 2026-08-30

### Added
- **A report can compare against the most recent run that passed its SLOs.** The baseline picker now offers "Previous SLO-passing run" alongside "Previous run". Both are resolved each time a report is generated rather than pinned, so a nightly report keeps comparing against something meaningful instead of an ageing run chosen months ago. When there is no such run, the report says which of the three reasons applies — the run is the first of its kind, no earlier run was ever evaluated, or every earlier run failed — instead of one blank empty state.
- **Comparison values carry their unit.** The unit is printed once above the table rather than repeated on every number, and a value stored as a fraction is shown the way it reads: a `percentunit` metric now says 42% instead of 0.42. Where the rows under one heading do not share a unit, no unit is claimed at all, which is the honest answer rather than one row's unit implied over the rest.
- **More of a test run is available as text in a report.** A section's prose can now refer to the previous run — its id, release, date and how it did — so a written summary stays true across generations instead of naming a run that has since been superseded.
- The compare card shows the panel's unit in its header, matching what the report renders.

### Fixed
- **A run with nothing to compare against can still be given a baseline.** Reports for the first run in an environment refused to generate at all: the comparison section demanded a baseline while the picker had no earlier run to offer. The two resolved-per-report options were always valid there and are now accepted, both in the section's preview and in the Generate dialog. The same refusal also fired whenever the list of candidate runs simply failed to load.
- The compare card no longer labels a panel with one row's unit when the other rows in it have none — it now withholds the unit exactly as the report does, so a panel is not described one way in the report and another in the card it was previewed from.
- A percentage value formatted through the report's shared helper is written `90%` again rather than `90 %`.

## [0.2.87.1] - 2026-08-29

### Fixed
- **The URL column now uses the space it has.** 0.2.87.0 stopped a long URL from widening the table by capping it at a fixed 360 pixels, which was the wrong instrument: in the top-10 lists that cut the URL off while most of a very wide column sat empty. The cap is gone. The limit now lives on the table cell instead, where it can be expressed as "take whatever the other columns did not claim" rather than as a guessed number of pixels, so a URL is shown in full when there is room and truncated only when there genuinely is not. The eye icon still shows the whole URL with a copy button.
- The measurement columns beside a URL keep their width. A table that already assigns every column a percentage — the two top-10 lists — now takes only the half of the fix that stops the blow-out, because the other half competed with those percentages and squeezed the response-time column. In the tables that size themselves, the headers no longer wrap: "Avg Response (ms)" was answering the squeeze by stacking one word per line, which turned the header of the error breakdown and the Apdex requests table into a three-line block.
- The 0.2.87.0 release did not update the VERSION file — the bump was written to the wrong path and the CHANGELOG went out on its own. VERSION now names this release.

## [0.2.87.0] - 2026-08-29

### Added
- **A system under test can now be imported in several parts.** Exporting a system with hundreds of test runs in one go is impractical, but importing a second bundle for a system that was already here was refused outright: "SUT already exists — delete it first". Import now merges instead. Rows that are already present are left exactly as they are and each bundle contributes only what it carries, so you can export a few runs at a time and import them one after another, in any order, and replay a bundle you are not sure landed. The import summary now says per table how many rows were added, how many were already present, and how many were skipped for a missing parent, and it tells you when it merged into a system that was already here.
- **The export dialog shows what it is doing.** Exporting a large system looked like the application had hung: the button spinner was the only sign of life, and the export can take minutes. The dialog now shows a progress bar and, once bytes start arriving, how much of the bundle has been downloaded. It also distinguishes the two phases, because they fail differently — collecting the data on the server, then downloading it. There is a Cancel button: cancelling closes the connection, and the server stops querying rather than finishing an export nobody is reading.
- **Apdex SLO scenario groups can be collapsed**, and start collapsed when a result covers more than one scenario, so a run with several scenarios opens as a short index of scenario headers instead of pages of transactions. A single scenario has nothing to index and stays open. The headers work by keyboard as well as by mouse.

### Fixed
- **A long URL no longer pushes the measurements off the scenario table.** One request with a very long URL widened its column until the response times and percentiles were out of view. The URL is now capped and truncated, and the eye icon beside it still shows the full URL with a copy button. The same fix covers the top-10 lists, the errors table, the Apdex request breakdown and the compare table.
- **Exports no longer sit silent long enough for a proxy to hang up on them.** The bundle is gzipped as it streams, and gzip holds its output until roughly 16 kB has built up, so a slow export sent nothing for long stretches. A reverse proxy in front of the API reads that as an idle connection and applies its own timeout — nginx gives up after 60s by default. The stream is now flushed every two seconds, which also means the download counter starts moving early.
- **A cancelled export is no longer recorded as a failure**, and no longer leaves the server working. Cancelling now tears down the query feeding the export instead of leaving it to fill a buffer nobody drains, which previously left the export stalled on an open database cursor until the connection dropped.

### Security
- **Importing a bundle can no longer split one system across two organizations.** Because the existing system row is kept as it is on a merge while the incoming rows are moved to the organization you selected, importing into a different organization would have left the system in one and its new test runs in the other — where neither organization could see them, since row-level security reads the run's own organization and the application reads the system's. The import now refuses this and names the organization the system is already in. The same check catches a different system that already holds this name in the target organization, which would otherwise have failed with an unexplained database error part-way through.
- **A test run key that already belongs to a different run is now refused.** Run keys are unique across the whole environment and are generated from the system, environment and workload, so two environments running the same suite produce the same key under different ids. Merging one onto the other would have written the incoming run's metrics, samples and check results onto an unrelated run and deleted that run's analysis first. The import stops and names the keys instead.

## [0.2.86.1] - 2026-08-28

### Fixed
- **The Docker image build no longer fails at random.** The 0.2.86.0 build broke with `Module '"@perfana/shared"' has no exported member 'Benchmark'` in grafana-sync, on code that had not changed in months. Two of the six packages never declared `@perfana/shared` as a dependency, so the build runner did not know it had to compile the shared package before them — and one of those two, the API, rebuilt the shared package itself as a side effect of its own compile. That meant a second compiler was rewriting the shared package's output directory while the other services were reading it, and whichever service happened to read a half-written file failed. The two missing dependencies are now declared and the API no longer rebuilds the shared package, so there is exactly one writer and the build is deterministic. As a side effect the shared package's compiled output no longer contains 21 stray test files that the API's build was putting there.

## [0.2.86.0] - 2026-08-28

### Fixed
- **The Environment Configuration table shows all of its rows again.** 0.2.85.0 changed both long tables to draw only the rows near your screen. On the configuration table that went wrong: it drew the first ten rows and then stopped responding to scrolling, so on a test run with 218 configuration changes the other 208 could not be reached at all. Scrolling to the bottom of the card simply showed empty space. That part of 0.2.85.0 has been taken back out, and the table again renders every row.
- The rest of 0.2.85.0 is unaffected. Opening the Service Level Objectives card still does not freeze the page, and the page still starts with roughly 1,300 elements instead of 20,000, because that improvement came from not building a card's contents until you open it — which is unchanged. What returns is the cost of opening a card that holds a very long table: Environment Configuration takes about 0.3s to open on a 218-row run, and opening a large Apdex SLO is slower again than it was in 0.2.85.0.

## [0.2.85.0] - 2026-08-28

### Fixed
- **Opening the Service Level Objectives card no longer freezes the page.** On a test run whose Apdex SLO covers a few hundred transactions, clicking the collapsed card locked the browser for a second or two before it opened, and the Environment Configuration card did the same. Neither was waiting on the server: both cards had already built their entire contents while still collapsed — around 14,000 hidden elements for the SLO card and 4,800 for Environment Configuration — and the click was what finally forced the browser to lay all of it out. The cost was not even contained to the card you clicked, because expanding one forced the other's hidden contents to be recalculated too. Both cards now build their contents when you open them, and the two long tables inside them render only the rows near your screen rather than all of them at once. Measured on a run with 292 transactions and 218 configuration changes: the page starts with 1,342 elements instead of 20,112, opening the SLO card no longer blocks the browser at all, opening a large Apdex SLO went from 561ms to 62ms, and Environment Configuration opens in 87ms. Scrolling, sorting, filtering and expanding an individual transaction are unchanged. Opening one card while another is already open keeps both tables showing the right rows — a card expanding above a long table slides it down the page, and the table now re-measures its position instead of leaving a blank stretch where the rows should be.

## [0.2.84.0] - 2026-08-27

### Fixed
- **Test run details no longer crawls on systems that run long tests.** Opening a run whose test lasted longer than an hour took seconds to settle, while runs from a system that tests every few minutes felt fine — and nothing in the logs said why, because nothing was failing. The peak throughput figures behind the page are read from TimescaleDB continuous aggregates, but the refresh policy only ever materialised the last hour of data. A test longer than that could never be covered in full, and results are ingested when a run finishes, by which point its early buckets have already aged out of the window. Because these are real-time aggregates the gap did not surface as an error or as missing numbers: the query silently fell back to re-aggregating the raw table on every page load. On a 1 h 53 m run that meant scanning 1.4 million rows with a 43 MB on-disk sort, every time the page was opened. The refresh window is now seven days on every aggregate, which matches how long the raw data stays uncompressed. Measured on the same run, the throughput request went from 2766 ms to 521 ms and returned identical figures. Runs older than seven days keep the old behaviour until their window is refreshed once by hand.
- **The bundled Postgres now gives TimescaleDB enough background workers to run its refresh jobs at all.** The image ships `max_worker_processes=8` while TimescaleDB expects 16 background workers plus parallel workers on top, so the scheduler usually lost the race for a slot and logged "failed to start a background worker" instead of refreshing — one policy had built up 1807 failed runs. The aggregates then stopped being materialised entirely, producing the same slow page as above with no error anywhere to explain it. A deployment running its own Postgres needs the same setting: `max_worker_processes` must be at least `timescaledb.max_background_workers + max_parallel_workers + 1`.

## [0.2.83.0] - 2026-08-27

### Added
- **A Dynatrace query can be switched off without deleting it.** A query you do not want collected — a host metric that is noise on this system, a panel that costs a lot and tells you nothing — had to be deleted, and adding it back meant recreating it by hand. Each row in Systems ▸ Dynatrace ▸ Queries now has an enable/disable action, the multi-select toolbar can switch a whole selection at once, and the table says which state each query is in. A disabled query is skipped by every collection path — the full fetch, a re-fetch and incremental collection — so it stores nothing in `ds_metrics` and produces no panel. The Dynatrace card's Hosts tab is unaffected: it reads the Dynatrace API live rather than stored metrics, so CPU, memory and problems still show for every mapped host.
- **The Dynatrace card has a settings button.** The expanded card now carries the same cog every other card has, opening that system's Dynatrace configuration with the environment and workload already selected, instead of navigating there by hand.
- **The Dynatrace card's Hosts tab sorts and filters.** Every column — host, CPU avg, memory avg, problems — is sortable, and a filter box narrows a long host list by name. A host Dynatrace returned no reading for stays at the bottom in either sort direction; it is "no data", not zero. The default order is unchanged: problems first, then CPU descending.
- **The Add Dynatrace Entity dialog no longer jumps while options load.** Host and tag options come from Dynatrace and can take seconds to arrive; the host list grew into its content on arrival, and because the dialog was vertically centred that moved every control — including the ones above it — right as you were reaching for one. The list now reserves its height from the moment you pick Hosts, and the dialog is anchored to the top so anything that does grow only pushes downward. The tag and value filters are held shut while a fetch is in flight, with a spinner saying so, since their options are replaced wholesale when it lands and an open list that gets swapped under the pointer is the other way this dialog collected misclicks.
- **The Dynatrace queries table sorts and filters.** Dropdowns filter by Dynatrace instance, by host/dashboard and by panel title, and the instance, dashboard, panel title and status columns are sortable. A dropdown with only one value to offer is not shown. With a filter applied, "select all" selects only what is visible — it can no longer batch-delete rows you cannot see.

## [0.2.82.0] - 2026-08-27

### Fixed
- **Test run analysis no longer times out while calculating statistics.** The statistics step filtered the raw metric data with a check that Postgres re-ran for every metric row instead of once for the test run — millions of rows measured against a few hundred dashboards. On a large run it exceeded the two-minute query timeout, and the analysis finished with a failed stage and no statistics, which in turn means no ADAPT comparison and no SLO check results for that run. The dashboards a run's metrics may come from are now resolved once up front. Measured on the same run and identical output, the filtering step went from 255ms to 23ms on a small dataset; the old form got disproportionately slower as a run got bigger, which is why it only failed on the large ones.

## [0.2.81.0] - 2026-08-27

### Fixed
- **The "Min samples" control now exists in Configure Apdex Thresholds too.** Lowering the minimum-sample rule shipped in 0.2.79.0 but only reached the Set Baseline Apdex dialog in Performance Analysis, so the Apdex SLO's own threshold dialog still reported every low-volume transaction as "Not Achievable" with no way to get a number out of it — which is where you actually notice the problem. Both dialogs now carry the same control, send the same minimum on preview and on apply, and show the sample count and the reason a transaction was skipped. When a calculation leaves transactions without a threshold, the dialog now says so above the table, explains that they are below the sample minimum and why that is normal for a low-volume transaction, and names the value to set Min samples to in order to include them.

## [0.2.79.0] - 2026-08-27

### Added
- **Changing an Apdex threshold now asks what to do with the analysis.** Editing a transaction threshold from the SLO results view, or applying thresholds from Configure Apdex Thresholds, used to write straight to the database and leave the existing results stale with no indication. Both now open the same "Save SLO Configuration Changes" dialog the SLO editor uses — save only, re-evaluate this test run, or re-evaluate every run back to the last change point — and nothing is written until you choose. "Reset to Test Default" goes through the same dialog, since it changes the effective threshold just as much.
- **A threshold can be calculated from fewer than ten samples.** A transaction with less than ten successful samples was reported as "Not Achievable" with no way to get a number out of it, which is what happens to any low-volume transaction, to one that mostly errored, and to one whose samples are split across scenarios. A "Min samples" field lowers that bar, and anything calculated below ten is labelled low confidence — with n samples the Apdex score moves in steps of 0.5/n, so a single slow outlier shifts the answer. Applying uses the same minimum the preview was shown with, so it can no longer skip the transactions you just approved.
- **The baseline Apdex preview says why a threshold could not be calculated.** The table showed a bare "N/A" while the reason and the sample count were already being sent; the status chip now carries the explanation and the table has a sortable Samples column, marked amber below ten.
- **A read-only SQL health report for a deployment's database** (`docs/ops/db-health-report.sql`): storage per logical table with TimescaleDB chunks folded back onto the table they belong to, compression ratios and the chunks the compression policy has not caught up with, background job failures, retention state including the audit log partitions, vacuum and transaction-id headroom, unused indexes, and current activity. Plain SQL with no psql-specific commands, so it runs in a GUI client as well, and each section is independent so a missing view skips that block instead of aborting the run.

### Changed
- **The "After Applying" radio buttons inside Configure Apdex Thresholds are gone.** They asked the same question the save dialog now asks, in a different place and with a different default, so the choice only existed in one of the two ways to change a threshold. The dialog now defaults to leaving the analysis alone, matching every other SLO configuration change.

## [0.2.78.0] - 2026-08-25

### Added
- **Report text can now carry values from the test run.** Write `{perfana-workload}` or `{perfana-start-datetime}` in a text block or in any section's accompanying text and it is filled in when the report renders, so one template reads correctly for every run instead of being retyped each time. A `{ }` button in the editor toolbar lists everything available, grouped and with an example of what each one produces, and inserts it at the cursor. The vocabulary is the one deep links already use — system under test, environment, workload, run id, release, CI build URL, tags, start and end time in readable, ISO 8601 and epoch form, duration, and the previous run's id — plus this run's own configuration keys, so `{java.runtime.version}` works too. A placeholder you mistype stays visible in the draft rather than vanishing, which is how you find it.
- **A Top 10 Lists section can cover several scopes at once.** Tick any combination of transactions, requests and URLs and the section renders each one, with every list naming the scope it belongs to. A scope with no data says so rather than disappearing, and existing single-scope sections keep working untouched.
- **A text block can have a heading.** Give a text block a section title and it renders with the same heading every other section gets, appears in the report's index, and can be linked to from prose. Leave the title empty and it stays bare paragraph text, which is what a note between two sections should look like.

### Changed
- **"Highest Performance Impact" is now "Performance Impact Ranking", scored out of 100.** The old number was average response time multiplied by call count — a figure in the millions that meant nothing on its own and could not be compared between two runs. Each row now shows its share of the total time the run spent, so "19.7" reads as "a fifth of everything this test did". The ranking is unchanged. Both the report and the Performance Analysis lists use it, every value column now names its own metric instead of saying "Value", and a row under a tenth of a percent reads `<0.1` rather than a rounded-away `0.0`.
- **New text blocks are always written in markdown.** The "Enable Markdown" switch is gone; formatting simply works. Blocks written before markdown rendering existed keep printing as plain text and are never converted — that was pinned deliberately so their prose is not reformatted — and the editor now shows each block in the mode it will actually render in, so the preview and the report can no longer disagree.
- **Generating a report from a template takes up much less of the dialog.** The template banner is now a chip on the title row and the "save as template" switch shares a line with the name field, which puts roughly 230px back — enough that a five-section template and the whole section palette are on screen at once.

### Fixed
- **The trends section's "Most recent change point" setting now does something.** It was shown as the default but never actually applied unless you picked another run and switched back, so trend charts silently fell back to a fixed run count. Charts left on the default now start where ADAPT last saw the system change, which for most reports means a different — and correct — set of runs.
- **The section preview shows the section's real title.** It always rendered the type's default heading, so a renamed section previewed under the wrong name and a text block's heading did not appear at all.
- Trend charts respect the configured run count again. Setting the window to start at the most recent change point used to discard the run count and compare up to fifty runs; the two settings now both apply, so "since the change point, at most ten runs" means what it reads like.
- Test-run configuration values cannot smuggle anything into a shared report. A rendered report can be reached through a public link, so values are checked by name *and* by shape — a credential inside a `DATABASE_URL` or a `-Dspring.datasource.password=` argument is left unresolved just like an obviously-named one — and any markdown in a value is printed as text rather than becoming a link. A key that legitimately contains "author" or "pass_rate" works normally again.

## [0.2.77.0] - 2026-08-25

### Fixed
- **The report builder now tells you when two sections would share a link target.** The check existed, but it could only write to a server log the person writing the report never sees — so a report with two sections answering to the same anchor looked completely fine in the builder, and its index quietly sent two entries to the same place. The offending sections are now marked in the builder itself: a warning on the section card, and an explanation naming the exact anchor in the Section Title field. Sections whose title produces no link target at all (a title written entirely in a non-Latin script, say) get the different advice they need, since renaming within that script cannot fix it.

## [0.2.76.0] - 2026-08-24

### Added
- **Reports can now have an index.** Add an "Index" section and the report gets a linked list of its own sections, so a long report is something you consult rather than scroll. It sits second in the section palette, right under the header, and takes no configuration.
- **Prose in a report can link to a section.** Write `[See the SLO results](#section-slo-results)` in a text block or in a section's accompanying text and it becomes a working link, in the HTML report and in the PDF. The editor toolbar has a "Link to section" button that lists the report's sections and inserts the correct link for you, so you never have to work the anchor out by hand.
- **Section titles are editable.** Every section now has a title field, with the default heading shown as the placeholder. This was always stored and rendered, but there was no way to set it in the builder — which mattered once links started depending on it, because two sections sharing a title make a link ambiguous.
- **A warning when two sections would produce the same link target.** Reports still generate; the warning names the sections so you can give them distinct titles. If a title cannot produce a link target at all — for example one written entirely in a non-Latin script — the report says so plainly instead of advising a rename that would not help.

### Fixed
- **Clicking a link inside a report no longer wipes the report.** The in-app viewer and the public share page displayed report HTML in a way that made in-report links resolve against the app's own address, so following one navigated the frame away from the report and left a blank panel. Both surfaces now serve the report so its own links resolve within it.
- The header section and the index itself are no longer listed in the index, and cannot be linked to. Linking to the header means linking to the top of the page you are already on, and an index entry pointing at the index is noise.
- A report section whose content fails to render still gets a link target, so an index entry pointing at it goes somewhere rather than nowhere.
- The index section's accompanying text is no longer discarded, and can now be written in the builder — previously the report knew how to render it but nothing in the interface let you enter it.
- Adding a section no longer stamps the palette's label onto it as a title, which had made a section's heading differ from the name shown in the index.

### Changed
- Report section titles used for headings now come from one definition shared by the API and the report builder, so the name the builder shows and the heading the report renders can no longer drift apart.

## [0.2.75.0] - 2026-08-23

### Added
- **The Graphs card now shows where the analysis window starts and ends**, the same way the Compare and SLO charts already did. The excluded run-up and run-down are dimmed and each boundary is marked with an amber dashed line, so a graph makes it obvious which part of the run the numbers were actually taken from. Previously the Graphs card shaded only the run-up, in flat grey with no boundary, and ignored the trailing exclusion entirely — so the same test run could look like it was analysed over a different window depending on which card you were looking at.

### Fixed
- **The "copy chart to clipboard" button no longer fails silently.** If the image could not be produced, the button simply did nothing and the only trace was an error in the browser console that no one sees. It now falls back to a download, and if that fails too it says so. The same button also crashed outright in browsers that support clipboard writing but not clipboard images; it now falls back cleanly instead.
- **A long analysis can no longer lose its claim on a system part-way through.** Analyses reserve a system, environment and workload so two of them cannot write the same results at once, but the reservation expired after five minutes while a full analysis takes far longer — so a slow run quietly lost its claim and a second analysis could start on top of it. The reservation is now kept alive for as long as the job runs, and if it does lapse the job takes it back, unless another analysis has legitimately started in the meantime.
- **Presets no longer render while their panel is closed** on the Trends and Graphs cards. The saved-presets list was being built on every redraw of the card even when collapsed and invisible.
- The Graphs and Trends cards' expand buttons gained the tooltip and screen-reader label the Compare card already had, and their hover state now follows the theme instead of a fixed tint that was nearly invisible in dark mode.

### Changed
- Adding a new report section type now means editing one list instead of six. The section types, the ones that support accompanying text, and their display names are all derived from a single definition, so a type can no longer exist in one place and be silently rejected in another.
- The Compare, Trends and Graphs cards now share one card header and one presets panel instead of three near-identical copies.

### Removed
- An unused card header component and its test suite, which had no callers.

## [0.2.74.0] - 2026-08-23

### Fixed
- **Every analysis has been reporting "completed with failures" since March, even when nothing failed.** The worker handed its pipeline a step the pipeline has no idea how to run — the data sanity check, which runs separately afterwards — so the run ended on an error nobody could see, and the job came back as a partial success. All ten real steps had passed. Runs now report success when they succeed, and the sanity check is no longer part of the plan the pipeline is given.
- **The "Data sanity check" step is visible in the progress bar again.** It was being announced after the job had already been marked complete, and the page stops listening at that point, so the progress bar's last frame was "Stage 10 of 11 — 91%" and the step never appeared. The completion signal now comes last, after every step the progress bar lists. The same late signal was also cutting the retention of a job's progress record from an hour to five minutes, which made failed runs harder to inspect after the fact.
- **A failing sanity check can no longer turn a good analysis into a failed one**, and if it marks the data invalid, the job result now says so instead of returning an unqualified green.
- **The comparison table's magnitude bars were nearly white in dark mode.** They used fixed light-theme greys, as did the placeholder for an empty difference. Both now follow the theme.

### Changed
- **The Compare card matches the Trends and Graphs cards.** Dashboards, panels and series sit on one row instead of three stacked full-width pickers; saved presets moved from a large panel at the top into a collapsed "Saved presets" row at the bottom; the baseline you are comparing against is a single line next to the run picker rather than a five-line tinted box; and the header is the same compact one the other two cards use. With a baseline selected the expanded card fits in roughly a third of the height it needed before.
- **Gradients and hardcoded blues are gone from the Compare card** — the add button, the series chips, the presets table and its empty state now use the same theme colours as everything else, which also makes them legible in dark mode.
- **The expand button on the Compare card has a name and a tooltip**, so it is usable with a screen reader and no longer the only unlabelled control on the card.

## [0.2.73.0] - 2026-08-23

### Fixed
- **The audit trail was silently empty on any deploy running past its shipped months.** `audit_logs` is split into one table per month, and the worker was supposed to add each new month as it came. Since the row-level-security work, the worker connects under a restricted database role that is not allowed to create tables, so it had been failing every night since deploy — and once the last shipped month (July 2026) ran out, every audit write had nowhere to go. Provisioning, logins and re-evaluations that should have been recorded were not: the table held zero rows. Audit writes no longer depend on anything happening at runtime — there is now a catch-all partition that accepts any date, created by the migration that runs as the database owner, so a write can never again be rejected for want of a place to put it.
- **Audit retention actually deletes something now.** Removing expired records meant dropping a month's table, which needs table ownership the worker likewise does not have — so `AUDIT_RETENTION_MONTHS` (default 24) had never once taken effect. The nightly job is now a delete of rows past the retention window, which the worker's role is permitted to run, and it logs how many rows it removed instead of failing quietly. It works in batches of 10,000 so the first run after this upgrade — which has two years of never-deleted records to get through — cannot hold a single long lock, and it no longer runs before the worker starts picking up jobs. A retention window that is not a positive number is refused with a warning rather than used: `AUDIT_RETENTION_MONTHS=0` would have meant "older than now", which is the whole audit trail.
- **Audit records could be read by users who were not allowed to see them.** Access rules were attached to the parent `audit_logs` table only, so querying a monthly partition by name returned rows that querying `audit_logs` correctly hid. Every partition now enforces the parent's rules, and the pre-ship check that had skipped partitions entirely — which is why it never caught this — now asserts the property directly: every partition of `audit_logs` enforces row-level security, carries no rules of its own, and at least one of them accepts any date.

## [0.2.72.0] - 2026-08-23

### Fixed
- **Check results and SLO views no longer come back empty — or crash — depending on how your database was created.** The worker and API wrote check results, metrics-collection status and compare configurations without the organization that owns them. On most databases those rows were silently invisible to everyone except a global admin (an empty SLO tab, no error); on databases whose schema was already strict about ownership, every test-run evaluation failed outright with a constraint violation. Every write path now stamps the owning organization — and team, so team-scoped members see their results too — inherited from the test run, system under test, or dashboard the data belongs to.
- **Existing databases repair themselves on upgrade.** A new migration backfills the missing ownership on existing rows (surviving deleted test runs by falling back to the parent system) and then locks the columns down so the gap cannot silently reopen. It converges from any starting state — untouched, partially repaired, or already strict — takes its table locks with bounded, deadlock-tolerant retries, and refuses loudly with instructions rather than guessing when a row's ownership cannot be determined. Fresh installs get the same strict columns from day one.
- **Deploys can no longer resurrect deleted migrations.** Docker image builds carried the builder's local stale build output into the image (a `.dockerignore` pattern only matched at the repo root), which is how a reverted migration kept shipping inside published migration images. Build artifacts and TypeScript build caches are now excluded at every depth, and the shared package's test files are kept out of the compiled migrations directory entirely — a stray compiled test there crashed the migration container before it ran a single migration.
- **A schema statement containing a semicolon inside quotes no longer splits the consolidated migration in half.** The statement splitter now tracks quoted literals and inline comments (an apostrophe in a `-- don't` comment used to silently glue the rest of the schema into one statement).

## [0.2.71.0] - 2026-08-22

### Changed
- **The Error Analysis tab looks like the rest of the app.** Its five summary tiles were the only place in the product using gradient fills, drop shadows, 1.5px borders and a hover lift, with a 48px weight-800 number above its label. They now match the Overall Test Metrics tiles one tab over exactly: a flat colour tint, a small uppercase label, and the value in monospace underneath. The error-rate tile also gained the caption the others already had, so it reads "1.46%" over "of 821 requests" instead of leaving you to find the request total elsewhere.
- **The errors-over-time graph is a Perfana graph.** It was the one chart in the test-run analysis drawn with Recharts instead of Plotly, so it had a different tooltip, different fonts, a different legend, and no toolbar at all — no drag-to-zoom, no PNG export and no copy-to-clipboard, while every neighbouring chart had all three. It is now Plotly, using the same theme tokens, hover font and horizontal legend as the Trends and Compare charts, and the same toolbar — including the copy-to-clipboard button, which is the shared one the Graphs and Compare cards use rather than a fifth copy of it.
- **The three panels are framed like every other section in the card.** "Errors Over Time", "Errors by Code" and "Error Details" were rounded outlined boxes with 28px icons; they are now the elevated panel with a 4px coloured left border, a 1rem heading and a divider that the Top 10 Lists sections use. The "No errors detected" state — which is what a healthy run shows — was a centred green gradient panel with a 64px tick and the line "Excellent performance!"; it is now the same quiet panel as everything else.

### Fixed
- **Two tables were unreadable in dark mode.** "Errors by Code" hardcoded a light-blue header tint and near-black header text, and striped its rows with `rgba(0,0,0,0.02)` — a black stripe over a dark background, which is invisible, over text that was nearly invisible. Both tables now use theme colours, so the header and stripes track light and dark.

### Removed
- **A chart-axis formatter with no callers.** `formatTimeBucket` existed only to label the Recharts x-axis; Plotly formats the date axis itself, and nothing else imported it.

## [0.2.70.0] - 2026-08-22

### Changed
- **The Graphs and Trends cards put the graph first.** Both cards opened with a table of saved presets, then the pickers, then the series list, and only then the chart — so adding a series meant scrolling past everything to see what it did. The order is now: one row of pickers, the chart, the series it contains, and saved presets tucked into a collapsed section at the bottom. Picking a dashboard, a panel and some metrics and seeing the result no longer takes a scroll.
- **A series is one line instead of a card.** Each added series took about 120px — a name, a breadcrumb, and a full unit dropdown with its own helper text underneath. It is now a single row: a coloured dot matching its line on the chart, the metric name, where it came from, the unit picker inline, and a remove button. Ten series take about 400px instead of 1200px, and because the rows sit directly under the chart they read as its legend.
- **The graph's name is edited where it is displayed.** The Graphs card had a separate "Chart Name" field several hundred pixels above the chart it named, and the chart repeated the name inside the plot. The name is now an editable heading directly above the chart, with "Save as preset" beside it. Exported PNGs still carry the title in the image — it is put back on a copy of the figure made for the export, so the chart on screen keeps only the one heading.
- **Dashboard, panel and series pickers sit on one row and stay put.** In the Trends card the panel and series fields only appeared once their prerequisite was chosen, so the layout jumped as you worked down it. They are always present now, disabled until they apply, and the helper text carries counts (`22 available`, `3 of 12 selected`) instead of repeating what the disabled state already says.
- **The sticky card header no longer cuts a strip out of the chart.** It was a two-line opaque band that slid over the chart as you scrolled. It is a single line now, translucent and blurred, so the chart stays readable underneath it.

### Removed
- **387 lines of dead chart code in the Trends card.** `trends-chart-utils.ts` exported eight functions — trace building, layout, config, changepoint markers — that nothing imported; `useTrendsPlot` reimplements all of it inline. Only a barrel re-export kept the file reachable, which is why the dead-code check never reported it. Deleted along with three other unused helpers. No behaviour change.

### Fixed
- **A Trends graph mixing two units drew both on one axis, under the first one's label.** Adding a percentage series and a requests-per-second series produced an axis titled "Percent (0-100)" with ticks reading `0% 5% 10% 15%`, and the requests-per-second line was plotted against it — 8 req/s displayed as "8%". Series whose unit differs from the first now get their own axis on the right, with its own title and tick suffix, the same way the Graphs card has always handled it. Three or more distinct units still share the right-hand axis.
- **A Trends series that returned no data could not be removed.** When the query came back empty the card replaced everything with "No trends data available", which unmounted the series list — leaving no way to see which series was empty or to take it out. The list now stays put, and the message says what to do about it.
- **Graph tooltips could sit misaligned the first time a card was expanded.** The chart measures its own width when it mounts, which happened while the expand animation was still running, so it kept a width that was never right. The Graphs card now nudges it once the animation settles, which the Trends card already did.

## [0.2.69.0] - 2026-08-22

### Added
- **Report tables sort and filter in the downloaded HTML.** A 400-row comparisons table could only be scrolled. Every table now gets a click-to-sort header (ascending, descending, back to the original order) and a filter box with a row counter. The controls are injected by a script rather than emitted as markup, so the in-app viewer and public share page — which render the report in a script-blocked iframe — look exactly as they did, and the PDF is unchanged because the controls hide under `@media print`.
- **The comparisons section's summary chips are filters.** "4 warnings" and "37 within range" already counted the rows; clicking one now narrows the tables beneath it to that band, and clicking more adds them. Clearing the last selection goes back to showing everything, so the tables are never empty. A dashboard group's chips govern every panel table under them, including tables too short to carry their own filter box.
- **Error Analysis report section.** Four blocks answering one question each: headline counts (total errors, error rate, distinct response codes, transactions affected), an errors-over-time chart with one line per response code, a by-response-code table, and a by-transaction-and-request table. Response codes are coloured by HTTP class — 5xx is the server's problem, 4xx usually the test's — and a non-numeric code (a JMeter assertion label, "Unknown host") gets a neutral pill rather than being forced into a class it does not belong to. Aggregates only: `requests_error` also stores response bodies and request/response headers, and a generated report is downloadable and shareable over an unauthenticated link.
- **Custom Graphs sections select graph presets.** The section now picks one or more presets saved from the Graphs card, and re-applies their series to whichever run is being reported on — a preset stores series identities, not data, so a template pinned to one keeps working for every later run.
- **Response Times sections take several scenarios and can list child requests.** The scenario picker is multi-select and an empty selection means every scenario in the run; previously an unset scenario defaulted to the string "all", which matched no row and rendered "Scenario not found". With child requests on, the samplers inside each transaction are listed beneath it, banded by the controllers they ran under — the same slice of the test plan the Performance Analysis card draws.
- **Test run id column in the Trends run history table.** The per-panel trend tables label their run columns with the id's trailing token, and the comment claiming the full ids were "in the run history table above" is now true.

### Changed
- **Trend values are marked against the run before them, and the trailing Change column is gone.** Each value carries an arrow coloured by how far it moved from the previous run — green for a drop or a rise within 10%, amber past 10%, red past 50% — and past 10% the number itself is coloured. The comparison uses the nearest earlier measurement, so a gap in the window does not silently compare across two hops. The exact percentage moved to the cell's hover.
- **P95 and P99 dropped from the Trends run history table**, and "Avg (ms)" is now "Average transaction response times". The percentiles are still in the summary cards and the per-panel trend tables.
- **A graph preset combining series from several panels renders as one chart.** It was flattened into one selector per series and drawn as one chart per panel, which threw away the combination the author built. Series are scaled per unit, so a preset mixing milliseconds with a count gets an axis each — the first on the left, the rest down the right, all sharing the gridlines — instead of flattening whichever is smaller into the axis.

### Fixed
- **Three dead controls in the Custom Graphs section config.** Start/End Offset, Show Legends and Quality were written into the section config and never read by the renderer. Offsets now trim from each end of the run, the same convention the analysis time range uses; Show Legends hides the multi-series legend; Quality sets the chart's rendered size (low 700×240, standard 1000×320, high 1400×460), with an explicit `chartWidth`/`chartHeight` still winning.
- **Template validation rejected any new section type.** `ReportTemplateService` validated sections against a hardcoded copy of the section-type list, so a template containing an Error Analysis section threw `ValidationException` on save. It now derives from the canonical list, and the test that was meant to catch this iterates that list instead of a copy of its own — it had silently drifted two types behind.
- **The "Include 'All aggregated' series" toggle is gone from the Custom Graphs config.** Templates that already have it set keep rendering as before.

## [0.2.68.15] - 2026-08-21

### Added
- **The compare card picks dashboards, panels and series the way a report section does.** It offered one dashboard and one panel at a time, so comparing six panels meant six trips through the dropdowns, each finished with "Add series" before the next could start. All three levels are now multi-select with a select-all, panels are grouped under the dashboard they came from and series under the dashboard and panel, and one "Add series" adds everything picked — across dashboards, and across Grafana, Dynatrace and performance-test sources in the same selection. Loading is bounded to a handful of requests at a time, so selecting every dashboard on a large system does not flood the API.

### Fixed
- **Requests in a comparison show the URL that was called.** The compare card showed the URL under a request's name only on the response-time panel; on error rate, throughput, apdex, latency and connect time — which name their series exactly the same way — the row was just a name. A report's comparison section showed no URL at all. Both now show it wherever the row is a request, and the report folds long URLs instead of pushing the value columns off the page.
- **The series list offers only what the runs being compared actually recorded.** A panel's series list spanned every run that dashboard ever had, so a run whose naming has since changed contributed names that match nothing today: rows with no values, no URL, and no explanation. The compare card, the trends card, the graphs card and both report sections now ask for the series of the run in front of you.
- **A comparison table with long request names stays readable.** The name column could not wrap, so a long URL stretched it past the page and the current-vs-baseline columns scrolled out of sight — the table looked like it had a single column.
- **The trends card stops offering dashboards nothing was measured on.** The same filter the compare card and the report pickers received in 0.2.68.14; the trends card was missed.

### Changed
- **The Reports card collapses by clicking its header, like the Compare card.** Only the small chevron worked before.

## [0.2.68.14] - 2026-08-21

### Fixed
- **The URL panels in a report's comparison section offer their URLs again.** Picking "URL RT" (or URL Error Rate, Throughput, Latency, Connect Time) showed an empty series list. The report dialog identified the run one way and the URL lookup expected the other, so the query matched nothing and returned an empty list rather than an error — the same shape as a run that genuinely recorded no URLs. The dialog now identifies the run the way the rest of the page does, and the URL lookups accept either form, as the rest of the API already did.
- **A dashboard list that fails to load now says so, instead of reporting that you have none.** Any failure while fetching a system's dashboards was turned into an empty list, and an empty list is shown as "No application dashboards found" — so a server fault was presented as a statement about your data. That is how a missing database column read as hundreds of deleted dashboards. The page now separates the two: a failure shows what went wrong, with a Retry button and the reassurance that nothing has been changed, while "none found" is reserved for a system that genuinely has none.

### Changed
- **The dashboard dropdowns stop offering dashboards nothing was ever measured on.** Picking metrics — in the compare card, a report's comparison and trends sections, and the add and edit SLO dialogs — listed every dashboard ever attached to a system and environment, including ones left behind by workloads and spans that no longer exist. Hundreds of them on a long-lived system, and none of them selectable: the panel list comes from stored measurements, so a dashboard without any offers nothing to pick. Those are now left out of the pickers. The dashboard list in the system's configuration still shows everything, because that is where they are found and deleted.

### Added
- **The API now says at start-up when its database is missing schema it needs.** A column added to the application but only ever created on new installations leaves existing ones without it, and every read of that table then fails — which is what emptied the dashboard lists, presented as missing data rather than an error. The API compares what it expects against what the database has and names anything absent, so the next occurrence is a line in the start-up log instead of a hunt. It keeps serving by default; set `SCHEMA_DRIFT_CHECK=strict` to refuse to start instead.
- **A pre-ship check that catches the same mistake before a release.** Adding a column to the data model without a migration to carry it to existing installations now fails `npm run preflight`, naming the column. Verified against the change that caused the incident: it fails on it.

## [0.2.68.13] - 2026-08-21

### Fixed
- **Removed the automatic organization backfill that 0.2.68.11 added.** It repaired a condition nobody had reported, and on an installation with real history it would have rewritten every metrics table with a missing organization before the API accepted its first request — a long start-up holding locks the whole time. Upgrading now runs one statement: adding the missing column from 0.2.68.12. The organization repair is still available, deliberately and in batches, through `docs/ops/2026-08-21-org-id-backfill-runbook.md`.
- **Upgrading can no longer stall on a busy database.** Schema changes run while the worker and dashboard sync are live, and the database waits for its lock forever by default — so an upgrade could sit there indefinitely while everything else queued behind it. The one remaining change now waits briefly, retries, and reports a clear failure naming the query to look for rather than hanging.

## [0.2.68.12] - 2026-08-21

### Fixed
- **The dashboard lists that emptied out after upgrading are back.** A column added in 0.2.68.7 for the deletion badge was only ever created on new installations, so an existing database did not have it. The application asks for it on every dashboard read, the database answered that no such column exists, and the page turned that failure into an empty list without an error — the SUT configuration view listed nothing for any system, and the compare card offered no dashboards at all. Nothing was deleted. Upgrading adds the column and the lists return on the first request.

## [0.2.68.11] - 2026-08-21

### Fixed
- **Dashboards, profiles and other lists that emptied out after upgrading are visible again.** Every owned record carries the organization that owns it, and lists filter on it. On installations older than the current database schema that value was never filled in for some records, and until now a compatibility clause kept showing them anyway. Removing that clause in 0.2.68.7 made those records vanish from every list — the SUT configuration view showed no Grafana dashboards for any system, and the compare card offered no performance-metrics dashboards. Nothing was deleted. Upgrading now fills the value in from each record's own system under test, so the lists come back on the first start after the upgrade, and the database is brought up to the shape a new installation already has. Records whose system under test has no organization either cannot be assigned one automatically — the API logs exactly which those are and starts normally; `docs/ops/2026-08-21-org-id-backfill-runbook.md` covers finishing those by hand.

## [0.2.68.10] - 2026-08-20

### Fixed
- **Deleting dashboards from the list works again.** The two endpoints behind the multi-select delete took a request body whose fields carried no validation rules, and the API strips every unvalidated field from a body — so both handlers were handed an empty object. Fetching the delete summary failed with a 500, and the delete itself answered "ids must be a non-empty array of strings" about a request that plainly contained them. The batch delete also now rejects a malformed id with a clear 400 instead of failing deep in the database.

## [0.2.68.9] - 2026-08-20

### Fixed
- **A comparison or trends section now reports on exactly what you picked.** Each level of the dashboards → panels → series picker is all-or-explicit: leave a level empty and everything below the level above it is covered, but pick anything and only your picks count. Selecting two dashboards and then panels on only one of them used to quietly pull in the whole second dashboard — every panel, every series — and a panel you picked without picking any of its series pulled in all of them. The picker now names whatever is dropping out ("no panel picked on Checkout, so it is left out") instead of silently widening the section.

## [0.2.68.1] - 2026-08-20

### Changed
- **The section cap says 20 everywhere it is enforced.** `MAX_REPORT_SECTIONS` was already 20, but four checks still read 50 or 49: the ad-hoc generation backstop, the section `order` ceiling, the three template DTO caps, and the template service's own `validateSections`. They now all key off the constant, and templates share the report cap — a template holding more sections than a report can render could never be generated.
- **`lint` reports instead of repairing.** `apps/api`, `apps/grafana-sync` and `apps/perfana-report` ran `eslint --fix` as their `lint` script, so the gate could not fail on an auto-fixable violation and mutated the working tree when run locally. The repair pass moved to a new `lint:fix` script in each.

### Fixed
- **`apps/api/.test-db-config.json` is no longer tracked.** The test setup writes it from the running testcontainer with an ephemeral port, so every test run dirtied the tree and the committed port pointed at a dead socket.

## [0.2.68.0] - 2026-08-20

### Added
- **A failed SLO check now names what failed.** Apdex reported one FAIL against "Workload Apdex" with a requirement column reading "No requirement", while the checker had already stored a score for every transaction. The requirement now reads "≥ 0.85 Apdex for all transactions" and a failed check lists the transactions that fell short — score, scenario, their own threshold, average response time, and the satisfied/tolerating/frustrated split, each marked FAIL. A new "Show details in case of failure" setting extends the same treatment to metric checks, listing the series that failed one rather than a bare verdict on the check as a whole.
- **The comparison and trends sections pick what they cover the way the compare card does**: dashboards, then their panels, then those panels' series, each multi-select with a select-all, and each level left empty meaning everything under the level above it. Performance metrics are selectable the same way as Grafana and Dynatrace, including the per-URL panels — response time, error rate, throughput, latency and connect time — and the run-wide "All aggregated" series on the response-time panels.
- **A trends section covers the runs since the system last changed.** Instead of a fixed number of runs it takes an oldest test run, defaulting to ADAPT's most recent change point — the run past which older results describe a system that has since moved. Each selected dashboard then gets its own tables underneath the aggregated trend, a row per series and a column per run.
- **The run history says how each run was judged**: an SLO verdict, an anomaly-detection verdict, and the run's annotations — the note that explains why a number moved. The run being reported on is at the top of the table and marked in the trend columns.
- **A test run's version can be corrected from the test run page.** A version arrives from whatever the pipeline passed, and until now a wrong or missing one could only be fixed by ingesting the run again.

### Changed
- **The SLO section is laid out like the SLO card**: one table per source with the card's own columns — Dashboard, Metric Name, Requirement — so the report and the screen name the same things the same way. Apdex is its own source rather than being filed under Grafana, and performance-metrics checks are no longer mixed in with Grafana panel checks: the source now follows the benchmark, not the "grafana" stamp the checker writes on every row.
- **A requirement says which statistic it measures.** "> 90%" left the reader guessing whether that was the maximum, the mean or a percentile; it now reads "Maximum value should be greater than 90%", with aggregated SLOs naming their own statistic ("P95 should be less than or equal to 2000 ms").
- **Comparisons and trends group by dashboard and then by panel**, each with its own counts and, for comparisons, its own regression/warning tally. One merged table mixed metrics from different dashboards, so two panels named "CPU" read as unrelated rows with the same name. The section header names the source the tables came from.
- **Performance-test response-time panels are named once.** "Transaction RT Avg/P90/P95/P99" are four names for one row that already carries the whole distribution; they read as "Transaction Response Times", and the same for requests and URLs.
- Comparisons default to avg, p90 and p95. p99 is opt-in — it is the noisiest of the four and the one most often read as a regression when a single slow request moved it.
- The dashboard, panel and series dropdowns stay open while picking, and the preview and generate buttons are disabled — with the reason shown — when a comparison has no baseline run to compare against.

### Fixed
- **A report section with a large selection can be previewed again.** Selecting every series across a couple of dashboards is thousands of entries, and the whole section is posted to render a preview, which exceeded the server's default 100 kB body limit and failed with "request entity too large" before any handler ran. The limit is now 2 MB, overridable with `API_BODY_LIMIT`.
- A trend of a Grafana panel that happens to share an id with a performance-test panel keeps its own name — panel ids are not unique across sources.

## [0.2.67.0] - 2026-08-19

### Added
- **A comparison section can now span several dashboards, panels and series at once**, configured the way the compare card is: three multi-selects that cascade — dashboards, then their panels (grouped by dashboard), then those panels' series (grouped by panel) — each with a select-all that flips to clear once everything is chosen. Each level left empty means "everything below the level above": no panels picked compares the whole dashboard, no series picked compares the whole panel. Deselecting a dashboard drops the panels and series that hung off it, so the report cannot keep comparing something the form no longer shows. Sections saved with the old single-dashboard picker are read as a one-dashboard selection and keep working untouched.
- **A trends section can now table the metrics behind the trend, not just the run-level summary.** The same dashboards → panels → series cascade the comparison section uses (multi-select at every level, select-all on each, empty meaning "everything under the level above") now picks what the section covers, and each selected dashboard gets its own table: a row per series, a column per run oldest-first, and the change across the whole window. The aggregated run-level trend — the summary cards and the run history — always leads the section, since it is the answer to "did this get slower" and the per-dashboard tables only explain it.

### Changed
- **The Comparisons report section now only compares against a baseline run.** The section used to open with a Comparison Mode dropdown whose default, Control Group, rendered a table of this run's ADAPT conclusions — the same question the Regressions section already answers, under a heading that promises a comparison between two runs. Picking it produced a report nobody asked for, and leaving the dropdown alone was enough to get it. The dropdown and the mode are gone: configuring the section starts at the baseline run selector, and sections saved with the old mode simply render as baseline-run comparisons. Their control-group-only switches (auto-select baseline, side-by-side, delta percentage, highlight significant, significant-change threshold) never reached the renderer and have been removed with it.
- **The Performance Regressions report section is now called Anomaly Detection**, matching what ADAPT actually does and what the same analysis is called everywhere else in the product. Sections already saved keep whatever title they were given.
- **The section header no longer repeats itself.** It carried an overall status pill saying REGRESSION next to a chip saying how many regressions there were, and a total-metric count — 830 on a typical run — that dwarfed both and matched nothing in the section below it. The header now shows the counts that matter, plus how many runs they were judged against, and falls back to the status pill only when ADAPT reached no verdict at all, where the reason is the one thing worth reporting. A run with neither regressions nor improvements says "no anomalies" instead of showing nothing.
- **The section says which runs it compared against.** ADAPT's verdict is only as meaningful as the control group behind it — "9 regressions" against three runs and against thirty are different claims — so the section now names the control group runs and the window they span, truncating a long group to twelve ids and a count.
- **The section's configuration only offers settings that do something.** Sort By, Min Change Percent, Regressions Only, Show Comparison Details and Include Comparison Chart were never read by the renderer: changing them changed nothing in the report. They are gone. Max Items now genuinely caps the table, and a new Show Improvements toggle reveals the improvements table the renderer could already produce but nothing in the interface could switch on.
- **A failed Apdex SLO now names the transactions that failed it.** The section reported a single FAIL against "Workload Apdex" with a requirement column reading "No requirement" — the check's requirement is a minimum score at a latency threshold, which an operator/value pair cannot express, and the transactions behind the verdict were never shown even though the checker records every one of them. The requirement now reads "≥ 0.85 Apdex at 500 ms", and a failed check lists the transactions that fell short with their score, scenario, average response time and satisfied/tolerating/frustrated counts. This applies to every check type, not just Apdex: any failed check that measured multiple targets now names the ones that failed, capped at twenty with a count of the rest.
- **An aggregated SLO says which statistic it evaluates.** "≤ 2000 ms" could have been the mean, the 95th percentile or the maximum. It now reads "P95 ≤ 2000 ms". Requirement operators stored as symbols (`<=`, `>=`) also render as proper comparison signs instead of being echoed raw.
- **The SLO table has a Dashboard column**, so a check named "CPU" can be told from the other four checks named "CPU" on different dashboards. The value was already being read from the database and discarded.
- **The SLO section's configuration no longer offers settings that do nothing.** Show Details, Show Summary Table and Include Trends were never read by the renderer. They are gone, and Max Items — which was equally inert — now genuinely caps the table.
- **The trends section's configuration only offers settings that do something.** Sensitivity, Preset ID, Show Charts and Show Statistics were never read by the renderer: changing them changed nothing in the report. They are gone. Number of Runs was written to a key the renderer never looked at, so it silently stayed at ten no matter what was chosen — it now reaches the renderer, which still accepts the old key so saved sections keep their setting.
- The panel list now comes from the metrics actually stored for a dashboard rather than from the Grafana dashboard definition, so a panel that never collected data no longer appears as something you can compare — and Grafana and Dynatrace dashboards answer the same way instead of through two different endpoints.

### Fixed
- **An empty Comparisons section now says why it is empty.** Every way of ending up with nothing to show produced the same sentence, so "no comparison data available" could equally mean this is the first run in its scope, no baseline was ever configured, or the chosen baseline collected nothing comparable — three situations with three different responses, one of which is not a problem at all. Worse, a silent empty section reads like "nothing regressed", which is the opposite conclusion. The section now names the cause: the run that has no predecessor, the section that has no baseline configured, or the baseline run id that came back with no comparable metrics for the selected source.
- The "no difference" metric bucket was filtered on an underscore that ADAPT never writes, so it was always empty. It is not displayed today, but anything reading it was reading zero.

## [0.2.66.0] - 2026-08-19

### Added
- **Expanding a transaction now shows the shape of the test plan that produced it, not just a flat list.** Requests that ran inside a loop, a conditional, or a sub-transaction are clustered under a band naming it, nested where the plan nests them. Each band reports what its controller can honestly answer: a parallel group reports how long the concurrent pass itself took, while a loop or a conditional reports counts only — a loop has no measured duration, so its response-time columns stay empty rather than carrying a number nothing produced. This explains the count differences that previously looked arbitrary: a request inside a loop has several times the count of its neighbour because it repeats, and a request behind a condition has fewer because it sometimes did not run. The Thread Group and the transaction you expanded are left out, since the card already names them — so a transaction whose requests share one plain path renders exactly as it did before.
- **A parallel group says what it saved**, for runs recorded while the load test tool still reported per-execution timings. Alongside the group's own duration, the band reports what the same requests would have cost one after another and the resulting ratio — "114.00 ms if serial · 2.6× saved" — which is the comparison the individual response times cannot show. Requests that fire more than once per execution are weighted accordingly, and no saving is claimed when the requests barely overlapped.
- **The Performance Analysis card shows which requests a virtual user issued at the same time.** Expanding a transaction used to list every request in a flat table, so a request that ran concurrently with its neighbours looked identical to one that ran after them — the numbers simply did not add up to the transaction's duration and nothing explained why. Requests that ran together are now clustered under a band naming their parallel group, and the band reports how long the group itself took — average, 95th and 99th percentile, and how many executions passed or failed — in the same columns as the requests beneath it. That duration is measured per execution as last finish minus first start, so it is the time a user actually waited, not the sum of the concurrent requests. Percentiles computed from very few executions are marked as such rather than presented as if they carried the same weight as a percentile over thousands of requests. A group's duration is measured across its executions when the run is analysed, so while a test is still running the band names the group and says the timings follow. Transactions with no concurrent requests render exactly as before.

### Changed
- Request records now carry where they sit in the test plan (`requests_raw.source_element_path`), populated by load test tools that report it. Each entry names an element, its type, and which of several identically-named siblings it is, ending at the request itself. Runs recorded before this, and tools that do not report it, leave the field empty and are displayed as they always were. Nothing needs switching on: the tool supplies the metadata when the column exists, so an empty band is answered by checking the column, not by hunting for a setting.
- A request's position is now recorded rather than what the test plan was doing at the moment it ran, following the load test tool's own change of approach. The plan structure this drives is unaffected — it only ever used an element's name and type. What is no longer expressible is which loop pass or which concurrent execution a request belonged to.

### Removed
- **Parallel groups no longer report their own duration for newly recorded runs.** Measuring how long a concurrent pass took requires knowing which requests belonged to the same pass, and the load test tool no longer marks that. Such groups still cluster correctly and still say they ran concurrently; they report no average, percentiles, execution count, or "saved by concurrency" figure, and the band says so plainly rather than implying the numbers are still being computed. Runs already recorded keep their timings in full — the analysis that produces them still runs, and simply finds nothing to do on newer runs.

## [0.2.65.0] - 2026-08-18

### Fixed
- **A CI pipeline's API key can read back the test run it just created.** An API key's
  organization membership was being resolved through the same row-level security policy that
  the answer feeds — the key had to already be in an organization to prove it was in that
  organization. Depending on which code path asked first, the same key could be a member for
  one request and a stranger for the next, and the result was cached either way. A pipeline
  could drive a test run to completion and then get a 404 asking for its own result, so the
  run reported as no verdict and a full test cycle was lost. Membership is now resolved the
  same way for every caller, independent of the policy it is used to evaluate.
- **A test run whose system is hidden from you is no longer readable.** Access to a run is
  checked through its system under test, but if that system was filtered out for the caller
  the check was skipped and the run was returned with no organization or team check at all.
  It now refuses, like every other denial.
- **Related test runs no longer skip the access check.** Asking for a run's related runs
  without naming a system, environment and workload took a shortcut that looked the run up by
  id and ran no check at all, then listed up to fifty of its siblings. It now applies the same
  check as every other way of reading a run.
- **Asking for another organization's test runs by id no longer works.** The `organizationId`
  query parameter was trusted as given, so naming an organization you do not belong to
  returned its runs instead of yours. It can now only narrow what you may already see.
  Administrators are unaffected.

### Changed
- **A refused test run says why in the server log.** Five different reasons — the run is not
  visible, its system is not visible, the system has no organization, you are not in that
  organization, or the system is restricted to a team you are not in — all still return the
  same 404, so no caller learns whether a run exists. They are now distinguishable in the
  log, turning what was an open-ended investigation into a single line. An ordinary missing
  or mistyped run id logs at debug instead, so routine misses stay out of the denial signal.

## [0.2.64.0] - 2026-08-18

### Added
- **A report template can follow the previous run as its baseline.** Comparison sections accept
  the reserved value `previous` for their baseline, which resolves per report to the most recent
  completed run that started strictly before the reported one, in the same system, environment
  and workload — so a saved
  template compares each report against its own predecessor instead of a run pinned when the
  template was written. Offered as "Previous run" at the top of the baseline picker, and
  documented in Swagger for templates created through the API.
- **The report builder's section list gives way to the canvas.** One line per section type, all
  eleven visible without scrolling, descriptions on hover, and a collapse control that hands the
  whole width to the layout you are editing. The list is searchable when collapsed. The previous
  grip icons advertised a drag-to-canvas interaction that was never wired up, so anyone who tried
  it concluded the dialog was broken; adding is a click. Dragging still reorders sections on the
  canvas.
- **Copy a report template's id from the system configuration screen.** A CI/CD pipeline calling
  `/reports/generate` needs the template id and previously had no way to read it off the screen.
- **Starter layouts for an empty report.** "Executive summary" and "Full analysis" fill the canvas
  rather than leaving you to assemble a report from nothing.

### Fixed
- **Reports can be requested by the test run id a pipeline actually has.** Every reporting
  endpoint now accepts either the human-readable run id or the internal uuid, resolved the same
  way in one place. `GET /reports/test-run/{id}` previously returned a 500 for a human id, and
  preview was still refusing one even though its own documented example used it.
- **The AWR section is no longer silently empty.** `awr_reports.test_run_id` is a uuid foreign
  key, unlike every other table the report fetcher reads, so passing the human id raised an
  invalid-input error that was swallowed into a warning — the section came out blank in every
  generated report instead of failing loudly.
- **A test run whose name is itself uuid-shaped resolves correctly** rather than answering "not
  found".
- **Reports generated on the same day no longer collide.** An unnamed report was named after the
  template and the date; it now carries the time as well.
- **Wide tables stay inside the report.** The regressions list and the per-transaction Apdex
  breakdown carry more columns than an A4 column holds. On screen the report is held to a fixed
  340mm measure instead of stretching to the window, and a section scrolls horizontally when its
  content is wider than that. In print the page is scaled so those columns fit, with table
  headers and footer metadata held at their intended size. Running prose still sets to the full
  340mm measure, which is wider than a comfortable line — capping it is tracked in TODOS.md.
- **Metric cards and table headings no longer break up.** A long label could push the last card's
  value off the edge, and a heading could break mid-word ("Transacti on Name"). Status pills no
  longer split either ("EXCELLEN T").
- **The cover page is a page.** It took its height from whatever container it landed in, so in a
  tall iframe it became a screen and a half of gradient with the title marooned in the middle.
- **The shared baseline control no longer claims sections disagree when no baseline is set.**
- **The section list explains itself at the cap.** Every row dimmed with nothing to say why.

### Changed
- **`testRunIds` is bounded on both endpoints that accept it.** At most 500 distinct runs per
  request, de-duplicated first so a repeat-heavy list is judged on the work it actually costs.
  Oversized requests are rejected rather than truncated: a silently shortened list returns an
  aggregate that looks complete but omits runs. The Compare card's URL-metric endpoint was
  previously unbounded, which made the cap on its sibling avoidable.
- **The previous-run baseline lookup is indexed.** Existing databases need
  `1791000000000-AddTestRunStartTimeIndex` applied; new deploys get it from the schema.

### Notes for API callers
- A generated report's default `name` now includes a time component. Match on report id or
  `created_at` rather than the name string.
- An invalid `test_run_id` on `/reports/generate/ad-hoc` now returns 404 (run not found) instead
  of 400 (not a uuid), matching `/reports/generate`.
- A request naming more than 500 distinct `testRunIds` now returns 400.
- The ad-hoc section cap is 20, down from 50, matching what the builder allows.

## [0.2.63.12] - 2026-08-18

### Fixed
- **Metric cards no longer have their figures cut off.** The rows of summary figures in Apdex, SLO and Trends were laid out so that a long label could force its card wider than the space available, pushing the last card's value off the edge. The cards now share the width they are given.
- **Table headings read as words again.** A heading was allowed to break mid-word, so "Transaction Name" appeared as "Transacti on Name" stacked over three lines. Headings now set the narrowest sensible width for their column.

## [0.2.63.11] - 2026-08-18

### Fixed
- **Wide tables no longer run out of the report and off the page.** Holding the report to A4 width left the widest tables — the regressions list and the per-transaction Apdex breakdown — with less room than their columns need, so they spilled out of their section and past the edge of the document. They now scroll within their own section instead.

## [0.2.63.10] - 2026-08-18

### Fixed
- **The report's cover no longer takes over the page.** The cover was told to be as tall as whatever it was displayed in, and a report is displayed inside a frame — so in a tall one it became several screens of empty space with the title stranded in the middle, and everything after it pushed far below the fold. The cover is now the height of a page, the same as when printed.

## [0.2.63.9] - 2026-08-18

### Added
- **A report template can now compare each report against the run before it, instead of one fixed run.** Choosing a specific baseline made sense the day the template was written and was stale the day after: every nightly report kept comparing against the same ageing run. The baseline picker now offers "Previous run" at the top, and a template set that way resolves its own baseline each time a report is generated — no change to how the report is requested. "Previous" means the most recent completed run before this one in the same system, environment and workload, which is what the picker would have offered anyway. The first run in a scope has nothing behind it, so its comparison section stays empty rather than comparing the run against itself.

## [0.2.63.8] - 2026-08-18

### Changed
- **A report on screen is now laid out as the A4 document it is, rather than stretching to the width of the window.** On a wide monitor lines ran far past a comfortable reading length and tables spread into a shape the printed version never has. The column is now the same width as the PDF's — same line breaks, same tables — so what you read on screen is what comes out of the printer. Printing and PDF export are unchanged.

## [0.2.63.7] - 2026-08-18

### Fixed
- **The Oracle AWR section is no longer silently empty in generated reports.** Every report section is looked up by the test run id you gave the load test tool, but the AWR data alone is stored against Perfana's internal identifier. Asking for it by the wrong one failed, and because that failure was only logged as a warning the report was produced with the section blank rather than reporting a problem. It is now looked up correctly.
- **Ad-hoc report generation accepts the test run id a pipeline actually has.** It insisted on the internal identifier and rejected the readable one outright, even though the rest of the endpoint handled either. Generating from a template already accepted both.

### Changed
- The API documentation now shows a readable test run id in its examples rather than an internal identifier, which had been steering people towards the one their pipeline does not have.

## [0.2.63.6] - 2026-08-18

### Fixed
- **Reports generated without a name no longer collide.** An unnamed report was named after its template plus the date, so a pipeline that generates nightly and again on demand on the same day produced several reports with identical names, indistinguishable in the list. The name now carries the time as well.

### Added
- **Report templates can have their id copied straight from the system's configuration screen.** The report generation endpoint accepts a template id, and until now there was no way to read one off the screen. The copy button confirms it worked, and stays quiet rather than claiming success when the browser refuses clipboard access.

## [0.2.63.5] - 2026-08-18

### Fixed
- **The report builder no longer invites you to drag sections that cannot be dragged.** Each section in the list carried a drag handle and the instruction "drag sections to the canvas", but dragging from that list was never wired up — only clicking worked, which the empty message a few centimetres away said instead. The handles and the contradictory instruction are gone; adding is a click, and dragging still reorders sections once they are in the report.
- **The section limit is now enforced, not just displayed.** The builder showed a ceiling of 20 sections and let you sail past it.

### Changed
- **The report layout now keeps its space when the window is narrow.** The list of available sections held a fixed width, so everything a smaller window took came out of the layout — the half where sections are actually edited, and where a section's own settings appear. On a narrow window the list ended up wider than the layout it was feeding. The list now gives way first, and the layout keeps a usable minimum.
- **The section list is compact and can be hidden.** One line per section instead of three, so all eleven are visible without scrolling, with each description on hover. Hiding the list hands its full width to the layout and replaces it with a searchable add-section menu.
- **A new report offers a starting layout.** An empty report suggests "Executive summary" or "Full analysis" rather than only a blank area; either can be edited freely afterwards.
- The section count is hidden until it approaches the limit, where it turns red.

## [0.2.63.4] - 2026-08-18

### Fixed
- **Reports are now found for a test run whose name happens to look like an internal id.** Some pipelines name a run after a build guid, which has the same shape as the identifier Perfana assigns internally. Those runs were looked up in the wrong place and their reports quietly came back empty — no error, just nothing. An identifier of that shape is now checked against both, so the reports appear.

### Changed
- **The aggregate metric endpoint now has a documented ceiling on how many runs one request may combine.** The list of runs was read from the URL with no limit, so a hand-built request could ask for arbitrarily many at once. Over the limit the request is now refused with a message saying so, rather than quietly returning a partial answer, and a run named twice in the same request is counted once.
- Every reporting endpoint now resolves a test run identifier the same way, in one place, so the class of bug fixed in 0.2.63.3 cannot come back through an endpoint added later. The shapes the report renderers consume moved into their own module, which is a sixth of what was the largest file in that area.

## [0.2.63.3] - 2026-08-18

### Fixed
- **The reports list on a test run no longer fails when the page is opened by its test run name.** A test run can be addressed two ways: by the identifier you gave the load test tool ("EA-acc-loadtest-00020"), or by the internal one Perfana assigns it. Reports are stored against the internal one, and the list endpoint passed whichever it was handed straight to the database, so opening the page by name returned a server error and the reports tab stayed empty for a run that had reports. The name is now translated to the internal identifier first, and a run that does not exist reports no reports rather than an error.
- **The report summary counters failed the same way, for the same reason.** They tried to accept both forms of identifier in a single database comparison, which cannot work: the database decides what kind of value it is looking at from the first half of that comparison, so a name never reached the half that would have matched it. Both forms are now looked up against the field they actually belong to.

## [0.2.63.1] - 2026-08-15

### Fixed
- **Audit logging no longer breaks on installs that are switched off overnight.** The worker created the next three months of audit partitions once a day at 03:00 UTC. A deployment that is not running at that hour — a laptop, or a self-hosted install that only runs during business hours — never got the look-ahead, and once it ran out every audit write failed with "no partition of relation found". The partitions are now also ensured when the worker starts. A failure there is logged and does not stop the worker from booting.

## [0.2.63.0] - 2026-08-15

### Fixed
- **The AWR Insights tab shows its content again.** Clicking *Insights* on an AWR report rendered an empty panel: the tab button emitted one id while the panel listened for another. It only ever worked on first load, because that path used the default. Reopening the tab now shows the insights.
- **The AWR time-model pie and donut charts render.** Both threw while drawing and took the surrounding card down with them; only the bar view survived.
- **Time-model segments are coloured again.** Every slice was falling through to the same grey instead of the per-category colours, so the chart carried no information.
- **Editing an SLO after a failed load keeps its scope.** When the benchmark could not be fetched, the edit dialog rebuilt it from the check result but dropped the system, environment and workload, so saving from that dialog wrote a benchmark with no scope.

### Changed
- **The frontend type check now covers the whole app.** It previously checked a fraction of it: four route trees were excluded outright and the include list reached only a handful of directories. 506 type errors had accumulated behind a passing check. All are fixed and the check now runs over everything, so this class of error fails a pull request instead of piling up.
- Unused-code detection reports the whole repo. It had never analysed the worker at all (its configured entry point did not exist), counted generated documentation as dead files, and counted database migrations as unused because nothing imports them directly. It now reports nothing, and what it does report is real.
- Shell scripts are linted. All eleven are clean.

### Removed
- An unused `undici` dependency from the worker, left behind when that code moved to axios.

### Fixed
- **Deleting a large batch of Grafana dashboards no longer freezes the page.** System under test → Grafana dashboards fired one `DELETE` per selected dashboard in parallel, and each of those cascades into the metrics hypertables — so a batch of any size left the browser waiting, and the concurrent cascades competed for the same rows in the database. The batch is now handed to a background queue that deletes one dashboard at a time, exactly as batches of test runs are handled: the page returns immediately and the selected rows disappear from the list while the deletion runs behind them. If Redis is unavailable the deletions still run in the request, but sequentially rather than all at once.
- **An unreachable Grafana can no longer stall dashboard deletion for minutes.** Deleting a dashboard from Grafana used an HTTP call with no timeout, so a Grafana that accepted the connection but never answered held the database transaction open for five minutes. The call now gives up after 30 seconds.

### Added
- **`POST /api/grafana/application-dashboards/batch-delete`** queues application dashboards for deletion and returns 202. Takes `{ ids, deleteFromGrafana }`, up to 500 per call; dashboards the caller cannot see are skipped.

## [0.2.61.105] - 2026-08-14

### Fixed
- **The Compare card's "All aggregated" rows now fill their percentile columns.** Picking *All aggregated — Transaction RT* or *All aggregated — Request RT* produced a row with a mean and three blank cells where P90, P95 and P99 should have been. The four per-percentile RT panels store the identical distribution — the percentile lives only in the panel title — so the dropdown collapses them into one entry, which pinned the aggregate to the mean and left the other three columns with nothing to render. The aggregate is now read from the pre-computed rollups, where merging the stored sketches yields every statistic in a single pass, so all four columns populate.

### Changed
- **The "All aggregated" figure on Trends and Compare is computed differently, and its value moves slightly.** It previously scanned every raw sample in the run; it now merges the pre-computed per-series sketches. Three consequences. It is measured over the analysis window (ramp-up excluded) for runs that have one, where before it always covered the whole run — for a run with no analysis window it still falls back to the full run rather than reporting nothing. Percentiles are now approximations from those sketches, the same ones every per-transaction row has always shown. And it no longer touches the raw tables, so the cost stops growing with the size of the test: on a large run this is the difference between scanning millions of rows per statistic and reading a few hundred.
- **`GET /test-runs/{id}/aggregated-metric-statistic` returns every statistic, not just the requested one.** The response gained a `values` object carrying avg/p50/p90/p95/p99/max for the response-time metrics (`avg` alone for `error_percentage`). The existing `value` field is unchanged, so current callers need no edit.

## [0.2.61.104] - 2026-08-13

### Added
- **Report sections take accompanying text that renders as prose.** Sections previously carried a comment that rendered as a callout box; a section now takes explicit accompanying text rendered as ordinary prose alongside the content, editable through the same markdown editor used everywhere else in the report dialog, and available on header sections too. Collapsed sections in the dialog summarise themselves by that text. Text authored as a comment before this release is still read, so nothing is lost.

## [0.2.61.103] - 2026-08-01

### Added
- **Every report section's comment field now has the same formatting toolbar as a text block, and comments render markdown.** Comments were escaped as plain text while text block bodies rendered markdown, so the same text produced different output depending on which field you typed it into. All 11 section types now share one editor: bold, italic, heading, bullets, numbers and link, with the live preview underneath. Comments authored before this release start rendering as markdown on the next report generation — in practice they are short prose, but explicit `1.` / `5.` numbering and deliberate indentation are the shapes that change.
- **The editor can be expanded.** Inside the report dialog the field sits in a fixed, already-scrolling column that is cramped for anything longer than a sentence. The expand button in the toolbar reopens the same editor in a large modal, with formatting and preview working identically there.

### Fixed
- **`CLAUDE.md` gave the wrong port for the web dev server.** It said `:4001` in three places; `npm run dev` starts it on `:4000`.

## [0.2.61.102] - 2026-07-31

### Added
- **Report text blocks now render markdown, and you no longer have to know markdown to write it.** The text block editor's placeholder had promised "(markdown supported)" for a while, but nothing rendered it — a `## Summary` printed in the PDF as the literal characters `## Summary`. Text blocks now go through a markdown renderer supporting headings, bold, italic, inline code, links and bullet/ordered lists. The editor gained a formatting toolbar (bold, italic, heading, bullets, numbers, link) above a live preview, so an author who has never typed a `*` clicks a button and watches the rendered result underneath. Bold, italic and link wrap the current selection; heading and the list buttons prefix whole lines and grow the selection to line boundaries. Any button inserts sample text when its target is empty, so a click always does something visible, and clicking the same button again undoes it rather than stacking markers. The renderer escapes the entire source before emitting its first tag, so no author HTML can reach the report and no HTML sanitizer dependency was needed. Emphasis only fires when the asterisks hug the text, so `2 * 3 * 4 = 24` and glob patterns survive, and metric names full of underscores are left alone.

### Fixed
- **The "Enable Markdown" switch in the text block editor actually does something now.** The switch had been in the form for a while, defaulting to on, but `TextBlockRenderer` never read `config.markdown` — turning it off changed nothing. It is now honoured, and it doubles as the per-section escape hatch for text authored before markdown rendering existed.
- **Text blocks written before this release are not reinterpreted as markdown.** `config.markdown` defaults to on, so those blocks would have started rendering as markdown the next time their template generated a report — silently renumbering explicit ordered lists (`1.` / `5.` / `7.` becoming 1, 2, 3), collapsing indentation and flattening nested bullets in text nobody had edited. A migration pins existing blocks to plain text; markdown applies to blocks authored from here on. One deliberate difference remains: plain text is now emitted in a pre-wrapped paragraph, so line breaks that previously collapsed are preserved. Already-generated reports were never affected either way, since `generated_reports` stores the rendered HTML and the PDF is produced from that.
- **Hardened report rendering against untrusted section configuration.** A text block's display settings were written into the generated report HTML without validation. They are now checked against an allowlist, with a safe fallback. Upgrading is recommended, particularly for deployments that share reports outside the organisation.

## [0.2.61.101] - 2026-07-31

### Fixed
- **Report PDFs no longer silently drop the right-hand columns of a wide table.** The Apdex transaction table's rightmost column (the rating pill) was cut off mid-word at the page edge — `UNACCEPTA…`, `EXCELL…` — so the rating never made it into the document at all. Two things caused it. The pill is an `inline-block` whose text cannot break, so it set a min-content width wider than the page; and the content column was only ~140mm of a 210mm A4 page, because the print stylesheet's `body { padding: 20mm }` stacked on top of the 15/20mm margins Puppeteer already applies. Data cells now wrap anywhere (headers still break on spaces, so they read normally), and the print padding is gone — Puppeteer owns the page margins.
- **Report PDFs no longer waste roughly 40% of every page, or emit a near-blank one.** `page-break-inside: avoid` was set on every `section` and on whole tables, so any card that did not fit in the remaining space jumped to a fresh page and left the rest of the previous one empty. Breaks now happen at table-row granularity, with the table header repeating on each page. Separately, the cover page's `min-height: 100vh` plus the doubled body padding overflowed the page box by exactly the padding, producing a second page containing nothing but a sliver of the cover gradient. On a representative 7-page report this is now 6 pages with no blank page and no half-empty ones.
- **The report header and footer are no longer printed twice.** The page counter appeared as both "Page 1 of 7" and "Page 1 of 7 | Generated by Perfana" on every page: Chrome 142 honours the `@page { @bottom-right }` counter, which duplicated the footer Puppeteer already draws. The `@page` rule is gone; Puppeteer owns headers, footers and margins. The in-document `.page-header` is hidden in print for the opposite reason — Chrome does not implement `position: running()`, so instead of moving into the top page margin it printed inline on page 1, directly beneath the real header. The generation timestamp it carried is still in the report footer.
- **An empty text block no longer prints as a bare bordered card.** A `text_block` section with no content and no comment rendered an empty `<section>`, which showed up in the PDF as a stray empty box between real sections. It now renders nothing; a text block carrying only a comment still renders.

## [0.2.61.100] - 2026-07-31

### Added
- **You can now download a report as HTML, from the report viewer or from a CI/CD pipeline.** The viewer gets a download button next to the PDF one — the HTML is already in the browser, so it saves instantly with no round-trip and no PDF render wait. For pipelines there's a new `GET /api/reports/:reportId/html/download`, which serves the stored HTML as a file attachment and works with an API key, so a build job can store the report as an artifact. The report HTML is self-contained (graphs are embedded), so the single file is the whole artifact. The endpoint answers 202 while generation is still running, 400 with the failure reason if generation failed, and 404 if the report isn't visible to that key.
- **A pipeline can now ask for a report using the ids it actually has.** `POST /api/reports/generate` accepts the human test run id (`my-service-2026-07-31-001`) as well as the test run UUID, and takes a `template_name` instead of a template UUID — resolved within the test run's own system/environment/workload, where names are unique. `template_id` still wins when given, and when neither is supplied the scope's default template is used, so a CI job can hard-code a template name or nothing at all. New reference page: **Reports in CI/CD**, with the two-call flow, the status-code table, and a ready-to-paste GitLab CI job.

### Fixed
- **Two web tests that had been failing on main since v0.2.61.97 now pass.** That release deliberately made the Dynatrace SLO dashboard and metric dropdowns workload-agnostic, but the assertions still expected a workload argument, and the metrics URL test still expected `workload` ahead of `dashboardLabel` (it is appended last when present). The behaviour was correct; only the assertions were stale.

## [0.2.61.99] - 2026-07-23

### Changed
- **The Compare card graphs now show the analysis window the same way the SLO graphs do.** Each comparison plot dims the leading ramp-up and trailing ramp-down samples and marks the two boundaries with amber dashed lines, so the clear band in the middle is exactly the window the diff-table statistics are computed over. The diff-table numbers were already analysis-window-scoped — `ds_metric_statistics` aggregates only `ramp_up = false` rows, and the StatisticsPipeline bakes `ramp_up = true` on both the start-offset and end-offset samples — but the graphs still drew the whole run, so a reviewer couldn't see which samples the numbers ignored. The overlay reads the same baked `ramp_up` flag the stats use (falling back to `analysis_start_offset` / `analysis_end_offset` ÷ bucket size when a source's samples carry no flag). No switch and no backend change: the window is always shown. Boundaries are drawn from the current run's window only; the baseline stays overlaid on the shared sample-index axis, matching the pre-existing behavior.

### Fixed
- **A Compare graph for a run with a trailing analysis offset (`analysis_end_offset > 0`) no longer draws a single misplaced dim band.** The old code scanned for the *last* `ramp_up === true` sample to find the leading ramp-up boundary, but the StatisticsPipeline also flags the trailing ramp-down samples, so that scan landed on a trailing sample and shaded almost the entire plot. The window is now computed from the first and last in-window samples, so both the leading and trailing excluded regions render correctly.

## [0.2.61.98] - 2026-07-23

### Fixed
- **SUT import no longer aborts with `insert or update on table "generated_reports" violates foreign key constraint`.** `generated_reports.template_id` is a NOT NULL foreign key to `report_templates`, but `report_templates` was never part of the SUT export graph — so importing a bundle whose runs had generated reports FK-violated and rolled back the entire import. The export now ships the referenced `report_templates` (scoped by the template ids actually referenced by the SUT's generated reports, so `'*'` global and ad-hoc templates come along too); like `grafana_dashboards` they are treated as shared reference rows — imported `ON CONFLICT DO NOTHING` and deliberately left untouched by the SUT delete cascade. For bundles exported before this fix (which carry the reports but not their templates), the importer now drops the orphaned `generated_reports` rows with a logged count instead of failing the whole import; re-exporting with the current version brings those reports back. Verified end-to-end by replaying a real 900k-row bundle through a rolled-back import transaction: all tables land, only the 2 orphaned reports are pruned.

## [0.2.61.97] - 2026-07-22

### Fixed
- **The "Add SLO" (and "Edit SLO") Dynatrace metric dropdown is no longer empty when the config page's selected workload differs from the one that collected the data.** The SLO dialog filtered the available Dynatrace dashboards/metrics by the page's auto-selected environment *and workload*, but a Dynatrace dashboard's panels are identical across workloads — so a workload that never had a Dynatrace test run (e.g. the alphabetically-first workload auto-selected on page load) returned zero rows and blanked the dropdown, even though the same dashboard's metrics resolved fine in the Trends/Compare/Graphs cards (which derive the workload from the actual test run). The Dynatrace SLO lookups (`queries/dashboards`, `queries/metrics`, and the `checkDynatraceDataExists` gate) are now workload-agnostic, matching how the dialog's Grafana and performance-metrics branches already worked. `workload` became an optional filter across the shared endpoints, so the Trends/Compare/Graphs cards keep passing it and their behavior is unchanged; the saved benchmark still carries the page's workload. This is distinct from the 0.2.61.96 `_key` rendering fix — that bug blanked the dropdown everywhere; this one only bit environments whose SUT has more than one workload.

## [0.2.61.96] - 2026-07-22

### Added
- **The Dynatrace card's Hosts tab now opens on an overview table of every host** instead of a tab-per-host strip. Each row shows the host's average CPU % and memory % over the test-run window plus a problem indicator (a severity-colored count chip, or "healthy" when there are none), sorted so hosts with problems and higher CPU surface first. Clicking a row drills into the existing per-host detail view (properties, performance graphs, problems), with a "Back to hosts" button to return. A new batch endpoint (`GET /dynatrace/hosts/overview`) aggregates all hosts server-side — two Dynatrace API calls per instance (a split-by-host metrics query and a `type("HOST")` problems query) — and fails soft per instance so one unreachable Dynatrace config never blanks the whole table.

### Fixed
- **The "Add SLO" metric dropdown for a Dynatrace dashboard is no longer empty.** A lint change had renamed the destructured `key` to `_key` in the Dynatrace metric option renderer but left the JSX referencing the now-undefined `key`, so rendering each option threw and the dropdown showed nothing after a Dynatrace dashboard was selected. The option now uses a stable key derived from the metric, matching the Grafana and performance-metrics branches. (Grafana and performance-metrics dropdowns were unaffected.)

## [0.2.61.95] - 2026-07-22

### Fixed
- **The Dynatrace "Add Entity" tag Value dropdown (and tag Key list) is no longer capped to the first page of entities.** `fetchEntitiesFromHost` requested a single 500-entity page and never followed Dynatrace's `nextPageKey`, so tag values living on entities beyond page 1 were never offered as suggestions. The fetch now pages through the whole fleet via `nextPageKey` (follow-up requests send only the cursor, as the API requires), capped at 20 pages / 10k entities. This applies to every entity type, HOST and SERVICE alike, since the tag suggestions are derived from the fetched entities.
- **"Search hosts by name" now queries Dynatrace instead of only filtering the loaded page.** In HOST mode the name box filtered client-side over whatever page was already fetched; a host not on that page could never be found. The search now pushes the name into the entities endpoint (`entityName.contains(...)`) with a 2-character threshold, matching what the non-HOST entity search already did — so you can find any host by name regardless of fleet size.

## [0.2.61.94] - 2026-07-21

### Added
- **The Top 10 Lists tabs (Transactions, Requests, URLs) now have a name filter.** Each tab gets one filter box that narrows the pool *before* the top-10 slice, so searching for a name returns the top 10 matching rows across every dimension table in that tab rather than clipping whatever was already shown. The Requests filter matches request name or URL.
- **Long URLs no longer blow up row height anywhere they are shown.** URLs render on a single ellipsis-clipped line with a viewer icon beside them; the icon opens a popover with the full URL and a copy-to-clipboard button. Applied to the Top 10 Requests and URLs tabs, the Overview sampler table, the SLO Apdex requests breakdown, the metrics comparison table, and the error analysis table (which replaces its old truncate-plus-tooltip).

### Changed
- **The Top 10 Requests tab drops the "Show Request Name / URL" toggle.** The URL now shows directly under the request name in the same cell (matching the Overview sampler rows), so you see both at once instead of toggling between them.
- **The test run details breadcrumb matches the tab typography.** Same weight and size as the Results / Root Cause Analysis / Reporting tabs, so the header reads as one consistent bar.

## [0.2.61.93] - 2026-07-21

### Changed
- **The Dynatrace "Add Entity" tag filter is now type-ahead and filters the whole fleet server-side.** The Tag and Value fields were plain dropdowns that became unusable with many tags, and they only filtered the first 500 fetched hosts — a value living on hosts beyond that page never matched. They are now type-ahead autocompletes, and picking a tag pushes `tag("key:value")` into the Dynatrace `entitySelector` so filtering spans the entire fleet, not just one page. Tag filtering now works for SERVICE (and other non-HOST) entity types too, not only HOST. Clicking "Add Entity" no longer pre-fetches a throwaway list of 500 services — the first fetch happens when you pick an entity type.

## [0.2.61.92] - 2026-07-21

### Fixed
- **The Generate Report dialog no longer overflows its own width.** The report-layout column was a flex child without `min-width: 0`, so a wide section config (a long "Lists to include" value) forced the column past the dialog edge and clipped the panel. The column can now shrink to the dialog, and its full-width Selects truncate their own text.

## [0.2.61.91] - 2026-07-21

### Fixed
- **SUT import no longer fails with a phantom "SUT already exists" error.** Three exported tables (`ds_panels`, `ds_change_points`, `ds_control_group_statistics`) use env-local serial-integer primary keys. The import copied those ids verbatim, so the source env's small integer ids collided with whatever the target already had in that range — a guaranteed `23505` regardless of which SUT was being imported. These tables now insert with an explicit column list that omits `id`, letting the target's sequence assign a fresh one (verified none of the three is referenced by a foreign key). The `23505` catch-all also stopped blaming every duplicate on the SUT: it now only reports "SUT already exists — delete it first" when the collision is genuinely on `systems_under_test`, and surfaces the actual table/constraint/detail otherwise.

## [0.2.61.90] - 2026-07-20

### Added
- **Breadcrumb navigation replaces the back buttons on test run details and system configuration.** The test run details header now shows `Test Runs › <run id>` — the first crumb returns to the test runs list with the system/environment/workload filters preserved, and the run id doubles as the page heading. The system configuration page shows `Systems › Configuration`, and when opened from a test run (via the SLO, dashboards, deep links, reporting, Pyroscope, or distributed tracing cards — including links opened in a new tab) it shows `Test Runs › <run id> › Configuration` so you can jump straight back to the run you came from.

### Fixed
- **Request figures now update in realtime during a running test.** The performance analysis card refreshed transaction figures on every live update, but the request (sampler) rows of expanded transactions stayed frozen at their expand-time values. Expanded rows now refetch alongside the transactions on each update — without a spinner flash, with in-flight dedup so slow sampler queries cannot pile up across refresh ticks, and a failed background refresh keeps the last figures on screen with an inline error.
- **Test runs view filter dropdowns only offer combinations that exist.** The system, test environment, and workload dropdowns listed every distinct value in the database regardless of the other selections. Each dropdown is now constrained by the other two selected filters (server-side, respecting organization/team access), refetches when a selection changes, ignores out-of-order responses, and keeps your current selection visible even when it no longer matches. Repeated query parameters (`?system=a&system=b`) are coerced instead of erroring.

## [0.2.61.89] - 2026-07-17

### Fixed
- **Managed Dynatrace Top Web Requests, Distributed Tracing, and Multidimensional Analysis deep links now filter correctly.** The managed `/ui/services/<SERVICE>/…` routes reject the classic-hash `servicefilter` encoding those links carried (Dynatrace `\0` slash-escaping via `%5C0` plus trailing empty `%14` fields), so the request-attribute filters were dropped and the views opened unfiltered. Managed links on those routes now emit the newer encoding captured from a working managed cluster URL: bare `15%11<attribute>%14<value>` blocks joined by `%10`, values plainly URI-encoded (slashes stay `%2F`), request-name filter before test-run id. SaaS links and the classic `#hash` routes (Response Time Hotspots, Outliers, Method Hotspots, Exception Analysis, Service Flow, comparison) keep the previous encoding. Deep links also open with `noopener,noreferrer` now, so the target page cannot reach back into the Perfana tab.
- Regression tests pin the format selection per route and deployment type (managed ui routes vs managed classic-hash vs SaaS), the exact managed filter string, and the duration-block variants; the duration-block construction and the open-ended max-duration sentinel are deduplicated into shared helpers.

## [0.2.61.88] - 2026-07-17

### Fixed
- **Managed Multidimensional Analysis deep links are now service-scoped.** The managed MDA link targeted `${host}/ui/diagnostictools/mda`, which has no service context — the entity the user clicked was not reflected in the view (only the request-attribute `servicefilter` narrowed it). It now targets `${host}/ui/services/<SERVICE>/mda?…`, the same service-scoped route Top Web Requests uses; query params (metric, `dimension={Request:Name}`, `servicefilter`, time filter) are unchanged from v0.2.61.87. SaaS branch unchanged.

## [0.2.61.87] - 2026-07-17

### Fixed
- **Dynatrace managed-cluster deep links carry the request-attribute `servicefilter` again, and Multidimensional Analysis no longer breaks on an invalid dimension.** v0.2.61.85 rewrote the managed (`dynatraceType: 'managed'`) links to the `/ui/…` format but dropped the test-run-id/request-name `servicefilter` from **Top Web Requests** and **Distributed Tracing** (PurePaths), so those links opened unfiltered; both now include `servicefilter=<filter>` (same `buildServiceFilterParam` encoding the working Response Time Hotspots link uses). **Multidimensional Analysis** built its dimension as `{Request:Name}{RequestAttribute:<perfanaRequestNameAttribute>}` — but the config stores the request attribute's **UUID**, and Dynatrace's `{RequestAttribute:…}` dimension syntax only accepts the attribute *name*, making the whole MDA view fail to resolve; the dimension is now plain `{Request:Name}` and the request-attribute filtering rides in `servicefilter`, as it does in the classic links. SaaS branches unchanged. Added a formatter test suite pinning all three managed URLs.

## [0.2.61.86] - 2026-07-16

### Fixed
- **Worker Grafana metrics collection now uses axios (like the Dynatrace client in v0.2.61.84), so internal hosts behind a corporate proxy are reached.** The shared `GrafanaClient` used undici, which cannot bypass internal hosts: a DB-configured proxy tunneled every request, and the env-proxy fallback couldn't honor `NO_PROXY`. Same failure fingerprint as the Dynatrace bug — the external host worked (proxy forwards it) but internal hosts got the proxy's HTML block page. `GrafanaClient` now uses `axios` for both calls (batched panel-query POST, datasource-lookup GET) and takes an explicit axios `proxy` only when `use_proxy` is set + a `proxy_servers` row exists; otherwise it passes nothing so axios reads `HTTP(S)_PROXY`/`NO_PROXY` from the env and honors `NO_PROXY` (internal hosts bypass). The undici keep-alive `Pool` is replaced with per-request axios timeouts; non-2xx responses still surface as a status (`validateStatus: () => true`) so batch processing is unchanged. The worker's undici Grafana proxy path (`resolveProxyDispatcher`) is removed in favor of `resolveGrafanaAxiosProxy`, which mirrors the Dynatrace policy exactly. Added `axios` as a direct `@perfana/shared` dependency.

## [0.2.61.85] - 2026-07-16

### Fixed
- **Dynatrace managed-cluster deep links now use the cluster's `/ui/…` URL format instead of the classic `#hash` format that this version can't route.** On a managed instance (`dynatraceType: 'managed'`, e.g. UWV's `ketenmonitoring-managed.ba.uwv.nl/e/<env>`), three Services-tab links produced dead URLs: **Multidimensional Analysis** now targets `${host}/ui/diagnostictools/mda?…&metric=<M>&dimension={Request:Name}{RequestAttribute:<perfanaRequestNameAttribute>}&mergeServices=false&aggregation=AVERAGE&percentile=80&chart=LINE&servicefilter=<filter>` (service scoped via the request-attribute `servicefilter`, not the path); **Top Web Requests** now targets `${host}/ui/services/<SERVICE>/mda?mdaId=topweb&<timeFilter>&gf=all&metric=REQUEST_COUNT&dimension={Request:Name}&mergeServices=false&aggregation=COUNT&percentile=80&chart=COLUMN`; **PurePaths** now targets `${host}/ui/services/<SERVICE>/purepaths?<timeFilter>&gf=all`. SaaS branches are unchanged.
- **"PurePaths" is renamed to "Distributed Tracing"** in the Dynatrace card's Performance Insights section (label only; the `pure-paths` key and behavior are unchanged).

### Changed
- **The Dynatrace card opens on the Services tab when reached via a context-menu drill-down.** "View in Dynatrace" from performance analysis, anomaly detection, apdex SLO, and the top-10 transaction/request lists all carry service-scoped `initialFilters`; the card now defaults its primary tab to Services (index 1) in that case instead of Hosts. Direct expansion still defaults to Hosts when hosts exist, else Services (unchanged).

## [0.2.61.84] - 2026-07-16

### Fixed
- **Worker Dynatrace metrics collection now uses axios (like the API), so internal hosts behind a corporate proxy are reached.** The undici path proxied every request when a proxy was in play and couldn't bypass internal hosts: env `NO_PROXY` was only honored on the no-DB-proxy branch, and a DB-configured proxy (`proxy_servers` row) went through `undici.ProxyAgent`, which has no bypass concept at all. Result on a two-instance UWV/DCX setup: the external DCX host worked (proxy forwards it) but the internal `.ba.uwv.nl` host got the corporate proxy's HTML 403 block page — while the API (axios) reached both. `DynatraceAPIClient` now uses `axios` for all three calls (Metrics v2 GET, DQL start POST, DQL poll GET) and mirrors the API's `DynatraceService` proxy handling exactly via `resolveDynatraceAxiosProxy`: pass an explicit `proxy` only when `use_proxy` is set + a `proxy_servers` row exists, otherwise pass nothing so axios reads `HTTP(S)_PROXY`/`NO_PROXY` from the env and honors `NO_PROXY` (lenient matching, internal hosts bypass). The undici keep-alive `Agent` is replaced with per-request axios timeouts (Metrics 30s, DQL start 70s, poll 5s). The worker's undici Dynatrace proxy path (`resolveDynatraceProxyDispatcher` + its agent cache) is removed; the Grafana path (`resolveProxyDispatcher`) still uses shared undici and is unchanged. `[dt-diag]` root-cause logging from v0.2.61.82 is carried over in axios form. Added `axios` as a direct worker dependency.

## [0.2.61.83] - 2026-07-16

### Fixed
- **Dynatrace card Services-tab deep links now open the instance the service was mapped from, not always the first one.** `useDynatraceHandlers` used `configs[0]` for all three actions — Performance Insights deep links, Multidimensional Analysis, and Performance Comparison — so for a SUT spanning two Dynatrace instances, every service's link pointed at instance #1's host regardless of where that service actually lives. A service mapped from the second instance opened a URL on the wrong tenant (dead/incorrect link). Each handler now selects `configs.find(c => c.id === <mapping/entity>.dynatraceConfigId) ?? configs[0]`, threading the mapping's `dynatraceConfigId` (already present on `DynatraceEntityMapping`) through the entity passed to the deep-link and analysis handlers. Single-instance setups are unchanged (fallback to `configs[0]`). Same class as the v0.2.61.77 host-tab fix, now covering the services tab.
## [0.2.61.82] - 2026-07-16

### Added
- **`[dt-diag]` root-cause logging for worker Dynatrace metrics collection.** When a SUT spans two Dynatrace instances and metrics collection works for one but not the other (while the API's entities calls work for both), the worker now logs, per query: the routing decision (`metrics-v2` vs `dql`), the target host, and whether each credential (Api-Token / platform token) is present. A managed instance routed to DQL — which it can't authenticate, having no platform token — is flagged with a loud warning (`⚠️ MANAGED instance … routed to DQL`). On a Metrics API v2 failure the status code is mapped to a plain-English cause (403 → token lacks `metrics.read` scope, 401 → bad/undecrypted token, 404 → wrong host/path), and the body is read as text first so a non-JSON proxy/gateway block page is classified (`looksHtml=true`) instead of throwing an opaque JSON parse error. DQL auth failures (401/403) distinguish "token present but rejected" from "token MISSING". Grep `[dt-diag]` in the worker log to pinpoint which of the three failure modes is in play. Also hardened: `response.headers` access is now null-safe.

## [0.2.61.81] - 2026-07-16

### Fixed
- **Worker now honors glob-style `NO_PROXY` entries (`*ba.uwv.nl`), so Dynatrace/Grafana hosts behind a corporate proxy are reached directly.** undici's `EnvHttpProxyAgent` only strips a leading `*.` or `.` from `NO_PROXY` entries (regex `/^\*?\./`); an entry like `*ba.uwv.nl` (star with no dot) was kept as a literal hostname and never matched `ketenmonitoring-managed.ba.uwv.nl`, so the request went through the proxy and the proxy returned an HTML block page — surfacing as `Unexpected token '<', "<!DOCTYPE"... is not valid JSON` and `0/16 queries succeeded`. axios (used by the API) is lenient about this form, which is why the same `NO_PROXY` worked for `perfana-api` but not the worker. Added `normalizeNoProxy()` in `@perfana/shared/services/proxy` that rewrites a leading `*` not followed by `.` into `.` (`*foo` → `.foo`), and applied it when constructing `EnvHttpProxyAgent` in both the worker Dynatrace path (`proxy-resolver.ts`) and the shared Grafana path (`envProxyDispatcher`). Valid forms (`.foo`, `*.foo`, `foo`) are untouched. Operators should still prefer `.ba.uwv.nl`, but the malformed `*ba.uwv.nl` now works too.

## [0.2.61.80] - 2026-07-16

### Fixed
- **Worker Grafana collection now queries each dashboard's own Grafana instance instead of always the first one.** `grafana-config-cache` was a process-wide singleton that cached `grafana_instances` row #1 (`ORDER BY created_at ASC LIMIT 1`) and every worker Grafana call used it, ignoring each dashboard's `grafana_instance_id`. On a setup with a second Grafana instance, panel builds and metric queries hit the wrong host — 404s or empty/incorrect metrics. Same class of bug as the v0.2.61.77 Dynatrace `configs[0]` fix, but broader because it was a cached global rather than a local index. Added `getGrafanaConfigById()` (per-instance resolution + cache) and a `grafana-client-factory` that groups panels by their application dashboard's `grafana_instance_id` and builds a client per instance. `MetricsPipeline`, the incremental `GrafanaCollector`, and the panels-processing datasource lookup (datasource ids are instance-scoped) all resolve per instance now. Legacy rows with a null `grafana_instance_id` fall back to the existing singleton — no behavior change for single-instance deployments.

## [0.2.61.77] - 2026-07-16

### Fixed
- **Dynatrace host-tab graphs now populate when a SUT spans two Dynatrace instances.** `HostsTabContent` passed `configs[0]` (the first configured instance) to every host detail panel, so hosts belonging to a second instance requested `/dynatrace/hosts/{id}/properties?dynatraceConfigId={firstInstance}` and got a 404 (`Host entity … not found in Dynatrace`). The panel now selects the config matching each host's own `dynatraceConfigId` (which the mappings API already returns), falling back to `configs[0]`. Added `dynatraceConfigId` to the frontend `DynatraceEntityMapping` types.
- **Tag key/value dropdowns populate when adding host entities in the Dynatrace config.** The `/api/v2/entities` call to Dynatrace never requested the `tags` field, and the v2 entities API omits tags by default — so `entity.tags` was always empty and both tag dropdowns stayed blank in both instances. `fetchEntitiesFromHost` now passes `fields: '+tags'`.

## [0.2.61.76] - 2026-07-16

### Fixed
- **Escape user-authored values in the anomaly trend-graph hover template.** Follow-up to v0.2.61.75: the per-point Plotly `hovertemplate` interpolated `test_run_id`, `version`, `annotations`, and `conclusion_label` raw, and Plotly renders the template as pseudo-HTML — so a value containing `<`, `>`, or `&` could be read as markup. Both trend-plot builders (`utils.ts` and `components/utils/trends-plot-utils.ts`) now HTML-escape those values before interpolation, keeping the structural `<br>`/`<b>` literals intact. This hardening commit missed the v0.2.61.75 squash-merge; re-landed here.

## [0.2.61.75] - 2026-07-15

### Fixed
- **Integration add/edit dialogs no longer get clobbered by browser autofill, and Grafana edits no longer save `[MASKED]` over the real token.** Three related bugs on the Grafana and Dynatrace integration cards: (1) the credential `TextField`s had no `autoComplete` attributes, so Chrome's password manager autofilled saved values on open — pre-filling pristine "Add" fields and overwriting the loaded config in "Edit"; every text field now sets `autoComplete="off"` and every secret field `autoComplete="new-password"`. (2) The Grafana edit form pre-filled `apiKey` with the API's `[MASKED]` read and sent the whole form back on save, so the literal string `[MASKED]` got encrypted and stored — corrupting the token (and the blank `password` field wiped the stored password). The edit form now leaves secrets blank, and `handleUpdate` only sends `apiKey`/`password` when the user actually typed one. (3) `GrafanaInstancesService.update` and `DynatraceService.update` now ignore the `[MASKED]` sentinel defensively, so a masked read can never overwrite a real secret regardless of what the client sends.
- **Standardized secret handling across the integration dialogs.** Secret fields (Grafana API key/password, Dynatrace API token/platform token) are consistently blank on edit with a "Leave blank to keep existing" placeholder + helper, are only persisted when a new value is typed, and render as `type="password"`. Editing a Dynatrace config can now rotate its API token from the UI: `apiToken` was wired through `UpdateDynatraceConfigDto` → `DynatraceService.update` → `DynatraceRepository.update` (the encrypted-column transformer handles at-rest encryption, same path as create); previously the edit dialog's token field was inert.
- **Anomaly-detection trend graph hover tooltips now render correctly.** The trend plot's `hovertemplate` pulled the Version/Annotation lines out of `customdata` via `%{customdata.versionLine}`, and those substituted values contained `<br>` — which Plotly renders as a line break only when literal in the template, not inside a `%{customdata.*}` substitution. Both trend-plot builders (`utils.ts` for `TrendChart` and `components/utils/trends-plot-utils.ts` for the anomaly-table expanded row) now build a per-point `hovertemplate` array with all `<br>` literal and values interpolated in JS, matching the working test-run-details graph implementation. `customdata` is kept intact so the expanded row's `plotly_click`/`plotly_hover` handlers still read `customdata.testRunId`.

## [0.2.61.74] - 2026-07-15

### Fixed
- **Compare card no longer shows an empty graph for URL RT rows.** The virtual URL panels (`URL RT` 210, plus URL Error Rate/Throughput/Latency/Connect Time) are aggregate-only — their stats come from the `test_run_sampler_stats` rollup, which has no time dimension. But the graph toggle called `/metrics/ds-metrics-comparison`, which reads the `ds_metrics` table (Grafana/Dynatrace time-series only), so URL rows always expanded to a blank "no series" chart. `MetricsComparisonTable` now hides the graph toggle for URL panels (`isUrlPanel(row.panelId)`), same as it already does for aggregated rows. The compare table stats are unaffected.

### Changed
- **Added Series chips are grouped by dashboard with a header per group.** `AddedSeriesDisplay` was a flat chip list; it now buckets chips by `dashboardLabel` (first-seen order) under a small caption header, so a comparison spanning several dashboards is readable at a glance. The existing collapse-past-8 behavior is unchanged.
- **Select Series multi-select collapses when many series are picked.** Added `limitTags={8}` to the series `Autocomplete` in `CompareSelectionPanel`, so selecting a large set shows the first 8 chips plus a `+N` pill instead of growing the field to full height — matching the Added Series section's collapse threshold.

## [0.2.61.73] - 2026-07-15

### Added
- **Grafana repeating panels now expand into one panel per variable value.** A panel marked `repeat: "<var>"` (e.g. `repeat: "host"`) previously produced a single `ds_panels` row: the repeat variable resolved to only its first value, the query hit just that one host, and the title kept the literal `${host}`. `createPanelDocuments` (`apps/worker/src/pipelines/panels/helpers.ts`) now expands such a panel into one doc per value of the dashboard variable (capped at 20, overflow logged), substituting the value into both the query and the panel title. The real Grafana `panel_id` is preserved on every copy so "view in Grafana" deep links stay valid. To keep each value's metrics distinct on the `ds_metrics (panel_id, metric_name)` key when the repeat variable appears only in the title (not the query/legend), the panel JSONB carries a `__perfanaMetricPrefix` hint that the shared Grafana formatter (`packages/shared/src/services/grafana/formatter.ts`) prepends to `metric_name`; when the variable is already in the query, Grafana's series legend disambiguates and no prefix is added. Non-repeating panels are unaffected.

## [0.2.61.72] - 2026-07-15

### Fixed
- **Worker Dynatrace collection no longer 401s ("Token Authentication failed").** `dynatrace_configs.api_token` and `platform_api_token` are encrypted at rest (AES-256-GCM); the API loads configs through TypeORM entities whose `encryptedColumnTransformer` decrypts them transparently, but the worker's `DynatraceRepository` reads them via raw SQL (`SELECT api_token as "apiToken" …`), which bypasses the transformer and returned ciphertext. The worker then sent `Api-Token <ciphertext>` and Dynatrace rejected it with 401. All three raw-SQL config reads now run tokens through `safeDecrypt` (which passes legacy plaintext through unchanged). Requires the worker to have the same `ENCRYPTION_KEY` env var as the API. The Grafana worker path was already safe — it loads instances via the TypeORM repository, not raw SQL.
- **Dynatrace card host graphs render correctly on first open.** The 2×2 CPU/Memory/Disk/Network Plotly charts mount after the async metrics fetch and the lazy `react-plotly` chunk load, so Plotly's first draw could measure the grid before it had its final width — leaving the plots overlapping until an unrelated resize (switching host tabs) fixed them. `HostPerformanceGraphs` now dispatches a window `resize` on mount (rAF + 200ms fallback), triggering each plot's `useResizeHandler` to relayout at the correct width. Also fixed 4 pre-existing Plotly `Config` type errors in the same file (the file is excluded from the web build's type-check gate) by replacing the broken `as unknown` cast with a `Partial<Config>` return type.

## [0.2.61.71] - 2026-07-15

### Fixed
- **Worker env-proxy fallback actually fires now (Dynatrace + Grafana).** v0.2.61.69 (#458) added an `EnvHttpProxyAgent` fallback so the worker honors `HTTP_PROXY`/`HTTPS_PROXY`, but every call site still gated the whole proxy resolution behind the per-config `useProxy` flag — so in proxy-only deployments (no `ProxyServer` DB row, `useProxy` off) the fallback was never reached and the worker connected directly, timing out against Dynatrace/Grafana IPs (`Connect Timeout Error`). Removed the `useProxy` gate at all four call sites (`DynatracePipeline.ts`, `MetricsPipeline.ts`, `dynatrace-collector.ts`, `grafana-collector.ts`); each now always calls the resolver, which returns `undefined` when there is neither a DB proxy row nor proxy env vars — so no-proxy deployments are byte-identical to before. Deployments must set `HTTP_PROXY`/`HTTPS_PROXY` (and `NO_PROXY`) on the worker container for the fallback to engage.

## [0.2.61.70] - 2026-07-15

### Added
- **Compare card: Request RT rows show the normalized URL.** When comparing performance-metrics "Request RT", each request row now displays its normalized URL (e.g. `/api/checkout/{id}`) as a grey second line under the request name, matching the Performance Analysis card's URL source. New read-only endpoint `GET /test-runs/:testRunId/sampler-url-map` returns a `{ "transaction.sampler": "normalized/url" }` map for the run, joining `test_run_sampler_stats.url_hash → url_patterns.normalized_url` (highest-count url_hash wins per request; requests with no pattern are omitted so the row falls back to the bare name). The map key is `transaction_name.sampler_name` to match `ds_metric_statistics.metric_name` for panel 201, so the frontend joins by metric name. The map is fetched once, only when a Request RT panel is present, and org-scoped identically to the sibling URL endpoints. Also fixed two stale Compare-card tests (`useCompareData`, `useCompareHandlers`) that still asserted the P90 request panel survived after the v0.2.61.63 RT-panel collapse.

## [0.2.61.69] - 2026-07-15

### Fixed
- **Dynatrace card defaults to the Hosts tab again (when the run has hosts).** v0.2.61.61 (#454) made Services the first/default primary tab to avoid opening a host-less run on the disabled, empty Hosts tab. That regressed #425's intent (Hosts first). Restored Hosts as the first tab and, instead of a fixed default, the primary tab now defaults to Hosts when host entities exist and falls back to Services otherwise — so host runs open on Hosts and services-only runs no longer land on a disabled tab. Frontend-only (`DynatraceExpandedContent.tsx`, `useDynatraceData.ts`).
- **Worker honors `HTTP_PROXY`/`HTTPS_PROXY`/`NO_PROXY` for Dynatrace and Grafana collection.** In proxy-only deployments the API reached Dynatrace/Grafana through the docker-compose env proxy but the worker could not, despite identical env config. The API uses axios, whose Node adapter reads these env vars automatically; the worker uses undici, which does not — it only proxied when an explicit `ProxyServer` DB row existed. Both worker resolvers (`resolveDynatraceProxyDispatcher`, `resolveProxyDispatcher`) now fall back to an `EnvHttpProxyAgent` built from the matching undici copy (worker's undici 7 for Dynatrace, shared's undici 6 for Grafana — no version skew) when no DB proxy row is found. Returns `undefined` when no proxy env vars are set, so the direct-connection path is unchanged.

## [0.2.61.68] - 2026-07-15

### Fixed
- **grafana-sync starts again: fix `Cannot find module '.../packages/shared/src/entities/grafana-instance.entity'`.** `grafana-api.service.ts` imported two entities via deep subpaths (`@perfana/shared/entities/grafana-instance.entity` and `.../proxy-server.entity`) that aren't declared in `@perfana/shared`'s `exports` map (only the `./entities` barrel is). Unsupported subpaths fall through to the tsconfig `paths` alias and get baked into the build as relative `packages/shared/src/...` requires — paths that don't exist in the runtime container (only `dist/` ships), so the service crashed on boot. Both now import from the `@perfana/shared/entities` barrel like the other 30 shared imports. Introduced in v0.2.61.61 (#454).

## [0.2.61.62] - 2026-07-15

### Added
- **Compare card: compare per aggregated normalized URL.** The Compare card can now compare two test runs grouped by normalized URL (e.g. `/api/user/{id}`), alongside the existing transaction and request (sampler) dimensions. For performance-test dashboards, the panel dropdown gains URL panels (URL RT Avg/P90/P95/P99, Error Rate, Throughput, Latency, Connect Time); selecting one lists normalized URLs as series. Values are re-aggregated at query time from the existing `test_run_sampler_stats` rollup grouped by `url_hash` — percentiles merged accurately via t-digest `rollup()`, means count-weighted — so it works on every existing run with no new table, migration, or backfill. Adds two read-only endpoints (`GET /test-runs/:id/url-distinct-names`, `GET /test-runs/:id/url-metric-statistics`), org-scoped identically to the sibling aggregated endpoints. Apdex is intentionally omitted (a per-URL Apdex has no single transaction threshold). URL panels appear only for performance-metrics dashboards, never Grafana/Dynatrace.

## [0.2.61.61] - 2026-07-15

### Fixed
- **Grafana dashboard list refreshes in place after add / edit / delete.** In System-under-test settings → Grafana dashboards, adding, editing, or deleting a dashboard left the table blank until a full page reload. The list refetch passed the system *display name* into the `?systemId=` query param, which matches on the system UUID, so it returned an empty list; a reload worked only because the initial load uses the route id. `handleSubmitDashboard`, `handleSubmitEditDashboard`, `handleConfirmDelete`, and `handleBatchDeleteDashboards` now refetch with the actual systemId. Frontend-only.
- **Dynatrace card opens on the Services tab.** The expanded card's primary tabs rendered Hosts at index 0 (the default) and Services at index 1, contradicting the component's own "Services | Hosts" order. Since the Hosts tab is disabled when a test run has no host entities, a services-only run opened to a disabled, empty tab with all Services content hidden. Services is now the first/default primary tab. Frontend-only.

### Internal
- **Test-suite cleanup that turbo's fail-fast had been masking.** A single stale entity snapshot aborted `turbo test` early, hiding real failures downstream. Fixing it surfaced (and this change repairs) broken suites across grafana-sync (`@InjectRepository(ProxyServer)` circular-import via a barrel), worker (DynatracePipeline mocks missing the new `proxyDispatcher` arg; ADAPT golden-file tests now gate on the exact snapshot instead of any data), plus lint (two `any` casts) and dead-code (seven over-exported symbols) cleanup. No product behavior change from the test/lint work.

## [0.2.61.60] - 2026-07-14

### Changed
- **Graphs card "All aggregated" is now a metric-dropdown option, matching Trends/Compare.** Replaced the standalone toggle (which overlaid three fixed, non-savable avg-only run-wide series) with a per-panel **"All aggregated"** entry in the metric dropdown, offered for aggregatable performance-test panels. Selecting it adds a normal, editable, savable series that uses the panel's actual statistic (avg/p90/p95/p99) via the shared `aggregated-perf-series` helper. Removed the Graphs card's private duplicate aggregation util and the overlay hook. Frontend-only.

## [0.2.61.59] - 2026-07-14

### Added
- **"N/A" state for thresholds that are configured but can't be evaluated.** When a threshold's ADAPT check reports `valid: false` — most commonly a zero-variance baseline where the control IQR is 0, which collapses the valid range to a single point (#417) — the Result column now shows a muted "N/A" chip with a hover tooltip explaining why ("Baseline has no variance (IQR = 0)…" or "Not enough baseline or test data…"). Previously such a row was mislabelled: first as "In range", then (after 0.2.61.58's geometric fix) as a spurious "Regression". N/A is distinct from "Not set" (threshold never configured). Frontend-only.

## [0.2.61.58] - 2026-07-14

### Fixed
- **Threshold Result now matches the displayed valid range.** The three-state classifier trusted ADAPT's per-check `isDifference` flag first, so a row could show "In range" even when its test value sat outside the range printed next to it (e.g. IQR range `4.32% – 4.32%`, test `6.06%`). Classification is now geometric — test value vs the shown lower/upper bounds decides in-range/improvement/regression — so the chip always agrees with the numbers in the row. `isDifference` is used only as a fallback when a row has no numeric bounds to show.

## [0.2.61.57] - 2026-07-14

### Changed
- **Anomaly-detection threshold Result column reworked to a three-state model.** Replaced the pass/fail/improve icon set with a judgment-first design: each row is now *In range* (neutral gray chip, `–`), *Improvement* (green chip), or *Regression* (red chip). The arrow encodes which side of the valid range the test value fell on (`▲` above / `▼` below) and the color encodes the verdict — decided by side × metric direction (`higherIsBetter`). For a lower-is-better metric, below-range = improvement and above-range = regression; for higher-is-better, reversed. Unconfigured thresholds show a muted "Not set". Builds on 0.2.61.56; frontend-only.

## [0.2.61.56] - 2026-07-14

### Fixed
- **Anomaly-detection threshold icons no longer flag an improvement as danger.** In the Statistical Analysis drawer, the per-threshold Result icon was computed purely from "is the value outside the valid range", ignoring metric direction. For a lower-is-better metric (e.g. `Request RT Avg`) whose value dropped *below* the range — a genuine improvement, and already labelled as such by the Conclusion — the Percent and IQR rows still showed the red danger icon. A favorable breach now renders a green trend arrow (`↓` for a decrease, `↑` for an increase) instead of red; regressions stay red, in-range stays a green check, and unconfigured thresholds stay amber. Direction is read from `metricClassification.higherIsBetter` and evaluated per row (bounds are nested, so a value can breach one threshold type but not another). Frontend-only — no ADAPT/backend change.

## [0.2.61.55] - 2026-07-14

### Fixed
- **InfluxDB v2 (Flux) metrics now ingest correctly.** The worker's Grafana response formatter identified the timestamp column by the literal name `time`, but Flux responses name it `_time` (schema `type: "time"`). As a result `_time` was treated as a metric, every real value inherited the current time, and dedup collapsed the whole series to a single stale point outside the test window — so panels looked empty. The formatter now identifies the timestamp column by its schema type, which is datasource-agnostic (Prometheus/InfluxQL `Time` already worked).
- **Grafana dashboard template variables backed by Flux queries now populate.** When adding a dashboard with a Flux (InfluxDB v2) variable, the API sent the Flux query to the legacy InfluxQL `/query?db=&q=` endpoint, which cannot run Flux, so the dropdown stayed empty. Flux datasources (detected via `jsonData.version === "Flux"`, with a query-shape fallback) now resolve variable values through `POST /api/ds/query` and parse the returned dataframes. The InfluxQL path is unchanged.

## [0.2.61.53] - 2026-07-13

### Added
- **The test-comparison report section (Baseline Run mode) gains a P90 metric.** P90 is now selectable alongside AVG/P95/P99 for all three sources (performance-metrics, Grafana, Dynatrace) and the "All aggregated" row. It's opt-in — the default metric set stays AVG/P95/P99, so existing reports are unchanged.
- **Configurable minimum absolute change threshold.** A new "Min. absolute change" field (in the metric's own units, e.g. ms) suppresses noise on tiny baselines: any change where `|current − baseline|` is below the threshold is treated as no difference, regardless of the percentage (a 1ms → 2ms move is +100% but only 1ms). Leave it empty to disable. When set, the legend notes it.

### Changed
- **The comparison section now names both runs explicitly** — a caption reads "Comparing current run `<id>` against baseline run `<id>`" so the report is unambiguous read out of context.
- **The baseline figure in each comparison cell is more present** — the grayed-out "vs `<baseline>`" text darkened from `#9aa2ab` to `#6b7280`, bumped to 12px, weight 600.

## [0.2.61.52] - 2026-07-13

### Added
- **The Trends and Compare cards (test-run detail page) now offer an "All aggregated" entry in the Metric Series dropdown for performance-test panels.** Selecting it adds a series equal to the panel's metric and statistic (e.g. Request RT P90) computed across all transactions/requests in the run — one line across runs on Trends, one comparison row on Compare. It uses a new `aggregated-metric-statistic` endpoint (batched over related runs) and only appears for the performance-metrics source (hidden for Grafana/Dynatrace). Available for response-time (avg/p90/p95/p99) and error-rate panels; aggregated series save into presets like any other series.

## [0.2.61.51] - 2026-07-13

### Changed
- **Audit log timestamps now display in the viewer's local timezone instead of UTC.** The audit log table rendered each timestamp with `toISOString()` (always UTC), which was confusing for anyone reading it in their own timezone. It now uses `toLocaleString` so times match the reader's local clock.

## [0.2.61.50] - 2026-07-13

### Added
- **The interactive Graphs card (test-run detail page) now has an "Include 'All aggregated' series" toggle for performance-test metrics.** When a performance-test panel source is selected, a switch appears that overlays the run-wide aggregate (all transactions collapsed) for transaction response time, request response time, and error percentage — the same three series the report's Graphs section already offers. The overlay is chart-only: it renders on the graph but is not added to the editable "Added Series" list and is never saved into a preset. It uses the existing `aggregated-metric-timeseries` endpoint (no backend change) and is hidden for Grafana/Dynatrace sources. The Compare and Trends cards are not covered by this change (they need net-new aggregated queries).

## [0.2.61.49] - 2026-07-13

### Fixed
- **Deleting a system under test no longer fails on large SUTs with "tuple decompression limit exceeded."** The cascade-delete cleared the five compressed TimescaleDB hypertables (`ds_metrics`, `requests_raw`, `requests_error`, `transactions`, `virtual_users`) with a single `DELETE … WHERE test_run_id IN (SELECT …)`. A subquery `IN` can't batch-drop compressed segments, so TimescaleDB decompressed inline and blew past `max_tuples_decompressed_per_dml_transaction`, rolling the whole delete back. Each hypertable is now cleared per-run with a constant-equality `DELETE … WHERE test_run_id = $1`, which drops whole segments with no decompression — the same pattern the single test-run delete already uses.
- **Deleting a test run is now recorded in the audit log.** Bulk deletes run through a background BullMQ worker with no HTTP request context, so the audit call was silently skipped (only the rarely-used single-delete endpoint was logged). The delete handler now forwards the queuing user's id from the job so the DELETE is attributed and recorded whether it runs in-request or in the worker.

### Changed
- **Generated reports now have recognizable names in the test-run Reports card.** New reports were all named `Report - <timestamp>`, which only differed by a time already shown in the Created column. The default name is now derived from the source template (e.g. `Apdex Overview - <timestamp>`), falling back to `Ad-hoc report` when starting from scratch. The template portion is capped so the name stays within the 255-char limit.

## [0.2.61.48] - 2026-07-13

### Added
- **Reports can now include an "All aggregated" series for performance-test metrics.** Three report sections gain an *Include 'All aggregated' series* toggle that adds the run-wide aggregate across **all** transactions (the same math as the aggregated-metric-timeseries endpoint — no per-transaction grouping):
  - **Graphs** — appends aggregated line charts for transaction response time, request response time, and error percentage (avg), on top of any configured/auto-discovered panels.
  - **Transaction Response Times** — prepends an "All aggregated" line to the chart and a row (avg/p95/p99, pass/fail) to the table.
  - **Comparisons** (baseline-run mode, performance-metrics source) — prepends an "All aggregated" row comparing the current run's run-wide aggregate against the baseline run's.
  - The toggle is off by default (existing reports render unchanged); the config is stored as JSON, so no migration. Aggregated percentiles use exact `PERCENTILE_CONT` rather than the endpoint's approximate percentile, so p95/p99 may differ slightly.

## [0.2.61.44] - 2026-07-11

### Fixed
- **Deleting a system under test no longer fails with a foreign-key error.** The cascade-delete handler was never updated after the MetricsSource refactor, so the final `DELETE FROM systems_under_test` tripped `metrics_sources`' FK (`FK_41fde009f014dff1c3f4f5396da`) and rolled the whole delete back. The handler now also removes the SUT's `metrics_sources`, `dynatrace_queries`, and `scaling_sessions` rows, ordered so `metrics_sources` is deleted last (after everything that references it). Verified against every blocking FK to `systems_under_test` (7) and `metrics_sources` (16).

## [0.2.61.42] - 2026-07-10

### Changed
- **All report sections now follow one visual style, so a generated report reads as a single document.** A shared style system (`report-style.ts`) is applied across the SLO, Apdex, Regressions, Comparisons, Trends, Response Times, AWR, Graphs and placeholder sections:
  - **One status scale.** The nine overlapping labels (`NO DIFFERENCE`, `PARTIAL REGRESSION`, `PARTIAL INCREASE`, `INCREASE`, `DECREASE`, `INCOMPARABLE`, …) collapse to five: `OK`, `WARNING`, `REGRESSION`, `IMPROVEMENT`, `N/A`. Judgment lives in the label; raw direction lives in the arrow.
  - **Delta arrows track the value.** `▲` for increases, `▼` for decreases, `–` only for a genuinely unchanged value — colored by what the movement means, not its direction. The generic `➖` next to every diff is gone.
  - **One number formatter.** Thousands grouping (`4,937,045`), at most two decimals, true-zero diffs render as `—`, percentages always one decimal, tabular numerals in all numeric cells.
  - **Uniform headers.** Every section title gets the same 4px blue accent with right-aligned summary chips (`10 regressions`, `4 improvements`); the mixed per-section emoji (`✓ ⭐ ❓ ↔`) and gradient icon boxes are removed. Comparison groups use one header component: source label + host chip + metric-count chip, with host-id prefixes stripped from metric names.
  - **Uniform severity pills** (uppercase with letter-spacing) and a **uniform author-comment block** (blue accent + speech-bubble icon) that is omitted entirely when empty.
- **Every report section's configuration now has the same comment box and preview.** All ten section types in the Generate Report dialog and template builder get the Section Comments field and a Preview Section button (previously only Apdex and Response Times had them). Sections without a bespoke preview render a real server-side preview of the section HTML.

## [0.2.61.41] - 2026-07-10

### Fixed
- **Generated reports show the system under test's name instead of its UUID.** The cover page and Test Run Summary previously printed the internal id (e.g. `70e6172c-9248-…`); they now show the system's name everywhere it appears.
- **SLO summary requirements and actuals are formatted like the rest of the app instead of showing raw Grafana unit codes.** `< 0.90 percentunit` now renders as `< 90%` (0.0–1.0 values are converted to percentages, matching the SLO config UI), `< 70.00 short` as `< 70`, and unit suffixes like `ms` keep their spacing. The `le`/`ge` operator spellings render as `≤`/`≥` like the web UI, and non-numeric measured values show `—` instead of `-`.
## [0.2.61.40] - 2026-07-10

### Added
- **Collapsed report sections now show what's inside them.** In the Generate Report dialog and template builder, each collapsed section card's subtitle summarizes its own configuration instead of repeating the generic type description — headers show their level and text (`H2 — Results`), text blocks show their content, response-time sections show the selected scenario, baseline-run comparisons show the dashboard, panel count, and comment, and other sections fall back to their section comment. Multiple instances of the same section type are distinguishable without expanding each one. Long summaries are ellipsized; values from hand-edited or API-written templates are treated as untrusted (invalid header levels fall back to H1, emoji aren't split mid-character).

### Fixed
- The section card header no longer crashes the report dialog when a stored template carries a section type this build doesn't recognize — it shows the raw type name instead.

## [0.2.61.39] - 2026-07-09

### Changed
- **Baseline comparison: dashboard mapping replaces host mapping, for both grafana and dynatrace.** The dynatrace-only free-text host-map editor (shipped in 0.2.61.37) is replaced by a dropdown-based dashboard mapping: pair a current-run dashboard with a differently named dashboard from the baseline run's environment (the baseline dropdown's options are fetched for the selected baseline run's environment/workload). The pairing substitutes the mapped `dashboard_label` in the series identity, and the SQL dashboard scope includes the mapped label so baseline rows survive the filter. Panel selection now filters the current run only (in code, not SQL) since a mapped baseline dashboard may renumber panels — pairing is by panel title. Saved configs with the old `hostMap` field ignore it. Note: dynatrace series that embed `dt.entity.*` ids in their names still only pair when those ids match across runs.
- **Baseline comparison config: grafana/dynatrace sources now prompt for a dashboard first, then one or more of its panels.** The comparison is scoped to the selection; configs saved without a selection keep comparing everything.

### Fixed
- **"Build and Push Docker Images" no longer fails when dispatched on a feature branch with "Push images" checked.** The `Log in to Docker Hub` step was gated on `github.event_name == 'push'`, while the build step's `push:` condition also allowed `workflow_dispatch` with `push_images=true` — so branch dispatches built for ~5 minutes and then pushed unauthenticated, dying with `401 Unauthorized: access token has insufficient scopes` in all six build jobs. The login condition now matches the push condition. Also gated the raw `VERSION` image tag to push events only: without that, the first successful branch push would silently overwrite the released version tag on Docker Hub whenever the branch's VERSION file matches main's (branch/sha tags are still pushed).

## [0.2.61.38] - 2026-07-09

### Fixed
- **`baseline_run` comparison sections no longer render empty in generated reports.** Report HTML generation runs in a background job with no user context (`generateHtml(reportId)` → `userId=''`), and the performance-metrics branch went through the controller-facing `TestRunsService.getTransactionStats`, which treats an empty user as a non-admin with zero organizations and returns `[]` — so the default source produced the empty-state in every real report while mocked unit tests stayed green. The fetcher now queries the `transactions` table directly (AVG/P95/P99 grouped by run, scenario, and transaction) via `resolveOrgFilter`, which implements the reports convention: empty userId = system call = no org filter; real users stay org-scoped. The now-unused `TestRunsService` dependency and `TestRunsModule` import were removed. SQL verified against a live database with the failing report's actual run IDs.

### Changed
- **The baseline test-run dropdown in the report section config now matches the compare card.** The plain select (env / workload / date) is replaced with the searchable Autocomplete pattern from the test-run details compare card: bold `test_run_id` with a formatted timestamp as the label, and a secondary line showing environment/workload (candidates span all environments of the system under test), application release, and annotations.

## [0.2.61.37] - 2026-07-08

### Added
- **Report `Comparisons` section gains a `baseline_run` mode: diff the current run against a chosen baseline run across three sources.** The existing section only did ADAPT control-group comparisons and ignored its `baselineTestRunId`. A new mode toggle keeps that path byte-for-byte unchanged (absent `comparisonMode` ⇒ `control_group`, so saved templates are unaffected) and adds a run-vs-run mode. The author picks a baseline test run (dropdown lists the same system-under-test across all environments/workloads — fits "same test, different app version" and "same version, different environment/server"), a source (`performance-metrics` / `grafana` / `dynatrace`), and which metrics to show (avg / p95 / p99). Results render as tables grouped by scenario (performance-metrics, from transaction stats), dashboard→panel (grafana, from `ds_metric_statistics`), or host (dynatrace), with each diff cell colored by configurable percentage bands (good / warning / critical, shared across sources). Response-time metrics are treated as higher-is-worse, so a faster-than-baseline result is always green regardless of band. For dynatrace, a host-mapping editor pairs current→baseline hosts so the same app on a different server compares correctly. The baseline-candidates endpoint was widened to accept optional environment/workload (same-SUT scope) without changing existing callers.

## [0.2.61.36] - 2026-07-08

### Fixed
- **The "Analysis timerange" toggle now filters every Performance Analysis tab, not just Overview.** The `excludeRampUp` toggle (which restricts stats to the configured analysis window, trimming ramp-up/ramp-down) was wired only into the Overview tab. The Top 10 Transactions/Requests/URLs tabs and the Error Analysis tab ignored it and always showed full-run data. The Top 10 tabs already hit endpoints (`/transactions`, `/samples`) that support `excludeRampUp`, so they now pass it and refetch when it flips. Error Analysis needed backend support: the five `error-analysis/*` endpoints now accept `excludeRampUp` and restrict `requests_error` to the analysis window (start = `start_time + ramp_up`, end = `end_time - ramp_down`, read from `test_runs`); the error-rate denominator switches to the `ramp_up_excluded = true` rollup total so numerator and denominator share the same window. Default stays `false` wherever the param is absent, so existing API behavior is unchanged.

## [0.2.61.35] - 2026-07-08

### Fixed
- **Anomaly-detection Trend chart hover tooltips no longer misalign.** The v0.2.61.34 fix cured the standalone Trends card but not the anomaly-detection Trend chart (`AnomalyExpandedContent`), which was still separating box from text. That chart already had `useResizeHandler={true}` and still broke, disproving the earlier "add useResizeHandler" theory: react-plotly.js 2.6.0's `useResizeHandler` only attaches a **window** resize listener (`create-plotly-component.js`, `window.addEventListener('resize', ...)`), not a container `ResizeObserver`. A MUI `<Collapse>` expanding resizes the container but not the window, so Plotly draws once mid-animation at partial height and never re-measures. The real fix: dispatch a `window` resize event from the Collapse's `onEntered` callback so the existing `useResizeHandler` relayouts once the animation settles. Applied to both `AnomalyExpandedContent.tsx` (the reported chart) and `trends/TrendsCard.tsx` (same latent gap — the v0.2.61.34 `useResizeHandler` there was also insufficient on its own).

## [0.2.61.34] - 2026-07-08

### Fixed
- **Trends card hover tooltips no longer misalign.** The v0.2.61.33 font fix did not resolve the Trends graph — the box and text still separated there, because the cause on that chart was different. The Trends `<Plot>` renders inside a MUI `<Collapse>` and, unlike the working `CurrentTestRunChart`, was missing `useResizeHandler`. So Plotly did its one and only draw (measuring hover-label text geometry) while the Collapse was still animating open — container at partial height — and never re-measured once it settled, leaving the hover box sized and placed against stale geometry. Adding `useResizeHandler={true}` (matching the sibling chart) attaches react-plotly.js's ResizeObserver, which relayouts after the Collapse finishes and re-measures hover geometry against the final size.

## [0.2.61.33] - 2026-07-08

### Fixed
- **Plotly chart hover tooltips no longer misalign on Windows Chrome.** Hover labels rendered the box and text separately: the tooltip text landed at the top-left of the chart (overlapping the title) while an empty white box drew near the data point. Cause was the theme's `"Inter"` web font in `hoverlabel.font.family` — Inter isn't a system font on Windows, so it loads async; Plotly sizes the hover box by measuring the rendered text, measures it against the fallback glyphs, then the text reflows to Inter once it loads, and box and text separate. All 10 hover labels across 8 chart builders (ADAPT Trend, trends, compare, SLO, graphs) now use a pure system-font stack via the shared `lib/plotly-fonts.ts` constant. Axis/title fonts keep Inter deliberately — they render once after load and never race. The two performance-analysis modals (inherit Plotly's default font) and `event-lines.ts` (uses `Roboto, sans-serif`, substitutes immediately) were already unaffected.

## [0.2.61.32] - 2026-07-08

### Added
- **TimescaleDB compression on the time-series hypertables.** `ds_metrics`, `requests_raw`, `transactions`, `virtual_users`, and `requests_error` now enable native columnar compression (`segmentby = test_run_id`, `orderby = time DESC`) with a 7-day `add_compression_policy`. `ds_metrics` alone is ~70% of the DB and compresses ~97% (measured: ~2.8 GB → ~81 MB), so this is a large storage reduction. Set up on greenfield in the consolidated migration (`createHypertables`, per-table nested savepoint so a compression failure never rolls back the hypertable) and on existing DBs via new migration `1788000000000-AddHypertableCompression` (idempotent, timescaledb-guarded); both run on fresh installs, the dated one as a no-op.

### Fixed
- **Force-refetch no longer breaks on compressed `ds_metrics`.** The reevaluate/force-refetch path (`orchestrate-reevaluate-batch`) does a selective `DELETE FROM ds_metrics WHERE test_run_id = $1 AND metrics_source_id IN (...)` then re-inserts. Because `metrics_source_id` isn't a compression `segmentby` column, TimescaleDB must decompress the run's whole segments inline, and runs over 100k rows exceeded `max_tuples_decompressed_per_dml_transaction` (default 100000) — aborting the entire refetch (`ERROR: tuple decompression limit exceeded`). `WorkerDatabaseService.decompressChunksForRange()` now decompresses the run's overlapping chunks up front (range-overlap query on `timescaledb_information.chunks`; `show_chunks` is boundary-based and misses a narrow window inside a chunk), called once per run before the source loop. The compression policy recompresses the chunk(s) afterward. Normal first-time collection is unaffected (it writes the recent, still-uncompressed chunk).

## [0.2.61.31] - 2026-07-07

### Fixed
- **Anomaly-detection "Selected Test Run" chart now renders the analysis-window markers.** In the anomaly-detection table, clicking a datapoint in a Trend graph to inspect another test run rendered the `Selected Test Run: <id>` chart without the start/end analysis-offset vertical lines, so it didn't match the `Current Test Run Details` chart. The selected-run `testRun` object passed to `CurrentTestRunChart` dropped `analysis_start_offset`/`analysis_end_offset` (they aren't carried in the trends data); it now reuses the current run's offsets (same SUT/env/workload analysis window). Clicking the current run's own point in the Trend graph also stopped rendering its markers because the selected-run branch fired even when the selection equalled the current run — the branch is now guarded with `selectedTestRunIdForRow !== testRunId` so it falls through to the full current-run object.

## [0.2.61.30] - 2026-07-07

### Fixed
- **Incremental metric collection no longer fails with `Custom Id cannot contain :`.** `IncrementalCollectionScheduler` built its BullMQ dedup `jobId` with `:` separators, which BullMQ rejects (it reserves `:` as its Redis key separator). Every `queue.add()` threw, so no collection jobs enqueued for in-progress test runs — starving `checks-evaluation` and making ADAPT report `INSUFFICIENT_DATA` on otherwise-valid runs. The job ID now uses `.` separators (colon-free and absent from every component) with a defensive strip of any residual `:`. Fixes #426.

## [0.2.61.29] - 2026-07-07

### Changed
- **Dynatrace test-run card opens on the Hosts tab.** In the expanded Dynatrace panel on a test-run page, Hosts is now the first (default-selected) primary tab, ahead of Services.

## [0.2.61.28] - 2026-07-07

### Added
- **Per-organization outbound proxy with a per-integration toggle.** An org can configure one HTTP proxy (URL + optional basic auth, credentials encrypted) under **Settings → Proxy**, then enable or disable it independently for each outbound integration (Grafana, Dynatrace, Pyroscope, Tempo/tracing, Notification webhooks) via a `Use proxy` switch on each integration dialog. When a proxy is configured and an integration's toggle is on, that integration's outbound calls route through the org's proxy; when off or unconfigured, behavior is byte-identical to before. New per-org `ProxyServer` entity (unique per org, full RLS: `ENABLE`+`FORCE` with scoped select/insert/update/delete policies) and a `use_proxy` column on all five integration entities. New org-scoped `proxy` CRUD API (`GET/PUT/DELETE /proxy`) — the password is never returned, and writes require the new org-admin `ProxyManage` capability. Routing is threaded through every outbound path: API `fetch` and `axios`, worker undici (Grafana `Pool` + Dynatrace), and grafana-sync `fetch`. Because the monorepo carries two undici majors (shared 6, worker/root 7), each consumer builds its `ProxyAgent` from its own undici copy, and agents are cached by connection identity to keep connections alive and avoid per-call socket/FD leaks.

### Security
- **Pyroscope flamegraph proxy resolution is server-authoritative and org-scoped to the caller.** The proxy for a flamegraph fetch is resolved from the `PyroscopeInstance` matching the request's backend URL, filtered to the caller's accessible organizations (`withOrgFilter` + `withRequestEm`) — closing a cross-tenant proxy-egress IDOR where a client could otherwise route requests through another org's proxy.

## [0.2.61.27] - 2026-07-06

### Fixed
- **ADAPT now respects the analysis time range (start offset / end offset) on re-analysis.** Editing a completed run's analysis window re-runs ADAPT, but the pipeline skips metric-collection for completed runs, so the `ds_metrics.ramp_up` flag that ADAPT's statistics filter on (`StatisticsPipeline` → `ds_metric_statistics` → `ControlGroupStatisticsPipeline` → ADAPT) stayed baked at ingestion — ADAPT read the *old* window while the SLO graphs (which compute `start + offset` live at query time) reflected the new one. `StatisticsPipeline.refreshRampUpFlags()` now recomputes `ds_metrics.ramp_up` from each run's current `analysisStartOffset`/`analysisEndOffset` (the exact `MetricsPipeline` formula, both ends) at the start of the aggregation transaction — the choke point every ADAPT re-analysis crosses — guarded by `IS DISTINCT FROM` so it's a no-op when offsets are unchanged. Also fixed the legacy control-group raw-scan path (`ControlGroupStatisticsPipeline`), which excluded no ramp-up/ramp-down points at all, to filter `ramp_up = false` like the fast path.

### Changed
- **The ADAPT per-run chart (expanded anomaly row) now shows the analysis time range the same way the SLO graphs do:** shaded excluded regions for the start and end offsets plus amber dashed boundary lines at `start + startOffset` and `end − endOffset`, driven by `analysis_start_offset`/`analysis_end_offset`. Previously it drew only a single ramp-up rectangle from a hardcoded 60s default and never marked the end of the window.

## [0.2.61.26] - 2026-07-05

### Fixed
- **Reports no longer get permanently stuck in "generating" (#421).** Two compounding defects: (1) the `perfana-report-html-generation` BullMQ job was enqueued *inside* the still-open per-request RLS transaction, so a fast worker on a different DB connection couldn't see the uncommitted `generated_reports` row, failed with "Report not found", and abandoned the job — and `updateJobId` ran on the default connection too, leaving `job_id` NULL after commit. (2) The HTML and PDF workers returned `{ success: false }` instead of throwing, so BullMQ marked the job *completed* and the configured `attempts: 3` / exponential backoff never fired. Fix: new `runAfterRequestCommit()` CLS hook (drained by `RlsTransactionInterceptor` after the transaction commits) defers the enqueue until the row is visible; `updateJobId` now runs via `withRequestEm` so `job_id` commits atomically with the report; and `HtmlGenerationProcessor.processJob` (perfana-api) plus `PdfQueueProcessor.processJob` (perfana-report) now re-throw on failure so BullMQ routes the job to `:failed` and retries. A report whose generation ultimately fails ends at `status='failed'` with `error_code`/`error_message` set — never orphaned at `pending`. Also: the validator now permits `failed → processing` so a BullMQ auto-retry genuinely re-runs the render instead of no-oping on the state-machine guard, and the manual **Retry** endpoint (`POST /reports/:id/retry`) now actually re-enqueues the job — previously it flipped status to `pending` and left the report with nothing processing it.

## [0.2.61.25] - 2026-07-05

### Changed
- **Test run details (Results tab): swapped the Anomaly Detection and Deep Links card positions, and made the Deep Links and Events cards conditional.** Anomaly Detection now sits earlier in the grid (where Deep Links used to be); Deep Links moved further down. The Deep Links card only renders when deep links are configured for the run's system/environment/workload (new lightweight `useHasDeepLinks` config check, separate from the card's own per-link resolve), and the Events card only renders when the run actually has events. Previously both always rendered — Deep Links showing an empty "No links configured" state and Events showing an empty card even with zero events.

## [0.2.61.24] - 2026-07-03

### Fixed
- **ADAPT no longer flags sub-threshold noise on saturated / zero-variance metrics as a "partial regression" (#417).** When a control-group metric is perfectly constant (`control_iqr = 0`, e.g. an Apdex saturated at ~1.0), the IQR check's band `control ± (control_iqr * iqrThreshold)` collapsed to zero width, so *any* nonzero test value tripped `iqr.isDifference = true` and produced a "partial regression" — while the same magnitude noise on a metric with real spread (IQR ≈ 50 ms) correctly read as "no difference". Both `AdaptSQLFragments.buildChecksJSONB()` and the inline copy in `TrackedResultsSQLBuilder` now guard the IQR check's `valid` flag and `isDifference` CASE with `control_iqr <> 0`, so a constant baseline makes the IQR check inert and classification falls through to the percentage / absolute checks (a genuine Apdex drop still trips `pct`). Same guard style already used for the informational `iqrDiff` display field.
- **The ADAPT empty-control-group message now distinguishes "no metrics_source match" from "baseline too short/aborted" (#417).** `writeExclusionConclusions` counts the control group's `ds_control_group_statistics` rows: when the baseline *has* data but none of it matched the run's `metrics_source_id` (usually different scenario/workload naming between ingestion paths), it now says so and points the user at SUT/environment/workload naming, instead of the misleading "the control run(s) contained insufficient metrics — they may have been too short or aborted."

## [0.2.61.23] - 2026-07-03

### Fixed
- **Apdex score no longer renders as `NaN` on the performance-analysis card when a transaction's threshold `T` equals the max value in its `pct_agg` t-digest (#416).** timescaledb_toolkit's `approx_percentile_rank(value, tdigest)` returns `NaN` when `value` is exactly the digest's max centroid; since the read-time Apdex expression `rank(T) + (rank(4T) - rank(T)) / 2` subtracts/adds that term, the whole score became `NaN`. This is common because per-transaction thresholds are frequently auto-derived near the observed max, so `T == max` is not rare. All 8 read-time Apdex sites in `test-runs-performance-query.service.ts` (rollup, CAGG live-Apdex, and raw-scan paths) now build their SQL from a single `apdexScoreSql()` helper that wraps every rank in `LEAST(1.0, COALESCE(NULLIF(approx_percentile_rank(...), 'NaN'), 1.0))`, mapping the boundary to `1.0` (all samples satisfied) to match the raw-count semantics of the worker's `ApdexCalculator`. Both the `T` and `4T` ranks are guarded (`4T` can also equal the max on very tight distributions). The report path (`getApdexDataFromDatabase` / `apdex-renderer.ts`) was already count-based (`response_time <= T`) and unaffected.

## [0.2.61.22] - 2026-06-30

### Fixed
- **First-run BASELINE adapt mode now persists to the workload config, so every subsequent run inherits it.** v0.2.61.17 forced `adaptConfig.mode=BASELINE` on the first test run of a sut/test-environment/workload combination, but only stamped that single run — it never wrote `adaptMode` to the workload's config. Since `storeTestRun` resolves the mode as `DTO override > workloadConfig.adaptMode > DEFAULT`, run #2 read a null `workloadConfig.adaptMode` and silently fell back to `DEFAULT`, so only the very first run was ever BASELINE. `CreateTestRunHandler` now also writes `adaptMode=BASELINE` to `SystemUnderTestWorkload.config` on the first run (via the existing `TestRunLookupService.updateWorkloadConfig`), the same field the SUT config → ADAPT Mode tab reads/writes. Every future run of the combination stays BASELINE until the user changes it in that tab. Best-effort — a config-write failure logs but does not break test run creation, matching the sibling first-run changepoint seeding.

## [0.2.61.21] - 2026-06-28

### Security
- **Actually cleared OpenSSL CVE-2026-31789 (`libssl3`) across every distroless image by overlaying the patched Debian package.** v0.2.61.20 assumed distroless inherits a patched openssl from the debian12 base via the floating `:nonroot` tag — that's **wrong**: Google's distroless lags Debian's openssl security releases, shipping `libssl3 3.0.18-1~deb12u2` while debian-security has `3.0.20-1~deb12u2`. So a rebuild does **not** clear the finding. (Node bundles its own OpenSSL — `process.versions.openssl` is 3.0.17 — and never links this lib, but scanners still flag the stale package.) Fix: a `debian:12-slim` `openssl-patch` stage `apt-get install`s the current `libssl3` and we overlay both the shared libs (`libssl.so.3`, `libcrypto.so.3`) and the dpkg metadata (`/var/lib/dpkg/status.d/libssl3`) onto the distroless final stages, so scanners read `3.0.20-1~deb12u2`. Install is unpinned (always the latest security build); the per-arch buildx stage resolves the correct `/usr/lib/<arch>` path. In `Dockerfile` this is a single shared `distroless-patched` base that web/api/grafana-sync/worker/runtime-prep all derive from; `Dockerfile.migrations` carries the same stage. Verified: built `api` and `migration` images both report `libssl3 3.0.20-1~deb12u2` and node still runs. (This is the overlay work that was dropped from PR #411's squash merge.)

## [0.2.61.20] - 2026-06-28

### Security
- **Moved the `perfana-migration` image off Alpine onto distroless (`gcr.io/distroless/nodejs20-debian12:nonroot`), the same base as the api/web/worker/grafana-sync runtimes.** The migration runner is pure-JS TypeORM with no native runtime deps, so it never needed Alpine's shell or package manager — the Alpine base only carried an OpenSSL that needed patching for CVE-2026-31789. Distroless inherits OpenSSL from the debian12 base (floating `:nonroot` tag → a rebuild pulls the patched library), removing this image from the Alpine-openssl patch treadmill entirely. The builder stage stays `node:20-alpine3.22` (needs `apk` for the node-gyp toolchain); only the final stage changed. Dropped the now-impossible `apk upgrade`, `addgroup`/`adduser`, and `RUN chown` lines (no shell in distroless); COPYs use `--chown=nonroot:nonroot`, and `CMD` is `["run-migrations.js"]` since distroless sets ENTRYPOINT to `/nodejs/bin/node`. `perfana-report` stays on Alpine — Puppeteer/Chromium needs the system libs only `apk` can install.

## [0.2.61.19] - 2026-06-25

### Security
- **Bumped the Alpine build base from `alpine3.20` to `alpine3.22` to clear CVE-2025-55131 (Node.js `vm` timeout race condition, CVSS 9.2 critical).** The fix landed in Node 20.20.0, but `node:20-alpine3.20` is frozen at 20.19.2 and `node:20-alpine3.21` at 20.19.6 — only `alpine3.22` ships a fixed runtime (20.20.2). This affected the build stages and, importantly, the `perfana-report` production image (the only prod image not on distroless, since Puppeteer needs system libs). The distroless runtime images (web/api/grafana-sync/worker) already shipped Node 20.20.0 and were never vulnerable. Single-line `ALPINE_VERSION` ARG change in `Dockerfile`.

## [0.2.61.18] - 2026-06-25

### Security
- **`npm audit`: cleared every prod-runtime advisory (56 → 36 vulnerabilities, all remaining are dev-tooling).** Bumped the prod-facing packages via `npm update` (incremental, no lockfile regen): `undici` → 7.28.0 (request smuggling, header injection, TLS bypass), `form-data` → 4.0.6 (CRLF injection), `hono` → 4.12.27 (path traversal, CORS wildcard), `protobufjs` → 7.6.4, `ajv`. Added two `overrides` in `package.json`: `multer` → ^2.2.0 (high DoS, pulled in via `@nestjs/platform-express`) and a scoped `@typescript-eslint/typescript-estree` → `minimatch` ^9.0.9 (high ReDoS, dev-only eslint tooling — scoped to avoid disturbing the 3.x/10.x minimatch consumers). The 36 remaining advisories all require breaking major bumps of dev toolchains (vitest/vite/esbuild/turbo/next-dev/testcontainers) and are deferred.
  - **Note for future lockfile work:** npm 10.9.2 drops 6–7 of `@nestjs/cli`'s transitive deps (e.g. `node-emoji`, `@inquirer/prompts`) when the lockfile is regenerated from scratch (`rm package-lock.json && npm install`) — it emits the dependency edge but never the package node, which breaks `nest build`. Apply override changes with `npm update <pkg>` (incremental, seeded from the committed lockfile) rather than a full regen.

## [0.2.61.17] - 2026-06-23

### Changed
- **First test run of a sut/test-environment/workload combination now seeds the baseline automatically.** `CreateTestRunHandler` detects when no prior run exists for the combination and forces `adaptConfig.mode = BASELINE` (differences auto-`ACCEPTED`), overriding any requested mode — there is nothing to compare a first run against. Subsequent runs keep their requested mode (`DEFAULT` by default). Mirrors the existing first-run changepoint seeding.

## [0.2.61.16] - 2026-06-23

### Added
- **Ok-only average is now derivable from the transaction & request continuous aggregates (#405).** Added a `sum_rt_ok` column (`sum(response_time) FILTER (WHERE success)`, rolled up as `sum(sum_rt_ok)` at the 1m/5m granularities) to the six main caggs — `transactions_5s/1m/5m` and `requests_raw_5s/1m/5m`. Since `n_ok` already lives in these views, dashboards can now compute the average of *successful* responses as `sum_rt_ok / n_ok` straight from the rollup, no raw-table scan. Purely additive to the cagg SELECT lists; existing columns (`avg_rt/min_rt/max_rt/n/n_ok/n_err/pct_agg`) are untouched.
  - Percentiles (p90/p95/p99) were already covered: the caggs store a `percentile_agg` sketch (`pct_agg`, plus ok-only `pct_agg_passed` in the `*_passed` sibling caggs) and queries use `approx_percentile(...)` over `rollup(pct_agg)`, which aggregates correctly across buckets. The PerformanceAnalysisCard's p95/p99 columns come from this path via `GET /test-runs/:id/transactions` → `test-runs-performance-query.service.ts`.

## [0.2.61.15] - 2026-06-23

### Added
- **Multi-select + delete confirmation on the Dynatrace "Entities" tab (system config), matching the "Queries" tab.** The entity mappings table now has a select-all header checkbox and per-row checkboxes; selecting one or more rows shows a toolbar ("N entities selected") with bulk-delete and clear-selection actions. Single-row deletes now open a confirmation dialog (`DeleteConfirmationDialog`) instead of deleting immediately, and bulk deletes prompt with a count before running. Bulk delete fires one `DELETE /dynatrace/entities/mappings/:id` per selected row; if any fails it keeps the dialog open and surfaces an error rather than silently dropping some. Frontend-only — no API, endpoint, or schema changes. Covered by a new Jest hook test (`useDynatraceEntityMappings.test.ts`).

### Fixed
- **Adding Dynatrace HOST entities now refreshes the Queries tab immediately.** Mapping a HOST auto-creates four metric queries server-side (CPU, memory, disk, network via `createHostMetricQueries`), but the Queries tab only fetched on mount, so the new queries didn't appear until a manual reload. The Entities tab now calls back into the parent (`onHostQueriesCreated` → `fetchQueries`) after a successful host add, so the Queries tab reflects them right away.

## [0.2.61.14] - 2026-06-22

### Added
- **Tag-based multi-select for Dynatrace HOST entity mappings.** In the system config "Add Dynatrace Entity" dialog, picking entity type `HOST` now shows a tag key + value filter and a checkbox list of matching hosts, so you can map many hosts at once instead of one autocomplete pick at a time. A name search box filters the list client-side alongside the tag filter; "Select all" maps every host currently matching. Submit loops the existing `POST /dynatrace/entities/mappings` once per selected host (already-mapped hosts return 409 and are skipped, not failed). Other entity types keep the original single-select autocomplete. Frontend-only — no API, endpoint, or schema changes.
  - Tag options are derived client-side from the fetched host page (≤500 hosts). If a fleet ever exceeds one page, push a `tag("k:v")` condition into the server-side `entitySelector` (marked with a `ponytail:` comment in `AddEntityDialog.tsx`).
  - Selected hosts are stored as full entity objects, not ids, so changing the tag/name filter never silently drops a selection from the submit set. Changing the Dynatrace instance clears the in-progress selection so it can't be submitted against the wrong instance. The batch is resilient: a non-409 failure mid-loop doesn't abort — it keeps the dialog open with only the failed hosts still selected and reports an added/skipped/failed summary.

## [0.2.61.13] - 2026-06-17

### Fixed
- **`auditableFields` entity snapshot updated after the `DsTrackedDifferences` removal in v0.2.61.12 (#401).** That PR deleted the dead `DsTrackedDifferences` entity but left it listed in `packages/shared/src/entities/__tests__/__snapshots__/auditable-fields.snapshot.spec.ts.snap`, so the snapshot test went red on `main`. Regenerated the snapshot (one line removed). The failure slipped through because the pre-push gate (`npm run preflight`) runs lint + type-check + the RLS suite, not the full Jest test suites.

## [0.2.61.12] - 2026-06-17

### Removed
- **Dead code removal surfaced by an over-engineering audit (−5,547 lines, −1 dependency, no behavior change).** Every cut was verified against real callers/importers before deletion; the audit's larger claims were checked and most rejected because the code was in active use.
  - `@perfana/config` package — zero importers; the live TypeORM config factory is `@perfana/shared/config`.
  - `DsTrackedDifferences` entity class — the `ds_tracked_differences` table is accessed only via raw SQL, so the class was never imported, registered in a `TypeOrmModule.forFeature`, or injected. Table and migrations are untouched.
  - 7 never-called `TypeOrmBaseRepository` methods (`findWithPagination`, `createMany`, `updateMany`, `deleteMany`, `softDelete`, `restore`, `exists`); the two repo-level `createMany` overrides are independent and unaffected.
  - 3 unused `BasePipelineTypeORM` methods (`writeQuery`, `createTimer`, `logTimingSummary`), an unused `PoolClient` import in `BaseCheckService`, and commented-out panel-106 debug blocks. `JSON.parse(JSON.stringify())` deep clone replaced with `structuredClone()` in the panel-request builder.
  - 7 unused shadcn `components/ui/` files (`alert`, `badge`, `data-table`, `metric-card`, `progress`, `select`, `spinner`) plus their tests — MUI is the real UI system. `data-table` was the only consumer of `@tanstack/react-table`, now dropped from `apps/web`. `button`/`card`/`input` stay (they back the live `/signin` Keycloak login and `/signup`).
  - `AuthorizedBaseService` abstract class (434 lines) — zero production subclasses; only a JSDoc example and a throwaway test subclass referenced it.

## [0.2.61.11] - 2026-06-12

### Fixed
- **Anomaly-detection rows for per-transaction performance metrics show their Current Test Run chart again** — a regression from #383 (v0.2.61.0). That change added the aggregated-metric-timeseries chart for whole-test aggregate SLO metrics and guarded `CurrentTestRunChart` with `row.source_type !== 'performance_test' || aggregatedMetricSource`, intending to block "falling back to the wrong Grafana endpoint" for unrecognised performance-test metrics. But `parseAggregatedMetricSource` only resolves the dotted aggregate format (`transactions.<name>.response_time.<stat>`), whereas per-transaction ADAPT rows store the plain transaction name in `metric_name` (e.g. `TX_JOBS_03`) with the type/stat in `panel_title` ("Transaction RT Avg"). So the parser returned `undefined` for every per-transaction row and the guard rendered "Chart not available for this metric type" instead — for *all* per-transaction performance rows (e.g. all 123k such ADAPT rows in a representative DB), even though `ds_metrics` holds their data keyed by `panel_id` + `metric_name` (the pre-#383 ds-metrics path drew them fine). The guard is removed: `CurrentTestRunChart` now renders for every row — aggregate-SLO rows still use the aggregated endpoint via `aggregatedMetricSource`, while per-transaction rows pass `aggregatedMetricSource={undefined}` and fall back to the ds-metrics panel endpoint as before #383. Regression covered by `apps/web/__tests__/app/test-runs/anomaly-detection/AnomalyExpandedContent.test.tsx`, plus a fixture-driven guardrail (`AnomalyExpandedContent.fixtures.test.tsx` + `fixtures/adapt-metric-names.ts`) that renders the component against real `ds_adapt_results` metric-name shapes (plain transaction names, `<txn>.<sub-request>`, global counters, Grafana series, and the dotted aggregate-SLO format) and asserts each renders a chart on the correct data path — encoding "what production metric names actually look like" once so the synthetic-input gap that hid this regression can't recur.

## [0.2.61.10] - 2026-06-11

### Fixed
- **JTL file imports no longer fail with foreign-key violation `FK_0f51a7f49362c67adfaaca3973c`** — a JTL upload creates the test run and writes its configs + metric rows in a *single* request. The run was `save()`-ed through the request-scoped RLS transaction (`withRequestEm`), but `TestRunsConfigService.addTestRunConfigsByUuid` and `JtlImportService`'s metric inserts (`insertRequests`/`insertTransactions`/`insertErrors`/`insertVirtualUsers`/`insertUrlPatterns`) wrote through raw `this.dataSource.query` — a *separate* pooled connection where the just-created run was still uncommitted and invisible. The `test_run_configs` FK to `test_runs.id` couldn't resolve → violation → `RlsTransactionInterceptor` rolled the whole request back, so the run and its metrics vanished. The raw-connection metric inserts autocommitted independently and *survived* the rollback, leaking orphaned `requests_raw`/`transactions`/`virtual_users` rows on every failed import. Live perfana-cli runs were spared only because they create-run and write-configs in *separate* polled requests (the run is already committed by the time configs are written). All config and JTL-metric writes now route through the request EntityManager (`withRequestEm` / the new `withRequestQuery` helper), so they share the run's transaction connection — the FK resolves and a failed import rolls back atomically with no orphans. `associateStringBasedConfigs` (the live perfana-cli path) moved onto the request transaction too; because it intentionally swallows errors ("not critical"), its mutations are wrapped in a Postgres `SAVEPOINT` so a swallowed failure rolls back only that sub-operation instead of poisoning (25P02) and silently rolling back the `updateRunningTest` request that called it. Regression covered by `apps/api/src/test/rls/jtl-import-request-em.spec.ts`.

## [0.2.61.9] - 2026-06-10

### Fixed
- **Migration Runner Docker image now builds for `linux/arm64`** — the multi-arch CI build (`linux/amd64,linux/arm64`) failed on the migration image with `exit code: 132` (SIGILL). The final stage of `Dockerfile.migrations` ran `npm install` for `typeorm`/`pg`/`dotenv`/`reflect-metadata` without `--platform=$BUILDPLATFORM`, so for the non-native architecture the install ran under QEMU emulation, where npm/node crashes with an illegal-instruction fault. These four packages are pure-JS (no arch-specific binaries), so the install now happens once in the native builder stage and the resulting `node_modules` is `COPY`-ed into the final stage — eliminating the emulated `npm install` entirely. Verified by building both arches and loading all four deps at runtime under amd64 emulation.

## [0.2.61.8] - 2026-06-09

### Fixed
- **Regex rules on chained dashboard template variables now narrow dependent variables** — auto-config applied a profile's `matchRegexForVariables` filters only *after* every template variable had been resolved against its datasource. When variables chain (a dependent variable's query references an already-resolved one, e.g. `... WHERE scenario_name IN ($scenarioName) AND transaction_name IN ($transaction)`), the dependent query ran against the full, unfiltered upstream values, so an upstream regex rule never reduced the dependent results. `VariableDiscoveryService.getApplicationDashboardVariables` now applies overrides + regex filtering after each variable is resolved, inside the discovery loop, so narrowed upstream values flow into the chained `IN (...)` clauses. Concretely, the `spanmetrics` profile (where `requestName` depends on `scenarioName` + `transaction`) generated a separate dashboard for every `requestName` regardless of the `scenarioName`/`transaction` regex rules; with the fix both rules constrain `requestName` via the chained SQL, so only matching requests produce dashboards. Profiles with no chained variables or a single rule are unaffected (the per-variable filtering is idempotent).

## [0.2.61.7] - 2026-06-09

### Fixed
- **Deleting a Grafana dashboard from a system under test no longer fails with `relation "ds_metric_classification" does not exist`** — the cascade-delete list in `ApplicationDashboardsService.delete` (added in #274) referenced `ds_metric_classification`, a table that has never existed (`metric_classification` is only a *column* on some `ds_*` tables, not a table of its own). The bogus `DELETE FROM ds_metric_classification ...` threw a `42P01` and rolled back the whole delete transaction. Removed the entry; the remaining 8 `ds_*` tables in the list are exactly the ones with NO ACTION FKs on `application_dashboard_id` that actually block the parent delete.
- **Deleting a dashboard referenced by a provisioned template no longer fails with a `23503` FK violation** — `provisioned_template_ds_compare_configs` also has a NO ACTION FK on `application_dashboard_id` but was missing from the cascade-delete list, so deleting a dashboard that a provisioned template config pointed at would abort the transaction. Added it to the list (mirrors the SUT delete handler, which already deletes these before `application_dashboards`); a template config referencing a deleted dashboard is meaningless.

## [0.2.61.6] - 2026-06-03

### Fixed
- **Long JMeter scenario names no longer abort the performance-test-metrics pipeline** (#388) — `generateScenarioDashboardUid()` now caps its output at the `application_dashboards.dashboard_uid` `varchar(100)` limit. Short names are unchanged (`performance-test-metrics-<sanitized>`, no churn for existing dashboards); names that would overflow are truncated and given a short deterministic SHA-256 suffix of the original name, so the UID stays stable across re-runs (idempotent) and two long names that share a truncated prefix still map to distinct UIDs. As defense-in-depth, `RequestsProcessor` and `TransactionsProcessor` now log-and-skip a scenario whose dashboard creation fails instead of aborting the whole run, so the remaining scenarios still produce `ds_metrics`.
- **Phantom "job in progress" now self-heals** (#387) — `JobProgressService` reconciles each in-memory active-job entry against authoritative state on read, so a finished job whose terminal `completed`/`failed` event was dropped clears automatically (no `perfana-api` restart). Eviction triggers: `lastProgressAt` older than a configurable staleness threshold (`JOB_PROGRESS_STALE_THRESHOLD_MS`, default 5 min), the Redis `job:progress:{jobId}` key gone, a terminal status present in Redis, or the scope lock held by a different job. The Redis progress key (refreshed every progress event) is treated as authoritative rather than the scope lock, which is not auto-extended and so legitimately expires for long-running jobs. `getActiveJobForScope()` and `getAllActiveJobs()` now both reconcile before returning.

## [0.2.61.5] - 2026-06-02

### Added
- **Surface failed-user session variables in the error UI** — the `session_variables` captured on `requests_error` (see 0.2.61.4) are now read by the API and shown wherever error details are presented. The Error Details dialog renders them as a key/value table (after Response Time, before URL), shown only when present. The errors table marks rows that have captured session data with a key icon ("Session variables captured") so users can spot them before drilling in. The MCP `get_error_details` tool now returns `sessionVariables` too, so AI agents receive them. Empty `{}` and `NULL` are treated identically (no section, no indicator). No DB migration — the column already exists. (#389)

## [0.2.61.4] - 2026-06-02

### Added
- **Capture session variables on failed samples** — added a nullable `session_variables jsonb` column to `requests_error` so the `perfana-jmeter-timescaledb` backend listener can persist a failed virtual user's session variables (key/value pairs) alongside the existing error detail. Capture is opt-in on the listener side and writes only for failed samples; existing and success rows stay `NULL`. Stored as `jsonb` so individual keys are queryable later (e.g. `WHERE session_variables->>'cartId' = '...'`). The `requests_error_5s/1m/5m` continuous aggregates are count rollups and are unaffected. (#389)

### Changed
- **Consolidated schema migration is now the single source of truth for a greenfield install** — folded the former standalone `tags_hash` unique-index migration into the consolidated migration as idempotent statements, so a fresh database is fully provisioned by the one consolidated migration with no dependency on a separate timestamped migration.

## [0.2.61.3] - 2026-05-31

### Changed
- **Open-source publication preparation** (no application code changes). Prepared the repository for going public:
  - **Secret audit**: full-history scan with gitleaks (47 findings, all triaged benign — test mocks + doc examples) and trufflehog (0 verified secrets). Decision recorded to keep git history as-is. Reports under `docs/audit/`.
  - **Repo curation**: untracked maintainer-local tooling from git while keeping it on disk — all of `.claude/skills/` (kept only the generic `.claude/agents/` helpers) and the internal `docs/superpowers/` specs/plans/audits. Stripped gstack/GitNexus/skill-routing sections from `CLAUDE.md` and `AGENTS.md` (kept the project-relevant Health Stack section). Untracked the `docs-site/content/.obsidian/` editor config.
  - **Docs**: fixed a dead `PLAN.md` link; verified the Quartz docs-site builds; set `quartz.config.ts` `baseUrl` to `perfana.github.io/perfana` for GitHub Pages.
  - **Onboarding**: wired `npm run seed` and documented it in the Quick Start; added pre-push-gate and architecture-onboarding sections to `CONTRIBUTING.md`.
  - **Governance**: added `NOTICE` (Apache-2.0 + bundled Quartz/MIT attribution), a PR template, and a DCO sign-off policy; confirmed the security reporting contact. Audited CI workflows — none expose secrets to fork PRs.
  - A pre-publication credential-rotation checklist (`docs/audit/2026-05-31-rotation-checklist.md`) and clean-clone validation remain as operator follow-ups before visibility is flipped to public.

## [0.2.61.2] - 2026-05-31

### Fixed
- **Repaired 3 stale `@perfana/web` tests** (no production code change — the tests had drifted behind intentional source changes). (1) `socket.test.ts` asserted the old `['websocket','polling']` transport order; the source intentionally switched to polling-first in #377 for proxy compatibility, so the assertion now matches. (2) The `on()` "wrap listener with logging" test leaked state across the full suite — the `socketManager` singleton re-attaches persisted listeners on every `connect()`, so `.find()` grabbed a stale handler; it now takes the last `test_event` registration (its own listener) and is renamed to reflect current behavior. (3) `TestRunDetailsCard.test.tsx` expected the removed text "Yes - Test was aborted"; abort is now rendered as a `<Chip label="Aborted">`, so it asserts on "Aborted". Full web suite back to 3963/3963 passing.

## [0.2.61.1] - 2026-05-31

### Changed
- **Dead-code cleanup (knip backlog cleared)**: Removed ~205 knip findings across the monorepo so `npx knip` exits clean. Deleted 43 dead files — the unwired `tracked-regressions/` anomaly-detection feature, the superseded `apdex-config-dialog` implementation, orphaned components (`ReportList`, `CollapsedCard`, `SLOContext`, `ConnectionStatus`, `useRealtime`, template-builder pieces), the worker `statistics-processor`, and unused barrel `index.ts` files. Removed ~180 unused exports/re-exports from `apps/api` and `apps/worker` (barrel re-exports, dead DTOs, helper functions, type aliases). Tagged framework-DI symbols (guards/pipes/validators/decorators) and live-feature type vocabularies (AWR, report-generation) with `/** @public */` where knip cannot trace runtime usage.
- **Dependency hygiene**: Declared previously-undeclared phantom deps in `apps/api` (`express`, `dotenv`, `domhandler`, `js-yaml`); removed `puppeteer` from `apps/api` (used only in `perfana-report`/`shared`); removed the redundant root `dependencies` block (each entry is declared in the workspace that uses it). Configured `knip.json` to ignore CLI binaries used in scripts (`typeorm`, `quartz`, `tsconfig-paths`) and tooling knip cannot trace (test runners, git hooks, eslint plugins).

## [0.2.61.0] - 2026-05-31

### Changed
- **"Exclude Ramp-up Time" renamed to "Apply to analysis timerange only"**: All UI labels, form checkboxes, and tooltips across benchmark forms, SLO threshold config, the aggregated SLO dialog, Apdex SLO dialogs, and the report generation section now use the new label. Helper text updated to match throughout.
- **Aggregated SLO source tag shows "performance-metrics" instead of "custom"**: The service-level objectives results list now displays the tag as "performance-metrics" for aggregated/custom-source SLOs. The stored data value is unchanged.
- **Anomaly detection test run details chart uses aggregated timeseries for performance-metrics rows**: When expanding an ADAPT row whose `source_type` is `performance_test`, the "Current Test Run Details" chart now fetches from the `/aggregated-metric-timeseries` endpoint (60-second bucketed data direct from performance tables) instead of the Grafana panel metrics endpoint. The metric and stat are derived from the row's metric name (e.g. `transactions.login.response_time.p95` → `transaction_response_time` / `p95`). Grafana-backed rows are unaffected. Metric types that cannot be mapped to a known aggregated source now show a "Chart not available" message instead of silently rendering an empty chart.
- **Current test run detail chart shows data points as lines with markers**: The chart mode changed from `lines` to `lines+markers` for clearer data point visibility.

### Fixed
- **Anomaly detection sort column only worked once**: Clicking the same column header a second time had no effect. The root cause was `setSortDirection` being called inside a `setSortBy` functional updater — React can bail out of re-rendering when state doesn't change, making the nested call unreliable. Fixed by reading `sortBy` directly and calling each setter independently.
- **Anomaly detection API includes `dashboard_uid`**: The `/test-runs/:id/anomaly-detection` endpoint now returns `dashboard_uid` in each result, enabling the frontend to identify performance-metrics rows.

## [0.2.60.3] - 2026-05-31

### Fixed
- **Aggregated SLO chart shows only analysis window data**: The timeseries fetch was using `applyAnalysisWindow=true`, clipping the chart data to the ramp-up/ramp-down window and leaving the chart empty outside the orange dashed boundary lines. Changed to `applyAnalysisWindow=false` so the full test run timeseries is shown; the analysis window boundaries remain visible as orange dashed vertical lines.

## [0.2.60.2] - 2026-05-29

### Fixed
- **Aggregated SLO chart crashes the page on expand**: PostgreSQL `NUMERIC` columns are returned as strings by the node-postgres driver at runtime. `benchmark.requirement_value` was being serialized as `"2000"` (string) into the `requirement` JSONB column, causing `"2000".toFixed(2)` → `TypeError: r.toFixed is not a function` when the aggregated SLO chart tried to render the threshold line — crashing the entire page. Fixed at three layers: (1) `ChecksPipeline.saveAggregatedCheckResult` now coerces `requirement_value` with `Number()` before JSON serialization, preventing future bad writes; (2) `TestRunsAnomalyService.getTestRunCheckResults` normalizes `requirement.value` to a number on read, fixing existing stored data without a migration; (3) `AggregatedSloChart` defensively coerces the value with `Number()` as a final guard.

## [0.2.60.1] - 2026-05-29

### Fixed
- **Socket.IO gateway not initializing in Docker**: In monorepo Docker builds, `npm ci --omit=dev` hoists packages differently than a local install, leaving `@nestjs/websockets` and `@nestjs/platform-socket.io` in `apps/api/node_modules` rather than the root. The `IoAdapter` parent class's `instanceof NestApplication` check silently failed against the duplicate `@nestjs/core` copy, causing Socket.IO to attach to the wrong object and return 404 on WebSocket upgrade. Fixed by hoisting `@nestjs/websockets` to the root `package.json` so it is always resolved from the root even in production Docker images.

### Changed
- **SocketIOAdapter extracted to its own module**: Moved the `SocketIOAdapter` class from `main.ts` to `apps/api/src/socket-io.adapter.ts` to make it independently testable. Added 8 unit tests covering the `port === 0` Docker shared-server path, the `port !== 0` fallback path, CORS origin configuration from env vars (`CORS_ALLOWED_ORIGINS`, `FRONTEND_URL`), and option merging.

## [0.2.60.0] - 2026-05-29

### Added
- **Aggregated SLO timeseries chart**: Expanding an aggregated SLO row now shows a timeseries graph for the underlying metric. New `GET /test-runs/:id/aggregated-metric-timeseries` endpoint returns 1-minute bucketed values (using `date_trunc` + `approx_percentile`/AVG/error-rate depending on the stat). New `AggregatedSloChart.tsx` component fetches and renders the chart with visibility-gated loading, loading/empty/error states, and a threshold reference line.

### Changed
- **SLO chart analysis-window visualization**: Replaced the single grey ramp-up rectangle with dark semi-transparent excluded-region overlays and amber dashed boundary lines for both the analysis-start and analysis-end offsets in `buildChartLayout`, giving a clearer visual indication of which time ranges are outside the analysis window.

## [0.2.59.15] - 2026-05-29

### Fixed
- **Result column spinner stuck after abort analysis**: `ChecksPipeline.publishRealtimeUpdate` was called inside `withTransaction` callbacks, so the API re-fetched the test run before the transaction committed and saw stale `evaluatingChecks=IN_PROGRESS` state — leaving the spinner permanently stuck. Both publish calls are now placed after their respective `withTransaction` blocks so the API always reads committed state (`consolidatedResult`, `valid`, final `evaluatingChecks`) when it re-fetches on the WebSocket event.

## [0.2.59.13] - 2026-05-28

### Fixed
- **Completion progress bar disappears on WebSocket updates**: The detail view's progress bars now use client-side `calculateProgress()` (based on `start_time` + `planned_duration`) instead of the server-computed `completion_percentage` field, which is `undefined` in WebSocket payloads and was causing the bar to vanish after the first real-time update.
- **Performance analysis auto-refresh never firing during running tests**: The auto-refresh trigger in the performance analysis card switched from `completion_percentage` (always `undefined` from WebSocket events) to `updated_at`, which is always present and changes on every database update, so the card now reliably re-fetches data as a test progresses.

## [0.2.59.12] - 2026-05-28

### Fixed
- **Abort analysis not triggered**: `abortTestRun` now sets `completed = true` on the entity before saving, allowing `TransactionStatsRollupPipeline` to proceed past its `!testRun.completed` guard and run ADAPT analysis on data collected up to the abort point.
- **Performance analysis card not auto-refreshing**: `UpdateTestRunHandler.mapEntityToTestRun` was missing `completion_percentage` in the WS event payload. The `usePerformanceAnalysisData` auto-refresh effect watches this field; without it, running-test WS updates never triggered a data fetch.
- **WS updates not re-rendering detail view after abort**: `abortTestRun` called `repo.save()` directly without emitting a WebSocket event. Injected `TestRunsGateway` into `TestRunsMutationService` and emit `TEST_RUN_UPDATED` after each abort so the detail view updates in real time.

## [0.2.59.10] - 2026-05-28

### Fixed
- Fixed broken `perfana-api` Docker image where `@nestjs/swagger`, `rxjs`, `@nestjs/websockets`, `@nestjs/platform-socket.io`, and 4 other production packages were missing at runtime. Root cause: NestJS v10→v11 upgrade changed npm hoisting so these packages now land in `apps/api/node_modules` instead of root, but the `COPY` for `apps/api/node_modules` had been removed in PR #119. Re-added `COPY --from=builder /app/apps/api/node_modules ./apps/api/node_modules` to the `runtime-prep` stage.

## [0.2.59.9] - 2026-05-28

### Fixed
- Fixed Docker CI build failure caused by NestJS v10→v11 upgrade changing npm workspace hoisting: `apps/web/node_modules`, `apps/grafana-sync/node_modules`, `apps/worker/node_modules`, and `apps/perfana-report/node_modules` were no longer created after production reinstall because all deps are now hoisted to root. Added `mkdir -p` in the builder stage to guarantee these directories exist before the `runtime-prep` COPY stage reads them.

## [0.2.59.6] - 2026-05-28

### Fixed
- Bumped `axios` from 1.16.0 → 1.16.1 to fix 3 critical CVEs (prototype pollution, HTTP response splitting) and 10 medium/high CVEs in `apps/api` and root workspace
- Fixed stale `package-lock.json` that was resolving `next` to 15.5.14 despite `^15.5.18` declared in `apps/web/package.json` — now correctly installs 15.5.18, patching 9 high-severity CVEs (auth bypass, SSRF, incorrect authorization, DoS)
- Fixed 6 pre-existing test failures in `test-runs-performance-query.service.spec.ts` where sinceMinutes/orgIds param index assertions were not updated when `endCutoff` was added as a second cutoff parameter

## [0.2.59.3] - 2026-05-27

### Changed
- Bumped `bullmq` from 5.66.5 → 5.77.6 to resolve Snyk vulnerability
- Bumped `uuid` from 11.1.0 → 11.1.1 to resolve Snyk vulnerability
- Bumped `ws` from 8.18.3 → 8.21.0 (root) and 8.19.0 → 8.21.0 (docs-site) to resolve Snyk vulnerability
- Added `ajv@^8.18.0` and `webpack@^5.104.1` npm overrides in root `package.json` to resolve Snyk transitive vulnerabilities
- Added `brace-expansion@^5.0.6` npm override in `docs-site/package.json` to resolve Snyk transitive vulnerability

## [0.2.59.2] - 2026-05-27

### Fixed
- `analysisEndOffset` is now correctly persisted when a test run is **created** via `POST /api/test` — it was included in the DTO but never written to the database because `CreateTestRunHandler` omitted the field from its `testRunData` object
- `POST /api/test` and keepalive responses now include `analysis_end_offset` in the JSON — both handler-level `mapEntityToTestRun` methods were missing the field, so the create and update response bodies never returned it even when the value was stored
- `analysisEndOffset: 0` is no longer silently dropped during test run create/update — the falsy guard `d.analysisEndOffset ?` now uses a null-check so zero is preserved

## [0.2.59.1] - 2026-05-25

### Fixed
- Analysis time range dialog now shows the correct saved offsets on page reload — `analysis_end_offset` was missing from `TestRunsMapperService`, so every GET response omitted it and the dialog always initialized with zero for the end offset

## [0.2.59.0] - 2026-05-25

### Fixed
- Analysis time range save now triggers ADAPT re-analysis automatically, so results update without needing a manual re-evaluation trigger
- After saving a new time range, reopening the dialog reflects the actual saved offsets rather than stale pre-save values (fixed missing `analysisEndOffset` in WebSocket normalizer and object-equality bug in change detection)
- Analysis window display no longer shows "N/A" when the start offset is zero; it now correctly shows "0s"

## [0.2.58.0] - 2026-05-25

### Added

- **Analysis end offset**: A symmetric counterpart to `analysisStartOffset` that excludes a tail period at the end of a test run from all statistical analysis (ADAPT, rollups, Grafana queries). The effective analysis window becomes `[startTime + analysisStartOffset, endTime − analysisEndOffset]`. A value of `0` means no end exclusion (default, backward-compatible).
  - **Database**: new `ramp_down` integer column on `test_runs` (mirrors `ramp_up`); migration backfills existing rows to `0`.
  - **API**: `PUT /test-runs/:id/analysis-time-range` atomically updates both start and end offsets and re-triggers the stats rollup. `GET /test-runs/:id/summary-timeseries` returns time-bucketed throughput, avg response time, and errors/s across the full run for the dialog chart; returns 404 for non-JTL/non-performance-test runs.
  - **Worker**: `TransactionStatsRollupPipeline` applies `endCutoff = endTime − analysisEndOffset` to the `ramp_up_excluded=true` variant. `MetricProcessor`, Grafana collector, and Dynatrace collector mark tail data points as `ramp_up = true`. `MetricsPipeline` ends Grafana API queries at `effectiveEndTime`. `DataSanityCheckPipeline` warns when the combined offsets eliminate the entire analysis window.
  - **UI**: "Analysis Window" row in the test-run timing section replaces the old inline `analysisStartOffset` edit field. A "Change analysis time range" button (hidden for Grafana-only runs) opens a dialog with a Recharts ComposedChart (throughput, avg RT, errors/s) and a MUI dual-handle slider. Moving the handles updates amber reference lines and shaded exclusion zones on the chart in real time.
- **JTL Parallel Controller sub-transaction filtering**: The JTL parser now excludes two categories of Parallel Controller noise by default — sub-requests from PC virtual threads (`threadName == ''`) and PC aggregation container rows (`dataType == ''`). Pass `includeSubTransactions=true` in the multipart upload (or check the new checkbox in the upload dialog) to retain them.

### Fixed

- **Stats rollup**: Pipeline now skips with a warning instead of using wall-clock time when `endTime` is null, preventing silent data corruption for incomplete test runs.
- **Analysis time range dialog chart**: `getSummaryTimeseries` no longer filters `ramp_up = false`, so the chart shows the full test run (including currently-excluded zones) rather than only the current analysis window.
- **DataProcessor (Dynatrace)**: `||` replaced with `??` for `startOffsetSeconds`/`endOffsetSeconds` reads so a zero `analysisEndOffset` is not silently bypassed by the fallback chain.
- **Analysis time range dialog**: `ReferenceArea` excluded zones now snap to the nearest bucket boundary so shaded regions always render at all slider positions, not only at exact bucket edges.
- **"Change analysis time range" button invisible**: `getSummaryTimeseries` queried `AVG(t.mean)` (column does not exist) and only read from `transactions`, so JTL-imported runs received a SQL error and the button never rendered. Fixed by using `AVG(t.response_time)` and adding a `UNION ALL` against `requests_raw`.
- **ADAPT golden file**: Refreshed `adapt-real-golden.json` to match the current pipeline output (950 results, up from the stale 894 captured two months ago).

## [0.2.57.0] - 2026-05-20

### Fixed

- **Aggregated SLO display**: The SLO list in test run analysis now shows a human-readable metric label ("P95 Transaction Response Times") instead of the raw panel title for aggregated SLOs. The requirement column shows a concise expression ("<= 2000 ms") instead of the verbose "Value should <= 2000 ms" form.
- **SUT config SLO table**: The Evaluation column now shows the stat (e.g. `p95`) for aggregated SLOs instead of "N/A". The Source column shows "performance-metrics" for aggregated and Apdex SLOs. The Metric column strips the redundant "(p95)" suffix from aggregated benchmark names since the stat is already visible in Evaluation.
- **Aggregated SLO evaluator**: Switched SQL aggregation queries to use the `response_time` column (was `elapsed`, which does not exist in `requests_raw`/`transactions`). Transaction response time queries now read from the `transactions` table instead of filtering `requests_raw` by `is_transaction`, matching the actual schema. Ramp-up exclusion is applied per query.
- **Aggregated SLO requirement JSON**: The stored requirement object now uses the `value` key (was `threshold`) so the frontend formatter reads it correctly.
- **JTL parser — concurrent thread interleaving**: Corrupted lines produced when multiple JMeter VU threads write to the same JTL file simultaneously are now detected and dropped before CSV parsing. Three patterns caught: odd quote count, a closing quote followed by a non-delimiter character, and wrong number of unquoted commas for the header column count.
- **JTL parser — per-thread transaction labels**: Requests are now assigned to the transaction label seen on the same thread, not the last transaction label seen on any thread. This prevents cross-thread label bleed when VU threads are interleaved by timestamp.
- **Benchmark API response**: The `aggregate_metric` and `aggregate_stat` fields are now included in the benchmark DTO returned by the API, allowing the frontend to render the correct evaluation stat without re-deriving it from the configuration JSON.

## [0.2.56.0] - 2026-05-20

### Added

- **Aggregated Test SLOs**: a new `benchmark_type = 'aggregated'` lets teams define a single pass/fail gate on a metric aggregated across all requests in a test run. Three metrics are supported: `transaction_response_time` (avg/p50/p90/p95/p99/max across all transactions), `request_response_time` (same stat options for HTTP requests), and `error_percentage`. Results appear in `check_results` alongside existing metric and Apdex SLOs and feed into the test run's overall validity.
  - **API**: new `POST /benchmarks/aggregated` and `PUT /benchmarks/aggregated/:id` endpoints accept `aggregate_metric`, `aggregate_stat`, `requirement_operator` (`<=`, `>=`, `<`, `>`), and `requirement_value`.
  - **Worker**: `AggregatedBenchmarkEvaluator` runs a direct SQL aggregation query; `ChecksPipeline` dispatches to it when `benchmark_type = 'aggregated'`.
  - **UI (Performance Analysis menu)**: "Set Aggregated SLO" item opens `AggregatedSloDialog` — a form for choosing metric, stat, operator, and threshold. Pre-populates for editing when an existing aggregated SLO is detected for the test run's workload.
  - **UI (SUT config / SLO tab)**: the "Add SLO" button is now a split dropdown; the second option opens the same aggregated SLO dialog. The SLO table gains a **Type** column with colour-coded chips (`metric` / `apdex` / `aggregated`).
  - **Database**: two nullable columns (`aggregate_metric varchar(50)`, `aggregate_stat varchar(10)`) added to the `benchmarks` table via a new migration.

## [0.2.55.1] - 2026-05-19

### Fixed

- Anomaly detection table: Dashboard, Panel, and Metric columns now wrap their full text rather than truncating to a single line. Values like long span metric names are fully readable without hovering.

## [0.2.55.0] - 2026-05-19

### Fixed

- Anomaly detection table: Dashboard, Panel, and Metric column text no longer overflows into adjacent columns. Long values are now truncated with an ellipsis and revealed in full on hover via a tooltip.

## [0.2.54.0] - 2026-05-17

### Fixed

- **ADAPT shows accurate message for test runs with no steady-state data**: when the analysis start offset (ramp-up) equals or exceeds the test duration, ADAPT now reports that the *current* run is too short to analyze — including the exact ramp-up and duration in seconds — instead of incorrectly blaming the baseline/control runs. Previously, placeholder metric rows written for these runs caused a false "empty control group" classification, producing a misleading message that the baseline runs contained insufficient metrics.

## [0.2.53.1] - 2026-05-17

### Fixed

- **Abort triggers ADAPT analysis**: aborting a test run from the UI now enqueues an ADAPT analysis job for the data collected up to the abort point, matching the behaviour of a normal test completion. Previously the abort endpoint set `abort=true` and saved but never triggered analysis, leaving aborted runs without check results.

## [0.2.53.0] - 2026-05-17

### Added

- **Abort running test run**: operators can now abort an in-progress test run directly from the test run list (icon button) or the test run detail header (outlined button). Clicking either opens a confirmation dialog; on confirm, `PATCH /test-runs/:id/abort` sets `abort=true` and records `abortMessage` with the triggering user's identity. The endpoint enforces access control, rejects requests for already-completed or already-aborted runs with HTTP 400, and writes an audit event. A race-condition fix ensures that subsequent agent heartbeats (`PUT /test`) can never silently clear the abort flag once it has been set.

### Fixed

- **Abort flag preserved across agent heartbeats**: the test-run update handler previously used `data.abort || false`, which caused any agent heartbeat without an explicit `abort: true` payload to overwrite an operator-set abort flag back to `false`. The handler now uses `data.abort === true ? true : (before?.abort ?? false)`, preserving the existing DB value when the incoming payload does not explicitly request an abort.

## [0.2.52.0] - 2026-05-17

### Fixed

- **MCP `get_adapt_results`**: tool no longer throws "Unexpected end of JSON input" when the Adapt conclusion endpoint returns an empty body; the HTTP client now reads the response as text first and emits a clear error describing the status code and path
- **Adapt controller**: `GET /adapt/conclusion/:testRunId` and `GET /adapt/conclusion/:testRunId/enriched` now return HTTP 404 (with a descriptive message) instead of HTTP 200 with an empty body when no conclusion exists for the given test run
- **RLS transaction interceptor**: API key requests now pass the correct role set into the Postgres GUC (`app.current_user_roles`); previously the interceptor always read from `req.user.roles` which is `undefined` for API key auth, silently setting an empty roles array
- **Audit context interceptor**: API key requests now populate the per-request CLS store (`REQ_CTX`) using the API key's own user ID, making the RLS transaction interceptor reachable for API key auth; also normalises the `keycloak-jwt` auth type to `keycloak` so the stored value always matches the declared `RequestContextStore` union type

## [0.2.51.3] - 2026-05-16

### Fixed

- **ADAPT regression confirmation now correctly sets test run to FAILED** — when a user confirmed a regression by setting `differencesAccepted = 'DENIED'`, the worker's status-updater SQL preserved the previous `overall` value for both `ACCEPTED` and `DENIED` states. This meant that denying a regression left `overall = true` even though `adaptTestRunOK` was correctly set to `false`. Fix: the SQL now only locks `overall` when the user explicitly accepted differences (`ACCEPTED`); for `DENIED` and `TBD` (pending) states it always recalculates from the current ADAPT findings so `adaptTestRunOK = false` propagates to `overall`. The API handler for updating adapt config also now explicitly sets `adaptTestRunOK = false` and `overall = false` for the `DENIED` case, ensuring the immediate API response is consistent.

## [0.2.51.2] - 2026-05-16

### Fixed

- **Re-evaluation jobs no longer hang when a test is actively running** — resolving a tracked regression or marking/removing a changepoint could trigger a BullMQ re-evaluation batch that included currently-running tests. The Checks and ADAPT pipeline stages cannot handle in-progress tests (no completion state), causing the orchestration worker to block until the 10-minute timeout. The four query sites in `TestRunsChangepointService` now filter for finished tests only: `completed = true` (normal end) OR `abort = true` (aborted end). Actively-running tests (`completed = false, abort = false`) are excluded from all re-evaluation batches.

## [0.2.51.1] - 2026-05-16

### Fixed

- **Dynatrace metric series now populate after incremental storage** — selecting a Dynatrace dashboard panel in the Graphs card showed an empty metric series dropdown unless a full force re-fetch had previously run. Root cause: the incremental collector omitted `metrics_source_id` from its SQL query, query config, and result mapping, so `ds_metrics` rows were written with `metrics_source_id = NULL`. The `/metrics/ds-metrics/distinct-names` endpoint queries by `metrics_source_id`, returning zero rows until a force re-fetch filled in the value.
- **Dynatrace verbose log noise reduced** — raw Metrics API v2 response body and per-metric data point counts now log at `debug` instead of `info`, keeping worker logs clean during normal operation.

## [0.2.51.0] - 2026-05-16

### Added

- **Dynatrace panels now stored in `ds_panels` during `PanelsPipeline`** — the pipeline previously wrote only Grafana panel records to `ds_panels`; Dynatrace tiles were silently skipped. The pipeline now reads `dynatrace_queries` for the test run's SUT/environment/workload and inserts a panel record per tile (with `datasource_type = 'dynatrace'`), making Dynatrace panels visible in the UI and available to ADAPT checks.
- **Scheduler log noise reduced** — non-Grafana dashboards that route through the separate `dynatrace_queries` path now log at `debug` instead of `warn`, removing misleading "not yet supported" warnings from normal operation.

## [0.2.50.1] - 2026-05-15

### Fixed

- Dynatrace metric query creation no longer violates the `organization_id NOT NULL` constraint on `metrics_sources` — `ensureMetricsSourceExists` was upserting without `organizationId`, causing the entire `createEntityMapping` transaction to roll back. The method now accepts `organizationId` as a required parameter and all three call sites (`createQuery`, `createQueryWithSharedUuid`, `bulkCreateQueryWithSharedUuid`) resolve and pass it through.

## [0.2.50.0] - 2026-05-15

### Fixed

- Dynatrace HOST entity metric queries now create successfully — `ensureArtificialDashboardExists` was inserting rows into `grafana_dashboards` and `application_dashboards` without `organization_id`, violating the NOT NULL constraint (Phase 4 RBAC). The function now accepts `organizationId` as a required parameter and propagates it through all four call sites.
- `createHostMetricQueries` now enforces authorization via `requireDynatraceMutationCapability` before creating resources; the call was previously missing, leaving that code path without an auth check.

## [0.2.49.1] - 2026-05-15

### Changed
- **ESLint rules promoted from warnings to errors** — all 11 existing rules now exit non-zero on violation, creating a hard lint gate on push. Added `react-hooks/exhaustive-deps` as an error rule to enforce correct hook dependency arrays.
- **27 existing lint warnings resolved** — removed unused imports across 13 files, replaced `any` types with precise inline types, wrapped `loadDashboards` (GrafanaDashboardsTable) and `fetchTeamSystems` (TeamSystemsTab) in `useCallback` for hook dependency correctness, and escaped unescaped JSX quotes.

## [0.2.49.0] - 2026-05-15

### Changed
- **Anomaly detection filter dropdowns now use faceted filtering** — each dropdown only shows values present in items that match all currently active filters. Selecting a dashboard no longer shows panels from unrelated dashboards; selecting a conclusion no longer shows classifications that have no results for that conclusion. This eliminates "ghost" filter options that would produce empty result sets.
- **"Clear All Filters" button added to anomaly detection** — a single button resets the search query, conclusion, classification, dashboard, and panel filters simultaneously. The button is disabled when no filters are active, giving users a clear visual signal of filter state.

## [0.2.48.5] - 2026-05-14

### Fixed
- **Grafana 13 compatibility: datasource proxy URLs migrated from numeric ID to UID** — `GrafanaClientService` was calling `/api/datasources/proxy/{numericId}/` for InfluxDB and Prometheus variable resolution. Grafana 13 disables numeric-ID datasource APIs by default (`datasourceLegacyIdApi` feature flag off). All three call sites switched to `/api/datasources/proxy/uid/{uid}/`, which works in Grafana 8+ including Grafana 12 and 13.
- **Grafana 13 compatibility: `folderId` → `folderUid` in dashboard create/restore payloads** — `POST /api/dashboards/db` dropped support for the numeric `folderId` field in Grafana 13. `GrafanaApiService.createOrFindFolder()` now returns `{ id, uid }` instead of a bare number; auto-config dashboard creation (`dashboard-processor.service.ts`) and dashboard restore (`restore-dashboard.service.ts`) send both `folderId` and `folderUid` for full Grafana 12/13 compatibility.
- **`ConsolidatedSchema` migration now succeeds on fresh databases** — the schema dump captured `ALTER DEFAULT PRIVILEGES … TO perfana_app/perfana_system` statements from a live DB that already had those roles. These slipped past the existing `GRANT … TO perfana_app` filter (which only matched statements starting with `GRANT`) and failed during Phase 1 before Phase 2 created the roles. A second filter clause now strips `ALTER DEFAULT PRIVILEGES … TO perfana_app/perfana_system` from Phase 1; Phase 2 re-applies the same grants after role creation.

## [0.2.48.4] - 2026-05-14

### Fixed
- **`application_dashboards.dashboard_id` and `benchmarks.dashboard_id` widened to `bigint`** — Grafana 12 returns dashboard IDs above the PostgreSQL `integer` max (2,147,483,647). The `ChangeGrafanaIdToBigint` migration that fixed `grafana_dashboards.grafana_id` missed these two columns. `benchmarks_view` (which selects `dashboard_id`) was dropped and recreated around the `ALTER TABLE`. The `migrate_benchmark_from_mongodb` function signature updated to `bigint` for consistency. ConsolidatedSchema `schema-sql.ts` updated so fresh-DB installs are correct from day one.

## [0.2.48.3] - 2026-05-14

### Changed
- **Migration consolidation: 59 TypeORM migrations → 1 `ConsolidatedSchema`.** All migrations from `1700000000000` to `1779100000000` are replaced by a single `ConsolidatedSchema1700000000000` migration. The migration is structured in five phases: (1) execute the full pg_dump schema SQL, (2) create the `perfana_app`/`perfana_system` cluster roles, (3) seed the default organization, (4) create TimescaleDB hypertables, (5) create continuous aggregates with refresh policies. Idempotent via `IF NOT EXISTS` / `IF EXISTS` guards and ALREADY_EXISTS_CODES error suppression throughout. Fresh-DB smoke test validated: 93 tables, clean diff.
- **`scripts/dump-schema.sh` added** for regenerating `schema-sql.ts` from a running Postgres container. Uses Python internally to avoid shell heredoc expansion of PostgreSQL `$1`/`$2` parameter refs and `$$` function body delimiters that would corrupt the TypeScript template literal.
- **`ALREADY_EXISTS_CODES` extracted as a static class constant** in `ConsolidatedSchema1700000000000` — eliminates duplication between the Phase 1 schema loop and the Phase 5 CAGG creation loop.
- **`down()` table list completed** — added 7 tables present in the live schema that were missing (`alert_tag_filters`, `metrics_sources`, `scaling_sessions`, `sparse_metric_exclusions`, `test_run_sampler_stats`, `test_run_transaction_stats`, `test_run_views`); removed stale `compare_results` entry.

## [0.2.48.2] - 2026-05-14

### Fixed
- **Removed unused `PyroscopeViewMode` enum members** (`SINGLE`, `DIFF`) and `PyroscopeTheme.LIGHT` — only `COMPARISON` and `DARK` are actually referenced. Eliminates dead enum branches that lint would eventually flag.
- **Audit capabilities test aligned to current `AuditCapabilities` type** — added `isSuperAdmin: false` to the expected shape so the test reflects the actual interface rather than an outdated subset.
- **gstack tooling upgraded from v1.34.1.0 → v1.34.2.0** — fixes `/codex review` breakage on Codex CLI 0.130+, silent `/investigate` learning drops, and `/sync-gbrain` engine detection for Supabase backends.

## [0.2.48.1] - 2026-05-14

### Changed
- **Frontend & API type safety: eliminated all `no-explicit-any` ESLint warnings across web and API apps.** Replaced 116 web and additional API `any` usages with precise types: Plotly callbacks use `unknown` + inline casts instead of `any`-typed parameters; MUI Select handlers use structural event types to avoid generic inference conflicts; `setDynatraceMetrics` now typed as `React.Dispatch<React.SetStateAction<DynatraceMetric[]>>`; `RecentFailure.consolidated_result` typed with its actual shape; dynamic `next/dynamic` component casts use `as unknown as` to bypass `Parameters<T>` constraint; `window` Plotly extension uses double-cast to avoid non-overlapping type error. API service files (adapt, benchmarks, compare-presets, dynatrace, grafana, metrics, provisioning, test-runs) similarly converted from `any` to `unknown` + targeted casts. Zero `eslint-disable` comments added.
- **`TestRun` entity: `reasonsNotValid` and `dataWarnings` now typed `string[] | null`** to match the nullable DB columns. `DataSanityCheckPipeline` assigns `null` (not `undefined`) when clearing these fields so TypeORM issues a SQL `NULL` rather than silently skipping the column. API mappers coerce `null → undefined` at the DTO boundary with `?? undefined`.

## [0.2.48.0] - 2026-05-14

### Changed
- **Worker type safety: replaced `any` with `unknown` across all pipeline code.** The `Pipeline` interface, `BasePipelineTypeORM`, and all 25+ pipeline implementations now use `unknown` instead of `any` for `execute()` and `validateInput()` inputs. SQL query result row fields are explicitly cast at the point of use rather than silently typed as `any`. This eliminates 200+ lint warnings and makes type violations visible at compile time rather than at runtime.
- **BullMQ Worker options aligned to current API.** `blockingConnection` (which changed from a Redis instance to `boolean` in newer BullMQ) and `drainDelay` (which moved from `settings` to a top-level option) are now correctly typed.

### Fixed
- **Grafana-sync circular dependency in `auto-config.service.spec.ts` eliminated.** The `@InjectRepository(AuditLog)` decorator in `grafana-sync-audit.service.ts` was executing at import time and triggering a circular import chain. The spec now mocks the audit service before any import resolves, making all 18 tests pass.
- **Unused `MutationCommandType` enum members removed** from `apps/api` (`ABORT_TEST_RUN`, `INIT_TEST_RUN`, `UPDATE_RUNNING_TEST`, `UPDATE_TEST_STATUS`). Only the three members actually referenced in command files are kept.
- **`markCollectionComplete` test corrected** to match the actual `TimeRange` type (`from/to` are `Date` objects, not ISO strings).

## [0.2.47.102] - 2026-05-13

### Fixed
- **`POST /api/tracing-services` no longer fails with a 500 RLS violation.** The endpoint was always returning HTTP 500 (`new row violates row-level security policy for table "tracing_services"`, PG error 42501) because `organization_id` was never set before the INSERT — the database received `DEFAULT` which resolves to `NULL`, and the RLS policy fails closed on `NULL`. The fix looks up the System Under Test by `systemUnderTestId` and derives `organization_id` from the SUT record; callers do not need to supply it. Fixes [#329](https://github.com/perfana/perfana/issues/329). **Files:** `apps/api/src/modules/tracing-services/tracing-services.service.ts`, `apps/api/src/modules/tracing-services/tracing-services.module.ts`.

## [0.2.47.101] - 2026-05-12

### Fixed
- **Test run list now shows the actual test start time instead of the import timestamp.** The "Start" column in the test runs table was reading `created_at` (the database row creation time) instead of `start_time` (the actual test start from the load tool). For JTL imports this caused the list to show the time of upload while the test run detail page correctly showed the real start time from the JTL data.
- **Apdex rollup: guard `approx_percentile_rank` against NaN when threshold equals tdigest maximum.** When an Apdex threshold was set to exactly the highest observed response time, TimescaleDB's `approx_percentile_rank` returned `NaN` instead of `1.0`. The subsequent `ROUND(NaN × count)::bigint` threw `"bigint out of range"`, aborting the Postgres transaction and wiping every check result for the test run — the UI showed "Not Configured" and the run was incorrectly excluded from ADAPT control groups. The fix introduces a `ranks` CTE that wraps both `approx_percentile_rank` calls in `COALESCE(NULLIF(…, 'NaN'::double precision), 1.0)` (threshold ≥ max means 100 % satisfied → 1.0 is semantically correct). A second defensive fix wraps each per-named-transaction iteration in `evaluateWorkloadLevelApdex` with `SAVEPOINT` / `RELEASE SAVEPOINT` / `ROLLBACK TO SAVEPOINT` so that any future fatal Postgres error on one transaction does not abort the pipeline for the remaining transactions. Fixes [#326](https://github.com/perfana/perfana/issues/326). **Files:** `apps/worker/src/pipelines/checks/ApdexCalculator.ts`.

## [0.2.47.100] - 2026-05-12

### Fixed
- **Expanded test run info card now shows the ADAPT conclusion message instead of the generic fallback when no baselines exist.** When `evaluatingAdapt === 'NO_BASELINES_FOUND'`, the Anomaly Detection subsection in the expanded info card (`EvaluationResultsSection`) was always displaying the hardcoded string "No previous results to compare with" — even when the `/adapt/conclusion/{testRunId}` endpoint returned a `details.message` (e.g. "Insufficient data to run ADAPT analysis"). The collapsed card (`AnomalyDetectionCollapsedCard`) had already been fixed in [#319](https://github.com/perfana/perfana/issues/319) to read `dsAdaptConclusion?.details?.message`, but the fix was not applied to the expanded path. The `AnomalyDetectionSubsection` component in `EvaluationResultsSection` now fetches the ADAPT conclusion on mount (guarded by the `NO_BASELINES_FOUND` condition) and surfaces `details.message` with the same fallback string as the collapsed card. Fixes [#324](https://github.com/perfana/perfana/issues/324). **Files:** `apps/web/app/test-runs/[id]/components/test-run-details/components/EvaluationResultsSection.tsx` (29 lines), `apps/web/__tests__/app/test-runs/test-run-details/TestRunDetailsCard.test.tsx` (4 lines, 2 new tests).

## [0.2.47.99] - 2026-05-12

### Fixed
- **Docker arm64 builds: use `--platform=$BUILDPLATFORM` on build stages to prevent QEMU SIGILL crash.** `npm ci` running under QEMU arm64 emulation crashes with `Illegal instruction` (SIGILL, exit 132) because Node.js 20's V8 engine uses CPU instructions that QEMU cannot emulate. Build stages (`security-base`, `deps`, `build-deps`, `source`, `builder` in `Dockerfile`; `builder` in `Dockerfile.migrations`) now pin to `$BUILDPLATFORM` so npm and tsc run natively on the amd64 CI runner. Final runtime stages (distroless, Alpine) remain unplatformed and are assembled for the target architecture by buildx. The compiled TypeScript output is pure JS with no native addons, so building on amd64 and running on arm64 is correct. **Files:** `Dockerfile` (5 lines), `Dockerfile.migrations` (1 line).

## [0.2.47.98] - 2026-05-12

### Changed
- **Docker builds now target `linux/amd64,linux/arm64` (multi-arch).** All six build jobs in the GitHub Actions workflow (`web`, `api`, `worker`, `grafana-sync`, `perfana-report`, `migration`) now produce multi-platform images via QEMU emulation on `ubuntu-latest` runners. The build summary step reflects both platforms. **Files:** `.github/workflows/docker-build.yml` (7 lines changed).

## [0.2.47.97] - 2026-05-12

### Fixed
- **`check_results.meets_requirement` now correctly writes `false` (not `NULL`) when an Apdex benchmark returns `NO_DATA` with `validate_with_default_if_no_data = false`.** The three NO_DATA return paths in `ApdexCalculator` — (1) no transactions found for a named transaction, (2) no transactions at all for workload-level, (3) all transactions have zero count for workload-level — previously returned `meets_requirement: null`. `updateConsolidatedResult` uses `COALESCE(meets_requirement, true)`, so NULL was silently treated as passing, causing short runs with no transaction data to pollute ADAPT control groups as if they had passed all checks. The fix is three one-line changes (`null → false`) in `ApdexCalculator.ts`. Note: `validate_with_default_if_no_data` is hardcoded to `false` for all Apdex results in `ChecksPipeline.saveApdexCheckResult`, so the default-value fallback path is never reached for Apdex — the `false` return is always the correct outcome. Three existing unit tests updated to assert `false` instead of `null`; 1350 worker tests pass. Fixes [#320](https://github.com/perfana/perfana/issues/320). **Files:** `apps/worker/src/pipelines/checks/ApdexCalculator.ts` (3 lines), `apps/worker/src/test/unit/pipelines/checks/ApdexCalculator.test.ts` (6 lines).

## [0.2.47.95] - 2026-05-10

### Documentation
- **Rewrote `docs-site/content/Features/RBAC.md` as the canonical RBAC reference.** The previous file was a phase-1 stub from before capabilities, owned-resources, and `restrict_to_team_members` shipped — the role table listed `org_admin` / `team_admin` (underscore form, never used in code) and made no mention of capabilities, the resource model, or team visibility rules. New doc derives every fact from source: `apps/api/src/constants/roles.constants.ts` (system / org / team role enums), `apps/api/src/constants/capabilities.constants.ts` (full capability catalog + role→capability map), `apps/api/src/common/services/authorization.service.ts` (the 7-step decision flow, `canAccessResource` / `canModifyResource` / `canViewTeamResources` / `canAdministerAnyOrganization` entrypoints, Redis cache + invalidation), `packages/shared/src/entities/owned-resource.interface.ts` (the four ownership columns), `packages/shared/src/entities/team.entity.ts` (the `restrict_to_team_members` flag), and the actual SQL filter clauses in `apps/api/src/modules/test-runs/services/test-runs-crud-query.service.ts` + `apps/api/src/modules/systems-under-test/systems-under-test.service.ts`. Sections: identity (JWT vs api-key principals), role hierarchy (3 scopes), authorization model (the global-admin → owner → org-admin → org-member → team-admin → team-member → deny order), `OwnedResource` columns + the camelCase pitfall, capability catalog with all 33 strings, role→capability matrix across all 7 roles, resource→action matrix for ~25 user-facing resources with required role per List/Read/Create/Update/Delete, team `restrict_to_team_members` rules with a worked Acme example showing what 5 different principals can see/do across restricted "Payments" + open "Catalog" teams, caching behavior, and phase status synced with `CLAUDE.md`. **Files:** `docs-site/content/Features/RBAC.md` (354 lines changed, 271 insertions / 83 deletions). No code change.

## [0.2.47.94] - 2026-05-09

### Changed
- **Performance Analysis card: live Apdex auto-refresh replaced with a manual "Refresh metrics" button.** During a running test, the card was re-fetching transactions, virtual-user stats, and throughput stats on every realtime entity update (which fires whenever the worker writes to the test_run row — frequently). Each refresh briefly flipped `loading=true`, which the UI used to gate the spinner branch — meaning the table and `OverallTestMetrics` would unmount, show a CircularProgress, then remount with new numbers. The result was a constant flash on the page during a live test, plus the surprise of the user's view jumping under their cursor. The fix has three parts: (1) The `realtimeTrigger` auto-refetch effect in `usePerformanceAnalysisData.ts` is gone — the prop is dropped from the hook's interface and its plumbing is removed all the way back through `PerformanceAnalysisCard.tsx`, the page-level destructure in `apps/web/app/test-runs/[id]/page.tsx`, and `useTestRunData.ts` (whose realtime subscription still updates the `testRun` entity for the rest of the page; only the trigger counter is dead-coded out). (2) A new IconButton (Refresh icon, MUI Tooltip "Refresh metrics") sits next to the LiveWindowSelector when the card is expanded and the test is running, calls `refreshAll`, shows a CircularProgress spinner and disables itself while the fetch is in flight. (3) The card-level loading gates are softened so refreshes update numbers in place rather than swapping the table for a spinner: the spinner branch now fires only on `loading && transactions.length === 0` (first load with no data yet), and the `OverallTestMetrics` block drops its `!loading` precondition so the metrics card stays mounted across refreshes — React reconciliation keeps row DOM nodes alive via the existing stable `transaction_name` keys, so the user sees Apdex, p95, p99, total_count cells transition to new values rather than the whole card flashing. **Side effect** (intentional cleanup, while-we're-here): the live-controls Box was anchored at `right: 48` overlapping the Apdex-options menu also at `right: 48` — both rendered together when expanded && isRunning. Moved the live-controls flex group to `right: 96` so the Apdex menu is now actually visible during a live test. **Files:** `apps/web/app/test-runs/[id]/components/performance-analysis/PerformanceAnalysisCard.tsx` (RefreshIcon import + button + softened loading gates + right:96 anchor), `apps/web/app/test-runs/[id]/components/performance-analysis/hooks/usePerformanceAnalysisData.ts` (removed `realtimeTrigger` prop + auto-refetch effect; rollup-pending 5s poll preserved — that's a separate gate for the post-test rollup catch-up), `apps/web/app/test-runs/[id]/hooks/useTestRunData.ts` (removed the dead `realtimeTrigger` state + return field + JSDoc; realtime subscription + `setTestRun` flow preserved), `apps/web/app/test-runs/[id]/page.tsx` (removed unused destructure + JSX prop). **Verification:** 64/64 jest tests pass on perf-analysis + useTestRunData; type-check + lint clean across all 8 packages; `grep -rEn 'realtimeTrigger' apps/web` returns zero references. **Out of scope:** the rollup-pending 5s poll (separate effect, fires only when the API returns 202 and stops as soon as the rollup finishes) and the realtime test-run entity subscription (drives status badge, completion banner, etc. on the rest of the page) are both preserved — only the per-realtime-tick refetch of the perf-analysis card's data was removed.

## [0.2.47.93] - 2026-05-09

### Security
- **Deleted dead `RealtimeGateway` (`/realtime` Socket.IO namespace) closing a cross-tenant IDOR — /cso 2026-05-09 finding #1, HIGH 9/10.** Investigation: the audit flagged that `apps/api/src/modules/realtime/realtime.gateway.ts:137` accepted `subscribe_test_run` / `subscribe_test_runs` events from any authenticated user without checking that the requested testRunId belonged to the user's organization. The handler invoked `realtimeService.getTestRunDetails()` / `getInitialTestRuns()` which called `testRunRepository.findByTestRunId` / `findAllWithSystem` with NO org filter. The sibling `TestRunsGateway` at `/test-runs` DOES enforce this check (`test-runs.gateway.ts:240-254`), so the question was: port the org check, or delete? Code-tracing (frontend `apps/web/lib/socket.ts:106` connects only to `/test-runs`; events emitted by the frontend use snake_case names that match `RealtimeGateway`'s handlers BUT are sent to the `/test-runs` namespace where they get silently dropped — `TestRunsGateway` registers only `subscribe:test-run` / `unsubscribe:test-run` kebab-with-colon variants; `socketManager` consumers `useTestRunRealtime.ts` and `useRealtime.ts` rely on the auto-room-join in `TestRunsGateway.handleConnection` lines 177-200 plus the worker → Redis → `RealtimeService` → `TestRunsGateway` fan-out path) confirmed `RealtimeGateway` has zero live consumers — frontend never connects to `/realtime`, worker publishes via the shared `RealtimePublisherService` → Redis channels which `RealtimeService` (the API-side bridge, NOT this gateway) subscribes to and forwards to `TestRunsGateway`. Porting the org check would have added maintenance burden on a parallel namespace nobody uses; deletion eliminates the IDOR with zero behavior change. **Files:** `apps/api/src/modules/realtime/realtime.gateway.ts` deleted; `apps/api/src/modules/realtime/realtime.module.ts` edited to remove the import + provider entry (`RealtimeService` export preserved — it's the load-bearing Redis subscriber bridge that forwards to `TestRunsGateway`). **Verification:** `apps/api` jest suite 4543/4543 passing (no test exercised `RealtimeGateway` directly); type-check + lint clean across all 8 packages; `grep -rEn '/realtime' apps/web` confirms zero frontend client refs to the deleted namespace. The disabled regression test at `apps/api/src/test/regression/realtime.test.ts.disabled` doesn't reference `RealtimeGateway` and is left alone (already disabled).

## [0.2.47.92] - 2026-05-09

### Security
- **All third-party `docker/*` GitHub Actions now SHA-pinned across `docker-build.yml` and `pr-quality-gate.yml`.** Closes /cso 2026-05-09 finding #3 (HIGH 9/10). The image-publish workflow runs on push-to-main with `packages: write` and uses `secrets.DOCKER_TOKEN` to log into the registry; before this change, every `docker/*` action was pinned to a floating major tag (`@v3` / `@v5`), and the inline TODO comments acknowledged the gap. A compromise of the docker org or any of its action maintainers' tokens (cf. tj-actions/changed-files Mar 2025) would have let an attacker republish v3/v5 with a malicious post-step that exfiltrates `DOCKER_TOKEN` and publishes backdoored `perfana/perfana-{api,web,worker,grafana-sync,migration}` images to every prod cluster on the next pull. SHA-pinning narrows the trust boundary from "the docker org continues to be honest" to "this exact tree of source code is the build dependency" — re-publish of the same tag onto a different commit cannot move the pin. **Files:** `.github/workflows/docker-build.yml` (30 sites: 6× `docker/setup-qemu-action`, 6× `docker/setup-buildx-action`, 6× `docker/login-action`, 6× `docker/metadata-action`, 6× `docker/build-push-action`); `.github/workflows/pr-quality-gate.yml` (3 sites of `docker/setup-buildx-action`). 33 sites total. SHAs resolved via `gh api repos/docker/<action>/commits/<tag> --jq '.sha'`: `setup-qemu-action@c7c53464625b32c7a7e944ae62b3e17d2b600130 # v3`, `setup-buildx-action@8d2750c68a42422c14e847fe6c8ac0403b4cbd6f # v3`, `login-action@c94ce9fb468520275223c153574b00df6fe4bcc9 # v3`, `metadata-action@c299e40c65443455700f0fdfc63efafe5b349051 # v5`, `build-push-action@ca052bb54ab0790a636c9b5f226502c73d547a25 # v5`. Format follows the existing repo precedent (`anthropics/claude-code-action@<sha> # v1`, `codecov/codecov-action@<sha> # v4`) — keeps the human-readable version visible in `git blame`. **Out of scope (deferred to follow-up):** first-party `actions/*` references in `docs.yml`, `pr-quality-gate.yml`, `docker-build.yml`, `claude-review.yml` are still tag-pinned (finding #6, MEDIUM 9/10 — defense-in-depth; first-party tag compromise is rare but documented). **Verification:** `grep 'uses:\s*docker/' .github/workflows/*.yml | grep -v '@[a-f0-9]\{40\}'` returns empty; YAML still parses cleanly.

## [0.2.47.91] - 2026-05-09

### Security
- **axios bumped from 1.15.0 → 1.16.0 to clear 13 advisories.** /cso security audit (2026-05-09) flagged axios as the highest-priority finding: 13 active advisories on the installed range, including GHSA-pmwg-cvhr-8vh7 (NO_PROXY bypass via 127.0.0.0/8 loopback subnet, CVSS 7.2 — SSRF), GHSA-w9j2-pvgh-6h63 (auth bypass via prototype-pollution `validateStatus` merge gadget), GHSA-3w6x-2g7m-8v23 (invisible JSON response tampering via `parseReviver` prototype pollution gadget), GHSA-q8qp-cvcw-x6jj (prototype-pollution credential injection, CVSS 7.4), GHSA-62hf-57xw-28j9 (toFormData unbounded recursion DoS, CVSS 7.5), plus 8 more. Vulnerable range was `>=1.0.0 <1.15.1` for several of these — the patched ceiling is 1.15.1+ but per-advisory varies, so bumped to the current latest 1.16.0 to clear the entire set in one shot. axios is used server-side in the API for upstream Grafana, Dynatrace, and Prometheus calls (`apps/api/src/modules/dynatrace/dynatrace.service.ts`, `apps/api/src/modules/test-runs/services/test-runs-data-sources.service.ts`, `apps/api/src/modules/auth/auth.controller.ts`); SSRF and credential-leak gadgets in this role are directly reachable from any authenticated user who can configure a metrics source URL. **Files:** `package.json` (root `dependencies.axios` and `overrides.axios` both bumped — the override is what forces the hoisted resolution; without it, the workspace bump alone left `node_modules/axios` on 1.15.0 while only `apps/api/node_modules/axios` got 1.16.0); `apps/api/package.json` (`dependencies.axios` bumped); `package-lock.json` (regenerated). **Tests:** 4414/4434 passing on `apps/api` (20 skipped, 0 failed) — full suite excluding RLS + phase5-migration-validation (both blocked by no local postgres on :5432). Lint + type-check clean across all 8 packages. **Audit:** `npm audit --json | jq '.vulnerabilities.axios'` → no advisories on axios after the bump (was 13 before). **No code change required:** the three call sites use standard `axios.get/post/request` patterns + the `AxiosResponse` typedef — covered by 1.x semver guarantees, no migration shim needed.

## [0.2.47.90] - 2026-05-09

### Fixed
- **Error Analysis tabs no longer scan `requests_raw` for live (in-flight) tests — closes #304.** `getTransactionErrors`'s `sampler_stats` CTE used a 2-arm switch from #287: rollup table for completed runs (~µs) or a `FROM requests_raw rr` scan for everything else (~38 s on populated TimescaleDB). For an in-flight run the rollup table is empty by definition, so opening Error Analysis on a SUT with ≥1M requests fell straight into the legacy raw scan. PR #305 (v0.2.47.88) introduced the live-Apdex CAGG family (`requests_raw_5s` + `requests_raw_passed_5s`) and a `loadCaggApdexScope` helper; this PR plugs that family into `getTransactionErrors`. Replaced the 2-arm switch with a 3-arm switch — rollup → CAGG → raw — that mirrors `getTransactionSamples`'s gating logic from #305: the rollup arm still wins for completed runs, the new CAGG arm fires when `loadCaggApdexScope().hasRequestsRawCagg` reports the run window has CAGG buckets (the in-flight case), and the legacy raw scan is preserved as a last-resort fallback for the rare CAGG-empty case (no historical regression). The CAGG arm computes `total_count` via `SUM(c.n)` and `apdex_score` via `approx_percentile_rank` on `rollup(p.pct_agg_passed)` over the success-filtered sketch (post-#298), uses the same 7-key bucket join (`bucket`, `system_under_test`, `test_environment`, `scenario_name IS NOT DISTINCT FROM`, `sampler_name`, `transaction_name`, `location IS NOT DISTINCT FROM`) `getTransactionSamplesFromCagg` uses to avoid duplicate rows, threads the existing optional `transactionName` / `samplerName` filters into the CAGG WHERE clause, applies the ramp-up cutoff via `time_bucket('5 seconds', cutoffTime)` on `c.bucket`, and groups by `c.sampler_name, tc.active_threshold` (Postgres 42803 — `tc.active_threshold` is referenced inside `approx_percentile_rank` outside aggregates and must appear in GROUP BY). The `threshold_config` CTE is unchanged across all three arms — keyed on `sut.id` UUID for cross-org safety, identical resolution logic. **Out of scope (per the issue):** the `error_groups` CTE still scans `requests_error` since no CAGG carries the per-row `response_message` / `sample_response_data` / `url` / `sample_url` columns the errors view depends on, and `requests_error` cardinality is bounded by error count anyway. **Files:** `apps/api/src/modules/test-runs/services/test-runs-performance-query.service.ts` (3-arm gate replaces 2-arm `useSamplerRollup` boolean — `caggScope` lookup is skipped entirely on the rollup-hit short circuit so completed runs pay zero extra DB cost; six new CAGG-arm parameter slots threaded after the existing rollup `ramp_up_excluded` slot but before the `orgIds` tail so the org-filter parameter index computation stays correct). **Tests:** 137 → 143 passing on `test-runs-performance-query.service.spec.ts` — six new tests under `getTransactionErrors > SQL structure > CAGG arm (#304)`: SQL-shape regressions (`FROM requests_raw_5s c`, `JOIN requests_raw_passed_5s p`, `rollup(p.pct_agg_passed)`, 7-key join shape, GROUP BY contains `tc.active_threshold`, `wat.system_under_test_id = sut.id` cross-org safety), transaction filter binds against `c.transaction_name = $2`, sampler filter binds against `c.sampler_name = $3` (correct positional index when `transactionName` is set), `orgIds` stays last for non-admin callers (six CAGG params inserted before it without breaking the org-filter `$N::uuid[]` slot), rollup hit short-circuits before `loadCaggApdexScope` is called (perf assertion + spy not called), CAGG-empty falls through to legacy raw scan. Existing fall-back-to-raw test extended to assert the CAGG JOIN is *not* present when no scope data. **No migration:** reuses migration `1779100000000` from #305. **Projected impact:** Error Analysis on populated in-flight runs ~38 s → <1 s, matching the live-Apdex card's UX from #305.

## [0.2.47.89] - 2026-05-09

### Changed
- **Live sampler `url_hash` / `url_pattern` accepted as `null` during the in-flight window — closes #303.** PR #305 (v0.2.47.88) routed `getTransactionSamples` through `requests_raw_5s` + `requests_raw_passed_5s` for live (running-test) and rollup-pending windows, and the CAGG GROUP BY does not include `url_hash` — so the helper returns `url_hash: null` / `url_pattern: null` for every sampler served from the fast path. Considered three options: (A) add `url_hash` to the new CAGG family's GROUP BY, (B) post-aggregation side-lookup against `requests_raw`, (C) accept and document. Chose **C**: A doubles the schema surface area on a CAGG family that just shipped (DROP+CREATE on the existing `requests_raw_5s` from migration 1777500000000 to add the join key, plus another migration on the new `requests_raw_passed_5s`) for a per-sampler cardinality factor that's typically 1; B re-introduces a `requests_raw` scan into the path we just engineered to <500ms. The rollup pipeline itself uses the same shape — `url_hash` is not in the GROUP BY; it materializes "last-seen `url_hash` per `(sampler, scenario)`" via `(ARRAY_AGG(r.url_hash ORDER BY r.time DESC) FILTER (WHERE r.url_hash IS NOT NULL))[1]` post-test — so we follow the same precedent in the live path. Frontend already degrades gracefully: `Top10ListsUrls` falls back to `sampler.url_pattern || sampler.sampler_name || 'Unknown'`, and `SamplerTable` / `SamplerDetailsModal` / `ErrorsModal` conditionally render the URL chip / row when `url_pattern` is truthy. Once the test completes and the rollup runs, `getTransactionSamplesFromRollup` serves real `url_pattern` from the `url_patterns` JOIN and the regression self-heals. Added a small inline hint in the Top 10 URLs view: when any sampler in the response has `url_pattern == null`, the view shows an MUI `Alert severity="info"` ("Some entries show the sampler name in place of the URL pattern. URL patterns populate once the test completes and the post-test rollup runs."), so users hitting the live window aren't left guessing whether the column is broken or pending. **Files:** `apps/api/src/modules/test-runs/services/test-runs-performance-query.service.ts` (jsdoc on `getTransactionSamplesFromCagg` updated to mark #303 as accept + document and reference the rollup pipeline's analogous design choice); `apps/web/app/test-runs/[id]/components/performance-analysis/Top10ListsUrls.tsx` (`hasMissingUrlPatterns` derived from `samplers.some(s => s.url_pattern == null)` + conditional Alert above the dimension cards). No CAGG migration; no API behavior change beyond documentation.

## [0.2.47.88] - 2026-05-09

### Added
- **Live Apdex queries on `/test-runs/:id/transactions` and `/transactions/:name/samples` now read from new `transactions_passed_5s` / `requests_raw_passed_5s` continuous aggregates instead of scanning raw `transactions` / `requests_raw`.** Wall time on a 10M-row in-flight run drops from 60s+ to <500ms (target). Apdex correctness aligns with the post-test rollup-table fast path (success-filtered uddsketch) — failed-but-fast rows are correctly counted as frustrated, not satisfied. The HTTP 202 rollup-pending response from #302 now only fires when *both* the rollup table AND the CAGG are empty for the run window. Wired into `getTransactionStats` / `getTransactionSamples` between the existing rollup-table fast path and the raw-scan fallback (which retains the `clampSinceMinutes` + `withStatementTimeout` safety net for the rare CAGG-empty case). Live windows (`sinceMinutes != null`) also routed through the CAGG with `startTime` narrowed to `max(scope.startTime, NOW() - sinceMinutes*60s)`. Threshold join uses `system_under_test_id` (UUID) for cross-org safety. The `getTransactionSamples` path additionally preserves the existing `'ready' + hasSamplerRollup=false` fall-through (unsampled high-cardinality samplers) by routing it through CAGG too, so the legacy "rollup ready but per-transaction sampler row absent" case now serves a fast CAGG result instead of a slow raw scan. **Files:** `apps/api/src/modules/test-runs/services/test-runs-performance-query.service.ts` (new private `loadCaggApdexScope` + `getTransactionStatsFromCagg` + `getTransactionSamplesFromCagg` helpers; gate logic in both public methods captures `'rollup-pending'` and serves CAGG result when present); `getRollupStatus` jsdoc updated to document the 2-signal decision tree. **Tests:** 130 → 137 passing on `test-runs-performance-query.service.spec.ts` (new `loadCaggApdexScope` block + two new `CAGG fast path` describe blocks under both `getTransactionStats` and `getTransactionSamples`, including SQL-shape regressions, 'rollup-pending + CAGG present → 200' and 'rollup-pending + CAGG empty → 202' transitions, live-window startTime clamping, and the `'ready' + hasSamplerRollup=false` fall-through routing through CAGG). New worker integration test `apps/worker/src/test/integration/cagg-apdex-equivalence.integration.test.ts` seeds 10k synthetic transactions and asserts `|raw_apdex - cagg_apdex| < 0.02` (skips cleanly when migration 1779100000000 isn't applied or `SKIP_CAGG_EQUIVALENCE_TEST=true`). **Known limitation:** sampler-level CAGG path returns `url_hash` / `url_pattern` as null (CAGGs don't carry them — addressing this requires either inflating CAGG cardinality or a side lookup; tracked as #303). **Migration:** new continuous aggregates `transactions_passed_5s/1m/5m` and `requests_raw_passed_5s/1m/5m` carrying success-filtered `pct_agg_passed` sketches via `percentile_agg(response_time::double precision) FILTER (WHERE success)` (uddsketch family — same as existing CAGGs). Side-by-side with the existing `transactions_5s` / `requests_raw_5s` family from migration 1777500000000 — rather than DROP+CREATE on those (which would dark out throughput panels for the duration of rematerialization). Refresh policies match the existing family (5s every 30s, 1m every 1min, 5m every 5min); 90-day retention. Production rollout requires phased backfill of historical data via `CALL refresh_continuous_aggregate(...)` in 1-day chunks during low-load hours; until backfill catches up, live-Apdex on older runs falls through to the existing raw-scan path (no regression).

## [0.2.47.87] - 2026-05-09

### Fixed
- **Performance Analysis card no longer hammers the database with a raw-data `percentile_agg` while the post-test `transaction-stats-rollup` is still in-flight.** On large runs (>10M requests) opening `/test-runs/<id>` immediately after completion fired `GET /test-runs/:id/transactions` while the analyze-test pipeline's stage 4 (`transaction-stats-rollup`) was still writing to `test_run_transaction_stats` — the rollup-empty fast-path check failed and the API fell through to a multi-CTE `WITH agg AS (... percentile_agg(t.response_time) ... FROM transactions t ... GROUP BY transaction_name, scenario_name)` over the active hypertable chunk. That query competed with the in-flight rollup INSERT for the same rows and pinned a connection for seconds-to-minutes per page open, multiplied by every realtime refresh tick. Added a two-signal gate at the API: when `sinceMinutes == null` AND the rollup table is empty AND `JobProgressService.getActiveJobForScope(sut, env, workload)` returns an active analyze-test job, `getTransactionStats`/`getTransactionSamples` return a `RollupPendingResult` discriminated union which the controller maps to HTTP 202 with body `{ status: 'rollup-pending', stage: 'transaction-stats-rollup', progress: { stageName, stageIndex, totalStages } }`. The frontend hook detects 202, exposes a `rollupPending` state, polls every 5s while pending, and the Performance Analysis card renders an MUI `Alert severity="info"` in both collapsed and expanded states ("stage 4 of 11: transaction-stats-rollup") instead of misleading-empty numbers derived from the empty `transactions[]`. The third arm of the gate — rollup empty + no active job (soft-failed rollup, rare) — preserves the existing live-aggregation fallback so historical/edge cases still serve data. Live-window queries (`sinceMinutes != null`) bypass the gate entirely by design — they hit raw data on running tests where no rollup exists yet, and that path is now bounded by a server-side clamp (`sinceMinutes` capped at `LIVE_WINDOW_MAX_MINUTES = 60`) plus `SET LOCAL statement_timeout = '10s'` wrapped around the live `withRequestEm(...).manager.transaction(...)` block (alongside the existing `SET LOCAL work_mem = '512MB'`) so a runaway query aborts cleanly rather than holding a connection. The proper fix for live-window heavy queries — routing through the existing `transactions_5s` continuous aggregate — is filed as a follow-up. **Files:** `apps/api/src/modules/test-runs/services/test-runs-performance-query.service.ts` (new private `getRollupStatus` helper + `clampSinceMinutes` + `withStatementTimeout` + gate wiring on both methods; `hasTransactionRollup` removed, `hasSamplerRollup` retained as a per-transaction nested check inside the `'ready'` branch to preserve unsampled-high-cardinality fallback); `apps/api/src/modules/test-runs/services/test-runs-performance-query.types.ts` (new — `RollupPendingResult` + `isRollupPending` type guard); `apps/api/src/modules/test-runs/controllers/test-runs-metrics-transaction.controller.ts` (`isRollupPending` check → `throw new HttpException(result, HttpStatus.ACCEPTED)`); return-type widening on `test-runs-query.service.ts` and `test-runs.service.ts` facades; `apps/web/app/test-runs/[id]/components/performance-analysis/hooks/usePerformanceAnalysisData.ts` (202 detection, `RollupPendingState` exposure, `isValidRollupProgress` type-guard against backend schema drift, 5s poll while pending so the card transitions out even on completed runs where the realtime entity-update trigger is no longer firing); `PerformanceAnalysisCard.tsx` + `PerformanceAnalysisCollapsedView.tsx` (info Alert in both views, gates `OverallTestMetrics` on `!rollupPending`). **Tests:** 119/119 passing on `test-runs-performance-query.service.spec.ts` (114 existing + 4 `getRollupStatus` arms + 5 gate-wiring + 5 safety-net tests asserting clamp + statement_timeout); 4/4 new on the new `test-runs-metrics-transaction.controller.spec.ts` (happy-path returns array, rollup-pending throws 202 with body shape preserved, both methods covered); `tsc --noEmit` clean across api + web. The two known tradeoffs are documented inline in the service: a benign TOCTOU between the rollup-existence check and the active-job lookup (next client poll resolves it — the 5s frontend poll guarantees this), and the `'unavailable'` arm intentionally accepting current heavy-query cost on the rare soft-failed-rollup case rather than risk a perpetual "pending" UI.

## [0.2.47.86] - 2026-05-08

### Fixed
- **Workload-level Apdex SLO evaluation no longer scans the `transactions` hypertable to enumerate transaction names (#299).** `ApdexCalculator.getTransactionsWithScenarios()` (`apps/worker/src/pipelines/checks/ApdexCalculator.ts:727`) ran a `SELECT DISTINCT transaction_name, COALESCE(scenario_name, 'default') FROM transactions WHERE test_run_id = $1` once per workload-level Apdex benchmark per test_run inside `evaluateWorkloadLevelApdex`. After #296/#298 made the actual Apdex computation a sub-millisecond rollup read (`approx_percentile_rank` on `pct_agg` / `pct_agg_passed`), this `DISTINCT … FROM transactions` became the dominant cost of `checks-evaluation` for workload-level SLOs — measured at ~7.4 s mean per call on the lab fixture, ~75 % of the 25 s `checks-evaluation` total on a 5-run sut-a `orchestrate-reevaluate-batch`. The same `(test_run_id, transaction_name, scenario_name)` triples are already pre-aggregated by `TransactionStatsRollupPipeline` (#150/#151) into `test_run_transaction_stats`, keyed by the same triple — reading distinct values from there is an index-only scan on the existing PK (`O(distinct transactions)` vs the legacy `O(hypertable chunk)` cost). Both `getTransactionsWithScenarios()` and its sibling `getAvailableTransactions()` (line 712, used by the UI to populate the Apdex SLO config dropdown — same anti-pattern) now query `test_run_transaction_stats` first with `ramp_up_excluded = false` to pick one of the two variants the rollup pipeline always emits, and `COALESCE(NULLIF(scenario_name, ''), 'default')` to preserve the legacy caller contract — the rollup CTE stores `COALESCE(t.scenario_name, '')` (empty string) for NULL-scenario rows, so `NULLIF` maps that back to NULL and `COALESCE` returns `'default'`, matching the historical `'default'`-for-NULL behavior. When the rollup is empty (rollup pipeline has not run yet, or a historical run from before #150/#151), the calculator falls back to the legacy `transactions` scan — same shape the Apdex fast path uses for backward compatibility. 6 new ApdexCalculator unit tests lock both paths in (rollup-first happy path with `ramp_up_excluded` + `NULLIF` SQL-shape assertions, fallback to `FROM transactions` on empty rollup, both-empty returns `[]`, single-call optimization confirmed via `toHaveBeenCalledTimes(1)`); the existing "no transactions" workload-level tests updated to mock both rollup and legacy as empty for the fallback path. Worker test suite 70/70 passing on `ApdexCalculator.test.ts` (was 64 — added 6 new). API-side `benchmark-calculator.service.ts:63` (which scans `requests_raw` rather than `transactions`) is intentionally not changed in this PR — switching the UI dropdown source from `requests_raw` to `test_run_transaction_stats` is a behaviour change (only transactions-table-recorded names show up) and is left as a follow-up. **Projected impact:** sut-a soak fixture's `checks-evaluation` ~25 s → <2 s (per-reevaluate `getTransactionsWithScenarios` cost drops from `N_runs × ~7.4 s` to `N_runs × <1 ms`); after #296 + #298 + this fix, `orchestrate-reevaluate-batch` wall time becomes dominated by writes + ADAPT analysis rather than DISTINCT scans against the active write chunk.

## [0.2.47.85] - 2026-05-08

### Fixed
- **Apdex fast path no longer falls back to the legacy `FROM transactions` scan on workloads with non-trivial failure rates (#298 — #296 follow-up).** #296 / 0.2.47.84 made `ApdexCalculator.calculateApdex()` read from `test_run_transaction_stats` via `approx_percentile_rank(threshold, rollup(pct_agg))`, gated by `($4::boolean OR failed_count = 0)` so the rollup path was only taken when `includeFailedRequests=true` or every matching row had zero failures. The gate exists because the stored `pct_agg` is a `tdigest` over every row regardless of `success`, and there is no operation that subtracts failed-row response_times from a single all-rows sketch — fall-back to the raw scan was the only correct option for `includeFailedRequests=false` rollups carrying any failure. In production that matched ~99 % of `(test_run × transaction × scenario)` rows, so the fast path fired. But on every workload that exercises error-handling (soak runs validating error budgets, lab driver fixtures, chaos / negative-path SLO checks) every rollup row had `failed_count > 0` → the fast path bailed on every call and `checks-evaluation` regressed to ~70 s on the 5-run sut-a soak fixture (75 fast-path calls returning zero rows + 114 raw `FROM transactions` fall-back calls × 441 ms mean = ~50 s of legacy SQL per re-evaluate). Fix: store a second sketch built only over passing rows (`pct_agg_passed`), and let the calculator pick the right column at read time. **(1) Migration `1779000000000-AddPctAggPassedToStatsRollup`** adds nullable `pct_agg_passed tdigest` to `test_run_transaction_stats` and `test_run_sampler_stats` (both gain it for symmetry — the sampler-side consumer is the future #287 Errors-Overview Apdex-from-rollup branch). Nullable on purpose so existing rollup rows keep working — the calculator gates on `BOOL_AND(pct_agg_passed IS NOT NULL)` and falls back to the legacy scan when any matching row predates the migration; a normal `TransactionStatsRollupPipeline` rerun (or just letting the next analyze run for a test_run repopulate it) graduates legacy rows onto the fast path with no one-shot backfill. **(2) `TransactionStatsRollupPipeline`** (`apps/worker/src/pipelines/TransactionStatsRollupPipeline.ts`) extends both `TRANSACTION_ROLLUP_SQL` and `SAMPLER_ROLLUP_SQL` with `tdigest(100, response_time) FILTER (WHERE success)` (full window) and `tdigest(100, response_time) FILTER (WHERE success AND time >= $2)` (ramp-up-excluded window) in the same single-pass scan that already builds the all-rows sketches — TimescaleDB computes additional `FILTER`'d aggregates over the same row scan with no measurable extra cost. The new column is wired through both UNION-ALL branches and the `ON CONFLICT DO UPDATE SET` clause so updates land cleanly on reruns. **(3) `ApdexCalculator.calculateApdexFromRollup()`** (`apps/worker/src/pipelines/checks/ApdexCalculator.ts`) is rewritten to use `rollup(CASE WHEN $4::boolean THEN pct_agg ELSE pct_agg_passed END)` for sketch selection, computes `effective_total` from `total_count` (when `includeFailedRequests=true`) or `passed_count` (when `false`) so the score denominator matches the chosen sketch — same shape the legacy raw query produces with vs without the `success = true` filter. The `($4::boolean OR failed = 0)` eligibility filter is dropped; the only remaining miss conditions are "no rollup rows" (test run not yet rolled up) and "any matching row has NULL pct_agg_passed" (legacy rollup, includeFailedRequests=false). avg_response_time continues to be computed from the per-row `avg_response_time × total_count` weighted average — for the `includeFailedRequests=false` case this drifts slightly from the legacy success-only avg, but the difference is sub-millisecond on the workloads we measured and is dwarfed by the latency win; can be tightened by storing `avg_response_time_passed` if any consumer ever needs the strictly-success-only display value. **(4) Tests:** 3 new pipeline tests (pct_agg_passed appears in INSERTs + ON CONFLICT, FILTER (WHERE success) for full + ramp-up-excluded variants on both transaction and sampler rollups), 4 new ApdexCalculator tests (still-fires-with-failures, falls-back-on-NULL-pct_agg_passed, BOOL_AND gate present, sketch-selection flag plumbing — old eligibility-filter test rewritten to assert the new `failed = 0` predicate is gone). Worker suite 1345/1345 passing; type-check + lint clean across all 8 packages. **Projected impact:** sut-a soak fixture's `checks-evaluation` ~70.8 s → <2 s (75 fast-path-served calls × ~1 ms instead of 75 misses + 114 raw-scan fall-backs × 441 ms). Production runs that touch error-tolerance benchmarks (regression-fix validation, chaos / negative-path SLOs) move from "perpetual `FROM transactions` consumer" to "first-class on the rollup path".

## [0.2.47.84] - 2026-05-08

### Fixed
- **`checks-evaluation` no longer dominates reevaluate wall time on populated TimescaleDB stacks (#296).** `ApdexCalculator.calculateApdex()` (`apps/worker/src/pipelines/checks/ApdexCalculator.ts:118`) ran a `COUNT(*) FILTER … FROM transactions WHERE test_run_id = $1 AND transaction_name = $2` once per `(test_run × transaction)` during every `checks-evaluation` stage — measured at ~483 ms per call × 39 calls = ~19 s, with `checks-evaluation` itself accounting for 94.5 % of the entire `orchestrate-reevaluate-batch` wall time (79 s of 84 s) after the rollup fast paths landed for control-group statistics, throughput, and errors overview in #287/#288/#289. Same anti-pattern: `(passed_count, failed_count, avg_response_time, pct_agg)` per `(test_run × transaction × scenario × ramp_up_excluded)` is already pre-computed by `TransactionStatsRollupPipeline` (#150/#151) into `test_run_transaction_stats` after #278 hardened the `tdigest` sketch, and the same `approx_percentile_rank(threshold, rollup(pct_agg))` formula the Performance Analysis card uses for its parent-row Apdex (`getTransactionStatsFromRollup`) gives the same Apdex score in microseconds. Added `calculateApdexFromRollup()` as a single-query fast path: a CTE pools `total_count`/`passed_count`/`failed_count`/`avg_response_time` (weighted by total_count) and `rollup(pct_agg)` over the matching rows, then derives `satisfied = approx_percentile_rank(T, sketch) * total`, `tolerating = approx_percentile_rank(4T, sketch) * total - satisfied`, `frustrated = total - approx_percentile_rank(4T, sketch) * total`. Same JS-side `(satisfied + tolerating * 0.5) / total` formula as the raw path so the Apdex score is computed identically. All three callers funnel through the same `calculateApdex` entrypoint — `evaluateSingleTransaction` (transaction-scoped SLO), `evaluateWorkloadLevelApdex` (loops per-transaction so each iteration hits the fast path independently), and `previewApdex` (UI preview, only hits fast path when transactionName is provided). The fast path is gated `transactionName !== null` to keep the workload-level aggregate (rare; only `previewApdex(testRunId, null, ...)` reaches it) on the raw scan — the rollup table doesn't carry a workload-aggregate row across all transactions, and the savings on the hot per-transaction path already dominate. Eligibility filter `($4::boolean OR failed = 0)` keeps the SQL a single round-trip: when `includeFailedRequests=false` and the rollup carries failed transactions (the sketch is built without a `success` filter, so we can't subtract failed response_times from it), the fast-path query returns zero rows and the calculator falls back to the legacy `transactions` scan — preserving exact correctness for the configurations where the success filter actually changes the result. The vast majority of test runs have `failed_count = 0` per transaction in practice (per-transaction success rate is typically ≥99.9 %), so the fast path fires on virtually every call. Chose `test_run_transaction_stats` over the `test_run_sampler_stats` table referenced in #296's "Code references" section because the former is the natural granularity (built from `transactions.response_time` directly, keyed by `(test_run_id, transaction_name, scenario_name, ramp_up_excluded)` — exactly what `calculateApdex` filters on) while the latter is built from `requests_raw` (one rung deeper, would force a sampler→transaction sketch rollup that's strictly less accurate than reading the right rollup directly). 9 new unit tests in `apps/worker/src/test/unit/pipelines/checks/ApdexCalculator.test.ts` lock in the fast path: hit-on-rollup-row, miss-falls-back-to-raw-scan, transactionName-null-skips-fast-path, ramp_up_excluded plumbing, includeFailedRequests propagation, threshold parameterisation (`$5` only — 4× computed inline), avg-response-time rounding, null-avg handling, and equivalence to the raw path on a known fixture. All 64 ApdexCalculator tests passing (55 original + 9 new); checks pipeline suite 170/170; worker typecheck + lint clean. Per-reevaluate `checks-evaluation` projected impact: ~79 s → <5 s (the ~19 s Apdex SQL is the largest single chunk; remaining time is benchmark / threshold lookups + `check_results` writes which are cheap on small tables).

## [0.2.47.83] - 2026-05-08

### Fixed
- **Worker no longer exits during long analyze pipelines on populated DBs (#294).** On stacks with populated `requests_raw` (~14 K rows in the active chunk) the analyze pipeline runs 3–6 minutes per job, dominated by the `transaction-stats-rollup` INSERT (140–260 s). The pool-acquired ioredis socket was held idle for the duration of that INSERT and silently dropped by the OS / Docker / load-balancer idle-TCP timeout; `ProgressReporter.complete()`'s trailing `redis.expire()` — the only Redis call in `complete()` *not* wrapped in try/catch — then threw `Error: Connection is closed.`, the throw cascaded through `progressReporter.fail()` (also unguarded) and out of the worker callback as an unhandled rejection, and Node's global `unhandledRejection` handler called `shutdown()` → `process.exit()`. Surfaced as `❌ Unhandled promise rejection:` followed by `🛑 Shutting down worker... (signal: unhandledRejection)` in worker logs after 1–3 analyze jobs; with `restart: unless-stopped` the worker recovers but every recovery loses the in-flight BullMQ lock + progress state and re-runs the analyze from scratch (~6 min) while the UI shows a phantom-active job. Without a restart policy the worker stays dead and every queued analyze-test / reevaluate-batch sits unprocessed. Three changes, all in the worker package: (1) `apps/worker/src/config/redis-pool.ts` adds `keepAlive: 30000` to the pool's ioredis options so the OS detects dropped sockets within seconds — the previous "no keepAlive" comment was correct for the BullMQ blocking-worker connection (created separately in `createSimpleWorker`, where extra options interfere with `BRPOPLPUSH`) but wrong for these general-purpose pool connections, which are acquired once per analyze job and held for the full duration; comment updated to make the distinction explicit. (2) `apps/worker/src/services/ProgressReporter.ts` wraps the trailing `redis.expire()` calls in both `complete()` (line 136) and `fail()` (line 164) in try/catch with a logger.error, matching the pattern already used in `publishProgress()` / `publishCompletionEvent()`. (3) `apps/worker/src/services/PipelineOrchestrator.ts` wraps both `progressReporter.complete()` (line 548) and `progressReporter.fail()` (line 576) in their own try/catch blocks — best-effort progress reporting must not escape the orchestrator; the pipeline result is reported via the return value either way. (4) Bonus: `apps/worker/src/worker.ts` now serializes `Error` payloads in the `unhandledRejection` handler explicitly (`{ name, message, stack }`) — pino strips those fields when an Error is logged under an arbitrary key like `reason`, which is why the original incident report only had `❌ Unhandled promise rejection:` with no payload to debug from. (1) on its own would mask the bug; (2) and (3) are the actual fix that prevents *any* finalization Redis hiccup (Redis restart, network blip, `CLIENT KILL`) from taking the worker down. Worker typecheck + lint clean, `PipelineOrchestrator.test.ts` 65/65 passing.

## [0.2.47.82] - 2026-05-08

### Fixed
- **Errors Overview no longer 500s with `column "tc.active_threshold" must appear in the GROUP BY clause` after the rollup-fast-path landed (#287 follow-up).** PR #287 routed `getTransactionErrors()` through `test_run_sampler_stats` and added a `sampler_stats` CTE that joins `threshold_config` (a one-row CTE holding the per-transaction Apdex threshold) and references `tc.active_threshold` as the first argument to `approx_percentile_rank(...)`. `approx_percentile_rank` is a regular function, not an aggregate — only its second arg, `rollup(trss.pct_agg)`, is the aggregate — so Postgres treats `tc.active_threshold` as an ordinary column reference. Combined with `GROUP BY trss.sampler_name`, that violates the SQL-standard GROUP BY rule and Postgres rejects the query with `42803` (`parse_agg.c:1489`), surfacing as `GET /api/test-runs/:id/errors?transactionName=...&excludeRampUp=true` returning HTTP 500 (`DATABASE_ERROR` via `GlobalExceptionFilter`) on every Errors Overview open against any test run that has a populated `test_run_sampler_stats` rollup. Reproduces on `lab-sut-d-lab-lab-soak-00005` (and any other run that exercised the rollup fast path). The legacy raw-scan branch wraps `tc.active_threshold` inside `SUM(CASE WHEN rr.response_time <= tc.active_threshold ...)`, so it sits inside the aggregate and never tripped the rule — only the new rollup branch was affected. Fixed `apps/api/src/modules/test-runs/services/test-runs-performance-query.service.ts:880` by adding `tc.active_threshold` to the GROUP BY (`GROUP BY trss.sampler_name, tc.active_threshold`). Safe because `threshold_config` is `LIMIT 1` — exactly one row, so the CROSS JOIN doesn't multiply rows and the extra GROUP BY column does not change result cardinality. Added a regression assertion in `test-runs-performance-query.service.spec.ts` (the rollup-CTE shape test now asserts `/GROUP BY\s+trss\.sampler_name,\s*tc\.active_threshold/`) so future drift back to grouping by `sampler_name` alone fails the test before reaching production. Spec suite: 105/105 passing; API typecheck clean.

## [0.2.47.81] - 2026-05-08

### Fixed
- **ADAPT re-evaluate no longer holds the worker for ~2–3 minutes scanning `ds_metrics` raw on every run (#289).** `ControlGroupStatisticsPipeline` (analyze pipeline Step 9, also re-run by every `orchestrate-reevaluate-batch` job with `adapt: true`) issued a multi-CTE query whose first stage was `percentile_agg(value) FROM ds_metrics … WHERE test_run_id = ANY($)` to pool a sketch across every control run. On a populated lab DB (28 GB hypertable, 188 K rows/min during a soak, ~70 K rows per (control_run × dashboard × panel × metric)) that single CTE took ~104 s per call, contended with autovacuum on the same `_hyper_*_chunk` (`Timeout:VacuumDelay` for ~109 s), and dominated the entire ADAPT re-evaluate wall time — every threshold tweak, control-group swap, or metric-config edit re-paid the full ~2–3 minutes. Same anti-pattern as #283 / #287 / #288, just on `ds_metrics` instead of `requests_raw` / `transactions`. `StatisticsPipeline` (Step 6, runs before this Step 9) was already calling `percentile_agg(value)` per (test_run, dashboard, panel, metric) to derive the scalar quantiles in `ds_metric_statistics` but threw the sketch away after extracting the percentiles. New migration `1778900000000-AddDsMetricStatisticsPctAgg` adds three nullable columns to `ds_metric_statistics`: `pct_agg uddsketch` (the per-run sketch), plus `sum_value` / `sum_sq_value` (the two extra moments needed to recombine population mean and `STDDEV_POP` exactly across pooled control runs — sketches don't preserve enough information for std-dev). `StatisticsPipeline` writes all three on every (re-)statistics run. `ControlGroupStatisticsPipeline.calculateStatisticsForControlGroup` now runs a sketch-availability pre-flight (`COUNT(*) FILTER (WHERE pct_agg IS NULL)` over the control runs); when zero, it switches to a fast-path query that pools per-run sketches via `rollup(ms.pct_agg)` over `ds_metric_statistics` (~10 control runs × ~795 metric rows ≈ 8 K rows scanned, vs. ~10 × ~70 K raw rows × ~50 metrics on the legacy path) and recombines mean / std-dev / min / max / is-constant from `SUM(sum_value)` / `SUM(sum_sq_value)` / `SUM(count)` / `MIN(min_value)` / `MAX(max_value)`. Approximate percentiles, IQR, and IDR all read off the pooled `pct_agg` exactly as they did before. When any control run was statisticed before #289 (its rows still have NULL `pct_agg`), the pipeline transparently falls back to the legacy raw-scan SQL — re-running `StatisticsPipeline` on those runs backfills the sketch and graduates them onto the fast path. Two new unit tests in `ControlGroupStatisticsPipeline.test.ts` lock both paths in: one asserts the fast-path SQL contains `per_run_pooled` + `rollup(ms.pct_agg)` and never `FROM ds_metrics m`; the other forces `missing_sketches > 0` and asserts the legacy CTE shape (`AVG(m.value)`, `STDDEV_POP(m.value)`, `FROM ds_metrics m`). Existing 28 ControlGroupStatisticsPipeline + 57 StatisticsPipeline unit tests updated for the new mock-call ordering and pass on this branch (worker suite 1331/1331). Lint + type-check clean across all 8 workspaces.

## [0.2.47.79] - 2026-05-08

### Fixed
- **Errors Overview opens in milliseconds instead of ~45 s on populated TimescaleDB stacks (#287).** Clicking a transaction in the Performance Analysis card and selecting Errors fired a single composite SQL with a `sampler_stats` CTE that scanned `requests_raw` (~14 K cold reads on the active 50 GB write chunk per click, ~38 s wall time) to compute per-sampler Apdex from raw `response_time` — even though `test_run_sampler_stats` already holds the same data pre-aggregated as a `tdigest`. A second offender on the errors-summary endpoint ran `SELECT COUNT(*) FROM requests_raw WHERE test_run_id = $1` to get "total requests" for the error-rate display (~5.5 s mean). Refactored `getTransactionErrors()` (`apps/api/src/modules/test-runs/services/test-runs-performance-query.service.ts:750`) to detect the rollup with a new `hasAnySamplerRollup()` check and rebuild the `sampler_stats` CTE on top of `test_run_sampler_stats` using `rollup(trss.pct_agg)` to merge tdigest sketches when the GROUP BY collapses multiple `(transaction_name, scenario_name)` rows onto a single `sampler_name` (the case when no transaction filter is provided). Apdex is computed via `approx_percentile_rank(active_threshold, rollup(pct_agg))` — same formula the rollup-based `getTransactionSamplesFromRollup()` already uses for the parent card, so the digits in the errors view match the parent row exactly. The legacy raw-scan CTE is retained as a fall-back for in-progress runs whose rollup hasn't been computed yet (mirrors the existing `hasSamplerRollup()` flag-guard in `getTransactionStats()`). Also threaded `excludeRampUp` (default `true` to match the parent card's default) from `ErrorsModal` → `PerformanceAnalysisDialogs` → controller → service so the rollup is queried with the same `ramp_up_excluded` flag the rest of the card is showing — without this, the Apdex in the errors view would silently disagree with the parent. `getErrorSummary()` (`apps/api/src/modules/test-runs/services/test-runs-error-analysis.service.ts:138`) now reads the total request count from `SUM(total_count) FROM test_run_transaction_stats WHERE ramp_up_excluded = false` when populated, falling back to the `requests_raw` `COUNT(*)` for in-progress runs. New `buildScenarioFilterForRollup()` helper handles the rollup table's `scenario_name text NOT NULL DEFAULT ''` semantics (empty string for "no scenario") vs `requests_raw`'s nullable `scenario_name`. 8 new unit tests added (5 in `test-runs-performance-query.service.spec.ts` for the rollup CTE shape + raw fallback + ramp-up param plumbing; 1 in `test-runs-error-analysis.service.spec.ts` for the rollup-based total-requests path; existing summary tests updated to reflect the new 3-call sequence: error-counts → existence check → rollup/raw count). API + web typecheck + lint clean; full API test suite passing 4493/4493 (excluding RLS tests requiring Phase 5b cluster setup); web Performance Analysis tests 64/64.

## [0.2.47.78] - 2026-05-07

### Fixed
- **Transaction time-series modal recovers — `getTransactionTimeSeries` no longer 500s with `column "c.bucket" must appear in the GROUP BY clause` (PR #285 follow-up).** PR #285 (v0.2.47.77, route test-run timeseries reads to CAGGs) routed transaction reads to `requests_raw_5s` via `TestRunsTimeSeriesQueryService.buildTimeSeriesQuery` with three kinds: `transaction`, `sampler`, `sampler-single`. The `sampler` kind prepends `c.sampler_name AS sampler_name` as the first SELECT column, shifting `time_bucket('${aggSec} seconds'::interval, c.bucket) AS time_bucket` to position 2 — but the trailing `GROUP BY 1${samplerGroupKey}` still resolved positional `1` to `sampler_name` (`samplerGroupKey` already adds `, c.sampler_name`), leaving the `time_bucket` expression ungrouped. Postgres rejects that with `42803 column "c.bucket" must appear in the GROUP BY clause or be used in an aggregate function` (`parse_agg.c:1489`), surfacing as `GET /api/test-runs/:id/transactions/:txn/timeseries?aggregationSeconds=5` returning HTTP 500 (`DATABASE_ERROR` via `GlobalExceptionFilter`) on every transaction graph open in the Performance Analysis modal. Replaced positional `1` with the explicit `time_bucket('${aggSec} seconds'::interval, c.bucket)` expression in `apps/api/src/modules/test-runs/services/test-runs-timeseries-query.service.ts:202`, so all three kinds group correctly: `transaction` and `sampler-single` group by the time bucket only, `sampler` groups by `(time_bucket, sampler_name)`. Added an explicit regression assertion in `test-runs-timeseries-query.service.spec.ts` (`groups by the time_bucket expression and sampler_name (not by positional ordinal)`) so a future drift back to `GROUP BY 1, c.sampler_name` fails the test rather than reaching production again. The pre-existing positional-grouping test only matched `/GROUP BY[\s\S]*sampler_name/`, which the buggy SQL also satisfied. Spec now 32/32 passing.
- **Removed `1 second` and `3 seconds` aggregation options from the request and transaction time-series dropdowns (PR #285 follow-up).** The CAGG floor on `requests_raw_5s` / `transactions_5s` is the 5-second `bucket` column, and `validateAggregationSeconds` (`apps/api/src/modules/test-runs/services/test-runs-timeseries-query.service.ts:83`) rejects anything below 5 or non-multiple of 5 with `BadRequestException`. The frontend dropdowns in `apps/web/app/test-runs/[id]/components/performance-analysis/RequestTimeSeriesModal.tsx` (request graphs) and `apps/web/.../transaction-graph-modal/utils/chart-config.ts` (transaction graphs) still surfaced `1 second` and `3 seconds`, both of which round-tripped to a 400 the moment a user selected them. Both `AGGREGATION_OPTIONS` arrays now start at `5 seconds` so the dropdown values match what the API will accept. Defaults already sat at `5` (`useState(5)` in `RequestTimeSeriesModal.tsx:87`, parent state in `useTransactionGraphData`), so no follow-up state change was needed.

## [0.2.47.77] - 2026-05-07

### Fixed
- **Analyze pipeline no longer aborts at `panels-processing` on stacks with no Grafana instance, restoring rollup / statistics / checks / ADAPT for Grafana-less SUTs (#282).** Grafana is documented as an optional metric source — load tests can ingest directly into TimescaleDB and `dynatrace-collection` already returns success with zero queries when nothing is configured. `panels-processing` did not: `getGrafanaConfig()` in `apps/worker/src/config/grafana-config-cache.ts` threw `Grafana config not available. No valid Grafana instance found in database.` whenever `grafana_instances` was empty. Combined with the orchestrator's `errorHandling: 'abort'` (`apps/worker/src/workers/analyze.ts:135`), Step 2's failure broke out of the loop and skipped Steps 3–10 — `transaction-stats-rollup`, `performance-test-metrics`, `statistics-calculation`, `checks-evaluation`, `control-groups-creation`, `control-group-statistics`, ADAPT — every analyze run on a Grafana-less stack landed with `consolidated_result: null`, empty `test_run_sampler_stats` / `test_run_transaction_stats`, no `check_results`, and the Performance Analysis card forced to fall back to live aggregation on every render (`~7.7s` per apdex query against a 220M-row `requests_raw` hypertable, vs `~0.7ms` with rollup populated — see #278). Reproduces on every soak in `perfana/perfana-demo`'s DB-stress lab (`lab/scripts/run-soak.sh --stage 1 --keep-db`) once a `DROP FROM grafana_instances` strips the row. `loadFromDatabase()` now returns a discriminated `LoadResult` (`'loaded' | 'not-configured' | 'invalid'`) so callers can distinguish "no row" (Grafana wasn't wired up — soft skip) from "row exists but missing `server_url`/`apiKey` or DB query failed" (real misconfiguration — fail loudly). New `tryGetGrafanaConfig()` returns `null` for `not-configured` and throws for `invalid`; legacy `getGrafanaConfig()` keeps its throw-on-anything-not-loaded contract for `incremental/grafana-collector.ts` and other callers that legitimately require Grafana. `PanelsPipeline.execute()` calls `tryGetGrafanaConfig()` first and short-circuits with `{ success: true, data: { skipped: 'no-grafana-configured' } }` — same shape `transaction-stats-rollup` already uses for soft-fail (`PipelineOrchestrator.ts:653–681`); the Step 11 sanity-check stage runs unconditionally anyway. `MetricsPipeline.execute()` gets the identical short-circuit before `initializeGrafanaClient()` so Step 5 never tries to instantiate `GrafanaClient` against a missing config. Distinguishing the two failure modes preserves the loud signal operators want when they actually configured Grafana but got it wrong (typo'd URL, expired API key, DB unreachable). 16 new tests: 12 in `grafana-config-cache.test.ts` covering all three `LoadResult` paths plus singleflight + caching for both `getGrafanaConfig`/`tryGetGrafanaConfig`; 2 each on `PanelsPipeline.test.ts` and `MetricsPipeline.test.ts` asserting the soft-skip never touches the DB / Grafana client and that the invalid-row path still surfaces as a stage failure. Integration mocks in `metrics-pipeline.integration.test.ts` and `panels-pipeline.integration.test.ts` updated to expose `tryGetGrafanaConfig` so the existing happy-path tests don't hit the real cache against a fixture DB. Worker test suite: 1331/1331 passing; turbo type-check + lint clean across worker + shared.

## [0.2.47.76] - 2026-05-07

### Fixed
- **Transaction stats rollup no longer aborts with `function tdigest(double precision) does not exist`, restoring the fast path on the Performance Analysis card (#278).** PR #275 (v0.2.47.75) corrected the sketch family from `percentile_agg`/`uddsketch` to `tdigest` to match the rollup table column type, but used the single-arg form `tdigest(t.response_time::double precision)`. TimescaleDB Toolkit `1.22.0` (running on TimescaleDB `2.26.4`) only ships the two-arg aggregate `tdigest(size integer, value double precision)` — there is no single-argument signature. The planner returned `function tdigest(double precision) does not exist` on the rollup INSERT, the whole transaction aborted, and `test_run_transaction_stats` / `test_run_sampler_stats` stayed empty the same way they did under the original `uddsketch` mismatch. Surfaced via `QueryFailedError: function tdigest(double precision) does not exist at TransactionStatsRollupPipeline.execute` in worker logs on every retry; reproduced on lab branch `lab/db-stress-18k-rps` against ~64M `requests_raw` rows across 4 SUTs × 2 runs. All four call sites in `TransactionStatsRollupPipeline.ts` (transaction full + excl, sampler full + excl) now pass `tdigest(100, t.response_time::double precision)` — 100 buckets matches the toolkit's documented default for response-time distributions and is sufficient for the p95/p99 the Performance Analysis card reads. Bucket count is hard-coded with a doc comment pointing readers at the right knob to bump if p999 estimates ever drift on high-cardinality runs (~10M+ unique samples) — there's no caller that needs to round-trip the exact value, so a config knob is YAGNI for now. The existing #278 regression test was tightened to assert the size argument explicitly (`tdigest\s*\(\s*\d+\s*,\s*[^)]*response_time`) so a future drift back to either single-arg `tdigest` or `percentile_agg` fails the test instead of slipping through.

## [0.2.47.75] - 2026-05-06

### Fixed
- **Performance test ingest unblocked: scenario dashboards now write `organization_id` and `ds_metrics` populates again for `source_type='performance_test'` (#275).** Migration `1777700000000-OrganizationIdNotNull` made `application_dashboards.organization_id` NOT NULL, but the worker's `DashboardManager.createScenarioDashboard` enumerated columns explicitly and never threaded the org through, so every JMeter / perf-test ingest blew up on the first INSERT with `null value in column "organization_id" of relation "application_dashboards" violates not-null constraint`. The retry path (`IncrementalCollectionScheduler`, once a minute) made no progress — in perfana-demo on `0.2.47.73` it had been retrying for ~40 minutes when found, with 7,335 `requests_raw` rows + 1,696 `transactions` rows on disk producing 0 derived `ds_metrics`. The grafana-backed metrics path was independent and kept working, which is why `ds_metrics` was non-empty but contained only `source_type='grafana'` rows. Fix resolves the owning org/team from the parent SUT (single SELECT against `systems_under_test`, cached per `systemUnderTestId` on the manager instance), threads them through the `application_dashboards` INSERT, and passes them into the `metrics_sources` upsert that follows. `created_by`/`updated_by` are stamped `'worker-pipeline'` to mirror the surrounding ds_* writes (ds_metrics, ds_panels, ds_metric_statistics, …). `metrics_sources` DO UPDATE refreshes `organization_id`/`team_id` (so re-parenting a dashboard to a different org propagates) but leaves `created_by` alone (preserves original creator across overlapping ticks — covered by an inverse-contract test). Audit per the issue's "while in dashboard-manager.ts" note: `DynatraceDashboardManager` had the identical bug and got the same fix. New `dashboard-manager.test.ts` (6 cases: org threading, ownership cache, scenario cache, missing-SUT error, missing-org error, DO-UPDATE invariant); `DynatracePipeline.test.ts` mocks updated for the new SUT lookup; integration test schema gets a `systems_under_test` stub so the dynatrace dashboard tests can satisfy the SELECT.

## [0.2.47.74] - 2026-05-06

### Fixed
- **`check_results` is no longer write-denied for the worker, restoring benchmark check evaluation end to end.** The consolidated schema (`schema-sql.ts`) ran `ALTER TABLE public.check_results ENABLE ROW LEVEL SECURITY` but never emitted the matching `CREATE POLICY rls_check_results_*` block — sister tables on the same line range (`api_keys`, `application_dashboards`, `benchmarks`, …) all have RLS *and* their four policies. With RLS enabled and zero policies, Postgres denies every row to non-owner roles. Once `1778000000000-CreatePerfanaSystemRole` introduced the `NOBYPASSRLS` `perfana_system` role used by the worker, every benchmark INSERT into `check_results` started failing with `new row violates row-level security policy for table "check_results"` — `is_global_admin()` had no policy to short-circuit from. Surfaced through `[checks-evaluation] Failed to process benchmark <id>: QueryFailedError: new row violates row-level security policy …` worker logs (issue #272), with all 30 benchmarks across 3 test runs failing and every test run flagged invalid. Same class of bug fixed for `api_keys` / `url_patterns` / `generated_reports` in `1777400000000-RestoreRlsPoliciesPostTeamIdRemoval` and for `profile_grafana_dashboards` / `profile_benchmarks` in `1778600000000-AddProfileChildrenRlsPolicies`; `check_results` was overlooked at the time. Migration `1778700000000-RestoreCheckResultsRlsPolicies` adds the four standard policies mirroring the `rls_benchmarks_*` shape exactly — same ownership columns (`organization_id`, `team_id`, `created_by`), same write semantics. INSERT uses `is_global_admin() OR can_access_resource(...)` so the worker (running as `perfana_system` with `app.current_user_roles='["super-admin"]'`) and regular org users can both write. `schema-sql.ts` updated so fresh installs no longer need the migration to repair them. Idempotent: each `CREATE POLICY` is guarded against `pg_policies` so partial up() runs do not error on re-run. `FORCE ROW LEVEL SECURITY` deliberately not added — `check_results.relforcerowsecurity` is currently `f` (matching the schema baseline); flipping it is a separate decision that affects superuser bypass and is out of scope.

## [0.2.47.73] - 2026-05-06

### Fixed
- **Worker no longer crashloops on the missing `'write'` DataSource provider, restoring metrics analysis end to end.** PR #261 (Phase 5b — system data sources, 2026-05-05) migrated the worker from `TypeOrmModule.forRoot(createWriteTypeOrmConfig())` to `TypeOrmModule.forRootAsync({ useFactory: () => createWriteTypeOrmConfig() })` for both pool configurations. The factory return still carried `name: 'write'`, but `@nestjs/typeorm` reads the named-provider token from the OUTER `forRootAsync` options object (the `name` returned from the factory is read by TypeORM's `DataSource` constructor only — it does not bubble up to NestJS's provider registry). Result: `@InjectDataSource('write') public readonly writeDataSource` in `WorkerDatabaseService` could not be resolved, NestJS DI failed to instantiate the service and all 17 of its dependents, and the worker container crashlooped at boot with `Nest can't resolve dependencies of the WorkerDatabaseService (DataSource, ?, …)`. The bug was latent for two days because the running stack kept a pre-#261 image; rebuilding to v0.2.47.72 to pick up the AutoConfigService race fix exposed it. Fix is one line: add `name: 'write'` at the outer `forRootAsync` options level in `apps/worker/src/app.module.ts`. Comment block left in place explaining why the inner `name` is insufficient on its own. Worker boots cleanly, BullMQ consumers attach, metrics analysis pipelines resume.
- **`profile_grafana_dashboards` and `profile_benchmarks` are now actually readable by the system role.** The consolidated schema enabled RLS on both tables but never created any policies — every other RLS-protected table in the schema (26 of them) has the standard SELECT/INSERT/UPDATE/DELETE policy set, but these two were missed. With RLS enabled and zero policies, Postgres denies every row to non-owner roles. Even with `app.current_user_roles='["super-admin"]'` set on the connection, `is_global_admin()` was never invoked because there was no policy to call it from — so `perfana_system` (used by `grafana-sync`, `worker`, `perfana-report`, `audit-partition-manager`) silently received empty result sets from both tables. Surfaced through grafana-sync's `AutoConfigService` cron logging "No auto config dashboards found. AutoConfig processing skipped." while a tagged test run was actively in flight: `findAutoConfigGrafanaDashboards` was reading 0 rows from a table that contained 16. Verified: as `perfana_system` with the super-admin GUC, `SELECT count(*) FROM profile_grafana_dashboards` now returns 16 (was 0); `profile_benchmarks` returns 11 (was 0); the AutoConfigService cron now logs "Found N application dashboards" / "Processing profile benchmark: …" / "Created benchmark for profile benchmark …" instead of "No auto config dashboards found." Migration `1778600000000-AddProfileChildrenRlsPolicies` adds the four standard policies to each table using the same `can_access_resource` / `can_modify_resource` pattern as `profiles`, `test_runs`, `benchmarks`, etc. INSERT uses `WITH CHECK (true)` to match the inert insert policy every other table in the schema uses — the service layer enforces write authorization, RLS is the coarse backstop on read paths. Idempotent: each `CREATE POLICY` is guarded against `pg_policies` so partial up() runs do not error on re-run. `FORCE ROW LEVEL SECURITY` deliberately not added; the parent `profiles` table is `FORCE`'d but these two children were not in the schema baseline, and adding `FORCE` is a separate decision that affects superuser bypass during admin work.

## [0.2.47.72] - 2026-05-06

### Fixed
- **AutoConfig dashboards no longer silently fail to provision while a test is still running, and three other system actors stop quietly leaking RLS-filtered query results.** `AutoConfigService` was logging "No recent test runs with tags found. AutoConfig processing skipped." every cron tick even when a tagged test run was actively in flight, so dashboards never got auto-configured until well after the test had ended. Root cause was a race in `createSystemDataSource` (`packages/shared/src/database/data-source-system.ts`): the per-connection preamble was installed via `pool.on('connect', async (client) => { ... })`, but pg-pool emits `'connect'` synchronously and does NOT await async listeners. The listener's `SET ROLE perfana_system` was queued first; the caller's first query was queued next; the four `SELECT set_config('app.current_user_*', ...)` calls that grant `is_global_admin()` super-admin status queued last. PostgreSQL ran them in queue order, so the first query on every freshly-created pool connection executed with `current_user=perfana_system` (no `BYPASSRLS`) but no super-admin GUC set — RLS then stripped every row. Confirmed in postgres backend logs by enabling `log_statement=all` and observing the SELECT landing between `SET ROLE` and the GUC `set_config` calls on PIDs 1821/1822 at the same instant. The fix moves the role switch and GUC assignments to libpq's `options` startup parameter via `extra.options`, which Postgres processes from the StartupMessage BEFORE the connection becomes available to the client — eliminating the race entirely. The `pool.on('connect', ...)` hook and the pre-warmed-connection drain loop are removed; the post-init `SELECT current_user` sanity check is preserved so a missing `perfana_system` role still surfaces as a startup error. Verified end-to-end with 50 concurrent queries on freshly-recycled pool connections (`idleTimeoutMillis: 1`): 50/50 returned the expected rows; the prior code returned 0/50 under the same harness. Affected actors: `grafana-sync`, `worker`, `perfana-report`, `audit-partition-manager` — every one of them was silently filtering RLS-protected SELECTs on every fresh connection. `buildSystemConnectionPreamble` in `system-connection.ts` is left intact since the API's RLS test harness still consumes it.

## [0.2.47.71] - 2026-05-04

### Added
- **Audit logging on profile mutations (Phase 5a, PR14).** `Profile`, `ProfileGrafanaDashboard`, and `ProfileBenchmark` now emit `CREATE`/`UPDATE`/`DELETE` audit rows for every user-driven mutation through `ProfilesService` (createProfile/updateProfile/deleteProfile, createDashboard/updateDashboard/deleteDashboard, createBenchmark/updateBenchmark/deleteBenchmark). Profile changes drive what gets evaluated on every test run, so join-table mutations are treated as part of the profile rather than cascade noise. New `auditableFields` declarations on each of the three entities; `metadata` is excluded on `ProfileBenchmark` (free-form bag, mirrors PR13's `Benchmark`). Profile's cascade-delete child rows (`ProfileGrafanaDashboard`, `ProfileBenchmark`) are intentionally not individually audited — the parent DELETE row implies them. UPDATE handlers clone the pre-mutation entity via `Object.assign(new EntityClass(), entity)` so the audit dispatcher's prototype-walk to `auditableFields` resolves correctly on the diff. `updateDashboard` is the wrinkle — it uses `repo.update(id, updateData)` followed by a re-fetch, so the audit `before` is captured before the in-place mutations begin and the `after` is the re-fetched row. Spec gains 9 new audit assertions in a top-level `describe('audit logging')` block (3 per entity), with `invocationCallOrder` checks on every DELETE pinning the "log before mutation" ordering — also the first tests for `createProfile`/`updateProfile`/`deleteProfile`, which previously had no spec coverage. `profiles.service.ts` removed from `apps/api/.audit-migration-allowlist.json` (35 → 34 remaining).
- **Phase 5a remaining-work scope locked in plan + decisions docs.** A 2026-05-04 per-resource brainstorm walked the remaining 35 allowlist entries one by one and locked decisions for PRs 14–20 (profiles full CRUD, systems-under-test destructive only, deep-links org-scoped only, reports templates full CRUD + delete-only generated, benchmarks user-facing CRUD verification, expected-config-change repo-layer, and a final "policy exemptions" PR that adds `POLICY_EXEMPT` alongside the existing `INFRASTRUCTURE_EXEMPT` so the migration allowlist can finally reach `[]`). Captured in `docs/superpowers/audits/2026-05-02-audit-phase5a-decisions.md` § "2026-05-04 per-resource brainstorm" and `docs/superpowers/plans/2026-05-02-rbac-phase5a-audit-completion.md` § "Remaining migration PRs (PR 14 through Final)".

## [0.2.47.70] - 2026-05-04

### Fixed
- **Auto-provisioned SLOs (benchmarks) created by perfana-grafana-sync now show up in the audit log.** Previously the auto-config pipeline called `benchmarkRepo.create()` / `save()` directly with no `AuditService` injection anywhere in the grafana-sync app, so user-driven benchmark mutations through the API/UI showed up in `/audit-logs` but the auto-provisioning path that fires when a new test run lands did not. The bug slipped past the `audit-mutation-must-log` lint rule because that rule only scans `apps/api/`. The API's `AuditService` is request-scoped via nestjs-cls (`REQ_CTX`) and would silently skip in a background scheduler, so a new `GrafanaSyncAuditService` mirrors the API's diff/truncate semantics but stamps a fixed `system:grafana-sync` actor on every row (with `metadata.auth_type: "system"`) since this app has no HTTP request context. Same `auditableFields` contract on `Benchmark`, same `pickAuditable` / `diff` / `truncateOversizedFields` helpers — those were hoisted into `@perfana/shared/utils` so both audit dispatchers consume the same logic. `AutoConfigUpdatesService.insertBenchmarkBasedOnProfileBenchmark` now emits `logCreate` (new benchmark) or `logUpdate` (with a hydrated `Object.assign(new Benchmark(), existingBenchmark)` before-snapshot so the diff resolves against `Benchmark.auditableFields`) around the existing `benchmarkRepo.save()` calls, threading `organizationIdOverride: testRun.organizationId`. `AuditLog` registered in the grafana-sync TypeORM root and in `AutoConfigModule` via the new `AuditModule`. Specs: new `grafana-sync-audit.service.spec.ts` covers CREATE row, UPDATE diff over `auditableFields`, no-op skip when nothing changes, `organizationIdOverride` fallback, and the action+actor-only path for entities without `auditableFields`; existing `auto-config-updates.service.spec.ts` gained an `Audit logging` block asserting CREATE/UPDATE dispatch with the org override and the hydrated before-snapshot. Audit-diff helpers' tests moved alongside the relocated module to `packages/shared/src/utils/__tests__/audit-diff.spec.ts`. Follow-up tracked separately: extend `audit-mutation-must-log` to gate `apps/grafana-sync/` so this class of bypass cannot regress.

## [0.2.47.69] - 2026-05-04

### Added
- **System under test filter on the audit log view, with audit rows showing human-readable names instead of UUIDs.** Added the denormalized `system_under_test_id` column to `audit_logs` (nullable UUID with a partial index on `(system_under_test_id, timestamp DESC)`) and populated it at write time in `AuditService.dispatch` — for `SystemUnderTest` itself the SUT id is its own row id; for child entities the dispatcher reads whichever shape the entity exposes (`systemUnderTestId` camelCase like `TestRun` or `system_under_test_id` snake_case like `Benchmark`). Existing rows stay NULL; no backfill, the SUT filter just won't match audit history written before this version. Frontend audit log page (`/audit-logs`) gains a SUT autocomplete dropdown sourced from `/systems-under-test` (already RBAC-scoped server-side) plus a new "System under test" column that resolves the id → name from the same list. The Org column also resolves `organizationId` → name via `useOrganizations` (now enabled for every audit viewer, not just super-admins, so org-admins see real names instead of UUIDs).

### Changed
- **Audit log filter dropdowns now use real data instead of static lists.** Resource Type dropdown queries `SELECT DISTINCT resource_type FROM audit_logs` — org-admins get the set scoped to their accessible organizations, cross-org admins get the full set; either way the dropdown only lists types that actually have rows. User filter swapped from a free-text Keycloak-`sub` field to an MUI `Autocomplete` backed by the same `useUserSearch` hook the org/team `AddMemberDialog` uses, so the dropdown shows displayName + email. Organization filter is now gated on `caps.isSuperAdmin` (new boolean on the capabilities response — true for `perfana-admin` / `admin` / `super-admin`) instead of `scope === 'cross-org'`; system-admin / support keep cross-org visibility but lose the org-switching dropdown.
- **Audit log capabilities response gained `isSuperAdmin` and the `knownResourceTypes` field is now DB-backed.** `GET /api/audit-logs/capabilities` returns `isSuperAdmin: boolean` and computes `knownResourceTypes` from `AuditService.getDistinctResourceTypes(scopedOrgIds?)` instead of `AuditResourceRegistry.knownTypes()` — the registry still drives per-resource history lookups but the viewer's dropdown now reflects the real audit_logs table. AuditFilter (service + DTO) gained `systemUnderTestId?: string`; `audit-query.controller.ts` forwards it to the service which adds it to the `findAndCount` where clause.

### Fixed
- **Org-admins (DB-only role) no longer get 403 on the audit log view.** `GET /api/audit-logs` was guarded by `@Roles({ roles: [...GLOBAL_ADMIN_ROLES, 'super-admin', 'system-admin', 'support', 'org-admin'] })`, but `org-admin` is a database-only role stored in `organization_members.roles` JSONB and never reaches the JWT (the `RolesGuard` reads `realm_access.roles` + `resource_access[azp].roles` from the Keycloak token). Three of the other strings in that list — `super-admin`, `system-admin`, `support` — also don't exist as Keycloak realm roles in `perfana-prod`, so the only string that ever matched was `perfana-admin` via `GLOBAL_ADMIN_ROLES`. Org-admins like `test@perfana.io` (JWT roles `[perfana-user]`, `organization_members.roles=["org-admin"]`) were rejected by the role guard before the controller body's `isOrgAdminInAnyOrganization` DB check could run. Fix: drop `@Roles` from `findByFilter` entirely and authorize in the body — `Capability.SystemAuditRead` (capability ←→ Keycloak role mapping owned by `capabilities.constants.ts`) for cross-org callers, `AuthorizationService.isOrgAdminInAnyOrganization(userId)` for org-admins, `ForbiddenException` otherwise. Mirrors the gate `getCapabilities` already uses. Replaced the brittle "@Roles must include X" regression test with one asserting no `@Roles` metadata exists; added an explicit 403 test for non-admin / non-org-admin users.

## [0.2.47.68] - 2026-05-04

### Added
- **Audit logging for workload-level Apdex thresholds.** `PUT /api/test-runs/:id/apdex-threshold`, `PUT /api/test-runs/:id/transactions/:txn/apdex-threshold`, and `DELETE /api/test-runs/:id/transactions/:txn/apdex-threshold` now emit CREATE / UPDATE / DELETE rows into `audit_logs` like every other Phase 5a resource. Previously these endpoints used raw `INSERT … ON CONFLICT DO UPDATE` SQL that bypassed `AuditService` entirely and never populated the `organization_id`, `team_id`, `created_by`, or `updated_by` ownership columns either, so user-driven Apdex SLO threshold changes vanished from the audit trail and the rows landed orphaned of any tenant. Two new TypeORM entities (`WorkloadApdexThreshold`, `WorkloadTransactionApdexThreshold`) map onto the existing `workload_apdex_thresholds` and `workload_transaction_apdex_thresholds` tables — no schema migration needed, both tables already had ownership columns waiting to be used. `TestRunsApdexService` swapped its raw SQL paths for repo-based `findOne → save` (or `remove`) so we get a real before/after snapshot, inherits `organizationId`/`teamId` from the parent `SystemUnderTest` (matches the v0.2.47.66/.67 inherit-from-parent pattern), sets `created_by`/`updated_by` from the request user, and calls `auditService.logCreate` / `logUpdate` / `logDelete` with `organizationIdOverride` so the audit-log viewer can scope by tenant. Legacy rows that landed pre-fix with NULL ownership get backfilled on their next update — no data migration required, just touch the threshold once. `TestRunsModule` registers both entities in `TypeOrmModule.forFeature` and in `AuditResourceRegistry` under `workload-apdex-thresholds` and `workload-transaction-apdex-thresholds` so the per-resource audit history endpoint resolves them. New spec `test-runs-apdex.service.spec.ts` covers all five mutation paths: CREATE on first set, UPDATE with before/after diff on second set, ownership backfill for legacy rows, CREATE/UPDATE for transaction-level thresholds, DELETE with snapshot, and NotFoundException-without-audit-call when deleting a missing transaction threshold.

## [0.2.47.67] - 2026-05-03

### Fixed
- **API users can now create SLOs, deep links, presets, dashboards, instances, and templates via the UI without hitting `null value in column "organization_id" violates not-null constraint`.** v0.2.47.66 fixed one manifestation of this bug in `grafana-sync`. An audit of the API's 36 modules surfaced 17 more sites with the same root cause: TypeORM silently drops snake_case `organization_id` keys (or omits them entirely) when an entity property is camelCase `organizationId!:` mapped to column `organization_id`, so every INSERT into a Phase-4 NOT-NULL owned-resource column blew up the second a user tried to create one through the UI. Two sub-patterns: (1) **Inherit from parent** — load the parent SUT / Profile / GrafanaInstance / TestRun and copy `organization_id` + `team_id` onto the child entity. Applied to `BenchmarkMutationService` (`create`, `copyToScope`, `createApdexSlo`), `GraphPresetsService.create` (TestRun → SUT), `TrendsPresetsService.create` (TestRun → SUT), `ComparePresetsService.create` (TestRun → SUT, falls back to user when no test-run scope), `DeepLinksRepository.create` + `createGeneric` (SUT for system-scoped, Profile for generic; service-layer plumbed to load the parent and pass `{ organizationId, teamId }` into the repo), `NotificationsService.create` (SUT), `ApplicationDashboardsService.create` (SUT), `GrafanaDashboardsService.create` (GrafanaInstance), `ReportTemplateService.create` + `ReportGenerationService` inline ad-hoc template (SUT via `system_id`), `ProfilesService.addDashboardToProfile` + `addBenchmarkToProfile` (parent Profile loaded earlier in the function, reused). (2) **Default to user's first accessible org** — when a top-level resource accepts an optional `organizationId?:` from the DTO, fall through to `AuthorizationService.getAccessibleOrganizations(userId)[0]` and throw `ForbiddenException` if the user has zero accessible orgs. Applied to `GrafanaInstancesService.create`, `PyroscopeInstancesService.create`, `TracingInstancesService.create`, `AlertTagFiltersService.create`, `ProfilesService.createProfile` (each grew a small `resolveOrganizationId(dtoOrgId, userId)` helper that prefers the DTO value, falls back to first accessible org). Module wiring: `DeepLinksModule` registers `Profile`; `ReportsModule` registers `SystemUnderTest`; nine services inject parent repositories. All 17 sites use the camelCase `organizationId` key (matches the entity property) and set `teamId` from the parent so the child resource inherits the parent's team scope by default. Stale `// NOTE: organization_id and team_id will be set when Phase 4 adds those columns` comments removed from sites where the column is now populated. Tests: 2 new regression tests in `benchmark-mutation.service.spec.ts` assert `organizationId` is in the create payload AND that `organization_id` is absent (mirrors the v0.2.47.66 grafana-sync regression test). 11 existing service specs updated to mock the new parent repositories (mock `testRunRepo.findOne` returns a test run with `systemUnderTest: { organization_id, team_id }` populated; mock `systemRepo` / `profileRepo` / `grafanaInstanceRepo` return parent fixtures; `getAccessibleOrganizations` mock returns a non-empty array for tests that exercise the user-context fallback). Existing payload assertions extended to expect `organizationId` + `teamId` on the create call. `compare-presets` queryBuilder mocks gained `leftJoin` + `andWhere` for the test-run-scoped findAll path that was previously skipped (the new beforeEach default `testRun.findOne` mock made the path reachable). `npm run test` is green: 4394 passed, 20 skipped, 0 failed. `npm run type-check` is clean. The audit found 4 sites that were already correct (5 in `dynatrace.repository.ts` — all set `organizationId` from `ownership` or parent config; `metrics-sources.service.ts` — passes `dto.organizationId`; `systems-under-test.service.ts` — entity uses snake_case property so `organization_id:` works directly; `report-generation.service.ts:266`/`360` — `GeneratedReport` entity has no `organization_id` column at all). Lint-enforced and Phase 4 NOT-NULL-enforced means this class of bug now surfaces at compile time + DB constraint level, not silent-drop time.

## [0.2.47.66] - 2026-05-03

### Fixed
- **`grafana-sync` no longer fails to create benchmarks with `null value in column "organization_id" violates not-null constraint`.** `AutoConfigUpdatesService.insertBenchmarkBasedOnProfileBenchmark` was passing `organization_id` (snake_case) into `benchmarkRepo.create()`, but the `Benchmark` entity maps the property `organizationId` (camelCase) → DB column `organization_id` via TypeORM's `name:` option. TypeORM silently dropped the unknown `organization_id` property, so every INSERT went out without an org id and slammed into the NOT NULL constraint added by Phase 4 (commit c7d94ee, 2026-05-02). Fix: pass `organizationId: testRun.organizationId` (camelCase) and drop the now-impossible `|| null` fallback. Adds a regression test that asserts `benchmarkRepo.create` is called with the camelCase `organizationId` AND that `organization_id` is not present on the create args, so the silent-drop pattern can't reappear.

## [0.2.47.65] - 2026-05-03

### Fixed
- **Audit log viewer — `perfana-admin` users no longer get 403.** `GET /api/audit-logs` was gated by `@Roles({ roles: ['super-admin', 'system-admin', 'support', 'org-admin'] })`, but in this codebase `perfana-admin` is the global-admin role (per `SystemRole.GLOBAL_ADMIN` in `apps/api/src/constants/roles.constants.ts`). The `RolesGuard` does strict string matching, so any token holding `perfana-admin` was rejected with 403 before the controller body's capability check could run — even though the body already authorizes via `Capability.SystemAuditRead`, which `GLOBAL_ADMIN_CAPABILITIES` grants to global admins. Fix: spread `GLOBAL_ADMIN_ROLES` (the canonical `['perfana-admin', 'admin']` constant) into the `@Roles` allowed-list. Adds a regression test that asserts the metadata via `Reflector` so the gate can't silently regress in the future. Also unblocks 42 pre-existing failing tests in `test-runs-config.service.spec.ts` by adding the missing `AuditService` mock provider that PR #244 (Phase 5a PR13) forgot to wire into the spec's test module.

## [0.2.47.64] - 2026-05-03

### Added
- **Audit log viewer (Phase 5a MVP).** Backend gains a capabilities-probe endpoint and the frontend gains a sidebar item + dedicated viewer page. Backend: `GET /api/audit-logs/capabilities` returns `{ canView, scope: 'cross-org' | 'org-scoped' | 'none', accessibleOrganizationIds, knownResourceTypes }`. Capabilities are derived the same way the existing `GET /api/audit-logs` endpoint scopes results — `Capability.SystemAuditRead` (super-admin / system-admin / support) → `cross-org`; `isOrgAdminInAnyOrganization` → `org-scoped` with the user's accessible org ids attached; everything else → `canView: false`. The probe is intentionally non-throwing: unauthenticated callers fail through `KeycloakEnhancedAuthGuard` like any other endpoint, but anyone authenticated who lacks audit access gets `canView: false` instead of a 403, so the frontend can hide the sidebar item silently. `knownResourceTypes` is sourced from `AuditResourceRegistry.knownTypes()` and is what populates the resource-type filter dropdown on the viewer page. Frontend: new `lib/audit-api.ts` typed client (capabilities probe, filterable list, per-resource history) routed through `authenticatedFetch`; new `lib/hooks/use-audit-logs.ts` TanStack Query hooks. Sidebar (`components/layout/sidebar.tsx`) probes capabilities at mount time with a `useEffect` keyed on the authenticated user; when `canView` is true, an "Audit Logs" item appears in the Configuration group. New page `apps/web/app/audit-logs/page.tsx` renders the filter bar (resource-type dropdown populated from `knownResourceTypes`, action dropdown, organization dropdown for cross-org callers, user-id / resource-id text inputs, datetime-local from/to pickers) plus a paginated `MUI` table with expandable rows. Each row shows timestamp / actor (email + userId) / action chip / resource type / resource id / org id; expanding a row reveals a per-field before/after diff table built from `changes.fields` + `changes.before` / `changes.after`, plus the request_id metadata when present. CREATE / UPDATE / DELETE rows are color-coded (success / info / error). `org-scoped` callers get a header note showing the count of accessible organizations; the org-filter dropdown is hidden for them since the backend already pre-scopes their results. Pagination is server-driven (`limit` / `offset`, `PAGE_SIZE = 50`). Tests: 3 new audit-query.controller spec assertions for the capabilities probe (cross-org / org-scoped / none branches) and 5 new web-side assertions for the API client (path/query construction, silent capabilities-probe fallback, error message passthrough, URL-encoding on the per-resource history endpoint).

## [0.2.47.63] - 2026-05-03

### Added
- **RBAC Phase 5a — audit logging in the results-impacting config group: `benchmark-mutation` + `test-runs-config` + `test-runs-metrics` (PR13).** Ninth service migration off the audit-migration allowlist. The bundle is the **results-impacting config group**: every entity in this PR retroactively changes pass/fail or anomaly verdicts on already-completed test runs, which is exactly the audit story compliance asks about ("did someone loosen the SLO / change the compare config to make a failing run pass after the fact?"). Five new `auditableFields` declarations: `Benchmark` (35 SLO-definition fields covering scope keys, source/dashboard linkage, panel identity, the metric-SLO triple `evaluate_type`/`requirement_operator`/`requirement_value`, the Apdex SLO triple `apdex_threshold_ms`/`min_apdex_score`/`include_failed_requests`, behavior knobs `enabled`/`valid`/`exclude_ramp_up_time`/`average_all`/`match_pattern`/the `validate_with_default_if_no_data*` pair, the embedded `configuration` jsonb that carries the threshold spec, plus alerting `alert_on_breach`/`alert_channels` and `baseline_test_run_id` — `metadata` excluded as a free-form bag); `DsCompareConfig` (8 fields covering the (sut, env, workload, dashboard, panel, metric, metrics_source) tuple plus the `config_data` jsonb — the actual ADAPT thresholds — `config_hash`/`last_modified_at` excluded as derived caches); `ProvisionedTemplateDsCompareConfig` (14 fields for golden-path templates: scope, dashboard linkage, panel/metric identity, the `regex`/`higher_is_better`/`metric_classification` triple, plus `config_overrides`); `ExpectedConfigChange` (6 fields: scope keys + `config_key`/`expected_value`/`description`); `SparseMetricExclusion` (6 fields: scope keys + `dashboard_label`/`metric_name`/`reason`). Ownership / org / team and timestamps excluded across all five (emitted via dedicated audit-row columns). Org-id resolution: `Benchmark`, `ExpectedConfigChange`, and `SparseMetricExclusion` use camelCase property / snake_case column for `organization_id`, so every call site passes `organizationIdOverride: row.organizationId`; `DsCompareConfig` and `ProvisionedTemplateDsCompareConfig` use snake_case `organization_id` directly, so `AuditService.dispatch` reads it off the ref without override. `BenchmarkMutationService` carries the full surface: `create` / `createApdexSlo` (CREATE after `repo.save`); `update` / `updateApdexSlo` (UPDATE with cloned before-snapshot from a direct `repo.findOne` — the existing `queryService.findOne` returns a mapped DTO and would lose the constructor prototype `AuditService.dispatch` consults); `delete` (DELETE *before* the FK null-out and the actual `repo.delete`); `copyToScope` emits one CREATE per persisted new row and one UPDATE (with cloned-before, refetched-after) per overwrite — per the audit architecture's "one row per entity" rule. `TestRunsConfigService.createExpectedConfigChange` and `.createSparseMetricExclusion` are upserts; the existing find-or-create-or-update flow now logs CREATE on the new branch and UPDATE on the existing branch (with cloned before-snapshot via `Object.assign(new Entity(), row)`). The two delete methods (`deleteExpectedConfigChange`, `deleteSparseMetricExclusion`) previously deleted by composite key without a pre-fetch; the migration adds a `repo.findOne` so the audit row captures the pre-delete state, gated by `if (existing)` to skip the audit when no row matches the composite key. `TestRunsMetricsService` covers four user-facing paths: `classifyMetric` upsert (CREATE/UPDATE on `ProvisionedTemplateDsCompareConfig`), `createOrUpdateDsCompareConfig` new branch (CREATE on `DsCompareConfig`; the existing-config branch delegates to `updateDsCompareConfig` which logs UPDATE — single audit row per logical user action, no double-logging), `updateDsCompareConfig` (UPDATE with cloned before-snapshot), `deleteDsCompareConfig` (DELETE before `repo.delete`). `applyGoldenPathClassifications` is intentionally **not** audited — it's a worker-driven system action triggered on test-run completion (with `created_by: 'system:golden-path'`), bucket-2 pattern: auditing it would generate noise on every test-run ingestion without compliance value. The bucket-2 decision is pinned by an explicit "does NOT audit" assertion in the spec. Module wiring: `BenchmarksModule` adds `AuditModule` import + `OnModuleInit` that registers `'benchmarks' → Benchmark`; `TestRunsModule` (already wired in PR8 for `'test-runs' → TestRun`) gets four additional registrations — `'expected-config-changes' → ExpectedConfigChange`, `'sparse-metric-exclusions' → SparseMetricExclusion`, `'ds-compare-configs' → DsCompareConfig`, `'provisioned-template-ds-compare-configs' → ProvisionedTemplateDsCompareConfig`. Allowlist 38 → 35 (removed all three service entries). Snapshot test re-recorded — picked up all five entities (each owns an `organization_id` column) with the new `auditableFields` arrays. 28 new audit-focused spec assertions across one new spec file (`benchmark-mutation.service.spec.ts`, full audit-only coverage of the 5 mutation paths: `create`/`createApdexSlo` CREATE invariants, `update`/`updateApdexSlo` UPDATE with cloned-before, `delete` with `invocationCallOrder` ordering vs. `repo.delete`), one new spec file (`test-runs-config.service.spec.ts`, both create-and-update branches and both deletes for both entities, including a "skip-audit-on-no-match" assertion for the composite-key deletes), and one new top-level describe block in the existing `test-runs-metrics.service.spec.ts` (the four user-facing paths plus an explicit "applyGoldenPathClassifications does NOT audit" assertion). Burndown updated.

## [0.2.47.62] - 2026-05-03

### Added
- **RBAC Phase 5a — audit logging in `graph-presets` + `trends-presets` + `compare-presets` (PR12).** Eighth service migration off the audit-migration allowlist; closes the user-owned customization presets group. Three new `auditableFields` declarations on the corresponding entities: `GraphPreset` (`name`, `description`, `testRunId`, `userId`, `seriesConfig`, `chartOptions`, `isGlobal` — covers identity / scope, the JSON content of the preset, and the global-visibility flag); `TrendsFilterPreset` (13 fields covering identity, the generic-vs-specific type discriminator, dashboard / metrics-source / panel scope, evaluate-type and source metadata, the JSON `seriesConfig`, the `createdForTestRunId` scope key, and the global-visibility flag); `CompareFilterPreset` (15 fields, same shape as Trends but with the additional `seriesSearchText` / `showPercentiles` / `baselineTestRunId` axes that compare-mode requires). Across all three entities the ownership / org / team columns and `created_at`/`updated_at` timestamps are intentionally excluded — they're emitted via dedicated columns on the audit row rather than the diff. All three entities use camelCase property / snake_case column naming for `organization_id` (`@Column({ name: 'organization_id' }) organizationId!`), so every audit call site passes `organizationIdOverride: row.organizationId` (matching the precedent established in PRs 8–11). `GraphPresetsService` and `TrendsPresetsService` are CREATE/DELETE-only — neither service exposes an update endpoint (preset edits go through delete-and-recreate from the UI). `ComparePresetsService` carries the full CRUD: CREATE after `repo.save`, UPDATE with explicit pre-update entity load (the existing service-layer `findOne` returns a DTO and would lose the constructor prototype that `AuditService.dispatch` consults to resolve `auditableFields`, so the new code does its own `repo.findOne` for the before-snapshot), DELETE before `repo.delete` with the same DTO-loss workaround. The cost is one extra SELECT on the compare-preset update / delete paths; the benefit is faithful before/after diffs without needing to teach `AuditService` about DTO mappings. The three modules each import `AuditModule` and register their resource type — `graph-presets` → `GraphPreset`, `trends-presets` → `TrendsFilterPreset`, `compare-presets` → `CompareFilterPreset` — with `AuditResourceRegistry` in `onModuleInit`, wiring the per-resource audit-history endpoint for all three. Allowlist 41 → 38 (removed all three preset service entries). Snapshot test re-recorded — picked up all three entities (each owns an `organization_id` column) with the new `auditableFields` arrays. 7 new audit-focused spec assertions across two new spec files (`graph-presets.service.spec.ts`, `trends-presets.service.spec.ts`) and one new top-level describe block in `compare-presets.service.spec.ts` cover the audit invariants: CREATE/UPDATE/DELETE log shapes with `organizationIdOverride`, before/after diff carry-through on the compare update, and `invocationCallOrder` checks for "log before mutation" on every DELETE. Burndown updated.

## [0.2.47.61] - 2026-05-03

### Added
- **RBAC Phase 5a — audit logging in `pyroscope-instances` + `tracing-instances` + `tracing-services` (PR11).** Seventh service migration off the audit-migration allowlist; closes the sensitive-credentials integrations group (api-keys → org/teams → test-runs → dynatrace → grafana → **pyroscope+tracing**). Three new `auditableFields` declarations: `PyroscopeInstance` (`label`, `pyroscopeUrl`, `backendUrl`, `pyroscopeStandAlone` — no credential columns on this entity); `TracingInstance` (`label`, `tracingUrl`, `tracingApiUrl`, `tracingUi`, `tracingIframeAllowed` — likewise no credentials); `TracingService` (`systemUnderTestId`, `testEnvironment`, `workload`, `tracingInstanceId`, `serviceNames` — the scoping keys that determine which tracing service applies to a given test run, the FK to `TracingInstance`, and the service-name list itself). All three entities exhibit the camelCase property / snake_case column mismatch (`@Column({ name: 'organization_id' }) organizationId!`), so every audit call site passes `organizationIdOverride: row.organizationId` — matching the GrafanaInstance / Dynatrace / TestRun precedent. `PyroscopeInstancesService` and `TracingInstancesService` follow the now-standard shape: `logCreate` after `repo.save`, `logUpdate` with cloned `before` snapshot via `Object.assign(new Entity(), entity)` to keep the prototype intact for the audit diff (the in-place mutation that follows would otherwise overwrite the pre-update field values), `logDelete` before `repo.remove`. `TracingServicesService.createOrUpdate` is the wrinkle in this PR — the upstream `TracingServiceRepository.createOrUpdate` performs an internal `findByExactMatch`-then-upsert flow, so the service does its own pre-check via the same `findByExactMatch` to split CREATE vs UPDATE for accurate audit semantics. The cost is one extra SELECT on this rarely-called write path; the benefit is "one row per logical user action" auditing instead of always-CREATE-shaped rows that would mislabel updates. `TracingServicesService.update` clones `before` from the existing-row check before delegating to the base repository's in-place `update`, then re-fetches `after` via `findById` for the diff. `TracingServicesService.delete` logs DELETE before `repository.delete`. The three modules each import `AuditModule` and register their resource type — `pyroscope-instances` → `PyroscopeInstance`, `tracing-instances` → `TracingInstance`, `tracing-services` → `TracingService` — with `AuditResourceRegistry` in `onModuleInit`, wiring the per-resource audit-history endpoint for all three. Allowlist 44 → 41 (removed all three service entries). `tracing-service.repository.ts` stays on the allowlist as a separate workstream — repository-layer audit migration is its own pass, mirrors the api-keys / dynatrace precedents. Snapshot test re-recorded — picked up all three entities (each owns an `organization_id` column) with the new `auditableFields` arrays. 10 new audit-focused spec assertions across the three new spec files (one per service) cover CREATE/UPDATE/DELETE log invariants, the createOrUpdate CREATE-vs-UPDATE branch (including verifying that no logCreate fires on the UPDATE path and vice-versa), before/after diff carry-through, and `invocationCallOrder` ordering checks for "log before mutation" on delete. Burndown updated.

## [0.2.47.60] - 2026-05-03

### Added
- **RBAC Phase 5a — audit logging in `grafana-instances` + `grafana-dashboards` + `application-dashboards` (PR10).** Sixth service migration off the audit-migration allowlist; second of the sensitive-credentials integrations group, parallel to PR9 (Dynatrace) and bundled into one PR per the same shape. Three new `auditableFields` declarations: `GrafanaInstance` (`label`, `client_url`, `server_url`, `orgId`, `username`, `snapshotInstance` — `apiKey` and `password` are encrypted credentials and excluded by name); `GrafanaDashboard` (12 dashboard-identity fields covering grafana linkage, uid/slug/name/uri, templating variables, tags, sut-membership array, and template metadata — `panels`, `variables`, `grafanaJson`, `applicationDashboardVariables`, `templateTestRunVariables`, `templateCreateDate`, and `updated` are bulk Grafana-derived JSON re-synced by the grafana-sync service and excluded as system-derived: re-recording them on every sync would generate massive, noisy diffs without compliance value); `ApplicationDashboard` (14 fields covering SUT/environment scope, grafana linkage, dashboard identity, tags, variables, replaced templating variables, snapshot timeout, and the metrics-source link). All three entities use camelCase property / snake_case column naming for `organization_id` (matching the TestRun + Dynatrace precedent), so every audit call site passes `organizationIdOverride: row.organizationId` — `AuditService.dispatch` cannot read `ref.organization_id` directly. `GrafanaInstancesService.update` mutates the loaded entity in place before `repo.save`, so the service captures a `before` snapshot via `Object.assign(new GrafanaInstanceEntity(), entity)` to keep the prototype intact for the audit diff. `GrafanaDashboardsService.update` and `.remove` previously delegated to the service-layer `findOne` for the access check (which mapped entity → DTO and lost the prototype, so the audit pipeline couldn't resolve `auditableFields`); the migration replaces those calls with a direct `repo.findOne` + `verifyOrgAccess(entity, …)` — same DB round-trip count, same access semantics, but the entity instance is preserved for the audit diff. `ApplicationDashboardsService.delete` logs DELETE for the `ApplicationDashboard` *before* the cascade transaction (mirrors PR8/PR9's "log before mutation" pattern); when `deleteFromGrafana=true` and the linked `GrafanaDashboard` is unused by any other SUT (orphaned), it additionally logs DELETE for the sibling `GrafanaDashboard` row. Cascaded `benchmarks` deletions and the `usedBySut` array maintenance update on `GrafanaDashboard` are intentionally not individually audited — same bucket-2 reasoning as test-runs (cascade noise at ingestion-rate volumes, implied by the parent DELETE row). `GrafanaModule` now imports `AuditModule` and registers all three resource types — `grafana-instances` → `GrafanaInstance`, `grafana-dashboards` → `GrafanaDashboard`, `application-dashboards` → `ApplicationDashboard` — with `AuditResourceRegistry` in `onModuleInit`, wiring the per-resource audit-history endpoint for all three. Allowlist 47 → 44 (removed all three grafana service entries). Snapshot test re-recorded — picked up all three entities (each owns an `organization_id` column) with the new `auditableFields` arrays. 10 new spec assertions across the three service spec files cover CREATE/UPDATE/DELETE log invariants, before/after diff carry-through (including the cloned-`before` for the in-place-mutation update path on grafana-instances), `logDelete` ordering before the repository delete (invocationCallOrder check) or before the cascade transaction starts (txn-not-yet-started flag check), and a sibling-DELETE assertion on `application-dashboards.delete` when the linked GrafanaDashboard is orphaned. Burndown updated.

## [0.2.47.59] - 2026-05-03

### Added
- **RBAC Phase 5a — audit logging in `dynatrace` (PR9).** Fifth service migration off the audit-migration allowlist; first of the sensitive-credentials integrations group. Three new `auditableFields` declarations: `DynatraceConfig` (`host`, `label`, `dynatraceType`, `perfanaTestRunIdAttribute`, `perfanaRequestNameAttribute` — `apiToken` and `platformApiToken` are encrypted credentials and excluded by name), `DynatraceQuery` (14 query-definition fields covering parent linkage, scope keys, panel identity, the DQL itself, and metric naming/template-variable metadata — `metricsSourceId` excluded because it's derived from a repository-side upsert, not user input), and `DynatraceEntityMapping` (8 mapping-definition fields). `DynatraceService` injects `AuditService` and emits `auditService.log{Create,Update,Delete}` for all 10 user-facing mutations: config CRUD (`create`, `update`, `delete`), query CUD (`createQuery`, `createQuerySmart`, `bulkImportQuery`, `updateQuery`, `deleteQuery`), and entity-mapping CD (`createEntityMapping`, `deleteEntityMapping`). All three entities exhibit the same camelCase property / snake_case column mismatch as `TestRun` (`@Column({ name: 'organization_id' }) organizationId!`), so every Dynatrace audit call passes `organizationIdOverride: row.organizationId` — the dispatch cannot read `ref.organization_id` directly. The query/mapping repository helpers return mapped DTO objects (via `mapEntityToDtoFields` / `mapEntityMappingToDtoFieldsWithLabel`) rather than entity instances — so the service wraps each DTO with `Object.assign(new DynatraceQuery(), dto)` (and the `DynatraceEntityMapping` analog) before handing it to `AuditService`. This restores the prototype so `AuditService.dispatch`'s `ref.constructor.auditableFields` lookup resolves to the declared array; the two helpers `toQueryAuditRef` / `toMappingAuditRef` localize the wrapping at the top of the service. `bulkImportQuery` shared-UUID mode emits one `logCreate` per persisted row (per the audit architecture's "one row per entity" rule); the non-shared mode delegates to `createQuerySmart` per row, which already emits its own audit row. `createHostMetricQueries` is intentionally not directly audited — it calls `createQuery` per metric (already covered) and additionally invokes `repository.ensureArtificialDashboardExists` and `repository.createDsCompareConfigForMetric`, both of which mutate via raw `manager.query('INSERT …')` against `grafana_dashboards` / `application_dashboards` / `ds_compare_config` (system-derived bootstrap rows, bucket-2 pattern). DELETE handlers (`delete`, `deleteQuery`, `deleteEntityMapping`) emit `logDelete` *before* the repository call (mirrors PR6/PR7/PR8 ordering) so the diff captures the pre-delete state and the audit envelope reads the still-extant entity. `DynatraceModule` now imports `AuditModule` and registers three resource types — `dynatrace-configs` → `DynatraceConfig`, `dynatrace-queries` → `DynatraceQuery`, `dynatrace-entity-mappings` → `DynatraceEntityMapping` — with `AuditResourceRegistry` in `onModuleInit`, wiring the per-resource audit-history endpoint for all three. Allowlist 48 → 47 (removed `dynatrace.service.ts`). `dynatrace.repository.ts` stays on the allowlist as a separate workstream — repository-layer audit migration is its own pass, mirrors the api-keys precedent. Snapshot test re-recorded — picked up all three Dynatrace entities (each owns an `organization_id` column) with the new `auditableFields` arrays. 11 new spec assertions across the three entities cover CREATE/UPDATE/DELETE log invariants, before/after diff carry-through, the `logDelete`-before-`repository.delete` ordering (invocationCallOrder check), and bulk-import per-row audit fan-out. Burndown updated.

## [0.2.47.58] - 2026-05-03

### Added
- **RBAC Phase 5a — audit logging in `test-runs` mutation handlers (PR8, bucket 1).** Fourth migration off the audit-migration allowlist; the marquee high-volume case. Wires `AuditService` into 7 of the 8 user-facing TestRun mutation handlers: `create-test-run`, `update-test-run`, `update-adapt-config`, `update-tags`, `update-annotations`, `update-analysis-start-offset`, and `delete-test-run`. `init-test.handler.ts` is intentionally not wired — it generates a unique `test_run_id` string and may auto-create a SystemUnderTest via the lookup service, but it does not mutate `TestRun`. `TestRun.auditableFields` declares 16 user-mutable fields covering identity (`testRunId`), test outcome (`completed`, `abort`, `abortMessage`, `consolidatedResult`), test config (`adaptConfig`, `analysisStartOffset`, `duration`, `plannedDuration`, `variables`, `expires`, `expired`), CI metadata (`applicationRelease`, `ciBuildResultsUrl`), and editorial annotations (`annotations`, `tags`); excludes immutable axes (`id`, `systemUnderTestId`, `testEnvironment`, `workload`), timestamps that bump on every save, ownership tracking, and system-derived fields (`status`, `isStale`, `staleDetectedAt`, `valid`, `reasonsNotValid`, `dataWarnings`, `deepLinks`, `deletionStatus`). Critical wrinkle: the TestRun entity's `organization_id` column maps to the camelCase property `organizationId`, which `AuditService.dispatch` cannot read from `ref.organization_id` directly — every TestRun call site passes `organizationIdOverride: testRun.organizationId`. The four raw-SQL update handlers (`update-tags`, `update-annotations`, `update-analysis-start-offset`, `update-test-run`'s second path) are not on the lint allowlist (the matcher is `repo|Repository|manager.<MUTATION_METHODS>`, which doesn't catch raw `dataSource.query`), but they're wired anyway because they're user-facing TestRun mutations. UPDATE handlers that previously did a slim `select: ['id']` existence check now load the full row to seed the audit diff. DELETE handler emits `logDelete` *before* the cascade transaction (mirrors PR6's org-delete pattern); cascaded child-table deletions (`ds_change_points`, `check_results`, `ds_*`, `transactions`, `requests_raw`, `virtual_users`, etc.) intentionally not individually audited — they're implied by the `test_runs` delete and the raw-SQL `manager.query('DELETE …')` calls would not surface to the audit lint rule's matcher. `TestRunsModule` imports `AuditModule` and registers `'test-runs' → TestRun` with `AuditResourceRegistry` in `onModuleInit`. Allowlist 51 → 48 (removed the 3 lint-flagged handlers; the 4 raw-SQL handlers were never on it). `TestRun.auditableFields` pinned by the snapshot. 15 new spec assertions in `apps/api/src/modules/test-runs/__tests__/handlers-audit.spec.ts` cover create/update/delete log invariants for all 7 wired handlers, including the override, the before-snapshot pattern for raw-SQL updates, and "log before mutation" ordering for delete. Buckets 2 (system-derived analytics writes — anomaly, changepoint, dashboard-query, stale-detection, lookup) and 3 (sub-resource CRUD — config, metrics, repositories) deferred per a decision-document section now in the audit decisions doc.

## [0.2.47.57] - 2026-05-03

### Added
- **RBAC Phase 5a — audit logging in `teams` + `team-members` (PR7).** Third service migration off the audit-migration allowlist, parallel to PR6. `Team.auditableFields = ['name', 'description', 'organization_id'] as const` and `TeamMember.auditableFields = ['user_id', 'roles', 'team_id'] as const`. The org-context resolution is inverted relative to PR6: Team rows carry `organization_id` natively so `AuditService.dispatch` picks it up without override; TeamMember rows carry only `team_id` (no `organization_id` column) and need `organizationIdOverride: member.team.organization_id` (resolved via the eagerly-loaded `team` relation in `findOne` / `findByTeamAndUser`) so org-admin scoped audit queries see membership events. `TeamsService` emits `logCreate(savedTeam)` after persist, `logUpdate(before, after)` with a cloned pre-mutation snapshot (so the post-`Object.assign` row doesn't alias `before`), and `logDelete(team)` before `repo.remove`. `TeamMembersService` emits `logCreate(savedMember, { organizationIdOverride: team.organization_id })` after `addMember` persist, `logUpdate(before, after, { organizationIdOverride: member.team.organization_id })` on `updateMemberRoles` (with `roles` array cloned into `before` so the diff is preserved), and `logDelete(member, { organizationIdOverride: member.team.organization_id })` *before* `repo.remove` in both `removeMember(id)` and `removeMemberByTeamAndUser(teamId, userId)`. `Team`'s `restrict_to_team_members` flag is intentionally excluded from `auditableFields` — it's a visibility hint, not a security boundary, and would add diff noise without compliance value. `TeamsModule` now imports `AuditModule` and registers both `'teams' → Team` and `'team-members' → TeamMember` with `AuditResourceRegistry` in `onModuleInit`, wiring the per-resource audit-history endpoint for both. Allowlist 53 → 51. Snapshot test re-recorded — picked up `Team` only; `TeamMember` is excluded from the snapshot because the snapshot scope is "entities with an `organization_id` column" (mirrors PR6's trade-off in reverse: there it was Organization that fell outside the snapshot). 16 new spec assertions across the two services (new `teams.service.spec.ts` + extended `team-members.service.spec.ts`) cover create/update/delete log invariants, including org-override resolution from the team relation and the "log fires before mutation" ordering for delete. Both `Team` and `TeamMember` are cast `as unknown as OwnedResource` at call sites (neither formally `implements OwnedResource` — Team lacks `created_by`, TeamMember lacks both `created_by` and `organization_id`); `AuditService.dispatch` only reads `id` and `organization_id` so the cast is sound. Burndown updated.

## [0.2.47.56] - 2026-05-03

### Added
- **RBAC Phase 5a — audit logging in `organizations` + `organization-members` (PR6).** Second service migration off the audit-migration allowlist. `Organization.auditableFields = ['name', 'description'] as const` and `OrganizationMember.auditableFields = ['user_id', 'roles', 'organization_id'] as const`. `OrganizationsService` injects `AuditService` and emits: `logCreate(org, { organizationIdOverride: org.id })` after persist; `logUpdate(before, after, { organizationIdOverride: id })` with a cloned pre-mutation snapshot so the diff is real (not aliased to the post-`Object.assign` row); `logDelete(org, { organizationIdOverride: id })` *before* the cascade transaction (so the audit envelope reads the still-extant entity, and the org-DELETE row precedes the cascaded raw-SQL deletions of teams/SUTs/test_runs/organization_members — which are intentionally not individually audited because they are implied by the org delete and `manager.query('DELETE …')` would not surface to the lint rule's `repo|Repository|manager.<MUTATION_METHODS>` matcher anyway). `OrganizationMembersService` injects `AuditService` and emits `logCreate(savedMember)` after `addMember` persist, `logUpdate(before, after)` on `updateMemberRoles` (with `roles` array cloned into `before` so the diff is not lost), and `logDelete(member)` *before* `repo.remove` in both `removeMember(id)` and `removeMemberByOrganizationAndUser(orgId, userId)`. `OrganizationsModule` now imports `AuditModule` and registers both `'organizations' → Organization` and `'organization-members' → OrganizationMember` with `AuditResourceRegistry` in `onModuleInit`, wiring the per-resource audit-history endpoint for both. Allowlist 55 → 53 (removed both organization-related entries). Snapshot test re-recorded — picked up `OrganizationMember` only; `Organization` is excluded because the snapshot scope is "entities with an `organization_id` column" (Organization is the root of the access-control hierarchy, so its `auditableFields` stays unpinned by that snapshot — accepted trade-off, deviation from the snapshot scope is out of PR6). 11 new spec assertions across the two services cover the create/update/delete log invariants, including the "log fires before mutation" ordering for delete and "no log on validation failures / not-found / unauthorized" guards. Both `Organization` and `OrganizationMember` are cast `as unknown as OwnedResource` at call sites — neither formally `implements OwnedResource` (Organization has no `organization_id` column at all; OrganizationMember has no `created_by`) — and `AuditService.dispatch` only reads `id` and `organization_id` so the cast is sound. Burndown updated.

## [0.2.47.55] - 2026-05-03

### Added
- **RBAC Phase 5a — audit logging in `api-keys` (PR5).** First service migration off the audit-migration allowlist. `ApiKey` now declares `static auditableFields = ['description', 'roles', 'validUntil', 'organization_id'] as const` — the bcrypt `apiKey` hash and the per-auth `lastUsed` timestamp are deliberately excluded (credential material + write-amplification noise). `ApiKeysService` injects `AuditService` and emits `logCreate(apiKey)` after persist + cache and `logDelete(apiKey)` before cache invalidation and `repo.delete`. `ApiKeysModule` imports `AuditModule` and registers `'api-keys' → ApiKey` with `AuditResourceRegistry` in `onModuleInit`, wiring the per-resource audit-history endpoint (`GET /api/audit-logs/resource/api-keys/:id`). Allowlist is now 55 entries (down from 56). Snapshot test re-recorded; 4 new spec assertions cover the create/delete log invariants (including the "log fires before mutation" ordering for delete and "no log on validation failures" for both paths). `ApiKey` does not formally `implements OwnedResource` because `created_by?` remains nullable on legacy keys — call sites cast `as unknown as OwnedResource`; `AuditService.dispatch` only reads `id` and `organization_id` so the cast is sound. The `api-key.repository.ts` data-access layer stays on the allowlist — repository-level audit migration is a separate workstream from the service-layer one. Burndown updated.

## [0.2.47.54] - 2026-05-03

### Added
- **Local pre-flight lint gate** (`npm run preflight` = `turbo run lint type-check`) wired to `git push` via `.githooks/pre-push`. The `prepare` script auto-installs the hook on `npm install` (`git config core.hooksPath .githooks`). Mirrors gstack `/ship`'s pre-flight pattern so PR-time regressions get caught locally — turbo cache typically resolves in under a second on warm trees, far faster than waiting on CI. Bypass: `git push --no-verify`.

### Fixed
- **Worker lint regression** — `apps/worker/src/schedulers/AuditPartitionManager.ts:69` had a single-line `if (!m) continue;` that violated the worker's `curly` ESLint rule. Introduced by PR2 (#230); slipped past because the dormant CI workflow didn't run. Wrapped the body in braces.
- **Web lint regression** — `app/integrations/components/IntegrationCard.test.tsx` (and other test files) were causing `@typescript-eslint/parser` to fail with a `parserOptions.project` error because the web `tsconfig.json` excludes `**/*.test.tsx`. Long-standing — undetected since PR #183. Added the standard test-file `ignorePatterns` block to `apps/web/.eslintrc.json`.

## [0.2.47.53] - 2026-05-03

### Changed
- **`AuditQueryController` migrated off `authzService.isGlobalAdmin()`** to capability-based reasoning (`Capability.SystemAuditRead`). The cross-org-vs-scoped branch in `findByFilter` now reads the user's capabilities via `authz.getCapabilities(userId, roles, null)` and checks for `SystemAuditRead` (granted only to global admins via `GLOBAL_ADMIN_CAPABILITIES`). Behavior unchanged: super-admin / system-admin / support still see cross-org rows; org-admin still scoped to accessible organizations. Restores `apps/api/.rbac-migration-allowlist.json` to empty — Phase 3c stays closed.

## [0.2.47.52] - 2026-05-03

### Added
- **RBAC Phase 5a — audit migration guard rule + drift detection (PR4).** Lays the Phase-3-style enforcement scaffolding for the upcoming service-layer audit migration:
  - **`audit-mutation-must-log` ESLint rule** (`apps/api/eslint-rules/audit-mutation-must-log.js`) — flags any service `MethodDefinition` that calls a mutation method (`save`/`delete`/`remove`/`update`/`insert`) on a `repo|Repository|manager` receiver without a paired `auditService.log{Create,Update,Delete}` call in the same method body. Mirrors the structure of `no-direct-is-global-admin`: hardcoded `INFRASTRUCTURE_FILES` (audit service+module, `AuthorizedBaseService`, `TypeOrmBaseRepository`), JSON allowlist (`apps/api/.audit-migration-allowlist.json`), per-method scan with circular-`parent`-safe AST traversal. Registered as `error` in `apps/api/.eslintrc.js`; spec/test files exempt via `overrides`.
  - **Seed allowlist (50 entries)** generated from a static scan of every service file under `apps/api/src` that mutates an `OwnedResource` entity. Six query-builder sites (`createQueryBuilder().delete()` / `.insert()`) the plan's grep regex didn't match were added after the initial lint surfaced them.
  - **`auditableFields` snapshot test** (`packages/shared/src/entities/__tests__/auditable-fields.snapshot.spec.ts`) — enumerates every TypeORM entity that owns an `organization_id` column (45 entities) and pins each one's current `auditableFields` declaration. Initially every entity maps to `null`; declarations land in PR 5+. Adding/changing a declaration surfaces as a snapshot diff and forces a deliberate "log this" or "redact" review per Q10.
  - **Allowlist JSON validity smoke test** (`apps/api/src/__tests__/audit-migration-allowlist.spec.ts`) — every CI run validates the allowlist parses cleanly, every entry resolves to an existing file under `apps/api/src`, no duplicates, POSIX paths only.
  - **Burndown audit doc** (`docs/superpowers/audits/2026-05-02-audit-phase5a-decisions.md`) — self-contained reference: spec decisions Q1–Q11, the rule's `INFRASTRUCTURE_FILES` set, seed burndown table (56 / 0 / 56), priority migration order. Update on every migration PR.
  - **Drift `/schedule` agent** (`docs/superpowers/scheduled-agents/audit-burndown-drift.md`) — every 2 weeks re-runs the discovery scan outside the allowlist and surfaces drift the lint rule missed. Stop condition: empty allowlist + 0 new sites for two consecutive runs.
  - **`apps/api/CODING_RULES.md` "Audit Logging" section** — convention for paired `auditService.log{Create,Update,Delete}` calls + per-entity `auditableFields`, with pointers to the spec/burndown/plan.

### Fixed
- **PR3 regression:** `apps/api/src/modules/audit/audit-query.controller.ts:47` calls `authzService.isGlobalAdmin(ctx.roles)` directly (the Phase 3c-deprecated pattern). The dormant `PR Quality Gate - Test Suite` workflow has not run since March, so the regression slipped through PR3's merge. Added the file to `apps/api/.rbac-migration-allowlist.json` (which Phase 3c had successfully emptied) to keep this PR scope-clean. Migrating to `getCapabilities()` / `@RequiresCapability` is Phase 3c follow-up.

## [0.2.47.51] - 2026-05-02

### Added
- **RBAC Phase 5a — audit-log read endpoints (PR3).** Two HTTP surfaces against the partitioned `audit_logs` table from PR2:
  - `GET /api/audit-logs?resourceType=&resourceId=&userId=&action=&organizationId=&startDate=&endDate=&limit=&offset=` — admin filterable search. Gated by `@Roles({ roles: ['super-admin', 'system-admin', 'support', 'org-admin'], mode: ANY })`. Super-admins see cross-org rows; org-admins are scoped to their accessible organizations via `getAccessibleOrganizations`. If a non-admin requests a specific `organizationId` they don't have access to, the endpoint returns an empty result (no information leak about whether that org exists). Pagination capped at limit ≤ 500.
  - `GET /api/audit-logs/resource/:resourceType/:resourceId` — per-resource history. RBAC follows the resource's own access semantics: controller resolves `resourceType` to its entity class via `AuditResourceRegistry`, loads the entity by `id`, then calls `authzService.canAccessResource(userId, roles, resource)`. 404 if the resource type is unregistered or the resource doesn't exist; 403 if `canAccessResource` denies. "If you can see the resource, you can see who edited it."
- **`AuditResourceRegistry` (`@Injectable()`).** Maps `resource_type` strings to entity classes for the per-resource endpoint's entity lookup. Domain modules will register their owned-resource entities in their `onModuleInit` hooks during PR5+ migration tasks. Last-write-wins for duplicate keys; `knownTypes()` returns sorted.
- **`AuditFilterDto`.** Class-validator-decorated query DTO for the admin endpoint. Uses `@Type(() => Number)` for query-string number coercion (matches existing pagination pattern in the codebase), `@IsUUID` for `organizationId`, `@IsDateString` for date bounds, `@IsIn(['CREATE','UPDATE','DELETE'])` for action (sidesteps class-transformer enum-coercion fussiness).

### Changed
- **`AuditModule` now imports `CommonModule`** (for `AuthorizationService` injection into the controller) and registers `AuditQueryController` + `AuditResourceRegistry`. Module exports `AuditService` + `AuditResourceRegistry` so domain modules can register entities in PR5+.

### Coverage
- 9 controller spec tests covering admin/non-admin scoping, org-mismatch empty-result behavior, pagination passthrough, 404 for unknown resource types, 404 for missing resources, 403 for denied access, and the happy path.
- 4 registry spec tests (register/resolve, unknown resolves to null, sorted listing, last-write-wins).
- Total audit-module test count: 30 tests across 4 suites, all passing.

## [0.2.47.50] - 2026-05-02

### Added
- **RBAC Phase 5a — partitioned `audit_logs` storage layer (PR2).** Greenfield migration drops the existing non-partitioned `audit_logs` table (scaffolding-era data with no production value, per the spec) and recreates it as a Postgres-native partitioned table (`PARTITION BY RANGE (timestamp)`) with a composite `(id, timestamp)` primary key. Five secondary indexes (timestamp DESC, user_id, organization_id partial, resource_type+id partial, action) are created at the parent and inherited automatically onto every child partition. The migration bootstraps three monthly child partitions (current month + next 2 months) via `audit_logs_YYYY_MM` naming. Retention becomes a `DROP PARTITION` operation (~instantaneous) instead of a slow `DELETE WHERE timestamp < ...`.
- **`AuditPartitionManager` daily scheduler (worker).** Runs at 03:00 UTC via `@Cron(CronExpression.EVERY_DAY_AT_3AM, { timeZone: 'UTC' })`. Two responsibilities, both idempotent: (1) ensure partitions exist for the current month + next 2 months (`CREATE TABLE IF NOT EXISTS`); (2) drop partitions older than `AUDIT_RETENTION_MONTHS` (env var, default 24). Strict regex `/^audit_logs_(\d{4})_(\d{2})$/` filters out non-date-shaped tables (`audit_logs_default`, `audit_logs_archive_2023`) so only legitimate monthly partitions are eligible for drop. Errors are caught and logged at the `cron()` level so a transient DB blip never crashes the worker. Registered in `SchedulersModule` alongside `IncrementalCollectionScheduler`.

## [0.2.47.49] - 2026-05-02

### Added
- **RBAC Phase 5a — audit-completion infrastructure (PR1).** Lays the foundation for service-layer audit logging: `nestjs-cls@^6.2.0` dep, `RequestContextStore` type + `REQ_CTX` symbol, `RequestContextModule` (global ClsModule wrapper with UUIDv4 request-id generator), `AuditContextInterceptor` (replaces the legacy `AuditInterceptor` — populates `{userId, userEmail, ipAddress, userAgent, requestId, authType}` per request, emits ZERO audit rows), `AuditableEntityClass<T>` interface + `getAuditableFields()` helper on `OwnedResource` (per-entity static `auditableFields` allowlist convention; default-nothing-logged for safety), pure-function `pickAuditable / diff / truncateOversizedFields` helpers (with 4 KB per-field cap and `{truncated, originalLength}` marker), and the slim new `AuditService` API (`logCreate(entity)` / `logUpdate(before, after)` / `logDelete(entity)` + `findByFilter` / `findByResource` queries, fire-and-forget `setImmediate` insert pattern, CLS-backed actor envelope, `actorOverride` escape hatch). Phase 5a/PR1 is functionally a no-op at runtime — the infrastructure is dormant until subsequent PRs wire service-layer audit calls. Spec at `docs/superpowers/specs/2026-05-02-rbac-phase5a-audit-completion-design.md`; plan at `docs/superpowers/plans/2026-05-02-rbac-phase5a-audit-completion.md`.

### Changed
- **`AuditAction` enum trimmed** from 7 values (`CREATE | UPDATE | DELETE | ACCESS | ACCESS_DENIED | LOGIN | LOGOUT`) to 3 (`CREATE | UPDATE | DELETE`). Phase 5a's scope is mutations only; ACCESS / ACCESS_DENIED / LOGIN / LOGOUT are deferred to Phase 5c (security monitoring) when concrete monitoring requirements drive their reintroduction. Verified zero external consumers across `apps/` and `packages/` before the trim.

### Removed
- **Legacy `AuditInterceptor`** (`apps/api/src/common/interceptors/audit.interceptor.{ts,spec.ts}`). The HTTP-method-based auto-logging (`POST` → CREATE, `GET` → ACCESS, etc.) is gone — service-layer explicit `auditService.log{Create,Update,Delete}` calls (lint-enforced via the upcoming `audit-mutation-must-log` ESLint rule in PR4) replace it. `OLD AuditService` API surface (`log()`, `logAccess()`, `logAccessDenied()`, `getResourceAuditLog()`, `getUserAuditLog()`, `getOrganizationAuditLog()`, `getAccessDeniedEvents()`, `getAuditStats()`, `healthCheck()`, plus the old positional-args `logCreate/Update/Delete`) deleted from `audit.service.ts`. ~960 net lines of dead code removed across the interceptor + service.

## [0.2.47.27] - 2026-04-30

### Refactored
- **RBAC Phase 3c — `dynatrace.service.ts` partial migration (Phase C17).** Migrated the 3 per-resource sites originally classified "Leave" in C2's pilot (`findByHost` → `canAccessResource`, `update` and `delete` → `canModifyResource`). The 21 debug-log-only sites + 5 internal `isAdmin`-passing sites remain — file stays in the allowlist for now. Initial bulk-drop attempt was aborted: a perl one-shot for the debug-log pattern matched too aggressively and broke 5 sites that referenced `isAdmin` downstream (e.g. the `attachPermissions` branch at line 211, and the `requireDynatraceMutationCapability` helper that takes `isAdmin: boolean`). Reverted and re-scoped to just the 3 standard per-resource migrations. Burndown: Bucket B 13 → 16 of 17 (94.1%) — total adjusted upward by 3 to count dynatrace's per-resource sites. Allowlist unchanged at 24 files. All 114 dynatrace tests + full 4314-test API suite pass; 0 type errors; 0 lint errors. Net 0 lines (single file, +30/-30). Documented the bulk-drop cautionary tale in the audit doc as a lesson for future migrations.

## [0.2.47.26] - 2026-04-30

### Added
- **`AuthorizationService.canAdministerAnyOrganization(userId, roles)`** — new policy primitive returning `AuthorizationResult` ({ allowed, reason }) that combines global-admin bypass + `isOrgAdminInAnyOrganization` membership check. Centralizes the "global admin OR any-org admin" pattern that 3 services were re-implementing in private `requireOrgAdmin` helpers. Both shared mock factories (`createAuthorizationServiceMock` happy + `createRestrictiveAuthorizationServiceMock`) gained the method.

### Refactored
- **RBAC Phase 3c — finish bundle (Phase C16).** Largest single C-series PR: 6 files exit the lint allowlist simultaneously. `benchmark-query.service.ts` (C5 leftovers) + `grafana/application-dashboards.service.ts` (C3) + `grafana/grafana-dashboards.service.ts` (C3) + `grafana/grafana-instances.service.ts` (C3) + `pyroscope/pyroscope-instances.service.ts` (C4) + `tracing-instances/tracing-instances.service.ts` (C4) all migrated to use `canAccessResource` (per-resource read), `canModifyResource` (per-resource org-admin write — grafana-instances only), `canAdministerAnyOrganization` (new "any-org admin" gate for the requireOrgAdmin helpers in the 3 instance services), and log-tag drops (10+ debug-log-only sites). Subtle: pyroscope/tracing keep `canAccessResource` for update/remove (preserving member-level write semantics), only grafana-instances tightens to `canModifyResource` (preserving its existing org-admin role check). Files exit allowlist en masse: 8 → **14 files exited cumulatively**; allowlist 30 → **24**. Burndown: Bucket B 6 → 13 of 14 (92.9%) — Bucket B is now nearly complete, only `users.controller.ts` (privilege gate, different shape) remains. All 4314 API tests pass; 0 type errors; 0 lint errors. Net +2 lines across all 10 changed files — the new abstraction (`canAdministerAnyOrganization`) and explanatory comment blocks balance the deleted inline policy code.

## [0.2.47.25] - 2026-04-30

### Refactored
- **RBAC Phase 3c — finish `metrics-sources.service.ts` migration (Phase C15).** Second "finish PR" following the C14 precedent. C8 (PR #195) migrated the 3 Bucket A list-filter sites and left `create` (debug-log only), `update`, `delete` (per-resource throw guards). C15 closes all 3: `create` drops the `(admin)` log tag (C11 precedent), `update` and `delete` delegate to `AuthorizationService.canAccessResource`. Also fixes a latent bug in the shared `createAuthorizationServiceMock` factory: `canAccessResource` and `canModifyResource` were mocked as boolean (`mockResolvedValue(true)`) but the real methods return `AuthorizationResult` (`{ allowed, reason }`). Bug was dormant — no consumer of the shared factory had exercised these methods until now. Fix lands in this PR; all 10 consumers benefit. File exits the lint allowlist (eighth file to do so; allowlist 31 → 30). Burndown: Bucket B 4 → 6 of 14 (42.9%) — biggest single-PR Bucket B gain so far. All 34 metrics-sources tests + full 4314-test API suite pass; 0 type errors; 0 lint errors.

## [0.2.47.24] - 2026-04-30

### Refactored
- **RBAC Phase 3c — finish `events.service.ts` migration (Phase C14).** First Phase 3c PR to "finish" a file that an earlier C-series PR (C10) partially migrated. C10 migrated the 2 Bucket A list-filter sites and left 1 Bucket B per-resource guard at `findOne` line 112. C14 closes that last site via `canAccessResource` (same pattern as C12 awr-reports and C13 alert-tag-filters). Spec updated: 2 `findOne` test assertions migrated from `isOrganizationMember` to `canAccessResource`; base mock provider gained `canAccessResource: jest.fn().mockResolvedValue({ allowed: true, reason: 'mocked' })`. File exits the lint allowlist (seventh file to do so; allowlist 32 → 31). Burndown: Bucket B 3 → 4 of 14 (28.6%). Establishes the "finish PR" precedent — partially-migrated files in the allowlist are now cheap follow-up targets. All 19 events tests + full 4314-test API suite pass; 0 type errors; 0 lint errors. Net +5 lines.

## [0.2.47.23] - 2026-04-29

### Refactored
- **RBAC Phase 3c — `alert-tag-filters.service.ts` migration (Phase C13).** First Phase 3c PR to apply both migration tools (`withOrgFilter` and `canAccessResource`) to a single file. The `findAll` method (Bucket A list-filter) migrated to `withOrgFilter` + sentinel; the `findOne` method (Bucket B per-resource guard) migrated to `canAccessResource`. Demonstrates that one PR can cleanly use both tools when the file has both shapes — a useful precedent for future multi-bucket files where forcing one tool everywhere would either duplicate centralized policy (`withOrgFilter` for per-resource) or create N+1 query regressions (`canAccessResource` per-row). File exits the lint allowlist (sixth file to do so; allowlist 33 → 32). Burndown: Bucket A 40 → 41 of 127 (32.3%); Bucket B 2 → 3 of 14 (21.4%). All 4314 API tests pass; 0 type errors; 0 lint errors. Net +5 lines.

## [0.2.47.22] - 2026-04-29

### Refactored
- **RBAC Phase 3c — `awr-reports.controller.ts` migration (Phase C12).** First Phase 3c PR to migrate Bucket B (per-resource access guard) sites instead of Bucket A (list-filter) sites. Both private guards `validateTestRunAccess` and `validateReportAccess` previously inlined the admin / legacy-null-org / `isOrganizationMember` policy chain. Migrated to delegate to `AuthorizationService.canAccessResource` (same C7 pattern), which centralizes the three policy branches in one place. The resource lookups (TypeORM relation + raw SQL chain) are unchanged — only the policy decision moves out. File exits the lint allowlist (fifth file to do so since Phase 3c began; allowlist 34 → 33). Burndown: Bucket B 0 → 2 of 14 (14.3%) — first Bucket B progress. All 402 awr tests + full 4314-test API suite pass; 0 type errors; 0 lint errors. Net +5 lines (the only Phase 3c migration so far that grew the file — the growth is the explanatory comment block in front of the `canAccessResource` call).

## [0.2.47.21] - 2026-04-29

### Refactored
- **RBAC Phase 3c — `compare-presets.service.ts` migration (Phase C11).** Heterogeneous single-file migration: refactored `validateTestRunAccess(testRunId, userId, roles)` → `(testRunId, orgIds: string[] | null)` to use the C9 sentinel pattern, then migrated all 5 method-level `isGlobalAdmin` sites — 4 via `withOrgFilter` (`create`, `findAll`, `findOne`, `update`) and 1 via log-tag removal (`remove`, where `isAdmin` was used solely for ` (admin)` log decoration with no behavioral consequence). Incidental optimization: the `findAll` per-row access loop now reuses one `orgIds` value across all iterations instead of re-evaluating `isGlobalAdmin` + cache-fetching `getAccessibleOrganizations` per global preset. File exits the lint allowlist (fourth file to do so since Phase 3c began; allowlist 35 → 34). Burndown: Bucket A 35 → 40 of 127 (31.5%). All 121 compare-presets tests + full 4314-test API suite pass; 0 type errors; 0 lint errors. Net -7 lines.

## [0.2.47.20] - 2026-04-29

### Refactored
- **RBAC Phase 3c — `events.service.ts` migration (Phase C10).** Migrated 2 canonical Bucket A list-filter sites (`findAll`, `findByTestRun`) from the `if (!isAdmin) { load orgs; filter }` pattern to `withOrgFilter` + `orgIds === null` sentinel. The 1 per-resource throw guard at `findOne` (line 112) is left in place — same disposition as the C8 metrics-sources bundle. File remains in the allowlist. Burndown: Bucket A 33 → 35 of 127 (27.6%). All 19 events tests + full 4314-test API suite pass; 0 type errors; 0 lint errors.

## [0.2.47.19] - 2026-04-29

### Refactored
- **RBAC Phase 3c — `adapt.service.ts` migration (PR #198 candidate).** Multi-bucket migration: removed two trivial passthrough wrappers (`private isGlobalAdmin`, `private loadAccessibleOrganizations`), refactored `validateTestRunAccess(testRunId, isAdmin, orgIds[])` → `(testRunId, orgIds: string[] | null)` to use the `null = admin` sentinel from `withOrgFilter`, and migrated all 8 `isGlobalAdmin` call sites in `getTrackedRegressions`, `getTrackedRegressionsCount`, `resolveTrackedRegressionsByTestRun`, `resolveTrackedRegression`, `getTrackedDifferencesChart`, `getCorrelatedRegressions`, `getDsAdaptConclusion`, `getEnrichedConclusion`. File exits the lint allowlist (third file to do so since Phase 3c began; allowlist 36 → 35). Burndown: Bucket A 25 → 33 of 127 (26.0%), Local wrappers 1 → 2 of 13 (15.4%). All 93 adapt tests + full 4314-test API suite pass; 0 lint errors; 0 type errors.

## [0.2.47.18] - 2026-04-29

### Fixed
- **Creating a report template from System Under Test config returned 400 "User must belong to an organization to create report templates" even for organization admins.** `ReportTemplateController` gated `create`, `copy`, and `duplicate` on `ctx.organizationId`, but that value only populates from the JWT or API key. Keycloak JWTs don't carry org membership in this project (organizations live in the database), so every Keycloak-authenticated user — including org admins — saw `ctx.organizationId === undefined` and hit the 400. Fix injects `AuthorizationService` into the controller and falls back to `getAccessibleOrganizations(ctx.userId)` when `ctx.organizationId` is empty, matching the pattern already used in `ApiKeysController`. All 446 reports module tests pass.

## [0.2.47.15] - 2026-04-29

### Fixed
- **Empty modal when configuring sections on a new report template.** From the System Under Test config view, opening Reporting Templates → Create Template → Configure Sections rendered a blank dialog (only the title bar and Cancel button). The `GenerateReportDialog` mounted in `template-builder` mode initialized `showTemplateSelector` to `true` regardless of mode, and the template-fetch `useEffect` short-circuits in template-builder mode, so the flag never flipped. The render gates then hid both the section builder and the Save Configuration button. Fix initializes `showTemplateSelector` to `!isTemplateBuilder` at `apps/web/components/reports/report-generation/GenerateReportDialog.tsx:194` so the builder UI shows immediately when entering template-builder mode. The default report-generation flow (no `mode` prop) is unaffected. All 50 tests in `apps/web/__tests__/components/reports/GenerateReportDialog.test.tsx` pass.

## [0.2.47.14] - 2026-04-29

### Refactored
- **Phase 3c — `ReportGenerationService` fully migrated; second file to exit the allowlist.** First multi-bucket migration in the Phase 3c rollout — touches three audit categories in one PR. Migrates 4 canonical Bucket A "filter bypass" sites (`findAll`, `findByTestRunId`, `getSummary`, `getPendingReports`) to `withOrgFilter`. Removes the local `private isGlobalAdmin()` wrapper (line 138) plus its `ADMIN_ROLES` constant — first reduction of the "Local wrappers" audit counter from its 0/13 starting point. Refactors the two private per-resource ACL helpers (`isTestRunAccessible`, `isReportAccessible`) to delegate to `AuthorizationService.canAccessResource`, which already implements the admin / legacy-null-org / org-membership check. Both helpers preserve a `!userId` short-circuit so internal/system calls still bypass auth as before. `team_id` is intentionally omitted from the `OwnedResource` payload to preserve the prior behavior of not checking team membership for these resources. The existing spec needed only a one-line mock update (added `canAccessResource: jest.fn().mockResolvedValue({ allowed: true, reason: 'mocked' })` alongside the existing `isGlobalAdmin` and `getAccessibleOrganizations` mocks); 446 reports tests pass. The file now has zero direct `isGlobalAdmin` references and has been **removed from `.rbac-migration-allowlist.json`** — second file to exit the allowlist since Phase 3c began. Allowlist size: 37 → 36. Net diff: -48 lines. Audit progress: Bucket A migrated 18 → 22 of 127 (17.3%); Local wrappers migrated 0 → 1 of 13 (7.7%). See `docs/superpowers/audits/2026-04-26-audit-decisions.md` for the full per-site classification.

## [0.2.47.13] - 2026-04-29

### Refactored
- **Phase 3c — `ReportDataFetcherService` fully migrated to `withOrgFilter`; first file to exit the allowlist.** All 8 `isGlobalAdmin` sites in this 1810-line service were canonical Bucket A "filter bypass" sites — 100% canonical density, the strongest signal seen in the Phase 3c rollout. Adds a private `resolveOrgFilter(userId, roles, paramStart, alias)` helper that wraps `withOrgFilter` + the existing `buildOrganizationFilterClause`, used at 4 single-derivation sites (collapses each 11-line block to a single line). The 4 remaining sites use inline `withOrgFilter` directly: 2 share `orgIds` across multiple filter clauses (`getThroughputStats` triple-derivation, `getVirtualUserStats` double-derivation), 1 uses dynamic per-iteration paramIdx in a loop (`getMetricsTimeSeries`), 1 has a custom `EXISTS(...)` clause shape (`getAvailableMetricsPanels`). Behavior is unchanged — the `!userId` short-circuit (internal/system call bypass) is preserved everywhere. Net diff: -29 lines despite adding the new helper (76 removed, 47 added). The file now contains zero direct `isGlobalAdmin` references and has been **removed from `.rbac-migration-allowlist.json`** — first file to exit the allowlist since Phase 3c began. Allowlist size: 38 → 37. Audit progress: Bucket A migrated 10 → 18 of 127 (14.2%). See `docs/superpowers/audits/2026-04-26-audit-decisions.md` for the full per-site classification.

## [0.2.47.12] - 2026-04-29

### Refactored
- **Phase 3c — `BenchmarkQueryService` migrated to `withOrgFilter`.** Three canonical Bucket A "filter bypass" sites migrated: `findAll`, `getSystemEnvironmentsAndWorkloads`, and `getBenchmarkTagSyncStatus`. Highest density per-file in this rollout so far (3 of 5 isGlobalAdmin sites canonical, 60%). The `getBenchmarkTagSyncStatus` migration also collapsed an admin-vs-non-admin code split — both branches now share the same query path with the `orgIds === null` predicate gating org-scoped filtering. Behavior is unchanged. The per-resource guard in `findOne` and the Phase 4-stub `syncTagsWithApplicationDashboards` debug log stay inline, so the file remains in `.rbac-migration-allowlist.json`. Audit progress: Bucket A migrated 7 → 10 of 127 (7.9%). See `docs/superpowers/audits/2026-04-26-audit-decisions.md` for the full per-site classification.

## [0.2.47.11] - 2026-04-29

### Refactored
- **Phase 3c — Pyroscope + Tracing instances bundle migrated to `withOrgFilter`.** `PyroscopeInstancesService.findAll` and `TracingInstancesService.findAll` now resolve list-filter org scope via the shared `withOrgFilter` helper. Both methods previously had a 3-branch organization-filtering shape (`organizationId && !isAdmin` / `organizationId && isAdmin` / `!isAdmin`) where the first branch made an extra `getAccessibleOrganizations` call to validate the requested org. Migrating collapses this to 2 branches and eliminates the duplicate call — same input/output for all 5 call shapes (admin / non-admin × with-orgId / no-orgId / no-access-orgId). Behavior is unchanged. Audit progress: Bucket A migrated 5 → 7 of 127 (5.5%). See `docs/superpowers/audits/2026-04-26-audit-decisions.md` for the full per-site classification.

## [0.2.47.10] - 2026-04-29

### Refactored
- **Phase 3c — Grafana services bundle migrated to `withOrgFilter`.** Three services (`GrafanaInstancesService`, `GrafanaDashboardsService`, `ApplicationDashboardsService`) now resolve list-filter org scope via the shared `withOrgFilter` helper introduced in PR #175 (the dynatrace pilot). 4 canonical Bucket A sites migrated: `findAll` in all three services plus `findOne` in `ApplicationDashboardsService`. Behavior is unchanged — `orgIds === null` preserves the previous `isGlobalAdmin === true` semantics exactly, including in the existing debug logs. Per-resource throw guards, custom guard helpers (`requireOrgAdmin`, `verifyOrgAccess`), and debug-log-only `isGlobalAdmin` captures stay inline (same disposition as the dynatrace pilot). Audit progress: Bucket A migrated 1 → 5 of 127 (3.9%). See `docs/superpowers/audits/2026-04-26-audit-decisions.md` for the full per-site classification.

## [0.2.47.9] - 2026-04-29

### Fixed
- **Dynatrace query dialogs now show the permission error inline.** When a non-admin user tried to add, edit, or delete a Dynatrace query, the API correctly returned `You do not have permission to modify this Dynatrace query`, but the dialog stayed open and the error rendered in the section *behind* the dialog where the user couldn't see it. The `useDynatraceQueries` hook now tracks a separate `actionError` for create/update/delete failures and passes it into the open dialog (Add, Edit, Import, Delete, Batch Delete). The list-level `error` remains for fetch failures only. Each dialog closes with `setActionError(null)` so stale errors don't bleed across opens.

## [0.2.47.8] - 2026-04-28

### Security / Fixed
- **Authorization bypass on Dynatrace DQL queries and entity mappings (RBAC Phase 3 follow-up).** `PATCH /api/dynatrace/queries/:id`, `DELETE /api/dynatrace/queries/:id`, and `DELETE /api/dynatrace/entities/mappings/:id` had no authorization check — any authenticated user (org-member, org-viewer, even outside the parent config's org) could update or delete any DQL query or entity mapping. Confirmed in production logs: an org-member user successfully ran `[DynatraceService] Dynatrace DQL query 5715d100-… deleted successfully` against a query owned by a different ownership context. The Phase 3b pilot only covered the parent `DynatraceConfig` endpoints; the sub-resources retained stale `// Phase 4 will add organization_id` TODOs even though the columns had already been added by the broader ownership migration. **Backend change:** `updateQuery`, `deleteQuery`, `deleteEntityMapping` now load the row, verify the caller has `Capability.IntegrationDynatraceUpdate` / `IntegrationDynatraceDelete` for `existing.organizationId`, and reject pre-backfill rows (org_id IS NULL) for non-admins. Global admins still bypass via `getCapabilities` returning the global cap set. Three new regression tests in `dynatrace.service.spec.ts` cover member-deny / org-null-deny / member-deny-on-delete shapes.
- **DQL query and entity-mapping creates now persist `organization_id` / `created_by` / `updated_by`.** `createQuery`, `createQuerySmart`, `bulkImportQuery`, `createEntityMapping` previously created rows with `organization_id = NULL` (8/8 queries and 4/4 mappings in the demo DB had null org_id at fix time). New rows derive `organization_id` from the parent `DynatraceConfig` and capture the authenticated user as creator/updater. The repository surface now takes an optional `QueryOwnership` tuple and the parent-config + capability check is centralized in `DynatraceService.requireDynatraceMutationCapability` so the four create paths can't drift. Service-layer test fixtures were updated to mock the parent-config lookup; existing test coverage now asserts the ownership tuple is forwarded to the repository.
- **Backfill migration `BackfillDynatraceQueryAndMappingOwnership1777600000000`.** UPDATEs every `dynatrace_queries` and `dynatrace_entity_mappings` row that has `organization_id IS NULL`, joining on the parent config to inherit `organization_id`, `team_id`, `created_by`, `updated_by`. Without this, the new mutation guards would still let everyone touch existing rows because they're all on the legacy null-org path. Idempotent: only updates null rows. `down()` is a no-op by design — reverting would re-open the security gap; re-running `up()` after a mistaken `down` is safe.

### Notes
- The DQL query and entity-mapping DTO mappers now expose `organizationId`, `createdBy`, `updatedBy` so service-level guards can read them off the loaded row without bypassing the DTO layer. This is also a pre-requisite for the upcoming `_permissions` enrichment on these endpoints (Phase 3b extension to sub-resources, not in this release).

## [0.2.47.7] - 2026-04-28

### Changed
- **`api-keys` migrated to the capabilities API (RBAC Phase 3c, first per-service pilot).** Removed all direct `authzService.isGlobalAdmin()` calls from `apps/api/src/modules/api-keys/api-keys.service.ts` and `api-keys.controller.ts`; both files dropped from `apps/api/.rbac-migration-allowlist.json` (allowlist 40 → 38). Authorization now flows through `AuthorizationService.getCapabilities(userId, roles, organizationId)` and three new capabilities — `Capability.ApiKeyRead` / `ApiKeyCreate` / `ApiKeyDelete` — wired into `ROLE_CAPABILITIES`: org-admins get all three, org-members and org-viewers get `ApiKeyRead` only, global admins inherit everything via `GLOBAL_ADMIN_CAPABILITIES`. **Behaviour change:** create and delete are now scoped to the *target* organization (not "any org you admin"). Previously a user who was org-admin in org A but only org-member in org B could create/delete keys in B because `requireOrgAdmin` was satisfied by ANY admin role; the new `getCapabilities(userId, roles, targetOrgId)` check denies that path. Read paths return empty (not 403) when the caller lacks `ApiKeyRead` in the requested org, preserving the "don't leak org existence" property of the previous implementation. The "is global admin" check uses `Capability.SystemManageGlobalSettings` as the canonical marker — that capability is only granted via `GLOBAL_ADMIN_CAPABILITIES` so its presence is a stable proxy without re-introducing a deprecated `isGlobalAdmin()` call.
- **Privilege-escalation guard refactored.** `validateRequestedRoles(requestedRoles, creatorRoles, isGlobalAdmin)` now takes the admin bypass as an explicit pre-computed flag instead of calling `authzService.isGlobalAdmin(creatorRoles)` inline; the caller computes `isGlobalAdmin` once via `getCapabilities` and passes it down. Keeps the method synchronous and trivially testable while removing the deprecated call.
- **Default `AuthorizationService` test mock now returns `GLOBAL_ADMIN_CAPABILITIES` from `getCapabilities()`** instead of a hand-curated two-element list. Reflects the mock's stated "allows all operations" intent and means newly-migrated services get permissive defaults out of the box without per-test overrides. The restrictive mock (`createRestrictiveAuthorizationServiceMock`) still returns `[]` for capability-denial tests.

### Notes
- Migration recipe followed: bucket B sites (controller-boundary "is admin?" gates) replaced with `getCapabilities` checks scoped to the target organization. The `@RequiresCapability` decorator was evaluated for the controller layer but skipped for this pilot because most api-keys endpoints derive the org from the persisted resource (after a DB lookup), not from the request — service-layer capability checks are the correct fit for that shape. Future pilots with body/param-resolved org IDs will use the decorator.
- All 4311 api unit tests pass; 74 in `api-keys.service.spec.ts` and 59 in `api-keys.controller.spec.ts` exercised. Lint (with `no-direct-is-global-admin` enforced) clean across api-keys files.

## [0.2.47.6] - 2026-04-28

### Fixed
- **`RestoreRlsPoliciesPostTeamIdRemoval` migration failed on `url_patterns`** with `column "organization_id" does not exist`. The migration's `replacePolicies` helper hardcoded `organization_id, (created_by)::text` references on every policy expression, but `AddWorkloadToEvents` (1776148518354) had previously dropped both columns from `url_patterns` AND `generated_reports` — only `api_keys` retained them. Reworked `replacePolicies` to take per-operation SQL expressions explicitly. `api_keys` keeps the ownership-based 2-arg policies. `url_patterns` (deduplication cache, no per-row ownership) and `generated_reports` (lost ownership in AddWorkloadToEvents, pending Phase 4 restoration) both ship with permissive read/insert and admin-only update/delete: defense-in-depth without referencing columns that don't exist. Fix is forward-compatible: production envs that recorded the migration as completed (somehow) skip it; envs where it failed (the common case) re-run cleanly because every operation is `DROP POLICY IF EXISTS` + `CREATE POLICY` and `CREATE OR REPLACE FUNCTION` for the helpers.

## [0.2.47.5] - 2026-04-28

### Added
- **`@RequiresCapability` decorator + `CapabilityGuard` (RBAC Phase 3c foundation).** The decorator at `apps/api/src/common/decorators/requires-capability.decorator.ts` stores the required capability + an org-id source (`{ orgIdParam, orgIdFromBody, orgIdFromQuery }`) as Reflector metadata. The guard at `apps/api/src/common/guards/capability.guard.ts` reads the metadata, extracts userId + roles via `KeycloakEnhancedAuthGuard.getUserId/.getRoles` (auth-method-agnostic — works for both JWT and API key callers), resolves the org ID from the configured request source, calls `AuthorizationService.getCapabilities(userId, roles, orgId)`, and either grants the request or emits a structured WARN log (`Capability denied: capability=… userId=… orgId=… route=…`) and throws `ForbiddenException`. DB failures from `getCapabilities` deliberately bubble up as 500 — silent empty caps would let mutations through that should be denied. With this in place, controllers gating Bucket B sites (the 14 `if (!isGlobalAdmin) throw ForbiddenException` patterns the audit log enumerates) can now use `@RequiresCapability(Capability.X, { orgIdParam: '…' })` declaratively at the controller boundary instead of inlining the check inside the service.
- **CapabilityGuard integration test** at `apps/api/src/common/guards/capability.guard.integration.spec.ts` boots a minimal NestJS app, registers `CapabilityGuard` via `APP_GUARD`, and fires real HTTP requests through a test controller decorated with `@RequiresCapability`. Real Reflector, real metadata, real decorator, real guard, real Logger spy, real supertest. Only `AuthorizationService.getCapabilities` is mocked (its own coverage lives in the unit specs from Phase 3a). Closes the one outstanding gap from `/plan-eng-review`'s Failure modes section: the guard's full pipeline (metadata → extraction → authz → log → throw) is now end-to-end verified, not just unit-tested in isolation.

### Notes for migration
- Phase 3c per-service rollout begins after this PR. The migration recipe is in `docs-site/content/Architecture/Capabilities and RBAC.md`: Bucket A sites use `withOrgFilter`; Bucket B sites use the new `@RequiresCapability` decorator at the controller boundary; Bucket C sites consult the audit log case-by-case. The `local/no-direct-is-global-admin` lint rule still blocks new direct `isGlobalAdmin()` usage outside `INFRASTRUCTURE_FILES` and the grandfathered `apps/api/.rbac-migration-allowlist.json`.
- The audit log's "Migration progress" burndown table tracks Bucket A / Bucket B / local-wrapper progress. When a service file is migrated, remove its entry from the allowlist and update the burndown counts.
- Date-bound revisit gate is **2026-08-01**: if the burndown isn't ≥50% by then, the team explicitly re-evaluates.

## [0.2.47.4] - 2026-04-28

### Added
- **RBAC frontend pilot — closes the Dynatrace integration UX gap (RBAC Phase 3 frontend, FE.1 + FE.2 + FE.3).** New `usePermissions()` React Query hook (`apps/web/hooks/usePermissions.ts`) fetches `GET /api/users/me/permissions` once per session, caches with `staleTime: Infinity`, and exposes `can(action, ctx?)` with `resourcePermissions` precedence over capabilities. New `<RequiresPermission action orgId resourcePermissions disabledReason>` wrapper component (`apps/web/components/auth/RequiresPermission.tsx`) renders children disabled-with-tooltip when the capability check fails — the v1 ships a single render mode (the speculative hide / custom-fallback / render-prop modes were dropped per the eng-review YAGNI finding). The Configure and Delete buttons on every IntegrationCard (`apps/web/app/integrations/components/IntegrationCard.tsx`) are now wrapped: org-non-admins see disabled buttons with an "Org admin only" tooltip instead of clickable buttons that 403 on submit. **The original report — `test@perfana.io` (org-member + org-viewer) clicking Configure on a Dynatrace card and getting a silent 403 — is now closed at the UX level.** When the page-level data flow surfaces `instanceData._permissions` from the Phase 3b server hint, the wrapper picks up the per-row answer automatically (no further frontend changes needed); until then it falls back gracefully to capability-based decisions via `usePermissions().can()`. 19 new tests across the three components: 7 for `usePermissions` (3 baseline + 4 from the eng review covering resourcePermissions precedence, error-state, and org-switch React Query invalidation), 7 for `RequiresPermission`, 5 for `IntegrationCard` including the regression case for the original bug.

## [0.2.47.3] - 2026-04-28

### Added
- **Per-resource `_permissions` field on Dynatrace config responses (RBAC Phase 3b pilot).** `GET /api/dynatrace`, `GET /api/dynatrace/:id`, and `GET /api/dynatrace/host/:host` now include `_permissions: { update: boolean, delete: boolean }` on every returned config. The boolean is computed server-side from the requesting user's capability set for the config's organization (`integration:dynatrace:update` / `integration:dynatrace:delete`); legacy configs with `organization_id IS NULL` short-circuit to `update: true, delete: true` to match existing service-level behavior (the Phase-4 escape hatch closes when `organization_id` becomes NOT NULL). Capability lookups are batched per unique organization across the result set, so a `findAll` returning N configs across M unique orgs costs M Redis hits, not N. The frontend (Phase 3b consumer, FE.1/FE.2/FE.3) reads this field directly to gate Configure/Delete buttons without a round-trip to `/me/permissions`. Pilot scope: Dynatrace only — Grafana, Pyroscope, and Tracing integrations stay on the original pattern until they adopt incrementally.
- New `attachPermissions(resource | resources, permissionsMap)` serializer at `apps/api/src/common/serializers/with-permissions.serializer.ts`. Generic, supports single resource and array overloads, immutable input. Reused by every future endpoint that exposes per-row permissions.
- `_permissions` field added to `DynatraceConfigDto` with `@ApiPropertyOptional` Swagger decoration so the Swagger UI at `/api/docs` reflects the field on `GET /api/dynatrace` and `GET /api/dynatrace/:id` responses.

## [0.2.47.2] - 2026-04-28

### Added
- **Capabilities API foundation (RBAC Phase 3a).** New `Capability` enum (~30 typed string literals), `CapabilitiesService` (pure mapping from `(systemRoles, orgRoles, teamRoles)` to capability set), `AuthorizationService.getCapabilities(userId, roles, orgId, teamId?)`, and `GET /api/users/me/permissions` endpoint returning `{ userId, global: string[], byOrg: Record<orgId, string[]> }`. Capabilities are computed per `(userId, organizationId, teamId)`, cached in Redis with a versioned-key strategy (`auth:capabilities:{userId}:{orgId}:{teamId}:v{version}` plus a per-user `auth:capabilities-version:{userId}` counter), and invalidated via `INCR` on the version counter when membership changes. The versioned strategy avoids `redis.keys()` scans entirely — every prior cached entry becomes unreachable in O(1) on invalidation, then expires via TTL. Cold-path role loads are parallelized via `Promise.all` so `/me/permissions` p99 stays at one round-trip's latency regardless of org count. Auth-method-agnostic by construction: JWT (`request.user.roles` from Keycloak `realm_access` + client roles) and API key (`request.apiKey.roles`) callers flow through the same `getRoles()` unification and the same capability mapping. Closes the foundation requirement of CLAUDE.md's RBAC Phase 3.
- **RBAC migration tooling.** Custom ESLint rule `local/no-direct-is-global-admin` blocks new direct `authzService.isGlobalAdmin()` usage outside the AuthorizationService and a permanent `INFRASTRUCTURE_FILES` exemption set (which covers `authorization.service.ts`, `authorized-base.service.ts`, `with-org-filter.ts`, and `capability.guard.ts` — the helpers that legitimately encapsulate the admin-bypass check). A grandfathered `apps/api/.rbac-migration-allowlist.json` (40 files at ship time) tolerates existing sites; removing a file from the allowlist is the trigger for migrating its sites to the capabilities API. The audit log at `docs/superpowers/audits/2026-04-26-audit-decisions.md` now has a "Migration progress" burndown table; allowlist size IS the burndown. `CONTRIBUTING.md` documents the adjacent-migration rule (when you touch an allowlisted file, migrate its sites in the same PR). A drift-check `/schedule` agent at `docs/superpowers/scheduled-agents/rbac-drift-check.md` catches new sites the lint rule missed (e.g., from merge conflicts or new dependencies). The plan's date-bound revisit gate is **2026-08-01**: if the burndown isn't ≥50% migrated by then, the team explicitly re-evaluates the architecture or the priorities — preventing silent stalling.
- **Engineer-facing docs.** `docs-site/content/Architecture/Capabilities and RBAC.md` covers the two-surface authorization model (capabilities answer "can I do action X in scope Y?" — used for menu/button gating, route guards, and pre-fetch decisions; resource ACL `canAccessResource`/`canModifyResource` answer "can this user touch this specific row?" — used inside services after a resource is loaded), the current role-→-capability mapping (system, organization, team), how to add a new role or capability, and the Bucket A/B/C migration recipe. The lint rule's deprecation message now points at this page so blocked developers get a real how-to instead of an audit-log link.

### Changed
- `CLAUDE.md` "RBAC Implementation Status" table: Phase 3 row updated to "In progress (foundation shipped 2026-04-28; per-service rollout tracked in `docs/superpowers/audits/2026-04-26-audit-decisions.md` — burndown 0% / target 50% by 2026-08-01)".

## [0.2.47.1] - 2026-04-26

### Changed
- Pilot of a `withOrgFilter(userId, roles, authzService)` helper for the recurring "if global admin, return everything; else filter by accessible org IDs" pattern (`apps/api/src/common/utils/with-org-filter.ts`). Migrates one method — `DynatraceService.findAll` — as proof-of-pattern; the other Bucket A sites enumerated by the 2026-04-26 codebase audit (`docs/superpowers/audits/2026-04-26-audit-decisions.md`) stay on the original inline pattern and can adopt incrementally per-service. The audit's site re-verification on `dynatrace.service.ts` found 1 truly-canonical bypass-filter site of the 25 originally flagged; the other 24 were debug-log captures or per-resource guards left untouched. No behaviour change — debug logs preserve their `isGlobalAdmin=true/false` semantics by deriving the boolean from `orgIds === null`. Tests: 3 new helper tests cover admin/non-admin/empty-membership cases; full `apps/api` suite (4256 tests) green; type-check and lint clean.

## [0.2.47.0] - 2026-04-24

### Added
- Scenario filter above the Performance Analysis card tabs, styled to match the Grafana Dashboards tag filter. Select one or more scenarios to scope every tab (Overview, Top 10 Transactions, Top 10 Requests, Top 10 URLs, Error Analysis) to just those scenarios; empty selection is a no-op and shows everything. Chips are derived from the loaded transactions, so only scenarios that actually exist in this run appear. A "No Scenario" chip is rendered only when the run contains rows with null/empty `scenario_name`. On the Overview tab, filtering recomputes the `Overall Test Metrics` panel (weighted avg/p95/p99 response time, apdex, error rate, peak throughput, peak virtual users) from the filtered transactions and from the matching `by_scenario` entries on throughput/VU stats, so the "overall" aggregates reflect only the selected scenarios. Top 10 tabs filter samplers/transactions before aggregation into dimensions, so rankings (slowest, highest throughput, highest impact, highest error rate) recompute against the filtered pool. For Error Analysis, the five `/api/test-runs/:id/error-analysis/{summary,by-code,by-transaction,over-time,over-time-by-code}` endpoints accept an optional `scenarios` query parameter (comma-separated scenario names; the sentinel `__NO_SCENARIO__` matches `scenario_name IS NULL`) and the service applies `AND (scenario_name = ANY($list) OR scenario_name IS NULL)` to `requests_error` — and the corresponding `requests_raw` count used for the overall error rate — when the parameter is present. The frontend hook refetches when the selection changes; the details endpoint is unchanged (still keyed by transaction/sampler/url).

## [0.2.46.0] - 2026-04-24

### Added
- TimescaleDB continuous aggregates (CAGGs) over the three high-volume request hypertables: `requests_raw_{5s,1m,5m}`, `transactions_{5s,1m,5m}`, and `requests_error_{5s,1m,5m}` (migration `1777500000000-AddContinuousAggregates`). The `1m` view is hierarchical — materialized from `5s` — and `5m` is materialized from `1m`; associative aggregates (count, sum, weighted avg via `sum(x*n)/NULLIF(sum(n),0)`, min, max, and `rollup(percentile_agg)` for tdigest percentiles) make this safe. Grafana panels resolve a `cagg_suffix` template variable from `${__interval_ms}` (5s when `<= 15000`, 1m when `<= 300000`, else 5m) and query `FROM <table>_${cagg_suffix}`, cutting p50 panel latency from ~4 s (raw scan of ~12 M index entries on a 30-minute window) to under 200 ms (direct lookup on pre-bucketed rows). Each CAGG gets a refresh policy (30 s cadence on 5s, 1 min on 1m, 5 min on 5m; 1-minute `end_offset` keeps jobs out of the current chunk's write path) and a 90-day retention policy — intentionally longer than any retention on raw so long-term trend panels survive raw-data pruning. Aggregate columns were chosen from the actual panel queries: `n, n_ok, n_err, avg_rt, min_rt, max_rt, pct_agg` plus per-table extras (`avg_connect, avg_latency, bytes_in, bytes_out, avg_response_size` on `requests_raw`; `n` only on `requests_error`, which stores per-error-row data that CAGGs can't represent). The migration is idempotent (`CREATE MATERIALIZED VIEW IF NOT EXISTS` plus `if_not_exists => TRUE` on policies) and reversible (`down()` drops views in reverse hierarchy order with `CASCADE`, which also removes the associated policies). Verified under both TypeORM `migrationsTransactionMode: 'all'` (CLI) and `'each'` (production `run-migrations.ts`) — TimescaleDB 2.26.3 accepts CAGG DDL inside a transaction block, so no `transaction = false` opt-out is needed. Dashboard JSON rewrites for `template-timescaledb-jmeter`, `template-timescaledb-transaction-analysis`, and `template-timescaledb-request-analysis` ship as a companion change in the `perfana-demo` repo on branch `perfana-next-gen`. Live "now" stat panels (queries filtering `time > now() - interval '<60 seconds>'`), row-level detail panels (e.g. error-message lookup by `random_id`), and success-filtered single-number stats on the per-sampler/per-transaction drill-down dashboards stay on raw hypertables — the CAGG doesn't distinguish success from failure for response-time aggregates, and the composite index from #137 keeps those narrowly-scoped queries responsive. See `docs-site/content/Database/Continuous Aggregates.md` for the full decision record, including the aggregate-column choices, refresh-lag expectation (~60 s), and known semantic shifts on time-series response-time panels. Closes #147.

## [0.2.45.0] - 2026-04-24

### Added
- Space-partition dimension `by_hash('system_under_test', 4)` added to the `requests_raw`, `requests_error`, and `transactions` hypertables (migration `1777300000000-AddSpaceDimensionToRequestHypertables`). Scope is new-chunk behavior only — existing chunks keep their single-partition layout, so the practical win lands as traffic rolls forward and new chunks are created. The benefit is strongest on deployments with several concurrently-active SUTs: the planner can prune non-matching hash buckets on SUT-filtered queries before touching chunk data, and per-chunk decompression on aggregation queries is scoped to a single hash bucket instead of mixing rows from every SUT in the chunk. Operators wanting retroactive partitioning on existing chunks must follow the documented offline rebuild procedure (`docs-site/content/Operations/Hypertable Space Rebuild.md`); most installs can ignore the rebuild and still pick up the benefit over time. The partition count defaults to 4 and is overridable at migration time via `HYPERTABLE_SPACE_PARTITIONS` (range 1–64); adjust later with `set_number_partitions()` rather than re-running the migration. Idempotent via `if_not_exists => TRUE` plus an explicit check against `timescaledb_information.dimensions`; each table is wrapped in a savepoint so an older-TimescaleDB-version rejection on one table (e.g. compressed-chunk edge cases) doesn't abort the rest of the migration. Compression settings (segmentby `test_run_id, transaction_name`) are unaffected — space partitioning sits at chunk-boundary level and is orthogonal to per-chunk columnar layout. Closes #145.

## [0.2.44.0] - 2026-04-24

### Added
- Sortable column headers in the Anomaly Detection results table. Click Dashboard, Panel, Metric, Classification, Conclusion, Test Value, Control Group, or Difference to sort ascending; click again to reverse. Unsorted columns show a neutral indicator; the active column shows an up/down arrow. The Difference column has an extra **Abs / %** toggle so you can sort on either the raw difference or the percentage change relative to the control group (`(diff / control) * 100`). Sorting runs before pagination so page 1 always shows the top of the sort; changing sort or mode resets to page 1. Rows with missing values or a zero control group sort to the end regardless of direction. Headers are keyboard-accessible (Enter/Space), focus-visible, and carry tooltip hints.

## [0.2.43.1] - 2026-04-24

### Changed
- Per-table autovacuum tuning for `url_patterns` (migration `1777200000000-TuneAutovacuumForUrlPatterns`). Sets `autovacuum_vacuum_scale_factor=0.05`, `autovacuum_analyze_scale_factor=0.05`, and `autovacuum_vacuum_cost_limit=1000` so the table is vacuumed/analyzed sooner on smaller batches and each batch drains faster. Under global defaults (cost limit 200), a `VACUUM ANALYZE url_patterns` (~2.9 GB on busy tenants) ran long enough to overlap with autovacuum on `requests_raw` chunks, saturating disk I/O and blocking foreground dashboard queries on `IO:DataFileRead`. Shrinking the contention window avoids the storm without touching global defaults or any other table. Closes #142.

## [0.2.43.0] - 2026-04-23

### Fixed
- Creating an API key with a description that already exists no longer surfaces as an opaque 500 from the GlobalExceptionFilter (`QueryFailedError: api_keys_description_key`). New migration `1777100000000-ApiKeyDescriptionUniquePerOrg` replaces the global `UNIQUE(description)` constraint on `api_keys` with a composite `UNIQUE(organization_id, description)` so common names like `CI`, `Jenkins`, or `Grafana sync` can be reused across organizations. `ApiKeysService.createApiKey` now pre-checks for an existing key in the target organization and throws `ConflictException` (HTTP 409) with the message `An API key with description "X" already exists in this organization.`; the rare concurrent-create race that still hits the unique index is translated to the same 409 from the catch block, and `isUniqueDescriptionViolation` checks both the top-level and `driverError`-wrapped pg fields so the translation never falls through to a 500 on alternative TypeORM driver shapes. Frontend `useApiKeys` routes the 409 to the description field (`form.setError('description', ...)`) instead of the generic root alert, so the user sees exactly which field to fix. Closes #117.
- `ApiKeysService.validateApiKey` no longer rejects legitimate API keys when two organizations share a description. The previous flow cached keys by description alone and the DB fallback used `.find()` to pick the first matching row — both assumed globally-unique descriptions, which the per-org migration above invalidates. The lookup now treats the cached key as a hint (bcrypt-verified, with fall-through to DB on mismatch), and the DB fallback scans every same-description candidate with bcrypt, skipping expired rows. Without this, the per-org uniqueness change would have caused intermittent 401s on validate calls. The DTO `organizationId` field is also now `@IsUUID()` instead of `@IsString()` so non-UUID input is rejected at the validation layer rather than producing a confusing 500 from the pg type cast. Three new regression tests cover the cross-org collision and the `driverError` race translation; two pre-existing validateApiKey tests were updated to mock the DB fallback path that the new code now reaches.

## [0.2.42.0] - 2026-04-23

### Added
- Composite `(system_under_test, test_environment, scenario_name, time DESC)` indexes on the `requests_error`, `requests_raw`, and `transactions` hypertables (migration `1777000000000-AddCompositeSutEnvScenIndexes`). Grafana panels filter these tables by `system_under_test`, `test_environment`, and `scenario_name` over a bounded time window; without a matching composite, the planner fell back to a parallel index-scan on `time` followed by a row-by-row filter — measured at ~57 s to return zero rows against a 30-minute window of a ~10 M-row weekly chunk when the scenario didn't match. The indexes were applied manually on `performance-praegus` on 2026-04-19 to relieve live pain; this migration formalizes them so fresh installs and other environments get them automatically. Idempotent (`CREATE INDEX IF NOT EXISTS`); storage footprint is ~300 MB per hypertable at current production size. The original plan called for `WITH (timescaledb.transaction_per_chunk)` to keep writes flowing on other chunks during the build, but TimescaleDB rejects that option inside a transaction block and TypeORM wraps all migrations in one, so it's documented as a manual step for large pre-existing environments while production remains unaffected (indexes already in place). Closes #137.

## [0.2.41.2] - 2026-04-22

### Fixed
- Anomaly-detection trends plots and compare-runs charts no longer throw `ReferenceError: adjustedYAxesFormat is not defined` when the plotted unit triggers automatic conversion (seconds with all values under 1, or milliseconds with all values over 1000). Regression from the PR #130 lint cleanup, which prefixed the `adjustedYAxesFormat` `let` declaration with `_` but left the reassignments unprefixed — ReferenceError in strict mode. Variable was dead code (never read anywhere), so removed entirely in `trends-plot-utils.ts` and `ComparisonPlot.tsx` rather than renamed back.

## [0.2.41.1] - 2026-04-22

### Fixed
- JTL upload (and every other `INSERT … ON CONFLICT (test_run_id, key, tags_hash(tags))` upsert in `TestRunsConfigService`) no longer fails with PostgreSQL SQLSTATE 42P10 ("there is no unique or exclusion constraint matching the ON CONFLICT specification"). New migration `1776900000000-RestoreTestRunConfigsTagsHashUniqueIndex` restores the functional unique index on `test_run_configs (test_run_id, key, tags_hash(tags))` that `AddWorkloadToEvents1776148518354.up()` dropped without recreating — TypeORM's auto-generator can't represent expression-based indexes, so it silently removed it. Same migration also restores the companion `idx_dynatrace_entity_mappings_unique` on `(system_under_test_id, COALESCE(test_environment,''), COALESCE(workload,''), entity_id)` — no live `ON CONFLICT` depends on it today, but losing it removed the data-integrity guarantee against duplicate dynatrace entity mappings per SUT/env/workload. Both blocks are idempotent (`CREATE OR REPLACE` / `IF NOT EXISTS`); the dynatrace block fails loudly with the offending duplicate count if any exist. Closes the audit hole left by `AddMissingUniqueConstraints` (#125), `AddDsUniqueIndexesForUpserts` (#132), and `RequireNonNullSourceIdOnCollectionStatus` — those caught the plain-column uniques the same auto-gen pattern dropped; this one catches the two functional indexes.

## [0.2.41.0] - 2026-04-20

### Added
- Per-test-run pre-computed stats rollup. Two new tables, `test_run_transaction_stats` and `test_run_sampler_stats`, hold transaction- and sampler-level aggregates (counts, tdigest, impact score) for completed runs. Rows are keyed on `(test_run_id, transaction_name, [sampler_name,] scenario_name, ramp_up_excluded)` so both full-run and ramp-up-excluded variants are available. p95/p99 and Apdex are computed at read time via `approx_percentile` / `approx_percentile_rank` on the stored tdigest against the *current* threshold, so editing `workload_apdex_thresholds` takes effect immediately with no recompute.
- New `transaction-stats-rollup` stage in the `analyze-test` pipeline (runs after `performance-test-metrics`). Single-scan `FILTER` + `UNION ALL` computes both variants per group. The stage is soft-fail: if rollup times out or errors, ADAPT / statistics / checks continue and the dashboard falls back to live aggregation. DELETE-before-INSERT guarantees the rollup always reflects current raw data — no stale rows after ramp-up edits or raw-row changes. Statement timeout raised to 10 minutes for the initial population on large runs (the live query it replaces was measured at 135–213s).
- Backfill script `apps/worker/scripts/backfill-test-run-stats-rollup.ts`. Resumable, batched, rate-limited. Enqueues the same pipeline as the finalization stage so there is one canonical code path. Supports `--dry-run`.

### Changed
- `TestRunsPerformanceQueryService.getTransactionStats` and `getTransactionSamples` now read from the rollup when it exists, falling back to live aggregation for in-progress runs, un-backfilled runs, or `sinceMinutes` windows. No DTO change. Measured impact: the 140s `stream_download_segment` sampler query (issue #151, 11.35M rows in `requests_raw`) becomes a single rollup-row read. The Top 10 Transactions tab, Top 10 Requests tab, and Overview-row expand (all three defaulting to `excludeRampUp=true`) now serve from the rollup on completed runs.
- Editing `analysisStartOffset` on a completed run re-enqueues the rollup job with a deterministic `jobId`, so rapid successive edits coalesce into a single pending job. The pipeline re-reads the current `analysisStartOffset` at execute time, so last-write-wins is correct regardless of processing order.
- Test-run deletion now cleans up the rollup tables alongside `ds_*` and hypertables.

## [0.2.40.0] - 2026-04-19

### Fixed
- Performance-test runs no longer flip to `valid = false` with `"Data collection coverage … / failed collection ranges"` after a baseline test. Two compounding issues were causing every overlapping incremental tick of the same `test_run_id` to crash on `duplicate key value violates unique constraint "uniq_ds_metric_statistics"` (the index restored in #132): `PerformanceTestMetricsPipeline.computeAndSaveStatistics` did `DELETE` then plain `INSERT` (slow under load — a 97-second DELETE was observed in #134 — leaving a wide window for the next scheduler tick to start before the first finished), and `IncrementalCollectionScheduler` ticks for the same run were not mutually exclusive. The DELETE+INSERT is now a single `INSERT … ON CONFLICT (test_run_id, application_dashboard_id, panel_id, metric_name) DO UPDATE SET …` (idempotent, atomic, no inter-statement window), and `collectPerformanceTestMetrics` now acquires a per-`test_run_id` Redis lock (`job:lock:perf-test-metrics:<id>`, 15-minute TTL); a tick that finds the lock held returns success-with-zero-data-points so the next tick retries the same window. Affected runs now reach `valid = true` on a clean stack (#134).

### Changed
- Intra-batch metric grouping in `computeAndSaveStatistics` now truncates `metric_name` to 255 characters when forming the group key so it matches what is persisted. Previously, two metrics whose first 255 characters were identical produced two stat records that collided on the persisted unique key, which under the new upsert form would have raised Postgres's `cardinality_violation` ("ON CONFLICT DO UPDATE command cannot affect row a second time").

## [0.2.39.0] - 2026-04-19

### Fixed
- Analyze pipeline no longer aborts on SQLSTATE 42P10 (`INSERT … ON CONFLICT` without matching unique index). A new migration (`1776600000000-AddDsUniqueIndexesForUpserts`) restores the nine `ds_*` unique indexes that `AddWorkloadToEvents1776148518354.up()` dropped without recreating — covering `ds_metrics`, `ds_compare_config` (panel + metric partials), `ds_control_groups`, `ds_metric_statistics`, `ds_control_group_statistics`, `ds_adapt_results`, `ds_adapt_conclusion`, and `ds_adapt_tracked_results`. Checks, ADAPT, and stats now populate on baseline runs (#132).
- `IncrementalMetricsPipeline.execute` now propagates per-collector failures as a pipeline-level error (`INCREMENTAL_COLLECTOR_FAILED`) instead of hiding them behind an overall `success: true`. Before, a collector that caught an upsert failure internally (e.g. the 42P10 above) still let `ds_metric_collection_status` get marked `is_complete=true, total_data_points=0` — so reanalyze saw no gap and left `ds_metrics` empty forever. Affected runs now re-collect from scratch on the next analyze.

## [0.2.38.0] - 2026-04-18

### Fixed
- `config-hash.ts`: volatile field exclusion was broken by the lint cleanup pass, which prefixed `last_modified_at` and `config_hash` with underscores (ESLint unused-vars) while the actual config object uses the non-prefixed names. Hashes now correctly exclude these fields so config comparisons ignore timestamp and hash metadata.
- Anomaly detection, AWR insights, `useSystemData`: kept `as any` casts where `as unknown` (introduced by an overlapping lint pass) would prevent TypeScript from accessing properties directly — `unknown` requires explicit type narrowing before property access.

## [0.2.37.0] - 2026-04-18

### Fixed
- `POST /api/config/json`: no longer returns 404 when the test run doesn't exist yet. Configs are now stored with a string-based test run ID and associated once the test run is created — consistent with the behavior of `POST /config/key` and `POST /config/keys`. This fixes a timing window where CI/CD pipelines sending config before the test run record is written received a 404.
- Worker: resolved 92 TypeScript type errors introduced during the `any` cleanup refactor. Casts are now scoped to point-of-access rather than widening entire function signatures.
- Swagger: removed stale 404 response from `POST /config/json` — that status code is no longer returned by the endpoint.

## [0.2.36.2] - 2026-04-14

### Fixed
- `AddWorkloadToEvents` migration: drop RLS policies on `url_patterns` and `generated_reports` before removing ownership columns. PostgreSQL refuses non-CASCADE column drops when policies depend on the column (SQLSTATE 2BP01), causing the migration to fail on a fresh database.
- `chart-utils.test.ts`: update `calculateRampUpEndIndex` tests to use `analysis_start_offset` (renamed from `ramp_up` in 0.2.36.0), and update `buildChartConfig` height assertion from 500 to 600.
- `TestRunDetailsCard.test.tsx`: update mock test run to use `analysis_start_offset` instead of `ramp_up`, fixing two failing duration-formatting tests.
- `slo-renderer.ts`: `let` → `const` for `checkResults` (no reassignment).

## [0.2.36.1] - 2026-04-14

### Fixed
- `alert-tag-filters.service.ts`: wrong property name `testType` used when creating alert tag filter entities (should be `workload` after the rename in 0.2.36.0).
- `test-run-config.dto.ts`: unused `ApiPropertyOptional` import causing TypeScript build error.
- `test-runs.controller.spec.ts` / `test-runs.service.spec.ts`: `updateAdaptConfig` test assertions had wrong argument order and were missing the `mode` parameter, causing test failures after the API was extended.
- `jest.config.js`: `phase5-migration-validation.test.ts` (a DB integration test requiring a live database) was being picked up by the unit test runner, causing spurious failures in CI.

## [0.2.36.0] - 2026-04-12

### Added
- **Full report rendering pipeline with real data.** All seven report section renderers now fetch live data instead of returning stubs or mock values:
  - **SLO renderer** queries `check_results` and renders a pass/fail table with per-metric requirement vs actual values.
  - **Regressions renderer** fetches ADAPT results and renders a sorted table of regressions and improvements with conclusion icons.
  - **AWR renderer** reads parsed AWR reports and analysis insights from `awr_reports` / `awr_analysis` and renders a severity-grouped summary.
  - **Trends renderer** queries historical test runs with the same system/environment/workload and renders a sparkline-style progression table.
  - **Comparisons renderer** fetches `ds_adapt_results` and renders a side-by-side metric comparison with difference percentages.
  - **Graphs renderer** reads time-series data from `ds_metrics` and renders inline SVG charts for each panel.
  - **Header renderer** now shows real SLO pass/fail counts and regression detection status instead of placeholder badges.
- **`ReportDataFetcherService`** gains nine new methods: `getSloCheckResults`, `getSloSummary`, `getRegressionsData`, `getAnomalySummary`, `getAwrData`, `getComparisonsData`, `getTrendsData`, `getMetricsTimeSeries`, and `getAvailableMetricsPanels`. All support `userId` / `roles` parameters for org-level access filtering.
- **`getTrendsData`** and **`getMetricsTimeSeries`** auto-discover available panels from `ds_metrics` when no explicit panel selector is provided.

### Fixed
- `getTrendsData` clamps the `maxRuns` parameter to a validated integer (1–50) before interpolating into SQL, preventing runaway queries from uncapped values.

## [0.2.35.0] - 2026-04-11

### Fixed
- The `perfana-api` Docker image no longer fails with `Cannot find module 'axios'` on startup. The root cause was that npm's hoisting algorithm placed axios in `apps/api/node_modules/` instead of the root `node_modules/`, making it unreachable by `@nestjs/axios` at runtime. Adding axios as a root-level dependency forces correct hoisting. Workers, grafana-sync, and perfana-report retain their own nested `node_modules` COPY lines since they have other production packages that still require separate handling.

## [0.2.34.0] - 2026-04-09

### Added
- `POST /api/systems-under-test` lets you fully provision a System Under Test before the first load test run. Pass `name`, `organizationId`, and an optional `environments` array (each with `workloads`) to create the SUT, test environments, and workloads in a single atomic request. All subsequent configuration endpoints — ADAPT settings, tracing, Pyroscope, Dynatrace mappings — work immediately after. Re-sending the same `name` + `organizationId` is safe: returns the existing SUT with a 409 status so CI/CD scripts can call it idempotently.

## [0.2.33.1] - 2026-04-09

### Fixed
- The ADAPT Settings tab is now always visible in the system under test configuration page. When all integrations are active (Dynatrace, Distributed Tracing, Pyroscope), the 9 tabs overflowed the tab bar on smaller screens, clipping the last tab. The tab bar now scrolls horizontally with auto-shown scroll buttons.

## [0.2.33.0] - 2026-04-09

### Fixed
- `GET /api/test-runs/:id/connected-sources` now correctly returns `dynatrace.available: true` when Dynatrace is configured for a system under test. Previously, the endpoint always returned `false` because `DynatraceQuery.metricsSourceId` was never populated during query creation, leaving `ds_metrics.metrics_source_id` always NULL. Dynatrace queries now automatically upsert a `MetricsSource` row keyed by SUT, environment, workload, and config ID when created.
- Concurrent Dynatrace query creation no longer throws unique constraint violations: `ensureMetricsSourceExists` now uses a proper upsert (ON CONFLICT DO NOTHING) instead of a find-then-insert pattern.
- `GET /api/test-runs/:id/connected-sources` Dynatrace config lookup changed from N individual queries to a single `WHERE id IN (...)` batch query, eliminating an N+1 pattern.
- Bulk Dynatrace query creation now validates that all DTOs share the same config/SUT/environment/workload, preventing silent data mis-attribution on mixed-batch calls.

### Changed
- WireMock Dynatrace mock mappings (saas and managed): split the ambiguous `/api/v2/entities.*` pattern into separate exact-match list endpoint and regex single-entity endpoint, preventing incorrect response shapes for `fetchHostProperties` calls.
- Dynatrace mock entity lists now include SERVICE entities (afterburner-be, afterburner-fe) in addition to HOST entities.
- Added missing managed Dynatrace mock mappings: problems, request-attributes, entities-by-id.

## [0.2.32.3] - 2026-04-05

### Removed
- One-off debug and test scripts committed to app roots (debug-token.ts, test-preset-api.sh, monitor-db-connections.sh, monitor-pool.js, test-blocking.cjs, test-job-add.cjs, test-simple-job.cjs)

## [0.2.32.2] - 2026-04-05

### Removed
- 46 stale AI-generated report and summary markdown files across api, grafana-sync, web, worker, and docs

## [0.2.32.1] - 2026-04-05

### Fixed
- Changepoint flag now visible in test run list for BASELINE mode runs (previously hidden by mutually exclusive rendering)

## [0.2.32.0] - 2026-04-05

### Fixed
- SCALING mode test runs now correctly included in control groups after BASELINE mode rename (data migration converts existing SCALING runs)
- Data sanity check no longer falsely flags changepoint runs as missing ADAPT results

### Changed
- ControlGroupsPipeline accepts both BASELINE and SCALING modes for backward compatibility during migration rollout

## [0.2.31.0] - 2026-04-04

### Fixed
- Scaling session creation no longer fails with "User must belong to an organization" for Keycloak JWT users

### Added
- Link SLOs to scaling sessions when starting a session to define success criteria at each load level
- Scaling progression card redesigned as a selectable run list: test run ID (hover shows version + annotations), date, SLO summary, and editable comment per run
- Selecting a run shows its linked SLO results in a table matching the SLO card pattern (dashboard, metric, requirement, pass/fail)
- Anomaly detection TLDR section with SoftBadge chips per selected run, clicking deeplinks to anomaly card (new tab for different runs)
- Per-run comments stored on scaling sessions with inline editing

### Changed
- Scaling progression now uses check_results for SLO data instead of hardcoded ds_metric_statistics panels

### Removed
- Standalone scaling sessions page and sidebar link (scaling lives inside test run details)
- ADAPT conclusion from scaling progression (not meaningful in scaling context)

## [0.2.29.0] - 2026-04-04

### Fixed
- Chart PNG export now includes background, title, axes, gridlines, and legend (was transparent/invisible in dark mode, missing in light mode)
- SLO row hover no longer turns black in light mode (MUI alpha() was replacing alpha channel instead of multiplying)

## [0.2.28.0] - 2026-04-04

### Added
- Scaling sessions: group related scaling test runs with shared baseline and progression tracking
- `scaling_sessions` table with CRUD API (POST/GET/PUT /scaling-sessions)
- Progression endpoint (GET /scaling-sessions/:id/progression) returning metrics, ADAPT conclusions, and load config across all runs in a session
- Test runs with `scalingSessionId` auto-get SCALING mode and session baseline; first run auto-sets as baseline
- Scaling Progression card on test run detail page with recharts line chart, metric selector, and run status chips
- ADAPT Settings tab on system configuration page to toggle Regression/Scaling mode per workload

## [0.2.27.0] - 2026-04-04

### Added
- ADAPT SCALING mode for sizing/scaling tests: compare against a single baseline run instead of last 10 successful runs
- `adaptMode` and `baselineTestRunId` fields on POST /test for programmatic SCALING mode activation
- Workload-level ADAPT settings (GET/PUT /test-runs/workload-adapt-settings) so SCALING mode applies automatically to all new runs without plugin changes
- GET /metrics/ds-metrics/panels-by-dashboard endpoint for querying panels from ds_metric_statistics by application dashboard ID
- 7 new unit tests for SCALING mode control group selection

### Fixed
- Panel dropdown empty when selecting "Performance test metrics" dashboards in graphs, trends, and compare cards (was hitting wrong Grafana endpoint)
- Same panel dropdown bug in Add SLO and Edit SLO dialogs (fetchPerfMetricsPanels now queries ds_metric_statistics instead of Grafana)

## [0.2.26.0] - 2026-04-04

### Removed
- 37 unused source files: dead interceptors, services, DTOs, barrel exports, config files, and scripts (-7,794 lines)
- 28 unused dependencies across 7 package.json files (-106 packages from node_modules)

### Fixed
- Add missing `date-fns` dependency to web package (was only resolved via hoisting)

## [0.2.25.0] - 2026-04-04

### Added
- ~1,537 new unit tests across API, Worker, and Web packages (7,419 → 9,558 total)
- API test coverage: 45% → 53% statements, 69% → 73% branches, 57% → 61% functions
- Worker test coverage: 34% → 48% statements, 82% → 85% branches, 49% → 62% functions
- Web test coverage: 41% → 44% statements, 73% → 75% branches, 39% → 43% functions
- New test suites for: ApdexCalculator, RequirementChecker, PipelineOrchestrator, IncrementalCollectionScheduler, WorkerDatabaseService, PerformanceTestMetricsPipeline, test-runs-crud-query, data-science controller, report-data-fetcher, jtl-import, error-analysis, anomaly detection, Tempo service, deep-links, compare-presets, grafana-client, application-dashboards, grafana-dashboards, performance-query, report-html-compiler, useReports, useTemplates, usePyroscopeData, chart-utils, JobProgressIndicator

## [0.2.24.0] - 2026-04-04

### Fixed
- Fix 4 failing web tests (DashboardsSection and ServiceLevelObjectivesSection) where test assertions were out of sync with actual `authenticatedFetch` call signatures
- Fix broken web linter: update eslint-config-next from v14 to v15, replace deprecated `next lint` with direct ESLint CLI
- Fix 2 pre-existing grafana-sync lint errors (unused GrafanaInstance import and unused variable)

### Changed
- Eliminate all 289 API ESLint warnings (274 `no-explicit-any`, 7 `ban-types`, 5 `no-empty-function`, 2 `no-prototype-builtins`, 1 `no-var-requires`) with proper TypeScript types across 88 files
- Add knip dead code detection tool with workspace-aware configuration

### Added
- `knip.json` workspace configuration for dead code detection across all packages
- `npm run knip` script for running dead code analysis

## [0.2.23.1] - 2026-04-03

### Fixed
- Add ENCRYPTION_KEY validation to grafana-sync startup (prevents silent runtime crash on encrypted credentials)
- Align CORS env var: rename CORS_ORIGIN to CORS_ALLOWED_ORIGINS to match what main.ts actually reads
- Add FRONTEND_URL to API env validation schema
- Add AUTO_CONFIG_ENABLED with boolean coercion to grafana-sync validation schema
- Move class-transformer from devDependencies to dependencies in API (required at runtime by ValidationPipe)
- Align BullMQ to v5 across API and worker (was v4 in worker, causing potential job serialization mismatches)
- Fix reflect-metadata version skew in grafana-sync (0.2.x to 0.1.x to match all other packages)

### Changed
- Rename default database from `perfana_native` to `perfana` across all configs, docker-compose, and env examples
- Align DB_NAME in all .env.example files to match docker-compose POSTGRES_DB value

### Removed
- 7 unused dependencies from grafana-sync: mysql, moment, bluebird, async, semver, jsonpath-plus, lodash

## [0.2.23] - 2026-04-03

### Fixed
- Fix memory leak in job polling (monitorJobAndRefresh) that continued API calls after page navigation
- Remove Math.random() from ComparisonStatus that showed non-deterministic data to users
- Fix URL sync loop in test runs filters that could cause redundant router.replace calls
- Remove double-fetch in 4 integration hooks that duplicated the page-level data load
- Remove unused searchParams dependency in systems page that caused spurious refetches

### Changed
- Memoize AuthContext and SidebarContext provider values to prevent unnecessary re-renders across the app
- Wrap 6 derived computations in useAnomalyDetection with useMemo (filter, paginate, dropdown options)
- Replace searchParams object dependencies with primitive string extractions in useTestRunData and useRelatedTestRuns
- Remove redundant useMemo with JSON.stringify in useTestRunData (upstream equality check already prevents re-renders)

## [0.2.22] - 2026-04-03

### Fixed
- Add accessible labels and tooltips to icon-only delete buttons in profile dashboard forms and alert filters
- Wire showToast through TrackedRegressionsView so batch re-evaluation and ADAPT config updates produce user-visible feedback instead of silent no-ops
- Wrap disabled IconButtons in `<span>` for MUI Tooltip compatibility

### Removed
- 107 lines of debug `console.log` statements across 11 components (SectionConfigs, JobProgressBanner, ActionsMenu, PyroscopeSection, and others)
- Unused `components/members/` directory (4 files, 766 lines) superseded by `components/organizations/`
- Unused `OrganizationSwitcher.tsx` (178 lines) superseded by `OrganizationSelector`
- Placeholder `onLoad` console.log callbacks in ReportCard and test run page

## [0.2.21] - 2026-04-03

### Fixed
- Remove debug logging that wrote request metadata and auth config to localStorage on every API call (security)
- Remove localStorage token fallback, use sessionStorage only to prevent XSS token theft (security)
- Fix `validateApiKey` calling bare `fetch` without authentication headers
- Fix `instanceof Error` checks in GenerateReportDialog and useDeepLinksData to use safe cross-context pattern
- Fix `DeleteSystemDialog` using raw fetch instead of `authenticatedFetch` (missing 401 auto-retry)
- Fix `getPublicReport` and `buildShareUrl` bypassing runtime config (`env.API_URL`) with hardcoded `process.env`

### Changed
- Migrate 5 hooks from direct localStorage token reads to `useAuth()` context (useTrendsPresets, useComparePresets, useSLOSection, useDashboardsData)
- Remove redundant manual auth headers from hooks that already use `authenticatedFetch`
- Update CODING_RULES.md to document correct auth header pattern

### Removed
- Debug console.log statements from systems.ts, profiles.ts, reports.ts, keycloak-auth.ts
- Dead debug tools (`public/debug-logs.js`, `public/jwt-debugger.js`) that referenced removed localStorage logging
- Keycloak init session debug logging from keycloak-auth.ts

## [0.2.20] - 2026-04-03

### Fixed
- Prevent database deadlocks when bulk-deleting test runs with millions of rows in TimescaleDB hypertables
- Add deadlock retry logic (PostgreSQL 40P01) with linear backoff to deletion handler
- Set 30-second lock timeout on deletion transactions to fail fast instead of waiting indefinitely

### Added
- Bulk delete endpoint (`POST /test-runs/bulk-delete`) that queues deletions via BullMQ with concurrency 1
- Async deletion for single `DELETE /test-runs/:id` endpoint (returns 202 Accepted)
- `deletion_status` column on test runs for tracking queued/deleting/failed states
- Deletion status banner on test run detail page for other users viewing a run scheduled for deletion
- Synchronous fallback when Redis is unavailable

### Changed
- Frontend bulk delete now sends a single API call instead of N concurrent DELETE requests
- Test run list automatically filters out runs queued for deletion

## [0.2.19] - 2026-04-01

### Fixed
- Fix REEVALUATE_CHECKS stub pipeline silently returning success without doing any work (now returns failure with warning)
- Replace console.error with structured pino logger in ChecksPipeline realtime publishing
- Fix dead batch progress variables in MetricsPipeline (now actually logs batch progress)

### Removed
- Remove dead createErrorRecord/createEmptyRecord methods from MetricsPipeline
- Remove dead maybeSetAdaptDifferencesAccepted call and method from ChecksPipeline
- Remove dead getSettings method and 56-line migration guide from BasePipelineTypeORM
- Remove dead validateTestRun/hasExistingMetrics exports from worker analyze module
- Remove dead executeBatchProcessing/executeReevaluationBatch stubs from PipelineOrchestrator
- Remove unused imports from ChecksPipeline and MetricsPipeline

## [0.2.18] - 2026-03-31

### Fixed
- Fix ADAPT `computeStatus` algorithm bug where resolved regressions with non-accepted/denied resolution were incorrectly shown as UNRESOLVED
- Fix `verifyTestRunAccess` in data-science controller silently passing when test run does not exist (now throws 404)
- Add admin role check to `DELETE /data/locks` endpoint (any authenticated user could previously force-release job locks)
- Fix compare-presets admin bypass missing in `findAll` (global admins couldn't see non-global presets from other users)
- Fix `ResourceNotFoundException` being swallowed as 500 in compare-presets create/update
- Fix `ForbiddenException` being swallowed as 400 in data-science `releaseLock`
- Fix HttpException swallowing in events and alert-tag-filters controllers (NotFoundException/ForbiddenException now propagate correctly)
- Set `createdBy` field in graph-presets for RBAC Phase 2 consistency

### Removed
- Remove shipped stub endpoint `getTrackedRegressionChart` (returned wrong data with hardcoded zero percentages)
- Replace stub `getTestRunJobs` with proper 400 error (was returning fake empty data with "implementation in progress")
- Delete dead DTO files (`batch-reevaluate.dto.ts`, `batch-refresh.dto.ts`) that duplicated `batch-processing.dto.ts`
- Delete dead entity file `adapt/entities/tracked-regression.entity.ts` (real entity in packages/shared)
- Remove dead test helper and unused variables in events test suite

## [0.2.17] - 2026-03-31

### Fixed
- Fix RBAC bypass in metrics-sources write path — any authenticated user could update/delete other orgs' metrics sources
- Fix RBAC bypass in tracing-instances and pyroscope-instances — organizationId query param not validated against user's accessible orgs
- Fix Dynatrace update endpoint leaking plaintext API token in response (now masked)
- Remove Dynatrace API token prefix from debug logs (partial credential leak)
- Fix unreachable Dynatrace route caused by duplicate parameterized path (`GET :id/request-attributes`)
- Fix Grafana dashboards create endpoint blocking all JWT users (unreliable `ctx.organizationId` guard)
- Fix metrics `validateTestRunAccess` early-exit blocking access to unscoped test runs for users with no org memberships
- Replace bare `throw new Error()` with proper NestJS HTTP exceptions (ForbiddenException, BadRequestException) across 6 services
- Add `@IsUrl()` validation to Pyroscope URL generation DTOs
- Add `@IsDateString()` validation to trace-analysis time fields
- Add `@IsInt() @Min(1)` validation to Tempo search limit
- Add `@IsNotEmpty()` validation to Dynatrace entity mapping DTO fields
- Add missing `@ApiBearerAuth()` Swagger decorator to metrics and grafana/dashboards controllers

### Removed
- Remove 3 dead stub methods (findAll/findOne/create) from MetricsService and dead GET /metrics endpoint
- Remove `getFallbackValues` returning hardcoded demo data (MyAfterburner) on Grafana datasource errors
- Remove dead DTOs (DashboardRenderRequestDto, DashboardVariableValuesDto)
- Remove dead `dateToTimestamp` from PyroscopeUrlService
- Remove dead `getMaxTracesToAnalyze`/`getDefaultSearchLimit` from TraceQueryService
- Remove unused `isAdmin` assignments from TracingServicesService
- Remove orphaned JSDoc block and SQL debug logging

## [0.2.16] - 2026-03-29

### Fixed
- Resolve Next.js binary path in Docker container — start-server.js now tries workspace-level node_modules first with root fallback
- Use application_dashboard_id for ADAPT control group statistics join instead of metrics_source_id

### Added
- /auth-audit skill for multi-tenant authentication and authorization security audits

## [0.2.15] - 2026-03-28

### Changed
- Sparse data warnings no longer invalidate test runs — they are now informational "Data Notices" shown alongside results when all SLO checks completed successfully
- New `data_warnings` column on test runs separates informational warnings from hard validation errors
- Frontend shows sparse data as blue "Data Notices" section (informational) instead of orange "Data Quality Issues" (error)
- Slack and Teams notifications include data warnings as "Data Notices" with info icon

## [0.2.14] - 2026-03-28

### Fixed
- Worker now picks up Grafana instances added after startup instead of permanently caching the empty state from boot time
- Eliminated thundering herd: concurrent jobs waiting for Grafana config share a single database query via promise deduplication

## [0.2.13] - 2026-03-27

### Fixed
- Edit SLO dialog now pre-populates all fields (Source, Dashboard, Metric) from the benchmark's own data instead of relying on a fragile async fetch-and-match chain that failed for non-grafana sources and left the Save button permanently disabled
- Application dashboard API calls across SLO forms now use `?systemId=` (UUID) instead of `?system=` (name), which the backend silently ignored, causing unfiltered results
- `systemName` prop in test run SLO card now resolves to the actual system name instead of passing the UUID

### Added
- 136 unit tests for the Edit SLO form hook, validator utilities, and formatter utilities
- Generic dashboard/metric display in Edit SLO dialog for non-grafana/dynatrace sources (e.g., custom, prometheus)
- `metrics_source_id` field added to frontend Benchmark type for proper type safety
- `getSourceOption` now handles all source types (custom, prometheus, influxdb) instead of defaulting everything to "Grafana"

## [0.2.12] - 2026-03-27

### Fixed
- PostgreSQL autovacuum throttling on `ds_metrics` and `transactions` hypertables causing 68.5s query times on `transaction_buckets` CTE
- `autovacuum_vacuum_cost_delay` reduced from 20ms (set in migration 020) back to 2ms to match global default, preventing dead tuple buildup and stale visibility maps
- Added `autovacuum_analyze_scale_factor` to `transactions` table to keep planner statistics fresh
- Propagated autovacuum settings to all existing TimescaleDB chunks (parent-only ALTER TABLE does not affect existing chunks)

## [0.2.11] - 2026-03-27

### Added
- Centralized metric formatting utility (`apps/web/lib/format-units.ts`) with 11 functions: `formatDuration`, `formatDurationCompact`, `formatDurationClock`, `formatBytes`, `formatPercentage`, `formatRatioAsPercentage`, `formatChangePercentage`, `formatRate`, `formatNumber`, `formatCompactNumber`, `formatInteger`
- New `formatRate` function for rate-based metrics (req/s, ops/s, MB/s)
- 65 unit tests for centralized formatters covering all edge cases (null, undefined, NaN, negative, zero, boundaries)
- 22 unit tests for test-run-utils (formatDuration, calculateElapsedDuration, calculateProgress, isRecentlyActive)

### Changed
- AWR formatters (`awr/utils/formatters.ts`) now re-export shared functions from centralized source, eliminating 311 lines of duplication
- `test-run-utils.ts` and `test-run-formatters.ts` delegate to centralized `formatDurationClock`
- `HostPropertiesSection.tsx` uses centralized `formatBytes` instead of inline implementation

## [0.2.10] - 2026-03-26

### Fixed
- PostgreSQL write starvation prevention — reduced analyze concurrency from 5 to 2, added 120s statement timeout for analytical queries, dedicated write connection pool, backpressure via in-flight job dedup
- Prevent redundant incremental collection jobs via in-flight deduplication in scheduler
- Restore test run ID font size in collapsed card after refactor

### Changed
- Performance analysis collapsed card now shows "Ramp-up" state when test is running and still in ramp-up phase
- Add "Exclude Ramp-up" toggle to collapsed performance analysis card when in ramp-up state
- Move copy icon next to "Test Run ID" label in collapsed test run info card
- Tune PostgreSQL autovacuum for `ds_metrics` table (high-write workload)
- Worker pool size reduced from 100 to 30 connections to match reduced concurrency
- Analytical pipelines (Statistics, ControlGroups, ADAPT) use `withAnalyticsTransaction` with SET LOCAL timeout
- Metric writes (MetricsPipeline, PerformanceTestMetricsPipeline) use dedicated write connection pool

## [0.2.9] - 2026-03-25

### Added
- Copy-to-clipboard icon next to test run ID in both collapsed and expanded test run info cards
- Apdex Threshold column in performance analysis transaction tables and sampler tables
- Per-scenario transaction name filter in performance analysis overview tab
- Organization-scoped Grafana dashboard filtering — non-admin users only see dashboards from their organization's grafana instances

### Changed
- Add `organization_id` to frontend `SystemUnderTest` type for org-aware dashboard management
- Dashboard add dialog now fetches only dashboards from the system's organization grafana instances

## [0.2.8] - 2026-03-25

### Fixed
- Drop narrow unique constraints on `ds_compare_config` that blocked saving compare configs when the same dashboard+panel is used across different workloads (e.g., loadTest vs stressTest)
- Clear `setTimeout` in worker `PipelineOrchestrator.executeStage()` after `Promise.race` completes to prevent unhandled rejection crash 10 minutes after job completion

## [0.2.7] - 2026-03-25

### Fixed
- Propagate config scope (metric vs panel) through save dialog so panel-level ADAPT classification and thresholds are correctly applied

### Changed
- Disable PR Quality Gate, Claude Code Review, and Docker Build CI pipelines on pull requests (manual dispatch only)

## [0.2.6] - 2026-03-25

### Fixed
- Use fixed 1-second bucket size for incremental performance test metrics collection to prevent resolution changing mid-test (was 1s→5s after ~17 minutes)
- Delete old performance_test metrics before force re-fetch to avoid mixed-resolution data from prior incremental collection
- Add `MetricsSource` entity to grafana-sync TypeORM connection to fix startup crash (`ApplicationDashboard#metricsSource was not found`)

## [0.2.5] - 2026-03-25

### Fixed
- Propagate `metrics_source_id` through all metric pipeline paths (Grafana, performance test, incremental) to fix ADAPT regression detection failing with `NO_BASELINES_FOUND`
- Use `IS NOT DISTINCT FROM` for null-safe `metrics_source_id` join in ADAPT validator to prevent false empty control group detection

## [0.2.4] - 2026-03-25

### Fixed
- Apdex report card now uses per-transaction threshold overrides from `workload_transaction_apdex_thresholds` instead of a single default threshold
- Apdex report transactions table displays the actual threshold used per transaction
- Overall Apdex threshold display shows "varies per txn" when different transactions use different thresholds

### Removed
- Stale auto-claude artifacts (`.auto-claude-security.json`, `.auto-claude-status`, `.claude_settings.json`)
- Completed database migration consolidation docs (`database/DEPLOYMENT_CHECKLIST.md`, `MIGRATION_CONSOLIDATION.md`, `PRODUCTION_DEPLOYMENT_SUMMARY.md`)
- Unused SonarQube files (`fix-coverage-paths.sh`, `run-sonar-scan.sh`, `sonar-project.properties`)

### Changed
- Updated `.gitignore` to prevent future accumulation of tool artifacts (`.playwright-mcp/`, `.serena/`, auto-claude files)

## [0.2.3] - 2026-03-24

### Removed
- 53 obsolete files: backup files (.bak/.backup), unused Dockerfiles (optimized/security/simple/slim), superseded SQL migrations, archived TypeORM migrations, stale planning docs, one-time fix scripts, dead utilities, and build artifacts
- Old migration archives (`database/migrations/`, `database/migrations_archive/`)

### Fixed
- Exported previously inert migrations 003 (AddTagsHashUniqueIndex) and 004 (AddAlertsSupport) from `packages/shared/src/database/index.ts`

### Changed
- Upgraded vendored gstack to v0.11.15.0

## [0.2.2] - 2026-03-24

### Added
- Server-side ADAPT regression classification in MCP `get_adapt_results` tool — returns pre-classified regressions, dashboard groupings, causal chains, and hypotheses so Claude doesn't need to parse raw data
- Optional Obsidian output in perfana-report skill — user can choose between Obsidian vault or local `reports/` file

### Changed
- MCP permissions use wildcard `mcp__perfana__*` instead of individual tool entries — eliminates ~20 approval prompts per report
- Updated perfana-report skill Step 3.5 to consume pre-processed ADAPT data directly

### Fixed
- CI Docker build failures (missing curly braces for eslint, dollar escapes in schema-sql)
- Embedded schema SQL in migrations to eliminate Docker build dependency on pg_dump
- Trace and Pyroscope bugfixes from demo testing (scenario/transaction filtering, cross-source correlation)
- Data sources service resilience improvements

## [0.2.1] - 2026-03-23

### Added
- Cross-source root cause investigation in the `perfana-report` Claude Code skill — automatically fetches traces, flamegraphs, and Dynatrace problems when data sources are connected
- Investigation playbook reference mapping 15 hypothesis types to targeted MCP tool calls with evidence quality criteria
- Enhanced report template with Investigation section: distributed traces, CPU profiling hotspots, Dynatrace infrastructure problems, dashboard snapshots, evidence chain, and confidence levels
- Graceful degradation when sources are unavailable — investigation gaps are noted in the report, analysis continues

## [0.2.0] - 2026-03-23

### Added
- 8 new MCP tools for cross-source root cause analysis: `list_connected_sources`, `get_grafana_dashboard_snapshot`, `get_slow_traces`, `get_trace_detail`, `get_error_traces`, `get_flamegraph`, `get_hotspots`, `get_dynatrace_problems`
- Test-run-scoped API endpoints that resolve data source instances automatically from testRunId
- Tempo trace proxy: search slow/error traces and fetch full span breakdowns via TraceQL
- Pyroscope flamegraph proxy: fetch collapsed-stack profiles and hotspot analysis for a service
- Dynatrace problems proxy: fetch infrastructure problems detected during a test run time window
- Dashboard snapshot endpoint: aggregate min/max/avg/last stats for all panels in one call
- Connected data sources discovery: shows which Grafana, Tempo, Pyroscope, and Dynatrace instances are available for a test run
- Input validation for trace IDs (hex format) and service names (TraceQL injection prevention)
- Downstream request timeouts (10s) for all Tempo and Pyroscope proxy calls
- 16 new MCP client tests covering all new methods

## [0.1.0] - 2026-03-23

### Added
- MetricsSource entity unifying Grafana, Dynatrace, InfluxDB, and Prometheus under a single abstraction (Phase 3)
- MetricsSource 1:1 granularity eliminating synthetic GrafanaDashboard rows (Phase 3.7)
- ADAPT algorithm JOINs on `metrics_source_id` for cross-source regression detection (Phase 3.7)
- Frontend `source_type` utility for consistent metrics source display (Phase 3.7)
- Dynatrace WireMock mappings for local development (Phase 3)
- Pipeline registry pattern replacing per-source worker wrappers (Phase 4g)
- Document algorithms, extract magic numbers, and fix error logging (Phase 4a-c)
- Panels in reevaluate flow and incremental collection resilience (Phase 4e-f)
- Grouped dashboard dropdown with source badges in SLO dialog (Phase 6)
- Fetch all SLO dashboard sources on dialog open (Phase 6)
- Open source launch files: LICENSE (Apache 2.0), CONTRIBUTING.md, README, setup script
- GitHub Actions CI workflow (`pr-quality-gate.yml`)
- Dependabot configuration for automated dependency updates

### Changed
- `metrics_source_id` wired end-to-end through DynatracePipeline
- Configuration migration to reference MetricsSource instead of legacy dashboard IDs
- Filter synthetic dashboards from Add Dashboard picker using `source_type`
- Dark mode fix for Dynatrace host performance graphs

### Removed
- Dead worker code totaling ~960 lines (Phase 4d)
- Old worker wrappers replaced by pipeline registry (~1,413 lines)
- Stale Supabase references and unused dev scripts
