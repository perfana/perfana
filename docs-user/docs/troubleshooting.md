# Troubleshooting

Find the symptom you see, what usually causes it, and what to do about it. Some entries are for the people who run Perfana; those name the environment variables to check.

Several pages have their own troubleshooting sections for setup problems. This page covers what goes wrong later, and links to those sections where they already have the answer.

## Re-evaluate or re-fetch?

Many fixes below ask you to analyse a run again. The run's actions menu has two ways to do it, and they are not interchangeable:

- **Re-evaluate** checks the run's SLOs and anomaly detection verdicts again against the data and statistics already stored. It collects nothing new.
- **Re-fetch** opens the **Re-fetch Missing Data** dialog. By default it fills only the gaps in the sources you select. Turn on **Force re-fetch all data** (the button then reads **Force Re-fetch All Data**) to collect everything for the run again and replace what was stored. Statistics, SLOs and anomaly detection are recalculated afterwards.

A run whose collection was recorded as complete has no gaps to fill, so a plain **Re-fetch** does nothing for it. When an entry says *force re-fetch*, turn the switch on. A force re-fetch can only collect what the source (Grafana, Dynatrace, Zabbix, Loki, Elasticsearch) still holds for the run's time window.

A run that has only performance-test metrics (no Grafana, Dynatrace, Splunk, Loki or Elasticsearch source) gets the dialog too, with **Performance test metrics** as its only source; the force switch rebuilds its performance-test panels from the stored samples. See [Re-evaluate or re-fetch a test run](test-runs/reevaluate-and-refetch.md#runs-with-only-performance-test-metrics).

## Sending test runs

### My test tool gets 401 Unauthorized, or a second system appeared

**Cause:** The API key is missing, mistyped or expired, or the system name was spelled differently from earlier runs.

**What to do:** See the troubleshooting section of [Send your first test run](test-runs/send-first-run.md).

### A JMeter upload is rejected or shows no server metrics

**Cause:** The upload is not a valid zip with a `.jtl` file in it, or you expected server metrics, which are collected only for runs sent during a live test.

**What to do:** See the troubleshooting section of [Upload a JMeter result file](test-runs/upload-jtl.md).

## Test run results look wrong or empty

### The run says Queued and does not start analysing

**Cause:** The heaviest analysis steps run one at a time across the whole installation, so they do not slow each other down. A run waits while another run's analysis is in that step, or while every worker slot is busy.

**What to do:** Wait; the run starts on its own. If several large runs finish at the same time, they are analysed one after another. If a run stays queued for a long time with nothing else running, the operator should check the worker's log.

### A short run shows empty statistics, an empty Performance Analysis card, or INSUFFICIENT_DATA

**Cause:** The run is shorter than the workload's analysis start and end offsets added together, so the ramp-up and ramp-down exclusions cover the whole run. Perfana now analyses the whole run when the offsets do not fit. Runs processed before version 0.2.97.50 can still have an empty Performance Analysis card and an Apdex SLO that reports no data.

**What to do:**

1. On the run's details card, under Timing Information, click **Change analysis time range**.
2. Leave the values as they are and click **Save & Re-analyse**. This rebuilds the run's analysis-window figures.
3. If anomaly detection still reports insufficient data, **Re-evaluate** the run.

To stop it happening on later runs, send shorter offsets when you start the tests. See [Set the analysis window](test-runs/analysis-window.md).

### The run shows Data Issues, for example "Data collection coverage is 0% (threshold: 80%)"

**Cause:** The data sanity check found the run's data incomplete: a source collected nothing, collection ranges failed, or every point fell inside the ramp-up. Low coverage is often one source that can never return data, such as a dashboard pointing at a datasource that no longer exists.

**What to do:** See [Why a run shows Data Issues](test-runs/data-issues.md) for each reason and its fix.

### I changed the analysis window for several runs, but some did not change

**Cause:** Some runs were skipped, and the dialog lists why: the run is still going, it is too short for the window, you may not edit it, or its raw data was removed by data retention ("past data retention"). One change can cover at most 100 runs; above that it is refused with a message naming the count. Finally, the re-analysis is started in the background and can be refused when another job is already running for the same workload.

**What to do:** Read the skipped list in the dialog. Apply the change in batches of 100 or fewer. If runs were accepted but their figures did not change, wait for other jobs on that workload to finish, then apply the change again.

### Error Count, Avg Active Threads, Max Active Threads or the Errors/sec panels are empty on an older run

**Cause:** Older versions either wrote these panels' points outside the analysis window, or did not have the panels at all (Transaction Errors/sec, Request Errors/sec and Errors/sec by Response Code arrived in version 0.2.97.19). A run that was already complete is not collected again by a plain re-analysis.

**What to do:** Use **Re-fetch** with **Force re-fetch all data** on the run. The dialog offers it for a run with only performance-test metrics too; see [Runs with only performance-test metrics](test-runs/reevaluate-and-refetch.md#runs-with-only-performance-test-metrics).

Two things are expected and are not a fault:

- **Errors/sec by Response Code** stays empty while a test is running. It is filled when the run is analysed. Errors per second over time are on the Transaction and Request Errors/sec panels meanwhile.
- It shows only the 20 busiest response codes of a run. A missing 21st code is the limit, not lost data.

### The P95 and P99 tiles read lower than in the report, with the caption "Average of transaction P95s"

**Cause:** The real percentile for the whole run was not available yet, typically while the run's transaction summary is still being built just after analysis, so the card shows the average of each transaction's percentile instead. That average reads low whenever a small group of slow transactions makes up the tail.

**What to do:** Reload the page after the analysis finishes; the caption then reads **95th percentile**. If the caption never changes, the web app and the API may be on different versions: ask your operator to upgrade both. A difference of a couple of percent with the caption reading **95th percentile** is expected, because the card uses an approximation where the report sorts every value.

### The Apdex on the Performance Analysis card differs slightly from the report

**Cause:** The card weights each transaction by its successful executions, the report by all executions. Before version 0.2.97.50 the card also left out transactions with fewer than 50 samples, which could make a short run read better than the report.

**What to do:** Nothing for a difference of a few thousandths. For a larger difference on a run analysed before 0.2.97.50, reload the page on a current version; the card computes it again.

### A run's graphs and Error Analysis are empty, and Re-fetch and Generate New Report are disabled

**Cause:** The run is older than the data retention period, and its raw samples or metric series were removed. Its statistics, SLO results and anomaly detection verdicts are kept. A banner at the top of the run says what was removed and when.

**What to do:** Nothing can bring the raw data back. **Re-evaluate** still works against the stored statistics, and reports generated earlier stay available. Through the API the same actions answer `409 Conflict`. See [Set up data retention](administration/data-retention.md).

### A grouped series (for example one series for all pods of `api`) has an empty chart, or the pickers list the individual pods instead of the groups

**Cause:** A series grouping rule takes effect the next time a run's statistics are calculated, and **Re-evaluate** does not recalculate statistics. Until then the run has no grouped series to show or compare. On versions before 0.2.97.76 the Compare, Graphs and Trends pickers always listed the individual pods because of a bug.

**What to do:** When you save a grouping rule from a run, keep **Recalculate this run and its baseline runs now** ticked. For a run already analysed, use the recalculate notice on its Anomaly Detection card. If grouped charts stay empty on a current version, the operator should look in the API log for `Series grouping unavailable`. See [Group series](configuration/series-grouping.md).

## SLOs and anomaly detection

### Anomaly Detection says it could not build a baseline, although the baseline runs look fine

**Cause:** The baseline runs' stored statistics are incomplete, usually because an earlier calculation was interrupted. Perfana normally repairs this on its own.

**What to do:**

1. On the run's Anomaly Detection section, click **Recalculate baseline statistics (N runs)**.
2. When those runs have finished recalculating, **Re-evaluate** this run.

For the other messages shown when anomaly detection has no baseline, see [Configure anomaly detection](configuration/adapt-settings.md#when-anomaly-detection-has-no-baseline).

### A series reads incomparable in Anomaly Detection

**Cause:** Anomaly detection compares a series only when it has at least 2 data points on this run and, on average, on each baseline run. Below that, a verdict would be based on noise. It also reads incomparable when no baseline run has the series, for example after its name changed.

**What to do:** If the series really has few points by nature, lower **Minimum samples** in the metric's [anomaly detection settings](configuration/tune-adapt.md) or in an [anomaly detection template](configuration/tune-adapt.md#anomaly-detection-templates) for the panel. For a series that is new or was renamed, enter a value under **Compare against** in its [anomaly detection settings](configuration/tune-adapt.md), or wait until enough new runs have it. Operators can change the default for the installation with `ADAPT_MIN_SAMPLE_COUNT`.

### A change to a compare template does not reach a panel

**Cause:** Perfana never overwrites a panel's compare settings that someone saved by hand. Settings created before version 0.2.97.54 are left alone too, because they may contain a hand edit.

**What to do:** If the panel should follow the template again, open its [anomaly detection settings](configuration/tune-adapt.md) with the **Entire Panel** scope (or **Single Metric** for settings saved for one series) and select **Revert to template / defaults**; the template applies on the next completed run. A mapped Dynatrace host's own settings cannot be reverted this way. Operators can see why a panel was left alone in the API log line that starts `Golden-path applied for SUT`.

### A workload Apdex SLO shows a transaction as "Too few"

**Cause:** The transaction ran fewer times than the SLO's **Minimum samples per transaction** (50 by default, counting failed executions too). An Apdex score over so few executions says little, so the transaction counts as neither a pass nor a fail.

**What to do:** Lower the minimum in the SLO if those transactions matter at their volume, then **Re-evaluate** the run. Results stored before the SLO had a minimum keep their old verdict until you re-evaluate. Note that a run in which no transaction reaches the minimum still counts as passing in the run's overall SLO result.

### An error rate SLO reports a higher percentage than Performance Analysis

**Cause:** Before version 0.2.96.1 the check averaged the error rate per time bucket, so one failure in a quiet minute counted as 100%.

**What to do:** **Re-evaluate** the run to replace the stored result. If the two still disagree, the operator should look for `Pooled error rate unavailable` in the worker log.

### A Trend SLO says "No targets found for processing", or a series reads "No clear trend"

**Cause:** Trend values are calculated when a run is analysed, not while it is running, and runs analysed before the Trend SLO existed do not have them. "No clear trend" means the series is too noisy or too short (fewer than 10 points) to have a slope worth judging; it is reported with its slope and passes.

**What to do:** For a finished run analysed before the Trend SLO existed, use **Re-fetch** with **Force re-fetch all data** so its statistics are calculated again, then check the result. For a running test, wait until it is analysed.

### An SLO I created is disabled after an upgrade, and its description says "Disabled by migration 1812"

**Cause:** It was an exact duplicate of another enabled SLO on the same panel, series and aggregation. Duplicates made the SLO list show the same check twice. The upgrade disabled the newer copy of each pair and kept its results; nothing was deleted.

**What to do:** Delete the disabled copy, or edit it so it checks something different and tick **Enabled** again. Perfana refuses a second enabled SLO with the same target, and **Duplicate** now creates a disabled copy for you to change.

### A check shows no data, or no checks appear

See the troubleshooting section of [Check SLO results](test-runs/slo-check-results.md).

## Charts and the Reporting tab

### A saved graph preset no longer appears on other runs

**Cause:** Since version 0.2.96.27 a preset's scope is strict. A preset saved as specific to a test run appears on that run only, and a global preset appears on the systems and environments its first series belongs to, not on every system.

**What to do:** To use a preset on another workload's runs, save it as global from a run of that system. A preset whose first series' dashboard was deleted no longer appears in the Graphs card list; recreate it.

### A report shows numbers that differ from the run page, or its SLO table shows a value that contradicts PASS or FAIL

**Cause:** A report is stored as it was generated. Reports generated before a fix keep the old figures, for example the SLO ACTUAL column before 0.2.97.24 and analysis-window throughput before 0.2.97.91.

**What to do:** Generate the report again. Re-creating only its PDF is not enough, because the PDF is made from the stored report.

### A printed report shows the Comparisons headings with no rows under them

**Cause:** The Comparisons groups open and close in the browser, and some browsers (Firefox before version 143) print them closed.

**What to do:** Print from Chrome, Edge or a current Firefox, or use the report's PDF, which always prints every group open.

### The report viewer or a shared report page stays blank

**Cause:** Reports are shown in a frame loaded from a `blob:` address. A reverse proxy or CDN in front of the web app that sets its own `Content-Security-Policy` header without `blob:` in `frame-src` blocks it. On OpenShift, web images before version 0.2.97.31 could not apply the policy at start-up.

**What to do (operator):** Add `blob:` to `frame-src` in the policy your proxy sends, or let the web app's own header through. See the OpenShift notes in the deployment documentation if you run Perfana there.

## Notifications and reports

### A report share link answers "not found"

**Cause:** Reports generated since version 0.2.97.50 are private until someone turns sharing on. Turning sharing off makes existing links stop working.

**What to do:** Turn sharing on from the report's share menu in the Reports card, then copy the link. Through the API, use `PUT /api/reports/{reportId}/share`, which needs permission to update the test run. See [Generate and share a report](test-runs/generate-report.md).

### Links in Slack, Teams or Mattermost messages open the wrong address

**Cause:** The links use the API's `FRONTEND_URL` setting, which defaults to a localhost address. Since version 0.2.97.126 the older `PERFANA_URL` and `NEXT_PUBLIC_APP_URL` settings are ignored for these links.

**What to do (operator):** Set `FRONTEND_URL` on the API to the address users open Perfana at in their browser, and restart the API.

### Saving a notification channel fails, or sending fails with "Webhook URL could not be decrypted"

**Cause:** `ENCRYPTION_KEY` is missing, invalid or was changed since the webhook URL was saved.

**What to do:** See [Send notifications to Slack, Teams or Mattermost](configuration/notifications.md).

### A Mattermost channel on an internal server is refused

**Cause:** Perfana refuses to post to a private or internal address unless the operator allows the host.

**What to do (operator):** Add the host to `NOTIFICATION_WEBHOOK_ALLOWED_HOSTS` on the API. See "Mattermost on an internal address" in [Send notifications to Slack, Teams or Mattermost](configuration/notifications.md).

## Integrations

### A Jira or Confluence connection is refused with "is a private or internal address"

**Cause:** Perfana refuses a Jira or Confluence whose host has a private address unless the operator allows the host. Confluence connections have this check since version 0.2.97.203, so one that worked before can stop after an upgrade.

**What to do (operator):** Add the host to `INTEGRATION_ALLOWED_HOSTS` on the API and restart it. See [Configuration](operate/configuration.md).

### Grafana metrics are missing, or series have long unreadable names

**Cause:** Usually a credential problem, or a panel query without a legend format.

**What to do:** See the troubleshooting section of [Connect Grafana](integrations/connect-grafana.md). After fixing a legend format, use **Re-fetch** with **Force re-fetch all data**.

### Pushing dashboards or writing annotations to Grafana fails, while collecting metrics works

**Cause:** The Grafana service account has the Viewer role. Viewer is enough for collecting metrics and finding dashboards; pushing dashboards, creating folders and writing annotations need Editor. Perfana does not need the Admin role.

**What to do:** Give the service account the Editor role in the Grafana organization, or keep Viewer if you do not use those features.

### A dashboard with a data source dropdown collected nothing for a run

**Cause:** The dashboard's panels use a data source variable. Before version 0.2.97.9 Perfana sent the variable's name instead of the selected data source, and Grafana answered "Data source not found".

**What to do:** For runs collected before that version, use **Re-fetch** with **Force re-fetch all data** while Grafana still holds the data. A plain re-analysis does not collect the run again. On Grafana 8 dashboards that select the data source by name, set the data source variable on the system's dashboard settings.

### Zabbix panels are empty when a dashboard variable is set to All

**Cause:** Older versions did not apply the Zabbix plugin's own rules for "All".

**What to do:** See the troubleshooting section of [Connect Grafana](integrations/connect-grafana.md).

### Grafana will not let me delete a dashboard (409 Conflict)

**Cause:** One or more systems still use the dashboard. Grafana dashboards can be shared between systems, so Perfana does not remove those uses for you.

**What to do:** Remove the dashboard from every system that uses it, then delete it.

### Dynatrace data stopped arriving, I fixed the token, and analysing again still collects nothing

**Cause:** Perfana does not collect again for a run whose collection is recorded as complete. Before version 0.2.95.12 a Dynatrace configuration could be recorded as complete even when every query failed.

**What to do:** Use **Re-fetch** with **Force re-fetch all data** on the affected runs. If no data arrives at all, see the troubleshooting section of [Connect Dynatrace](integrations/connect-dynatrace.md).

### Some Dynatrace hosts have only a few points on a run

**Cause:** Those hosts deliver their data to Dynatrace more than a minute late, and older versions did not ask for it again. The last minute or two of such a host can still be missing on current versions.

**What to do:** After the run has finished, use **Re-fetch** with **Force re-fetch all data**, while Dynatrace still holds the window.

### The Dynatrace host details show one "Disk Utilization" line that disagrees with Anomaly Detection

**Cause:** Hosts mapped before version 0.2.96.22 use the old disk query, which returned one series per disk while the card showed only the first. Those mappings are not updated automatically.

**What to do:** Remove the host from the system and add it again, or copy it from a system where it was added recently. You then also get the newer disk latency, IOPS and queue length metrics.

### Dynatrace links open an address my browser cannot reach

See the troubleshooting section of [Connect Dynatrace](integrations/connect-dynatrace.md): set the **Client URL**.

### The Loki card says "No line of this run carries the level label"

**Cause:** The connection's level label is not on the log lines, often JSON or logfmt logs.

**What to do:** Set the connection's **Level parser**, re-add the two level starter panels and re-analyse. See the troubleshooting section of [Connect Loki](integrations/connect-loki.md).

## Self-hosting and upgrades

### Right after an upgrade, pages fail with "column … does not exist"

**Cause:** The new API, worker or grafana-sync started before the database migrations of that version ran. The services read the new columns immediately, so reads of test runs, comments, notification channels, Loki connections or series grouping rules fail until the migration lands. Nothing in your data is wrong.

**What to do (operator):** Run the database migrations, then restart the services. On every upgrade, run the migrations before you start the new services. The error goes away by itself once the migrations have run.

### Importing a system bundle fails

**Cause:** On versions before 0.2.97.91, a bundle exported before a newer column existed could fail with a `null value in column … violates not-null constraint` error. On current versions, `No column of <table> here matches the bundle's rows` means the importing installation has not run its migrations.

**What to do (operator):** Upgrade the importing installation, run its migrations, and import again.

### Exporting a system fails with "Network error"

**Cause:** Exports of systems with large test runs can be several gigabytes. Only Chrome and Edge can save the download straight to disk; other browsers keep the whole file in the tab and can run out of memory. A reverse proxy that buffers the download can also hold it back until a load balancer cuts the connection.

**What to do:** Export from Chrome or Edge. Operators should make sure the proxy honours `X-Accel-Buffering: no` (or turn off response buffering for the API), and check the API log for `SUT export failed for` to tell a server-side failure apart. The SUT export is off unless `SUT_TRANSFER_ENABLED` and `NEXT_PUBLIC_SUT_TRANSFER_ENABLED` are both set.

### Deleting a system takes a long time, or the system shows "Deletion failed"

**Cause:** A system is deleted in the background. It stays in the list marked **Deleting…** until all its data is gone, which can take minutes on a system with many runs. **Deletion failed** means the background job hit an error.

**What to do:** Wait for **Deleting…** to clear. For **Deletion failed**, the operator should check the API and worker logs and make sure all database migrations have run, then delete the system again.

### The admin log viewer lists no containers, or a log download stalls

**Cause:** The API cannot read the Docker socket, or the compose project name does not match your deployment.

**What to do (operator):**

1. Set `LOG_VIEWER_ENABLED` on the API and `NEXT_PUBLIC_LOG_VIEWER_ENABLED` on the web app.
2. Mount `/var/run/docker.sock` read-only into the API container and give the container the socket's group (for example `group_add: ["0"]` in compose).
3. Set `LOG_VIEWER_COMPOSE_PROJECT` to your compose project name, often the name of the directory you deploy from.

Downloading a complete log has the same browser and proxy limits as the system export above.

### Pages get slow over time, with no errors

**Cause:** Often the database's background workers cannot start, so the pre-calculated summaries behind the run graphs stop being refreshed and every graph is calculated from raw data instead. TimescaleDB needs `max_worker_processes` to be at least its background workers plus the parallel workers plus one, and some Postgres images ship with too few.

**What to do (operator):**

1. Set `max_worker_processes` to 32 or more on Postgres (the bundled compose file does this) and restart it.
2. Look in the Postgres log for `failed to start a background worker`.
3. Use the API's slow request log to see what is slow: requests slower than `SLOW_REQUEST_MS` (default 1000 ms) are logged with the database pool state and the worker jobs active at the time. Waiting connections point to pool exhaustion rather than a slow query.

### Queries fail with "out of shared memory" months after an upgrade that worked

**Cause:** Postgres has run out of lock table space. Raw test data is stored in daily chunks, and some reads lock every chunk, so the number of locks grows over time.

**What to do (operator):** Raise `max_locks_per_transaction` on Postgres and restart it. Lowering `max_connections` makes the lock table smaller, so check this after any change to it. Turning on [data retention](administration/data-retention.md) stops the number of chunks from growing without limit.

### A short or stopped test run takes minutes to analyse

**Cause:** Rebuilding a run's performance-test metrics has to wait for database maintenance, such as compression, that is working on the same data at the time. The wait is limited to 30 seconds, after which the step fails and is retried automatically.

**What to do:** Usually nothing; the retry succeeds. If it keeps failing, the operator can turn on `log_lock_waits` in Postgres to see what is holding the lock, and schedule compression outside test hours.

