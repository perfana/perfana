# User documentation gap analysis and plan

Scope: `docs-user/` (published to docs.perfana.io). Audit date: 2026-12-06.
This file sits outside `docs/`, so MkDocs does not publish it.

## 0. Status (2026-12-07)

**Phases 0 and 1 are done.** New pages: Quickstart, Troubleshooting, What's new, How a test run
is analysed, The Performance Analysis card, Set the analysis window, Re-evaluate or re-fetch a
run, Why a run shows Data Issues, SLO types reference. Rewritten: Define SLOs. Corrected:
Send your first test run (two-part flow: perfana-cli plus a listener; the INITIALIZING
status does not exist), the API reference (analysis offsets, build-gate polling), Find and
filter test runs (batch toolbar), Read a test run, Check SLO results. The PR template has a
user-guide checkbox.

**Phase 2 is done.** New *Operate* section: Install, Configuration reference, Authentication
and users, Database, Reverse proxy/TLS/OpenShift, Upgrade, Proxy settings, Log viewer, System
export and import; Data retention moved into it (file path unchanged). Each page was written
from the code, not from `docs/reference/`, which has drifted: `Environment Variables.md` lists
names no service reads (`DATABASE_*`, `CORS_ORIGINS`, `HYPERTABLE_SPACE_PARTITIONS`), and
`CLAUDE.md` has wrong defaults for `API_BODY_LIMIT` (10mb, not 2mb) and
`NEXT_PUBLIC_USE_KEYCLOAK_AUTH` (false, not true). The configuration page lists the stale names
under "Settings that do nothing".

**Phase 3 is done.** New: Group series, Configure deep links, Map Dynatrace hosts and
queries, Tune ADAPT per metric (card settings, Save as template, ADAPT templates, how a panel
follows its template until hand-edited). Rewritten: Manage a system under test (was *Create*;
adds environments, workloads, renaming and queued deletion), Connect Dynatrace, Configure
ADAPT (control group, feedback, changepoints, no-baseline messages), Understand ADAPT verdicts
(the real conclusion labels; "No change" and "Inconclusive" never existed). Found in the code
and now documented: the first run of a workload switches the **whole workload** to Baseline
mode, so ADAPT fails nothing until someone switches it to Regression; only a `regression`
label fails a run, so a metric without a direction is informational. Product defects found
along the way were queued as separate tasks (Dynatrace setup gaps, ADAPT settings form
defaults, grouping-rule detach, deletion UI gaps).

**Phase 4 is done.** New: Graphs, Trends, the Results-tab context cards (Environment
Configuration, Grafana Dashboards, Events, Deep Links), one page each for the Dynatrace,
Distributed Tracing and Pyroscope cards, and Upload an Oracle AWR report. *Comment on a test
run* was split into Comment on a test run, Write an investigation, Mark a chart, and Comments
from AI agents. Rewritten: Compare test runs, Investigate root cause (now an overview), Connect
Pyroscope and Connect distributed tracing (both now cover the second step, setting it up per
system, without which no card appears). Corrected along the way: an investigation's chat message
does quote its conclusion and first steps; Trends covers the last week counted from now, not the
whole history; the Dashboards card links to live dashboards, it captures nothing; `/config/json`
filters match text, not regular expressions. Defects were queued as tasks, among them several
root-cause endpoints that skip the organization check.

**Phase 5 is done.** New *Automation* section: Run Perfana from a CI pipeline (GitHub Actions,
GitLab CI, Jenkins with perfana-cli, plus a stand-alone API gate script and report
generate/download/share/Confluence), Orchestrate runs with perfana-cli (v0.11.0), Send JMeter
results (listener v1.8.2), Send k6 results (extension v0.1.0) and Use Perfana from an AI agent (MCP
server). The API reference moved under it and was corrected against the code: `POST /api/test`
answers 201, `duration` is the planned length, `start`/`end` refuse UTC offsets, the completion
call clears `annotations`, `CIBuildResultsUrl` and `variables` when left out, a run goes Stale
after 2 minutes without a call, the build-gate fields are snake_case, and a gate must accept
`NOT_CONFIGURED` / `ERROR` for the SLO checks or it hangs on a run without SLOs. Added
`additionalSutMonitoring`, events and the report endpoints.

Merged with `main` at v0.2.97.137, which fixed many of the defects below and earlier: #810,
#811, #812, #814, #816 (17 RCA, integration and investigation defects), #817 and #818 (cross-
tenant gaps in Dynatrace, Tempo and AWR). Those PRs updated their docs pages themselves.

Defects found in Phase 5 (described as today's behaviour in the docs):
- `GET /api/test-runs/{id}/check-results` has no organization check (cross-tenant read);
  `GET /api/data/jobs/:jobId/status` and `POST /api/events`' `organizationId` are unchecked too.
- `POST /api/test` stores neither `deepLinks` nor `abortMessage`; the completion call wipes
  `annotations`, `CIBuildResultsUrl` and `variables`; test run ids containing words like
  `update` or `exec` are refused, which `/api/init` can generate.
- A checks-only re-evaluate drops ADAPT's verdict from `consolidated_result`; worker status
  updates are keyed on the human test run id alone.
- A failed PDF makes the report's HTML undownloadable.
- perfana-cli: `init` writes a file `run start` cannot read; an unjudged SLO (NULL) fails the
  build; a missing verdict passes it; mTLS takes PEM text, not paths; `run stop` and `--deeplink`
  do nothing; the config file lookup differs between `run start` and `validate`.
- k6 extension: `batchSize` is ignored; the `--out` argument is split on commas.
- JMeter listener: numeric parameters are not trimmed.
- `@perfana/mcp` on npm is 0.1.1, without the comment and investigation tools.

**Phase 6 tooling is done.** See `docs-user/README.md`. The docs build now runs on pull
requests too. Strict mode also validates anchors and nav coverage. `scripts/check_site.py`
catches mis-indented steps, unrendered lists and bold, and unused images. `scripts/coverage_audit.py`
with `coverage.yml` fails a PR that adds an app page, test-run card, configuration section or
integration without a page. External links are checked weekly. `scripts/screenshots.mjs`
retakes every image against the demo stack; it was written without a stack to run against, so
its first run needs a review of every shot. The README holds the release checklist and the
quarterly audit. The first audit found one gap, adding Grafana dashboards to a system, now
documented. Two defects were found on the way. On an environment without dashboards the tab
shows no **Add Dashboard** button. Collection uses only the first value of a multi-value
variable. Also: "View in Grafana" is a stub, and Add/Edit failures are silent.

Not documented in detail on purpose: the Helm chart at `perfana/helm-charts` (its image tags,
missing migration job, missing `ENCRYPTION_KEY` and Keycloak defaults do not match the current
app); the install page only points at it with a checklist.

Corrections to this analysis found while writing:
- Series grouping rules live in the **Edit dashboard** dialog, not in a configuration tab.
- The analysis offsets are set **per run** (perfana-cli, `POST /api/test`, the JTL upload),
  not per workload. The UI can then apply one run's offsets to the whole workload.
- A run with incomplete data is labelled **Data Issues**; **Invalid** means a pipeline error.

Product defects found and queued as separate tasks (the docs describe today's behaviour and
say what to update once they are fixed):
- ~~The system SLO dialog's options are never saved~~ Fixed in #814 (also the View Details
  stub, re-enabling aggregated SLOs, the helper text and the Apdex "Too few" count).
- ~~A run with only performance-test metrics cannot be force re-fetched from the UI~~ Fixed in
  #810. Also: Re-fetch dialog text, a stale sanity-check warning, untitled stage
  ids, and a dead per-row actions menu.

- Several services ignore or misread deployment settings: `DB_SSL` in grafana-sync, the report
  service and the migration runner (`require`); `REDIS_PASSWORD` in the report service;
  `LOG_LEVEL=verbose` crashes the worker; `KEYCLOAK_CLIENT_ID` is required but unused; dead
  config in all services. The configuration page carries "Known limitations" boxes for them.
- The Proxy settings page edits the user's first organization's proxy, not the selected one.
- The `/signup` page posts to an API route that does not exist (not linked when Keycloak is on).

Open questions for the team:
- ~~Schema~~ Answered: the listeners write to the `public` schema of Perfana's database (their default).
- ~~x2i~~ Answered: x2i and Gatling are no longer supported. The Automation overview says so;
  the root README and a profile example no longer name Gatling or NeoLoad. Left for the team:
  the `perfana/maven-gatling-loadtest` demo container in `docker-compose.infra.yml` and the
  Gatling dashboard-title parsing in the worker.
- Should there be a dedicated least-privilege database role for listeners? The JMeter page
  proposes `INSERT` grants on the five tables, derived from the SQL, not tested.

## 1. Where the guide stands

- **37 pages, about 24,500 words, 27 screenshots**, in six sections: Getting started,
  Test runs, Configuration, Integrations, Administration, plus API and Concepts.
- **The writing follows a task template** (Before you start → Steps → Result → Related),
  and the pages that exist read well. Concepts and the home page give a good way in.
- **The guide grew where features shipped recently, not where users spend their time.**
  Six pages hold 46% of all the words:

  | Page | Words | | Page | Words |
  |---|---|---|---|---|
  | Comment on a test run | 3,541 | | Getting started (index) | 60 |
  | Connect Loki | 1,864 | | Define SLOs | 285 |
  | Send notifications | 1,399 | | Configure ADAPT | 344 |
  | Connect Splunk | 1,333 | | Create a system under test | 436 |
  | Create a profile | 1,329 | | Read a test run | 601 |

  The everyday loop is: send a run, read it, judge it against SLOs and ADAPT, then tune.
  Its pages are the thinnest in the guide. Comments get 12× the words that defining an SLO gets.
- **Operators get no section.** Self-hosting, environment variables, Keycloak, upgrades
  and Postgres sizing are written up only in `CLAUDE.md` and `docs/reference/Operations/`,
  which hold about 35,000 words of developer-facing text. Data retention is the only
  operator topic that made it into the user guide.

## 2. Gaps

### A. Features with no user page (the UI has them, the guide does not explain them)

| Feature | Where it lives in the app | Coverage today |
|---|---|---|
| **Analysis window**: ramp-up/ramp-down offsets, *Analysis time range* dialog | Run details card, workload settings | Almost none. Yet it decides every statistic, SLO and ADAPT result |
| **Performance Analysis card**: P95/P99 tiles, Apdex, scenarios, Top 10, error drill-down | Results tab | One bullet, plus a section on live controls |
| **Graphs / Trends / Compare cards and their presets** (graph, trends, compare presets; split by unit; links between cards) | Reporting tab | Partly covered in *Compare test runs*; presets are not documented |
| **Dashboards, Configuration comparison, Events, Deep Links cards** | Results tab | One line each |
| **Root-cause cards**: Dynatrace (hosts and services), Pyroscope, tracing, **AWR upload** | Root Cause Analysis tab | Named only; no how-to for AWR at all |
| **Series grouping rules** (SUT and profile) | SUT config, profiles | Mentioned in passing on 4 pages. The rule editor is not documented |
| **Per-metric ADAPT tuning**: anomaly card config, *Promote to template*, ADAPT templates (`/settings/profiles/adapt-templates`) | Anomaly card, Settings | None |
| **Deep links setup**, **Dynatrace host/query mapping** | SUT config tabs | Steps not described |
| **Environments and workloads**: managing them, deleting a SUT (queued, with a status badge) | Systems | None |
| **Run validity**: data-collection coverage threshold, why a run is marked invalid | Run header | None |
| **Re-evaluate vs Re-fetch vs force re-fetch**: which one repairs which problem | Run actions menu | Named in a list; the guide never says when to use which |
| **Proxy settings** (`/settings/proxy`) | Settings | Mentioned only inside other integration pages |
| **Admin tools**: log viewer, SUT export/import | `/admin/*` | None |
| **MCP server for AI agents**: setup and tool list | `apps/mcp` | One section in *API keys* |
| **CI/CD recipes**: GitHub Actions, GitLab, Jenkins; build gate; reports in CI; `additionalSutMonitoring` | — | The API page has the endpoints but no pipeline examples |
| **Load-tool guides**: JMeter listener, k6 extension, perfana-cli | GitHub: `perfana-jmeter-timescaledb`, `perfana-k6-timescaledb`, `perfana-cli` | Not documented; *Send your first test run* names Gatling and NeoLoad, which have no such integration |

### B. Pages that exist but are stubs

- **Getting started** (60 words) links to one page. There is no quickstart from sign-in to a first verdict.
- **Define SLOs** never lists the SLO types: percentile, average, error rate, Apdex, trend.
  It also skips the options and outcomes users see on screen: per-target vs averaged
  evaluation, match pattern, the Apdex sample floor (**Too few**), **No clear trend**,
  the Enabled flag, and duplicates (Duplicate now creates a disabled copy).
- **Create a system under test** never says how to add environments or workloads, and
  does not mention that series grouping rules live in the **Edit dashboard** dialog.
- **Configure ADAPT** (344 words) does not explain baselines, control groups, changepoints
  or baseline mode beyond naming them.
- **Section index pages** (130–160 words each) and **Teams/Organizations** pages are thin.

### C. Accuracy and drift

- *Read a test run* listed the Root Cause Analysis cards without Splunk Logs and Loki Logs,
  and its Results-card order did not match the page (fixed in Phase 0).
- The 27 screenshots predate many cards, such as Graphs presets, the Analyst layout and
  the purged-run banner. Nothing refreshes them.
- **Nothing ties features to docs.** The repo `CLAUDE.md` says operator-visible changes
  belong in `docs-user/`, but nothing checks that they get there. `CLAUDE.md`'s
  *Common Issues* lists 85 symptoms, and about 30 of them are user-visible: empty charts
  that need a force re-fetch, 409s on purged runs, Zabbix *All*, "Too few" Apdex, 0% coverage.
  None of those has a user-facing troubleshooting entry.
- There is no **What's new** page. Behaviour changes ship weekly with no notice to users;
  for example, reports became private by default in v0.2.97.50.

### D. Structure

- The guide has only **task pages**. It needs two more layers:
  - **Explanations**: how a run gets analysed end to end (collection → statistics →
    SLO checks → ADAPT → verdict), the analysis window, and re-evaluation.
  - **Reference**: one page per card, an SLO type reference, an environment-variable reference.
- **The guide is not organised by audience.** There are four distinct readers: the
  *test engineer* reading runs, the *SUT owner* configuring them, the *CI engineer*
  automating, and the *operator* hosting Perfana. Only the first two are served.
- **`comments.md` is too big.** It covers comments, investigations (stories), chart
  markers and agent comments, and should be split into 3–4 pages.

## 3. Plan

Phases are in priority order. Effort figures are rough writer-days, assuming the
`docs/reference/` material is adapted rather than written from scratch.

### Phase 0: Quick wins and guardrails (1–2 days)

1. Fix known drift (the Root Cause Analysis card list on *Read a test run*), and check every
   screen/tab list against the components in `apps/web/app/systems/[id]/config/components`
   and `apps/web/app/test-runs/[id]/components`.
2. Add **Troubleshooting** (`troubleshooting.md`). Seed it with the user-visible
   *Common Issues* entries, each rewritten as symptom → cause → what to do, with no internals.
3. Add **What's new** (`whats-new.md`) and backfill the last 3 months of user-visible changes.
4. Add a "Docs impact" checkbox to the PR template, pointing at `docs-user/`.

### Phase 1: The core loop (5–7 days, highest user value)

1. **Quickstart**: replace the Getting started stub with sign in → create API key →
   send a run → read its verdict → add a first SLO.
2. **How a run is analysed** (explanation): the pipeline, the analysis window, when
   results change, and **re-evaluate vs re-fetch vs force re-fetch**, with a decision table.
3. **Set the analysis window** (task): ramp-up/ramp-down offsets, the time-range dialog,
   applying it to many runs at once, and the "past data retention" exclusion.
4. **Rewrite Define SLOs**, plus a new **SLO types reference** covering every type,
   operator, per-target vs averaged evaluation, match patterns, sample floors and outcomes.
5. **Performance Analysis card** reference page.
6. **Why a run is invalid**: coverage, sanity checks, and how to fix them.

### Phase 2: Operators, a new *Operate* section (done 2026-12-06)

1. Install with Docker Compose. Source: `docs/reference/Operations/Docker.md`, `Getting Started.md`.
2. **Configuration reference**: the user-facing environment variables from `CLAUDE.md`,
   grouped by service, with defaults. Exclude developer-only internals.
3. Authentication: Keycloak realm, users and roles, admin role.
4. Upgrading: run migrations before services, and the "column does not exist" symptom.
5. Database sizing: TimescaleDB worker budget, `max_locks_per_transaction`, compression windows.
6. OpenShift and CSP/reverse-proxy notes.
7. Move *Data retention* here. Add **Proxy settings**, **Log viewer**, **SUT export/import**.

### Phase 3: Configure and tune (done 2026-12-07)

1. Manage environments and workloads; delete a system.
2. **Group series** (series grouping rules on a SUT and on a profile).
3. **Tune ADAPT per metric**: anomaly-card settings, promote to template, ADAPT templates,
   and how profile templates follow until someone edits them.
4. Configure deep links. Map Dynatrace hosts and queries; this extends *Connect Dynatrace*.
5. Expand *Configure ADAPT*: baselines, control groups, changepoints, baseline mode.

### Phase 4: Analysis tools (done 2026-12-07)

1. **Graphs, Trends and Compare**: one page each, covering presets, split by unit,
   export/copy, and cross-card links.
2. Results-card reference: Dashboards, Configuration comparison, Events, Deep Links.
3. Root cause: one page each for the Dynatrace card, Pyroscope card, tracing card and
   **AWR report upload**.
4. Split `comments.md` into *Comment on a run*, *Write an investigation*,
   *Mark a chart*, and *Comments from AI agents*.

### Phase 5: Automation (done 2026-12-07)

1. CI recipes for GitHub Actions, GitLab CI and Jenkins: send a run, wait, build gate on
   the verdict, and generate/publish a report. Source: `docs/reference/Operations/CI-CD.md`,
   `Features/Reports in CI-CD.md`.
2. Load-tool pages for what ships (confirmed with the team): the **JMeter listener** and the
   **k6 extension**, which write load-test metrics straight to the `perfana` schema in
   TimescaleDB, and **perfana-cli**, which orchestrates runs with the Perfana API. All three
   live in the perfana GitHub organization. Ask the team whether `x2i` (Gatling/JMeter/k6
   logs to InfluxDB) is still supported before mentioning Gatling; NeoLoad has no integration.
   Note that both READMEs default `schema` to `public`, while the team says the metrics go to
   the `perfana` schema: confirm which one Perfana reads, and say so explicitly.
3. **Use Perfana from an AI agent**: MCP server setup, its tools, and API key scoping.
4. Extend the API page with `additionalSutMonitoring` and the report endpoints, or link
   to Swagger for the full list.

### Phase 6: Keep it current (tooling done 2026-12-07; the routine is ongoing)

- A scripted screenshot refresh (Playwright/Vibium) against the demo stack, re-run each release.
- A link check in `.github/workflows/docs.yml`. Strict mode does not catch mis-indented
  steps, so also check the built HTML for stray `<pre>` blocks inside lists.
- A release checklist item: update *What's new*, and update the Troubleshooting entry
  for every Common Issue added to `CLAUDE.md` that a user can see.
- A quarterly coverage audit: rerun the table in §2A against the app's routes and card folders.

## 4. Proposed navigation after the work

```
Home
Getting started   Quickstart · Navigate Perfana · Concepts
Test runs         Send · Upload JTL · Find · Read a run · Analysis window · Performance Analysis ·
                  SLO results · ADAPT verdicts · Re-evaluate & re-fetch · Why a run is invalid ·
                  Graphs · Trends · Compare · Root cause (Dynatrace, Pyroscope, Tracing, AWR) ·
                  Comments · Investigations · Reports
Configuration     SUTs, environments & workloads · SLOs (+ SLO types reference) · Profiles ·
                  ADAPT (+ per-metric tuning, templates) · Series grouping · Deep links ·
                  Alert filters · Reporting templates · Notifications
Integrations      (unchanged, + Proxy settings)
Automation        CI recipes · Load tools · AI agents (MCP) · API reference
Administration    API keys · Organizations · Teams · Audit logs
Operate           Install · Configuration reference · Authentication · Upgrade · Database sizing ·
                  Data retention · Log viewer · SUT export/import
Troubleshooting · What's new
```

Total: about 25–30 writer-days for Phases 0–5. Phases 0 and 1 alone close the gaps
users hit most, in about a week and a half.
