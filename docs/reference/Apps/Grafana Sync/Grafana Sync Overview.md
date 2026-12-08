---
aliases:
  - Grafana Sync
tags:
  - app/grafana-sync
---

# Grafana Sync Overview

The Grafana Sync service keeps Perfana's dashboard definitions synchronized with Grafana instances. It runs as an independent microservice with scheduled sync jobs.

> [!info] Location
> `apps/grafana-sync/` — Runs on port **3002**

## Architecture

- **Framework**: NestJS
- **Scheduling**: `@nestjs/schedule` (cron and interval decorators)
- **Grafana Access**: REST API client + optional direct database access
- **Database**: TypeORM (same PostgreSQL as API)

## Sync Operations

| Operation | Service | Description |
|---|---|---|
| **Store** | `StoreDashboardService` | New dashboards from Grafana → Perfana DB |
| **Update** | `UpdateDashboardsService` | Changed dashboards synced to DB |
| **Restore** | `RestoreDashboardService` | Dashboards missing from Grafana pushed back from DB → Grafana |

### What restore will and will not push back

`grafana_dashboards` is a **mixed table**. It holds real Grafana dashboards next to *artificial* placeholder rows created for non-Grafana metrics sources, so Perfana's own metrics have somewhere to hang: `ensureArtificialDashboardExists()` in `apps/api/src/modules/dynatrace/dynatrace.repository.ts` writes them with a synthetic `grafana_id` in the 800000+ range for Dynatrace. Artificial rows have `grafana_json` NULL — there is no dashboard behind them and pushing one to Grafana would create an empty shell.

> [!warning] Never classify a row by its `grafana_id`
> The comment at that insert reads as a range convention — 800000+ Dynatrace, 900000+ performance-test metrics — and it holds in neither direction. Nothing emits the 900000+ range: the perf-test path creates no synthetic `grafana_dashboards` row at all (see `apps/worker/src/pipelines/helpers/dashboard-manager.ts`, "grafana columns are NULL for perf-test sources"). And real Grafana ids are snowflake-style and enormous, so they sit far above both ranges — on the dev database 40 of 46 rows are above 900000 and every one is a real dashboard. A `grafana_id >= 800000` test would call the whole table artificial. `grafana_json` and the `metrics_sources` join are the signals to use.

The restore sweep compares what Perfana holds against what Grafana holds, so every artificial row looks "missing" on every cycle. `RestoreDashboardService.getDashboardsToRestore()` filters them out. A dashboard is restored only when it is referenced by an application dashboard on **this instance** (or carries the Perfana template tag) **and**:

- **it has a restorable definition** — `parseRestorableJson()` returns non-null, meaning the stored value has a `dashboard` property. This is the check that actually catches placeholders, since theirs is NULL.
- **it is not conclusively non-Grafana** — the sweep excludes a dashboard only when it has references and *every* one of them resolves through `metrics_sources` to a `source_type` other than `grafana`. A mixed set still restores, and so does a reference whose `metrics_source_id` is NULL (no source type to judge by). This is fail-safe on purpose: a real Grafana dashboard is shared across systems, and one mislinked reference must not block restoring it for everyone else.

Four traps worth knowing before you touch this code:

- **A dashboard uid is unique only within a Grafana instance.** The same uid routinely exists on several, so the sweep's application-dashboard lookup scopes by `grafana_instance_id`. Without that scope one instance's application dashboards vouch for another instance's copy and the sweep pushes a dashboard into the wrong Grafana. The rule holds on both sides of the codebase: the API's delete pre-check (`GrafanaDashboardsService.remove`) scopes its uid match the same way, after v0.2.89.0 shipped it unscoped and a uid present on two instances counted the wrong instance's references as a false 409 (fixed in v0.2.89.1).
- **`source_type != 'grafana'` does not catch everything.** It misses artificial application dashboards that arrived through a SUT import, because those have `metrics_source_id` NULL and so join to no source type. The `grafana_json` check is what catches those.
- **Since v0.2.96.23 an artificial application dashboard is not a reference at all.** The API writes `application_dashboards.grafana_instance_id` NULL on those rows, so the instance-scoped reference lookup above never matches one. Nothing changes in the outcome — `parseRestorableJson()` already rejected the placeholder behind it — but the two filters now exclude it independently, and a change that put the column back would make artificial rows candidates again on the reference arm alone. The synthetic `grafana_dashboards` row itself still carries an instance id; only the application-dashboard side gave it up. See "An artificial Dynatrace dashboard is per-workload, but its unique constraint is not" in `apps/api/CLAUDE.md`.
- **The logging is quieter than it looks.** The "no restorable grafanaJson" line is `debug` and only fires for candidates that got past the source-type filter, so a Dynatrace placeholder that *does* carry a `metrics_sources` link — the common case this release targets — logs nothing at all. The `warn` for unparseable JSON is near-unreachable in practice: `grafana_dashboards.grafana_json` is `jsonb`, so TypeORM hands back an object and the `JSON.parse` branch only runs for a legacy `string` value. A present-but-unusable value returns null silently.

Restore is also **failure-isolated per dashboard**: before this, one dashboard Grafana rejected with anything other than a 412 aborted the whole instance sweep and starved every dashboard behind it, on every cycle. Each restore is now wrapped individually, and `restoreDashboard()` returns `true` only when Grafana accepted the dashboard, so the "restored N" count reflects real work.

## Scheduled Jobs

| Job | Schedule | Description |
|---|---|---|
| `handleGrafanaSync()` | Every 30s (configurable) | Main sync cycle |
| `handleTemplateUpdates()` | Every 2 min | Template dashboard propagation |

## Auto-Configuration (Optional)

When enabled, the sync service can automatically discover and configure dashboards:

1. **DashboardFinder** — Finds candidate dashboards in Grafana
2. **VariableDiscovery** — Identifies dashboard variables (service, pod, namespace). Handles `constant`, `interval`, `custom`, `query` and — since v0.2.97.9 — `datasource`: a datasource dropdown is written onto the application dashboard as a variable holding the uid it is currently set to, read from `grafana_json` (the trimmed `templating_variables` drops `current`). Any other type is logged as unsupported and skipped
3. **VariableMatcher** — Maps variables to test run dimensions
4. **ApplicationDashboardCreator** — Creates dashboard entries in Perfana
5. **DashboardConfigurator** — Sets up panel links and configurations. Since v0.2.97.73 it first checks that the template's datasource knows this run's system and environment, and skips the template when it does not (see the note below)
6. **BenchmarkProcessor** — Provisions the profile's SLOs (`profile_benchmarks` → `benchmarks`) onto the matching application dashboards of every test run in the auto-config window. A Grafana row matches on `template_dashboard_uid`; a `source = 'performance-metrics'` row (v0.2.96.6) has no profile dashboard and matches the worker-written `Performance test metrics <scenario>` dashboards by a regex over their uid (`DashboardFinderService.findApplicationDashboardsByUidPattern`), so one profile row fans out to every scenario, including ones that first appear in a later run.
7. **GroupingRuleProcessor** (v0.2.97.77) — Provisions the profile's series grouping rules (`profile_series_grouping_rules` → `series_grouping_rules`, `origin = 'profile'`) onto every application dashboard built from the profile dashboard (`template_dashboard_uid`), for the run's workload. Runs after the dashboards, because a rule needs the application dashboard it sits on. An empty slot is filled, a row the profile rule owns (`updated_by IS NULL`) is re-synced, and any other occupant is left alone. Before migration 1826 the missing table reads as "no rules" with a warning. Rules and residue in [[Series Grouping]] and `apps/api/CLAUDE.md` → "A profile series grouping rule is provisioned per workload and followed while unedited".

> [!tip] Variable Discovery
> Supports InfluxDB and Prometheus query patterns. Uses confidence scoring to determine the best variable matches.

> [!note] A template whose datasource has never heard of the run's system is skipped
> Since v0.2.97.73, before adding a template `DashboardConfiguratorService.processAutoConfigDashboard` calls `VariableDiscoveryService.findSeededValuesMissingFromDatasource`. That runs the template's own `system_under_test` and `test_environment` query variables against Grafana, with the run's values substituted into them (every `$var`, `${var}`, `${var:format}` and `[[var]]` form), and skips the template when the datasource answers cleanly and the run's value is not in the answer. The comparison ignores case. The skip is logged at WARN as `Skipping template <uid> for test run <id>: its datasource has no system_under_test / test_environment value for this run, so its panels would be empty`, after a per-variable line naming how many values came back.
>
> The check fails open: it only skips on an answer it can trust. A variable that is not a `query` or carries a Grafana `regex`, a value that is not a single plain literal (several values, `All`, quotes or pattern characters from a hardcoded override), a query that still references another variable after substitution, a datasource type with no implementation, a Prometheus query that is not `label_values(<metric>, <label>)`, a per-query error inside a 200, and a request that throws all let the template through. `VariableDetectorService.getValuesFromDatasourceQueryOrNull` is what tells "no answer" (`null`) apart from "an empty answer" (`[]`); the legacy `getValuesFromDatasourceQuery` still collapses both to `[]`.
>
> An application dashboard that already exists for a skipped system/environment is not removed. It just stops receiving variable updates for as long as the template is skipped, because the gate returns before the update step.

> [!note] Profile SLOs on the perf-test scenario dashboards
> The regex only ever narrows the perf-test set — the finder ANDs `LIKE 'performance-test-metrics-%'`, so a stray `.` cannot fan an SLO out over the SUT's Grafana or Dynatrace dashboards — and it runs in Postgres (`~`, ARE dialect), so keep patterns to what the JS validator and Postgres both accept. The default pattern excludes the `all-aggregated` roll-up and the no-scenario `default` dashboard. Since v0.2.96.6 the pass no longer skips an organization that has profile benchmarks but no profile dashboards, and the fan-out catches per dashboard so one failed scenario does not abort the rest. Since v0.2.97.65 editing or deleting the profile row propagates to the rows it provisioned that nobody has edited by hand (`updated_by IS NULL`); a retargeted profile row's rows are disabled and re-enabled here, on the next pass, for the dashboards it still matches. Background and residue in `CLAUDE.md` → "A profile SLO can target the perf-test scenario dashboards, and the profile row is a regex".

> [!note] Profile SLOs on every Dynatrace host
> A `source = 'dynatrace-hosts'` row is the Dynatrace twin of the perf-test one: the profile form offers it as **Dynatrace — all hosts**, it has no profile dashboard, and `dashboard_uid` is a regex over the `dynatrace-dynatrace-host-metrics-<host>` uids (default `^dynatrace-dynatrace-host-metrics-`), so one profile row fans out to every mapped host, including hosts mapped later. Two things differ from perf-test. **A host panel's id is per host** — it is hashed from the host's dashboard label — so the profile row stores a *synthetic* id from `DYNATRACE_HOST_PROFILE_PANELS` (`@perfana/shared/constants`; never renumber it), and `DashboardFinderService.findDynatraceHostPanelsByUidPattern` reads each host's real panel id from its `dynatrace_queries` row, matched on the panel title. **Host dashboards are per workload** while `application_dashboards` has no workload column, so the workload comes from the query row too; a disabled query is skipped. The finder ANDs `LIKE 'dynatrace-%'`, so the regex can never reach a Grafana or perf-test dashboard (a wider pattern can reach other Dynatrace dashboards that carry a panel of that title). The provisioned SLO is written with `source = 'dynatrace'` and `grafana_instance = 'Dynatrace'`, exactly like one made in the SUT SLO dialog. The panel list is pinned to the API's `HOST_METRICS` by `dynatrace-host-profile-panels.spec.ts`, and keeps the legacy `Disk Utilization` panel for hosts mapped before v0.2.96.22.

> A `source = 'splunk-panels'` row is the Splunk twin of the host one (**Splunk — all panels** in the profile form): no profile dashboard, `dashboard_uid` a regex over the `splunk-<label>` uids (default `^splunk-`), fanned out by `DashboardFinderService.findSplunkPanelsByUidPattern` over `splunk_queries` with the same workload, enabled-query and `LIKE 'splunk-%'` guards. Splunk panels have no fixed list and their ids are per workload, so the row is keyed on `panel_title` alone (`panel_id` is NULL) and the lowest matching panel id wins per dashboard. The provisioned SLO is written with `source = 'splunk'` and `grafana_instance = 'Splunk'`.
>
> A `source = 'loki-panels'` row (**Loki — all panels**) is the same thing for Loki: a regex over the `perfana-loki-<label>` uids (default `^perfana-loki-`), fanned out by `findLokiPanelsByUidPattern` over `loki_queries` with the `LIKE 'perfana-loki-%'` guard, keyed on `panel_title`. The provisioned SLO is written with `source = 'loki'` and `grafana_instance = 'Loki'`.
>
> A `source = 'elasticsearch-panels'` row (**Elasticsearch — all panels**) is the same again: a regex over the `perfana-elasticsearch-<label>` uids (default `^perfana-elasticsearch-`), fanned out by `findElasticsearchPanelsByUidPattern` over `elasticsearch_queries` with the `LIKE 'perfana-elasticsearch-%'` guard, keyed on `panel_title`. The provisioned SLO is written with `source = 'elasticsearch'` and `grafana_instance = 'Elasticsearch'`.

> [!note] A profile SLO that collides with a manual one is skipped, not fatal
> Since v0.2.96.15 `uq_benchmarks_active_metric_target` (migration 1812) refuses a second **enabled** metric SLO on the same panel, series and aggregation. The provisioning pass's existence probe keys on `generic_check_id`, which a manually-created SLO never has, so a manual SLO already sitting on that panel is invisible to the probe and the collision surfaces as a 23505 from the insert. `insertBenchmarkBasedOnProfileBenchmark` recognises it with `isDuplicateSloTargetError` (`@perfana/shared/utils`) and returns `skippedDuplicateTarget: true` instead of throwing — rethrowing would abort provisioning for the whole dashboard over one collision, the same shape as the v0.2.89.0 "one rejected dashboard aborts the sweep" bug. Expected during a manual-to-profile cutover; the warning names the panel and says what to do, which is to remove or disable the manual SLO the profile now supersedes.

## Configuration

Key environment variables:

| Variable | Default | Description |
|---|---|---|
| `GRAFANA_SYNC_INTERVAL` | 30000 | Sync interval in ms |
| `GRAFANA_PROPAGATE_TEMPLATES` | false | Enable template propagation |
| `GRAFANA_DB_USE_DIRECT_ACCESS` | false | Direct DB access to Grafana |
| `GRAFANA_DB_TYPE` | — | `mysql` or `postgres` |

## Sanity Checkers

Health validation modules:
- **Test Run Sanity** — Validates test runs after 10-minute delay (interval: 5 min)
- **General Sanity** — Overall health validation (interval: 1 hour)

## Grafana Access Methods

### REST API (Default)
- Uses `GrafanaApiService` (axios-based)
- Standard Grafana API endpoints
- Authenticates with the instance's API key, or HTTP basic auth from its username/password when
  no key is set — one header builder, `requireGrafanaAuthHeader`
  (`@perfana/shared/services/grafana/auth`), shared with apps/api and the worker. See
  [[Integrations]]

### Direct Database (Optional)
- `GrafanaDbService` connects directly to Grafana's backend DB
- Supports MySQL and PostgreSQL
- Useful for bulk operations and consistency checks
- Bypasses API rate limits

## Related

- [[Integrations]] — Grafana integration configuration
- [[Data Flow]] — Sync in the data pipeline
- [[Architecture Overview]]
