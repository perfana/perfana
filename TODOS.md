# TODOS

Cross-PR follow-up work. Items here are real backlog — captured because
they came up during a planning or review session and shouldn't get lost,
but aren't tied to a single in-flight PR. Format: one entry per item with
priority (P0–P4), origin, and enough context that someone picking it up in
3 months can act without re-deriving the motivation.

When an item ships, move it to the `## Completed` section at the bottom
with the version it landed in.

---

## Reporting tab cards

### The report's Comparisons bands still treat every decrease as good (P2)

The Compare card's `bandOf` (`apps/web/app/test-runs/[id]/components/compare/utils/compare-bands.ts`)
reads each panel's `metricClassification.higherIsBetter` from its panel-level `ds_compare_config`
row and bands by magnitude alone when there is none. The report renderer it was ported from,
`bandColor` in `apps/api/src/modules/reports/renderers/comparison-bands.ts`, still colours any
diff <= 0 green, so a throughput collapse is green in a generated report and red on the card.
Give the renderer the same direction (the data fetcher can join the panel row), and keep
`gatedDiffPercent` mirrored as before.

### Compare reads the panel's direction only, never a metric-level override (P3)

`fetchPanelDirections` (`compare/utils/compare-direction.ts`) asks once per panel, without
`metricName`, so a per-series override of `higherIsBetter` is not reflected in the card's colours.
One request per series is too many on a select-all; a batch endpoint that resolves the hierarchy
the way ADAPT does would cover it. The API also does not fall back to the golden-path template for
a panel with no stored row, so such a panel reads as "no direction".

### Trends preset delete is offered to the owner only, while the API also lets admins delete (P4)

`canDeleteTrendsPreset` matches the Graphs and Compare tables (owner only). A global admin can
delete any preset through the API but gets no button. Thread an admin flag through all three
tables if that matters.

## ADAPT outdated badge

Six follow-ups from the /ship review of PR #815 (v0.2.97.138, migrations 1848 and 1849). Each one affects
only the "N outdated results" badge on the anomaly card or its Revert button. No verdict reads `is_stale`.

### A panel-level save marks series that have their own metric-level row (P3)

`mark_results_stale_on_config_change` (migration 1848) matches on dashboard and panel when the
saved row has `metric_name` NULL. A series governed by its own metric-level row did not change, yet
it is flagged outdated, and the flag never clears: re-analysing writes the same `compare_config` and
statistics (the worker's `COALESCE(cfg_metric, cfg_panel, ...)` still picks the metric row), so
`mark_results_fresh_on_analysis` sees no change. The same holds for an environment-specific row
shadowed by a `''` save, and for save B then save A back. Exclude metrics that have a more specific
row in the same scope, or let the fresh trigger clear `is_stale` whenever an analysis rewrites the
row under the hash it already records.

### The golden-path removal arm ignores rows stored under the '' environment (P3)

`applyGoldenPathClassifications` (`test-runs-metrics.service.ts`, the `Configuration removed`
UPDATE) matches `tr.test_environment = $2`. The trigger and `deleteDsCompareConfig` both treat `''`
as "every environment". A template row the applier removes under `''` marks nothing. Copy the
delete path's `($2 = '' OR tr.test_environment = $2)`.

### The 1848 trigger's cost on worker inserts into `ds_compare_config` is unmeasured (P4)

1848 made the stale trigger `AFTER INSERT OR UPDATE`. `StatisticsPipeline` inserts one derived row
per grouped series on every grouped analysis, and each insert now runs the `ds_adapt_results`
UPDATE. Measure a grouped analysis with many derived rows before and after. If it shows, skip
inserts whose `config_data.source` is `series-grouping-derived`.

### The Dynatrace host revert guard is browser-only (P3)

`handleConfigRevert` refuses a row with `config_data.source = 'dynatrace-host'`, but
`DELETE /test-runs/ds-compare-config/:id` deletes it for any API key or MCP caller, and only
remapping the host recreates it. Refuse it in `deleteDsCompareConfig` too (409, with the same reason).

### Results analysed before 1849 keep a reverted config's hash (P4)

1849 changed what an analysis records but backfilled nothing. A result that already carried a reverted
config's hash keeps it until its next real analysis, so re-saving those settings leaves that one result
reading as current. Self-healing on the next analysis; backfill only if it is reported.

### `deleteDsCompareConfig` marks results stale outside the delete's transaction (P4)

The stale UPDATE runs on the plain repository after the delete has committed. A failure there is
only logged, so the row is gone and its results still read as current. Run both statements in one
transaction if the badge ever has to be exact.

---

## Test suite

### The API unit suite is red on main: 77 suites fail on stale spec signatures (P0)

**What:** Make `npm run test:unit --workspace=apps/api` green again. 77 suites / 34 tests fail, nearly all at ts-jest compile time: specs call services with signatures that have since changed (e.g. `src/modules/adapt/adapt.service.spec.ts:131` passes `['admin']` where a `string` is now expected; `test-runs.service.spec.ts:552`), plus a Phase 5 suite that fails on missing `AwrReport#testRun` entity metadata.

**Why:** A red suite hides real API regressions: a new failure looks like the old noise. Preflight does not run this suite (only lint, type-check and the RLS specs), and `apps/api`'s `tsconfig` excludes specs from `type-check`, so the rot went unnoticed.

**Context:** Found on the v0.2.97.129 ship (raw-data retention, which changes no `apps/api` file). Reproduced on `origin/main` at `adf742a7` in a scratch worktree: `adapt.service.spec.ts` fails with the identical TS2345 errors. Worth adding the API unit lane to preflight, or the spec files to a type-check, once green so it cannot drift again.

**Effort:** M
**Priority:** P0
**Depends on:** None

## Data retention

### Raw-data retention: smaller gaps from the v0.2.97.129 review (P3)

**What / why**, each found by the ship review and left out on purpose:
- **No preflight test runs `perfana_drop_chunks` against Postgres.** The allowlist, the 14-day floor, the watermark check and the grants were verified by hand in rolled-back transactions on TimescaleDB 2.30.2; the committed specs read the migration's text. Add an RLS-lane spec (`apps/api/src/test/rls/`) that calls it as `perfana_system` and `perfana_app`. The watermark refusal itself could not be triggered locally (the floor fires first on that data); a spec should seed a lagging watermark.
- **Marking is coarser than dropping.** Every run that started before the cutoff is marked, but `drop_chunks` only removes chunks that END before it, so a run in a chunk straddling the cutoff (7-day chunks on `transactions`/`requests_error` from before migration 1815) or behind a drop that keeps losing its lock wait is marked with its data intact, and nothing ever clears a mark. Mark only runs before the newest dropped chunk's end (`show_chunks`), and document `UPDATE test_runs SET samples_purged_at = NULL` for a run whose data is intact.
- **Marker check vs. 05:00 drop race.** `TransactionStatsRollupPipeline` and `PerformanceTestMetricsPipeline` check the marker on an entity loaded before their rebuild transaction, so a rebuild of an old run that crosses 05:00 UTC can write a partial rollup from what survived. Re-check with `FOR SHARE` inside the rebuild transaction.
- **Samples timestamped before `start_time`** (clock skew, the hour of `RUN_WINDOW_PAD_MS`) can be dropped from a run started just after the cutoff, which is then not marked. Mark with a margin of an hour.
- **A metrics-purged baseline run with `pct_agg = NULL` rows leaves ADAPT's baseline silently**: `backfillMissingSketches` cannot rebuild it and the legacy path reads raw `ds_metrics`. Exclude purged runs from control groups with a log line, or document it.
- **The first marking pass rewrites `updated_at` on every historical run** through `update_test_runs_updated_at`. Harmless today; note it if anything starts keying on it.
- **A drop that fails every day is only a WARN.** Surface it (metric, or ERROR after N consecutive days).

- **From the v0.2.97.130 review (PR #806):** `POST /data/analyzeTest/:testRunId` re-runs the full pipeline with no purge check (the gap-filler's skip plan should cover an old finished run, unverified); the run page disables Re-fetch on either mark while the API refuses only `forceRefetch`, so a plain missing-data refresh is unreachable from that menu; report generate/preview refuse on any mark even for sections that read only stored statistics or SLO results; a bulk force re-fetch refuses the whole batch where the analysis-window apply skips purged runs.

**Context:** gstack ship review of PR #805 (2026-12-02), four reviewers. The blocking findings (checks stage rebuilding SLO results from purged data, force re-fetch on purged runs, marking without a callable wrapper, dropping past a lagging aggregate) were fixed on the branch.

**Effort:** M
**Priority:** P3
**Depends on:** None

## Grafana integration

### grafana-sync's Grafana calls have no timeout, and auto-config repeats the same variable query per run (P1)

**What:** Give `GrafanaApiService`'s fetches (`apps/grafana-sync/src/modules/grafana-api/grafana-api.service.ts`) an `AbortSignal.timeout`, and memoize auto-config's variable-query answers per cron pass, keyed on (instance, datasource, substituted query).

**Why:** Since v0.2.97.73 auto-config runs each template's own `system_under_test` / `test_environment` query before adding it (`VariableDiscoveryService.findSeededValuesMissingFromDatasource`). The Prometheus form is a `/api/v1/series` call over 7 days for the broadest selector on the dashboard, and fetch has no timeout, so a slow Prometheus/Thanos holds the call open until undici's default (300 s). Meanwhile `isProcessing` makes later 2-minute crons skip, and a run whose `endTime` leaves the 5-minute `findRecentTestRuns` window during the stall is never auto-configured, profile benchmarks included. A timeout lands on the gate's fail-open path, so it is safe to add.

**Context:** Found by the red-team and performance reviewers on the v0.2.97.73 ship. The same `/series` pattern already ran for every non-seeded variable before that version, so the stall risk is older than the gate; the gate adds up to two calls per run x template. Several concurrent runs of one SUT/env ask the identical question in the same pass. Run the two seeded queries with `Promise.all` while there: they no longer depend on each other.

**Effort:** S
**Priority:** P1
**Depends on:** None

### Auto-config substitutes `$system_under_test` two different ways (P2)

**What:** Use one substitution helper for both `VariableDiscoveryService.getValuesFromDatasource` and `findSeededValuesMissingFromDatasource` (`apps/grafana-sync/src/modules/auto-config/variable-discovery.service.ts`).

**Why:** The legacy discovery path does `.replace('$system_under_test', sutName)`: first occurrence only, no word boundary (`$system_under_test_id` becomes `<sut>_id`), and `${system_under_test}` / `[[system_under_test]]` are sent to Grafana literally. The v0.2.97.73 presence check substitutes every occurrence and every form. A template can pass the check and then have its other variables discovered with a different query.

**Context:** Deliberately left out of v0.2.97.73 because unifying changes the queries discovery already sends for every existing template, so existing auto-configured variable values could change. Needs before/after checks against real templates (the Demo instance has InfluxDB, Prometheus and Postgres ones), plus the SQL `IN ($var)` quoting the legacy path does and the gate does not need.

**Effort:** S
**Priority:** P2
**Depends on:** None

### Test Connection never contacts Grafana, and the dialog paints its failure green (P1)

Origin: /ship review of basic auth (v0.2.97.68).

`testConnectionWithParams` and the by-id `testConnection` in
`apps/api/src/modules/grafana/grafana-instances.service.ts` both carry
`// TODO: Implement actual Grafana connection test` and return
`{ success: true, message: 'Connection test successful' }` after only checking that a
URL, an org id and one credential are present. Both are live routes
(`grafana-instances.controller.ts`, `@Post('test-connection')` and
`@Post(':id/test-connection')`). A wrong password, a proxy that strips `Authorization`,
or a Grafana that refuses basic auth all answer 200 success; the real failure then
surfaces as a 500 elsewhere or as silently skipped worker stages.

Basic auth makes this load-bearing: it is the one affordance an operator reaches for to
check a username/password instance, and it cannot check it.

Two aggravating halves, both pre-existing:
- Testing an *existing* basic-auth instance from the edit dialog always fails the
  presence check, because `useGrafanaIntegration.ts` sends `password: ''` on the test
  path (it does not strip blanks there the way the update path does).
- `useGrafanaIntegration.ts` renders any resolved body with `severity: 'success'` — it
  reads `result.message` and never `result.success`. So that failure arrives as a green
  snackbar reading "Either API Key or Username/Password must be provided".

Fix: issue one `GET /api/org` (or `/api/health`) through `grafanaAuthHeader` plus the
existing SSRF validator, and branch the hook on `result.success`.

### A wrong Grafana password reports as "no result found", not as an auth failure (P2)

Origin: /ship adversarial review of basic auth (v0.2.97.68).

`packages/shared/src/services/grafana/batching.ts` reads the batch HTTP status and
deliberately discards it (`const _statusCode = responseAny.status;` behind an
eslint-disable). A 401 body carries no `results`, so every mapping falls through to
`No result found for query <refId>` with `status_code: undefined`. A wrong
username/password is newly reachable here — such a row used to be gated out upstream for
having no `api_key` — and it is the single most likely misconfiguration of this feature.
Surfacing the status when it is 401/403 would make it self-diagnosing.

### The incremental collector reports success when every Grafana instance is unusable (P2)

Origin: /ship adversarial review of basic auth (v0.2.97.68).

`apps/worker/src/pipelines/helpers/incremental/grafana-collector.ts` builds its groups via
`groupPanelsByGrafanaInstance`, which drops a group whose client is null with a WARN and
`continue`. If every instance is unusable the group list is empty, the loop never runs,
and the tick returns `{ success: true, dataPoints: 0, errors: [] }` — which records the
range as collected (see Common Issues #25/#30: recovery then needs a force-refetch) and
can pin the run invalid at 0% coverage (#21). Pre-existing — the old `!instance.apiKey`
gate reached the same arm — but basic auth adds an operator action that lands here
(configure it, get the password wrong).

### `GrafanaInstance` still compiles without credentials, so the mapper is a convention (P3)

Origin: /ship adversarial review of basic auth (v0.2.97.68).

`toGrafanaInstance` exists because the credential fields are the easy ones to forget, and
forgetting them is not a 401 but a throw inside a caller's catch. But the interface it
returns declares `api_key: string` required and `username?`/`password?` optional, so a new
hand-built `{ ..., api_key: inst.apiKey || '' }` still type-checks. Making the credential
fields required-but-nullable, or branding the type so only the mapper can produce one,
turns the next occurrence into a tsc failure instead of a silent outage.

### A colon in a Grafana username silently truncates the password (P4)

Origin: /ship adversarial review of basic auth (v0.2.97.68).

RFC 7617 splits `base64(user:pass)` on the FIRST colon, so a username containing one
makes the server read a different password than the operator typed. Nothing validates it:
the DTO is `@IsString()` and the zod schema is `z.string().max(255).optional()`. Reject a
colon in `username` at the DTO, or document it. Unverified against Grafana's own split
behaviour.

### Warn when basic auth is selected over plain http (P2)

Origin: /ship security review of basic auth (v0.2.97.68).

`http://` is deliberately allowed for Grafana URLs (`validateGrafanaUrl` passes
`allowedSchemes: ['http:', 'https:']`, and `require_tld` is off for internal hostnames),
which is a real deployment shape. It was already true for the service-account token, but
basic auth changes the kind of credential on the wire: a reusable account password,
often the Grafana login, rather than a scoped revocable token. base64 is not encryption.

A hard scheme check would break existing http deploys, so emit a one-time WARN when
`grafanaAuthHeader` selects `Basic` for an `http://` origin. The header builder is pure
and sees no URL, so the warning belongs at the three call sites that hold both the URL
and a logger. Also worth pinning the protocol in the DTO description.

### A failed credential decryption is sent to Grafana as the password (P3)

Origin: /ship security review of basic auth (v0.2.97.68).

`encrypted-column.transformer.ts` returns the *ciphertext* when decryption fails, and
its `logWarnings` defaults to `NODE_ENV !== 'production'`, so in production it is silent.
On a rotated `ENCRYPTION_KEY`, or a SUT bundle imported into another environment (the
ciphertext travels verbatim in the bundle), `grafanaAuthHeader` now base64s
`admin:<AES-GCM ciphertext>` and posts it, where it lands in Grafana's auth logs. Not a
plaintext leak, and the same was already true of `Bearer <ciphertext>`; the symptom is an
opaque 401. Decide whether to fail loudly instead, and document it either way.

### No way to clear a Grafana credential from the UI (P3)

Origin: /ship security review of basic auth (v0.2.97.68).

A blank field means "keep the stored value" (`useGrafanaIntegration.ts` strips blank
`apiKey`/`password` before PATCH), so there is no UI path to retire a credential.
Combined with the new fallback, an operator who blanks the API key to retire a token
does not retire anything, and one who clears it through the API gets a silent downgrade
to a username/password they may believe is dead. Needs an explicit "clear" affordance,
and `update` should treat `null`/`''` as clear the way the Dynatrace `client_url`
convention already does (see "One unset representation" in CLAUDE.md).

### `grafana_instances` create/update disagree on what '' means (P3)

Origin: /ship api-contract review of basic auth (v0.2.97.68).

Create collapses blank to absent (`apiKey: createDto.apiKey || undefined`); update stores
`''` verbatim (`if (updateDto.username !== undefined) entity.username = updateDto.username`).
So the column has two "unset" representations, and the web edit dialog sends
`username: ''` on every update of an API-key-only instance, turning NULL into `''`.
Functionally benign today (`grafanaAuthHeader` trims, and the transformer round-trips
`''`), but it diverges from the documented convention. `username` also has no
`'[MASKED]'` guard, unlike the two secrets.

### "At least one credential" is enforced on test-connection but not on create (P3)

Origin: /ship api-contract review of basic auth (v0.2.97.68).

`POST /grafana-instances/test-connection` rejects a credential-less payload while
`POST /grafana-instances` accepts it and returns 201, and the DTO documents all three
fields as plain `@ApiPropertyOptional`. A CI/provisioning client reading Swagger will
create unusable instances and find out from a worker log. Enforce
"apiKey OR (username AND password)" on **create** only — the edit path must keep
accepting blanks, since blank means "keep the stored value" there — and say so in the
`@ApiPropertyOptional` descriptions.

### `grafana-client.test.ts` is 20 skipped tests against a class that no longer exists (P3)

Origin: /ship testing review of basic auth (v0.2.97.68).

`apps/worker/src/test/unit/lib/grafana-client.test.ts` is `describe.skip`'d in full and
imports `GrafanaAPIClient`, which `packages/shared` does not export and which no longer
exists anywhere (`grep -rn GrafanaAPIClient packages/shared/src` → 0 hits). It has been
skipped since the repo's first commit, so it has never run here. Either delete it, or
rewrite it against `GrafanaClient` (a subject rename, `baseURL`→`url`, and real
axios-instance mocks). Its auth assertions would add only Bearer coverage; the basic-auth
contract is now pinned one layer down in
`packages/shared/src/services/grafana/__tests__/client-auth.spec.ts`.

### Basic auth is unverified for a Viewer-role Grafana account (P3)

Origin: /ship live QA of basic auth (v0.2.97.68).

Verified live against Grafana 12.4: `GET /api/org`, `GET /api/search`,
`GET /api/dashboards/uid/:uid` and `POST /api/ds/query` all answer 200 for the exact
`Basic` header the code builds, and the real built `GrafanaClient` authenticates with
username/password, prefers an api key when both are set, and rejects a wrong password.
That probe account is an **Admin**, so the documented minimum (Viewer for collection,
Editor for the write features) is untested *for basic auth specifically*. Grafana applies
the same RBAC to a basic-auth session as to a token, so this is expected to hold — it has
simply not been demonstrated. Create a Viewer user on a dev Grafana and re-run the probe.

### Per-call-site Basic assertions cover 3 of the 10 Grafana call sites (P4)

Origin: /ship testing review of basic auth (v0.2.97.68).

`Basic` is asserted on apps/api's `grafanaCall`, grafana-sync's `get` and both shared
client sites. The other seven keep a Bearer-only assertion, so reverting one of them to a
hand-rolled `Bearer ${...}` stays green — the regression the feature's own module comment
warns about. Deliberately NOT fixed with seven near-duplicate header tests; the cheap
version is to table-drive the credential shape into the three existing api assertions that
already check `Authorization`.

### The two apps disagree on the variable-query time window (P2)

`getInfluxVariableValues` sends `from = now - 24h` (apps/api,
`grafana-client.service.ts`) while `getInfluxVariableValues` in grafana-sync
(`variable-detector.service.ts`) sends `now - 7d`. Each matches its own app's Prometheus
path, so each file is internally consistent and the pair is not. The window was inert
before v0.2.97.47 (the proxy route carried none and passed `$timeFilter` through
literally, which InfluxDB rejected); now that Grafana interpolates it, a `$timeFilter`
variable query resolves to a different value set depending on which service asked —
grafana-sync stores one set at auto-config time, the API's picker shows another.

Pick one number and share it from `@perfana/shared`, or state the divergence where
`CLAUDE.md` already states the column one. Raised independently by the performance,
api-contract, maintainability and testing reviewers on PR #706.

### apps/api does not resolve a templated datasource ref (P2)

grafana-sync routes a query variable's `datasource.uid` through
`resolveTemplatedDatasourceUid`, which resolves `${datasource}` against the dashboard's
datasource variables — that is issue #657. `GrafanaDashboardsService.getVariableValues`
has no equivalent and, since v0.2.97.47's embedded-type shortcut, POSTs the literal
`${datasource}` as the uid instead of 404ing on the datasource lookup.

Net observable result is unchanged (`[]` either way), which is why it is not in the fix
set, but the failure moved from a shape with a named helper, a CODING_RULES row and two
specs to a silent one with none. Either port the resolution (`templatingListFromGrafanaJson`
+ `datasourceVariableUid` read out of `grafana_json`), move the pair to
`packages/shared`, or at minimum warn-skip a `$`-prefixed uid so both services fail the
same recognisable way.

### Three structural collapses in the role-fix code (P3)

All behaviour-preserving, all deferred from PR #706 rather than refactoring code that had
just passed review:

- `resolveVariableDatasource`'s object arm and string-ref arm share an identical tail
  (~18 lines). A bare string can never carry an embedded type, so the embedded-type
  shortcut is a no-op on the string arm and the two collapse. The string arm also parses
  the ref twice (`parseTemplateVariableRef`, then `resolveTemplatedDatasourceUid` parses
  it again).
- `resolvePanelDatasource` states `if (panelDatasourceType) return { type: … }` three
  times. Handling the two template-ref arms first would state it once.
- The `embeddedType` closure has one call site and is the third hand-written copy of the
  same predicate (`store-dashboard.service.ts` has its own, `grafana-dashboards.service.ts`
  writes it inline). `apps/grafana-sync/src/modules/auto-config/datasource-variable.util.ts`
  already exists and both grafana-sync copies could come from it; apps/api cannot import
  across apps, so its inline copy stays.

### `parseVariableFrames` dedupes in O(n²) and recompiles its regex per value (P3)

`grafana-client.service.ts`: `variableValues.indexOf(pushValue)` inside the per-value loop,
and `applyVariableRegex` building a fresh `RegExp` for each value. Pre-existing — this is
the renamed `parseFluxVariableFrames`, not new code — and nothing bounds the value count,
since `maxDataPoints` is a time-series downsampling hint and does not cap a metadata
query's rows. A `Set` plus hoisting the compile out of the loop is the whole fix.

### Zabbix substitution: confirm against a live Zabbix (P1)

**What:** After v0.2.97.81 deploys, force-refetch a run of a Zabbix dashboard whose application-dashboard variables are set to All (the local dashboard this was found on) and confirm its panels store data. Check the worker's stored request bodies (`ds_panels.requests`) show `group.filter` `/^.*$/` and `host.filter` as the configured host, regex-escaped and wrapped in `/^…$/`.

**Why:** `substituteZabbixFilter` (`apps/worker/src/pipelines/panels/helpers.ts`) copies grafana-zabbix's `replaceTemplateVars` from the plugin source, but the tests mock Grafana, so no real Zabbix has answered one of these filters yet. Pick a dashboard whose `Disk` variable is `$__all` too, so the composite `$Disk: Disk read rate` case is exercised.

**Priority:** P1

### Zabbix substitution follow-ups from the v0.2.97.81 review (P3)

Deferred while shipping. Each was reviewed and judged not to affect a dashboard shape in use today:

- **"All" without a custom All value is `.*`, not the option list.** The plugin gets every option from Grafana and builds `/^(a|b|c)$/`. The worker does not know the options, so it sends `.*`, which can match items outside a variable narrowed by its own `regex` (for example a `Disk` variable with regex `/.*((sd|vd)[a-z])/`). Fix: build the escaped alternation from `templateVar.options` when the dashboard JSON carries them.
- **Substitution runs key by key.** An inserted value containing `$Other` is substituted again on a later key; the plugin does one pass. The generic path has the same shape. Fix: one regex over every key with a replacer.
- **A Grafana 8 datasource *name* is not recognised as Zabbix.** `isZabbixTarget` looks strings up in a uid-keyed map, which is empty on a Viewer token anyway. Resolving names needs the Admin-only datasource API, which Perfana deliberately avoids.
- **`isZabbixFilterKey` matches any key ending in `Filter`**, at any depth of a Zabbix target. The plugin lists its fields; an allow-list would survive a future plugin field.
- **A multi-select variable still sends only its first value**, now wrapped as `/^a$/`. The plugin sends `(a|b)`.
- **Auto-config's chained-variable discovery still maps `All` to `.*` and ignores `$__all`** (`apps/grafana-sync/src/modules/auto-config/variable-discovery.service.ts:280`), so discovery for a Zabbix query variable chained on an "All" parent returns nothing.

**Priority:** P3

## Test-run comments

Filed from the reviews of `docs/designs/test-run-comments.md`: threads (PR1, v0.2.97.87), graph
markers (PR2, v0.2.97.88), and channel notifications, the Comments report section and SUT export
(PR3, v0.2.97.89).

### Switch the perfana-demo `perfana-report` skill to the Adapt, tracing and Pyroscope anchors (P1)

**What:** In the perfana-demo repo, change `.claude/skills/perfana-report/references/comments-and-investigations.md` (source → anchor table, lines 81-83) so Adapt, tracing and Pyroscope comments use `{type:"adapt"}`, `{type:"tracing"}` and `{type:"pyroscope", view:"diff"}` instead of `{type:"card"}`.

**Why:** Until it does, an AI-drafted investigation built by that skill still opens those three cards with nothing focused, which is the problem v0.2.97.93 fixed on the API and MCP side.

**Context:** Deferred from plan: GitHub issue #768 ("Once this lands…"). The anchors take `applicationDashboardId`/`panelId`/`metricName` from `get_adapt_results`, a `serviceName` plus optional filters, and an `application`/`profiler` pair from `list_connected_sources`. A `diff` anchor needs a completed earlier run of the workload.

**Effort:** S
**Priority:** P1
**Depends on:** v0.2.97.93 deployed where the skill runs

### Comment notifications: rough edges the v0.2.97.89 review left in (P2)

Noted, not fixed, in the PR3 review (none loses a post outright or breaks a deploy that runs the
migration first). All in `apps/api/src/modules/notifications/comment-notification-scheduler.service.ts`
unless named:

- **A comment written during a retry wait goes out on its own.** `claim()` skips rows whose
  `notify_after` is in the future, so a new comment becomes due by itself and is posted alone; the
  waiting batch follows in a second post. Its give-up clock is also its own. Fix: once the finder has
  chosen a run, claim all of its unannounced rows.
- **Give-up is decided by the oldest comment of a batch, on the API clock.** A comment merged into an
  expiring batch gets one attempt, and `Date.now()` is compared with a Postgres `created_at` while
  the backoff uses `now()`. Fix: decide per comment, in SQL.
- **Starvation is bounded, not gone.** A released run returns after 5 minutes at the head of the
  `ORDER BY MIN(created_at)` queue, so roughly 500 runs failing at once still fill every 50-slot tick
  for up to the hour. Fix: order by when a run became eligible.
- **One hung webhook stalls the sweep.** `sendWebhook` in `notifications.service.ts` calls `fetch`
  with no `AbortSignal`, so Slack, Teams and proxied deliveries are bounded only by undici's ~300 s
  defaults, and the sweep posts serially. Pre-existing for finished-run messages. Fix:
  `signal: AbortSignal.timeout(DELIVERY_TIMEOUT_MS)`.
- **Untested: a backed-off batch is retried once its wait is over** (the state-matrix cell
  backoff-elapsed); an inverted `notify_after` predicate would stop every retry silently.
- **An editing user's comment can cause a second post.** `FOR UPDATE SKIP LOCKED` skips a row a
  concurrent PATCH holds; it is announced on the next tick.
- **A demo or staging stack that ran this branch's migration 1828 before `notify_after` was added
  lacks the column.** Add it by hand (`ALTER TABLE test_run_comments ADD COLUMN IF NOT EXISTS
  notify_after timestamptz`); production never ran the earlier 1828.

### Comments report section: smaller gaps from the v0.2.97.89 review (P3)

In `apps/api/src/modules/reports/`:

- **Two Comments sections in one report share SVG clip ids.** The chart index restarts per section,
  so the second section's marker charts clip to the first one's plot area when sizes differ. Fix: a
  per-document counter, or the comment id in the clip id. Two Custom Graphs sections with equal
  preset names have the same, older, problem.
- **The user's org filter still reads `test_runs.organization_id`** (`getTestRunComments` passes
  alias `tr` to `resolveOrgFilter`) while the row check now reads the system's organization; and a
  system moved to another organization keeps its comments under the old one, so they drop out of
  reports. Fix: filter on `sut`, and move comments with their system.
- **A deleted comment's text stays in reports generated before the delete**, including shared ones.
  Say so in the delete confirmation and `docs-user/docs/test-runs/comments.md`, or offer to unshare.

### Decide whether a deleted comment's text stays in the audit log (P2)

`TestRunComment.auditableFields` includes `body`, and `remove()` audits before it wipes or deletes
the row, so the full text of every deleted comment lands in `audit_logs.changes.before.body` for
`AUDIT_RETENTION_MONTHS` (default 24) and org admins can read it. An edit is audit-skipped, so
editing out a pasted secret removes it while deleting the comment keeps it. Decide which is wanted;
to drop it, remove `body` (and possibly `authorName`) from the list and regenerate the
auditable-fields snapshot. Also move `logDelete` after the transaction commits, so a failed delete
leaves no audit row.

### Graph markers: the parts of PR2 left out (P1)

Deferred from plan: docs/designs/test-run-comments.md. PR2 shipped placement, pins, Restore view, the
deep-link replay and Undo. Not done:

- **Focusable pins (DR12/DR13).** Pins as buttons with an aria-label ("Marker n, time, k replies"),
  Enter/Space to open the thread and a 44px target. Plotly annotations take no focus, so keyboard
  users reach markers through the drawer list and place them with its step buttons.
- **A marker colour token (D-T3).** Add it to `apps/web/lib/charts/tokens.ts` and its copy in
  `apps/api/src/modules/reports/renderers/chart-tokens.ts`; pins use the theme primary today.
- **The "Outside current view · Show" chip** in the drawer for a pin outside the plotted range; such a
  pin is simply not drawn.
- **R10 regression assertions** in `MetricSeriesCascade.preselect.test.tsx` and
  `metric-card-links.test.ts` that "Open in Graphs" still adds series while a marker replay replaces.

Smaller, from the same plan items: show "Placed on a different view" only when the current chart
differs (Restore view is always offered), and put the "N of M series have no data" note in the drawer
too (it is in the replay toast only). The pin box is 14px wide, so numbers from 100 up are clipped.

### The test-run list's comment badges do not update live (P3)

`comment:badge` is emitted to the organization and team rooms on every comment, but nothing in
`apps/web` listens, so list badges refresh only when the list loads. The event also reaches org
members a team-restricted system hides from (run uuid and card key, no text). Either have
`useTestRunsData` listen and refetch counts for the runs on the page (debounced) and send the badge
only to the team room when the system's team restricts, or drop the emit.

### A failing comment-count query still fails the whole test-run list (P3)

`findAllPaginated` probes for the table with `to_regclass`, which covers a deploy that runs before
migration 1827, but a timeout, lock wait or RLS error on the count query still answers 500 and,
under RLS, aborts the request transaction. Wrap it in a SAVEPOINT plus try/catch, log WARN and fall
back to zero counts.

### Small comment edges (P4)

- `itemCounts` counts a soft-deleted root as a thread; a root whose replies were all hard-deleted
  stays as an empty "deleted" thread forever. Count only roots with a live comment, or remove the
  orphaned tombstone when its last reply goes.
- `PUT /seen` stamps the server's `now()`, so a comment committed between the drawer's fetch and the
  mark reads as already seen. Pass the fetch time or the newest `createdAt` seen instead.
- A whitespace-only body passes `@Length(1, …)` and the CHECK; there is no rate limit on posting.
- The run-header jump button does not flash the card title after jumping (design DR8).
- Panel component tests do not cover focus return, the delete confirmation or the reconnecting
  strip; the decorator spec lacks the "existing fields unchanged" row and the delete spec a
  global-admin row.

## Elasticsearch integration

Spec: `docs/reference/Features/Elasticsearch Log Metrics (spec).md`. Smoke-tested against the perfana-demo stack (Grafana + Elasticsearch); no full test run has been collected end to end yet.

### Collect a real test run end to end (P1)

Run a load test on the demo stack with afterburner-be and afterburner-fe logging to Elasticsearch and check that the run card, the four starter panels, ADAPT and the report section all fill. Only the API, the query validator and the collector's unit paths have run so far.

### Query validator follow-ups from the v0.2.97.143 review (P3)

- A query that ends in a trailing backslash passes `validateEsQuery` and fails at runtime with a Lucene parse error. Refuse it in the validator.
- Mapping labels are not checked against the `ES_QUERY_HEAD` tag class (`[^\]\s"'\`{}$\\|]+`). A label with a space or bracket can be saved and then never matches a `$entities[tag]`. Add a DTO `@Matches` and the same rule in the web form.
- Inside a `/regex/` every backslash escape other than `\/` is refused, so `\.` has to be written `[.]`. Either document it in the user guide or allow the escapes Lucene's `RegExp` reads safely, with a test for each.
- The Elasticsearch config create/update DTOs do not type-check `datasource_uid` beyond being a string.
- A persistent partial failure in `elasticsearch-insights` keeps the last stored snapshot forever. It should age out or say it is stale.

### User-guide gaps for Elasticsearch (P3)

- No **What's new** entry for Elasticsearch log metrics in `docs-user/docs/whats-new.md`.
- `docs-user/docs/configuration/reporting-templates.md` has a Loki Logs section and no Elasticsearch Logs one.
- `docs-user/docs/troubleshooting.md` has no Elasticsearch entry under Integrations next to the Loki level-label entry.

### Loki parity gaps found while porting (P3)

- `loki-insights` skips a run whose Loki connection is missing without counting it as an error. Elasticsearch counts it. Make Loki do the same.
- The Loki validator parses the stream-selector head with three slightly different expressions. It is safe today, because the remainder must start with `|` or `!`, but should share one regex the way `ES_QUERY_HEAD` does.

## Loki integration

Spec: `docs/reference/Features/Loki Log Metrics (spec).md`. Built against mocked Grafana responses only.

### Verify against the client's Grafana Enterprise + Loki (P1)

Nothing here has met a real Grafana Loki datasource. Check, on the client's stack: `/api/frontend/settings`
lists the Loki datasource for the service account; `/api/ds/query` accepts `step: "<n>s"` with the
`sum by () (...)` / `<fn>_over_time(...) by ()` shapes `buildMetricExpr` emits; the frames are one per
series with labels on the value field; the `resources/patterns` call is proxied (Grafana 11+) and
returns `samples` as `[epochSeconds, count]`; log frames carry `labels` / `Time` / `Line`.

### Overlapping stream mappings double-count (P3)

LogQL cannot OR two selectors, so each mapping is queried separately and same-named series are summed
for count/bytes/sum. Two mappings selecting overlapping streams count those lines twice. The UI does
not warn. A merge of mappings that differ in one label into a single `=~` selector would cover the
common case.

### Error rate by service reads 0% when lines carry no level label (P2)

`lokiPanelPoints` counts a line as an error only when `isErrorLevel(labels[levelLabel])`, so on
JSON or logfmt logs with no level parser set (or a Loki without `detected_level`) every bucket emits 0%
and ADAPT and SLOs see a clean panel. The card already refuses that case (root CLAUDE.md #83). Emit no
point for a bucket in which none of an application's series carries the level label. Found in the
v0.2.97.124 ship review.

### Error rate by service averages bucket ratios unweighted (P2)

Each bucket stores `100 x errors / lines`, and the seeded compare config reads `mean`, so one error in a
quiet minute weighs as much as a busy minute at 0.1%: the same shape root CLAUDE.md #32 fixed for the
perf-test error-rate SLO. Store the bucket's line count alongside, or have readers pool
`SUM(errors) / SUM(lines)` over the window, or set a minimum line count before a bucket gets a rate.

### Per-application series multiply against maxSeries, and the cap re-ranks every tick (P2)

`maxSeries` (default 20) now counts application x split value. On a count/bytes panel whole
applications fold into OTHER (the level panel folds per level since v0.2.97.124); on avg/max/min and
percentile panels they are dropped. The ranking is per query window and live ticks overlap by
`LOKI_INGEST_LOOKBACK_MS`, so a series near the boundary can be written under its own name in one tick
and under OTHER in the next for the same buckets, which double-counts those lines in the card's totals.
Cap per application, or decide kept vs OTHER once per run.

### Loki series naming edge cases from per-application series (P3)

- A second mapping's avg/percentile series of the same application is tagged `api [<matchers>] / v`;
  the card's application tab matches only `api` and `api / ...`, so those rows are hidden there. The tag
  is also added only when the name was already taken in the same window, so it can differ between ticks.
  Put the tag after the value, and tag deterministically.
- Streams without the service label are named by their mapping's matchers in panels, but `(none)` on
  the card's application list.
- Label values containing ` / ` confuse `lokiSeriesBase` and the card's prefix match.
- The error_rate panel's Explore link shows the per-level line counts, not the stored percentage.
- The starter picks `MAX(panel_id) + 1`, so a new panel can reuse a deleted panel's id and inherit its
  `ds_compare_config` row (the seed is `ON CONFLICT DO NOTHING`) and its baseline series.

### The Loki host-equivalent SSRF caveat is the Grafana instance's (P3)

Loki calls go to the Grafana instance's `server_url`/`client_url`, with that instance's existing
validation. Nothing Loki-specific is added, so whatever applies to Grafana instances applies here.

## Splunk integration

Filed from the PR #742 review (v0.2.97.72). The review's real bugs were fixed on the branch; these
are the items it deferred.

### The Splunk host SSRF guard matches hostnames, not resolved addresses (P2)

`SplunkService.checkHost` uses `validateExternalUrl`, which blocks private IPs and `localhost` by
literal pattern only. A single-label compose hostname (`http://postgres:5432`), a public name that
resolves to a private address, and an IPv4-mapped IPv6 literal (`http://[::ffff:7f00:1]:8089`) all
pass, and `POST /splunk/configs/test-connection` returns the raw fetch or parse error, which makes
it a reachability oracle for anyone holding `integration:splunk:create`. The worker connects to the
stored host on every tick with no check, so DNS rebinding works too. Same gap as the Dynatrace and
Grafana clients. Fix: resolve all addresses and reject private/loopback/link-local/mapped ranges
(allowlist for operator-named internal hosts), pin the checked IP in the undici dispatcher, and
return a generic message from test-connection.

### `eval`/`where` allow functions that read outside the mapped sources (P3)

`ALLOWED_SPL_COMMANDS` includes `eval` and `where`. Recent Splunk versions add eval functions such
as `lookup()` that read lookup-table contents, so a member who can save a query could pull lookup
data the org's token can see into stored series names. Not verified against a live Splunk; the
token's Splunk role is the documented boundary. Fix: refuse a list of IO-capable eval functions
inside eval/where segments, or document that the role must not read lookups.

### A connection whose only queries use an unmatched `$entities[label]` stays registered (P3)

`COLLECTABLE_SPLUNK_CONFIGS_SQL` registers a connection with an enabled query and ANY mapping in
scope; it ignores labels. A panel whose `$entities[label]` matches no mapping is skipped with 0
points, the tick records a zero-width range, and the source sits in coverage at 0% (root CLAUDE.md
#21 shape). Fix: give the predicate the label filter, or have the collector report "not applicable".

### Confirm the starter panels' split field on a real Splunk (P1)

v0.2.97.80 moved the run window into the export endpoint's `earliest_time`/`latest_time`
parameters. A live re-evaluate on 2026-11-19 confirmed that part: the "Log events by level" search
now returns one row per bucket (485 rows over 4 hours) where the inline form returned none. Those
rows still produced no points, and `log_level=ERROR` matched nothing, which fits a `log_level`
field that Splunk does not extract for that sourcetype. v0.2.97.82 logs the returned columns and
warns, naming the field, when rows carry no value column. On the next run, read that warning: if
it names `log_level`, find the field the events actually carry (the Splunk tab preview lists
them, or the connection's App holds the extraction) and re-create the starter panels with it;
then force-refetch the runs collected empty. Source discovery still bounds its `tstats` inline
(`earliest=-Nh` in the tstats `where`), which the same Splunk answered.

### A timechart export can run unbounded if a caller drops the range (P3)

`splunkExport` sets `earliest_time`/`latest_time` only when given. `splunkTimechart` always passes
them (spread last), but a future caller of `splunkExport` with a timechart search and no range would
silently search the role's default window, often all time. An Invalid Date also reaches Splunk as
`earliest_time=NaN` (a 400). Fix: have `timechartTimeRange` throw a `SplunkError` on a non-finite
bound, and refuse a `| timechart` search in `splunkExport` without `earliestTime`. From the
v0.2.97.80 adversarial review (findings 4 and 5).

### Splunk counts are per bucket, not per second (P3)

`splunkBucketSeconds` is now the perf-test tick size from `planned_duration` (stable within a run),
but a `count`/`dc`/`sum` is stored per bucket. Runs of one workload with different planned
durations compare counts over different spans in ADAPT. Fix: divide by the bucket for those
aggregations (and adjust the run summary's totals), or pin the span per workload.

### Splunk review polish (P4)

- `verifyTls` is stored and returned but never read by the client or the worker; wire it into the
  undici dispatcher or drop it from the DTO and UI type.
- `GET /splunk/entities/filter` (`entitiesFilter`) and `POST /splunk/entities/mappings/copy`
  (`copyMappings`) have no caller in web, MCP or the worker.
- `SplunkCard` hides itself on every fetch error, not only on 404/403.
- Deleting a source mapping or a panel in the Splunk tab has no confirmation.
- Splunk dashboards are classified by the `splunk-` uid prefix in the web pickers; return
  `source_type` from `GET /grafana/application-dashboards` and retire the prefix checks.
- The export stream is read whole with `res.text()`; parse line by line from the body.
- `getCollectableSplunkConfigIds` probes `to_regclass` on every scheduler tick per active run;
  cache a positive probe per process.
- Untested: the force-refetch Splunk path (discovery, the no-certify-on-errors throw,
  no-status-row guard), `collectSplunkForWholeRun`, updateQuery's SPL validation, and the
  `mappingsInScope` predicate (mocked away in the service spec).

## Test suite

### Diff-tab comment context follow-ups (from the v0.2.97.100 /ship review)

Deferred at the review cap; none blocks.
- **`baselineTestRunId` is not jsonb-cleaned.** `validateChartContext` runs `jsonbSafeText` on
  `resultSummary` only; an API or MCP caller sending a NUL or lone surrogate in `baselineTestRunId`
  gets a 22P05 500 naming no field. Clean every string field of the stored view, or give the field a
  test-run-id `@Matches`.
- **A zero-width range drops the recorded view silently.** `WithinRunWindowsPicker` lets the thumbs
  meet and `defaultRunWindows` gives `[0,0]`/`[d,d]` on a run under 3 s; the server refuses it and
  the drawer re-posts without the view. Enforce a one-step minimum width, re-default when a live run
  grows and the user has not moved the sliders.
- **A stale pre-deploy web bundle throws on a diff-view comment** (`describeView` reads
  `view.series.length` for any non-config view). Make the fallthrough return `''` for an unknown kind.
- **Trace text reaches agents.** `resultSummary` carries SUT-controlled span and error strings into
  `chartContext` for MCP readers; decide whether to label it as untrusted.

## Confluence integration

Filed from the /ship review of Confluence publishing (v0.2.97.95). Three review findings were fixed on
the branch; the review loop was at its cap for the rest, so these are what it deferred.

### One connection-test SSRF guard for every integration (P1)

`ConfluenceService.checkBaseUrl` uses `validateExternalUrl`, the same literal-pattern check as Splunk
(see "The Splunk host SSRF guard matches hostnames, not resolved addresses" above). A name that
resolves to an internal address passes, and `POST /confluence/configs/test-connection` reflects the
response's message to anyone holding `integration:confluence:create`. Conversely a Data Center
instance at a literal private IP is refused outright while the same host under a DNS name is
accepted, which is common on-prem. Deliberately not fixed for Confluence alone: the fix is one
connect-time guard (`webhook-target-guard.ts`'s lookup hook) with a deployment allowlist in the
mould of `NOTIFICATION_WEBHOOK_ALLOWED_HOSTS`, applied to Confluence, Splunk, Grafana and Dynatrace
together, so internal installs get one setting rather than four.

### A same-title page is a permanent 400 until the user retitles (P2)

The client creates a page whenever the report has no usable `confluence_page_id`, and Confluence
refuses a duplicate title in a space. Ordinary paths reach it: a regenerated report with the same
name on the same run (the default title is `name (testRunId)`), publishing with connection A, then B,
then A again (`confluence_config_id` was overwritten by B), and two concurrent publishes. Fix: on a
create, look the title up in the space (`GET /api/v2/pages?space-id=&title=` /
`/rest/api/content?spaceKey=&title=`) and update that page.

### A republish after a connection moved hosts can still reach an unrelated page (P2)

v0.2.97.95 made `currentVersion` (`confluence.client.ts`) reuse a report's stored page only when the
page is in the configured space. That catches a space-key change and most host moves, but not a
move between two Confluence instances that both have a space with the configured key: the stored
numeric page id is looked up on the new host, its space key matches, and the page is updated. Its
comment overstates the guard. Fix: bind the stored page to the host it was created on (store the
host beside `confluence_page_id` and pass `existingPageId` only when it matches `config.baseUrl`),
or clear the reports' page id when `updateConfig` changes `baseUrl`.

### The early page bookkeeping is rolled back when RLS mode is on (P2)

`publishReport` records the page right after creating it so a failed chart upload can be retried in
place. With `DB_ENABLE_RLS_ROLE=true`, `withRequestEm` is the interceptor's request transaction, the
upload failure throws, and the rollback loses that record, so the retry hits the same-title 400
above. Default deploys (RLS off) are unaffected. Fix: write that bookkeeping outside the request
transaction, or return the partial result instead of throwing. Until then the user guide's
promise in `docs-user/docs/integrations/connect-confluence.md` (a retry after a failed upload updates
the same page) holds only with RLS off; qualify it or add a troubleshooting entry. Related: a republish via another
connection whose upload fails leaves the new page id beside the old connection's
`confluence_published_at` (nothing reads it yet; clear it in the first update).

### Confluence review polish (P3)

- `escapeText` / `escapeAttr` in `storage-format.ts` do not strip XML-illegal control characters
  (U+0000-U+0008, U+000B, U+000C, U+000E-U+001F); one in a JMeter error message or response code
  makes Confluence reject the whole page with "error parsing xhtml".
- `PublishToConfluenceDialog` lists every organization's connections and preselects the first; pass
  the run's organization to `fetchConfluenceConfigs` so the default is never a cross-org 400.
- `ConfluenceRenderClient` calls `waitUntilFinished` before `QueueEvents` is ready, so a very fast
  first render after boot can lose its completion event and time out after 180 s; its events Redis
  connection is never disconnected on shutdown.
- `ConfluenceIntegration` tests the saved connection when the token is masked and the URL unchanged,
  even when the deployment, username or space key was edited, so a green test can precede a failing
  publish.
- `isBlockish` in `storage-format.ts` looks at direct children only, so an inline container whose
  block content arrives through a span is wrapped in `<p>` around a table or macro. Check whether any
  renderer emits that shape.
- The end-to-end flow (connection, generate, publish, open the page with charts) has not been run
  against a real Confluence or the containers; it shipped on unit tests and review only.

## Series grouping

Design and plan: `docs/design/2026-11-01-series-grouping-design.md` and `-plan.md`. v0.2.97.43
shipped all three stages in one release: PR A (the engine), PR B (the rules API) and PR C (the
web), which were developed as separate versions on one branch and squash-merged together.

### SLOs on grouped panels: follow-ups from the v0.2.97.78 review

**Priority:** P2 (item 1), P3 (the rest)

v0.2.97.78 made `DataAggregator` judge a grouped panel's raw series, computed from `ds_metrics`
in one read per checks run (`buildMemberStatisticsSelectSQL`). Left open:

1. **Persist the member statistics instead of recomputing them.** `StatisticsPipeline` already
   reads the whole run; writing per-member rows there (a side table, or marked rows) would make
   the SLO read the cheap index read it is on an ungrouped panel. Today's read runs under the
   aggregation budget but outside `HeavyStageMutex`, inside the checks transaction, so on a very
   large run it overlaps the other heavy stages and holds the run's chunk locks until the checks
   commit. Measured 63 ms on the emc k6 run (all grouped panels); unmeasured at 20 M rows.
2. **No live-schema equality check between the two reads.** Unit tests assert the SQL's shape and
   `check:grouped-sql` resolves its names; nothing compares its numbers with what
   `StatisticsPipeline` stores for an ungrouped panel. Equal by construction today (same CTE
   chain), but a spec seeding `ds_metrics` and comparing both would catch a divergence.
3. **The read window and the statistics window differ.** The SLO read is bounded by the run
   window padded a day; `StatisticsPipeline` has no time bound. Points more than a day outside
   the run with `ramp_up = false` would count for ADAPT and not for the SLO.
4. **A metric-filtered re-evaluate naming a group series is path-dependent.** It re-judges that
   benchmark on the group row, and the next full re-evaluate judges the pods again. The choice is
   not stored on the benchmark.

### Profile series grouping rules: follow-ups from the v0.2.97.77 review

**Priority:** P2 (items 1-3), P3 (the rest)

v0.2.97.77 added rules on profile dashboards, provisioned by grafana-sync (`grouping-rule-processor.service.ts`)
and followed by their unedited copies (`apps/api/src/modules/profiles/provisioned-grouping-rules.ts`). Three
review/fix cycles closed the races that could leave orphan copies; these were deferred:

1. **Provisioning recalculates nothing.** The first grouped runs of a newly provisioned workload have no group
   baseline and read as incomparable until baseline runs are recalculated. Consider enqueueing the same
   recalculation the system page's "Save and recalculate" runs (scope `recent`), once per newly provisioned
   workload; it needs grafana-sync to reach the worker queue.
2. **The template lookup ignores the Grafana instance** (`findApplicationDashboardsByTemplateDashboardUid`
   matches on uid only; profile SLOs share it). A uid is unique only per instance (root CLAUDE.md #43), so a
   rule can reach dashboards built from another instance's same-uid template. Select `d.grafana_label`, resolve
   it inside the run's organization (labels are not unique across organizations, #60) and filter on
   `grafana_instance_id`. The web panel picker has the same shape: `DashboardFormDialog` matches
   `availableInstances` on label alone; filter by the profile's organization first.
3. **`deleteDashboard` reads the rule ids one statement before the cascade.** A rule created in that
   millisecond gap, and copied by a pass in the same gap, would be orphaned. Use
   `DELETE FROM profile_series_grouping_rules WHERE profile_dashboard_id = $1 RETURNING id` before removing
   the dashboard, as `deleteProfile` already does.
4. **No DB-backed test of the provisioning SQL.** The upsert (`FOR SHARE`, `ON CONFLICT ... WHERE`,
   `RETURNING (xmax = 0)`), the propagate and the delete were verified by hand against Postgres, including a
   two-session race; every spec mocks `query()`. Add them to a PREPARE check like `check:grouped-sql`, or a
   spec against a migrated database that seeds a slot four ways.
5. **A label-only change counts as a re-point.** Correcting a profile dashboard's Grafana label after an
   instance rename deletes its copies and disables its panel rules, though the template is the same. Compare
   the resolved `grafana_dashboards` row before and after instead, and confirm in the dialog how many panel
   rules will be disabled.
6. **No audit rows for the bulk side effects**: the panel rules a re-point disables and the provisioned copies
   the delete paths remove. `ProfileSeriesGroupingService` also logs its audit row before the write.
7. **Under `DB_ENABLE_RLS_ROLE=true`, `can_modify_resource` may skip team-scoped copies** in the provisioned
   delete, leaving them orphaned. Check it for org-admins and global admins, or compare the delete count with
   a pre-count.
8. **SUT transfer**: a bundle carrying `origin='profile'` rows fails `ck_series_grouping_rules_origin` (23514)
   importing into an environment that has not run 1826; into one that has, the copies keep a
   `profile_rule_id` that names nothing there, so the "comes back on the next run" advice is wrong for them.
   Map them to `copy` with a NULL `profile_rule_id` on import.
9. **Profiles key their dashboards on the profile name** with no FK: a rename leaves dashboards and their rules
   under the old name (pre-existing), and a rule's `teamId` comes from the dashboard row while its
   organization comes from the profile, which can disagree on an adopted dashboard.
10. **Lock overhead**: the upsert takes a share lock on the rule and profile dashboard, and `ON CONFLICT`
    locks the existing copy, on every 2-minute pass per run, rule and dashboard. Skip the INSERT when the slot
    is already owned and identical if pass volume grows.
11. **Shared helpers** (advisory): the unique-violation check, the rule table cells and the partial-update
    merge are duplicated between profile and workload rules.

### The grouped statement sorts on a rows=1 estimate and spills

**Priority:** P0
**Origin:** the v0.2.97.45 performance review, measured with `EXPLAIN` on the dev database.
**Why:** `grouped_points` is planned at `rows=1` no matter how large the membership is, so every
node above it is planned against one row. Measured: at 28 bound members and at 2000 bound members
the plan is byte-for-byte identical — `GroupAggregate (rows=1 width=351)` over `Sort (rows=1
width=621)` over `Nested Loop (rows=1)` — and only the `members` Function Scan count moves. The
cause is that `members` is a MATERIALIZED `unnest` CTE, so `s.test_run_id = m.test_run_id` on a
function-scan column takes the default 0.005 selectivity.

The plan that estimate buys is a `Sort` over every raw `ds_metrics` row the grouped panels
matched. At `AGGREGATION_WORK_MEM=128MB` it goes external past roughly 215k matched rows
(128MB / ~621B). **The existing comment at `StatisticsPipeline.ts:446` already records a 272MB
external-merge spill at 432k matched rows and blames the merge join — but 432k x 621B is exactly
272MB, and the `Sort` is still in the plan with `enable_mergejoin=off`.** So that spill was this
node all along. A production Kubernetes-pod dashboard (50 pods x 20 panels x a 3-hour run at 10s
≈ 1M matched rows) projects to ~600MB of temp files for one node, inside the transaction whose
540s `AGGREGATION_STATEMENT_TIMEOUT_MS` it shares with the main aggregation. This is issue #13's
`Sort Method: external merge Disk:` shape.

**Never observed before v0.2.97.45 because the statement never once executed** — it was rejected
outright on a dead column reference every time (that is what v0.2.97.45 fixed).

**Shape:** the output group count (panels x groups x timestamps) is ~1/30 of the input, so a
HashAggregate is the right plan and would not spill. Make the estimate honest — write the
membership to a TEMP table and `ANALYZE` it inside the transaction, which IS visible to the
planner (the `unnest` arrays were chosen to avoid exactly that visibility) — or, as a stopgap,
scope a larger `work_mem` to this one statement the way `enable_mergejoin` is already scoped at
`StatisticsPipeline.ts:459`. **Before enabling a dashboard-wide rule on a large SUT, run
`EXPLAIN (ANALYZE, BUFFERS)` on a real grouped run and read `Sort Method:`.**

### `grouped_points` carries ~226 bytes of per-panel constants through a tuplestore and a 4x fan-out

**Priority:** P0
**Origin:** same review.
**Why:** `grouped_points` is referenced three times — `points`' not-renamed arm, `points`' renamed
arm, and `alignment` — so Postgres will not inline it and materialises it into a tuplestore bound
by the SAME 128MB `work_mem` the `Sort` beneath it wants. Confirmed in the plan: one `CTE
grouped_points` and three `CTE Scan` nodes. Output width is 351 bytes, so ~380k rows before the
tuplestore spills, and a spilled tuplestore is re-read from that file by each of the three read
pointers. One statement can therefore want 2x `work_mem` at the same instant, which
`AGGREGATION_WORK_MEM`'s documented deploy-wide peak arithmetic does not account for.

About 226 of those 351 bytes are text carriers that are constant per (dashboard, panel) or per
group — `MIN(m.dashboard_uid)`, `MIN(m.panel_title)`, `MIN(m.dashboard_label)`, `MIN(m.unit)`,
plus `test_run_id`, `group_name` and `aggregations` — yet they ride every per-timestamp row
through the tuplestore AND through the 4x LATERAL fan-out above it.

**Shape:** narrow `grouped_points` to the keys plus the four aggregate states and the member
count, then re-attach the per-panel constants in a small join keyed on `(test_run_id,
application_dashboard_id, panel_id)` after the per-timestamp aggregation. Roughly a two-thirds cut
to both the tuplestore and the fan-out input, for no behaviour change. Also worth asking whether
`alignment` can be derived without the third reference.

### Lower-priority findings from the same review

**Priority:** P2
1. **The grouped statement is a SECOND full pass over the run's `ds_metrics` in the same budgeted
   transaction, and its good plan only exists on UNCOMPRESSED chunks.** Locally the planner picks
   `Nested Loop` + `Index Scan using uniq_ds_metrics_upsert` — one probe per member series, and it
   holds at 2000 members. But only `test_run_id` is `compress_segmentby`; the other three join
   keys sit inside the compressed payload, so past the 2-day compression policy — every
   re-evaluate, and every `force`/`missing-data` path — it degrades to a decompressing scan of the
   run's whole segment, a second time after the main statement already did one. Each statement
   gets the full 540s, so a grouped run's transaction can roughly double in wall time against the
   stage's 30-min `JOB_WAIT_TIMEOUT_MS` while holding the `sut:env:workload` scope lock. Not
   verifiable locally (the dev database has 1 chunk, 0 compressed): **measure on a re-evaluate of
   a >2-day-old run before trusting local timings, and re-check whether `REEVALUATE_CHUNK_SIZE=5`
   still fits once one grouped panel adds a second pass per chunk.**
2. **The `aligned` UPDATE plans as a Seq Scan per alignment row** — `idx_ds_metric_series_groups_group`
   is exactly the four key columns, but the membership rows were INSERTed earlier in the same
   transaction so the table reads as empty, and on a deploy that first turns grouping on it has
   never been ANALYZEd. Self-corrects as `relpages` grows, so it is a cold-start shape, not a
   standing cliff. If a large deployment shows it, `ANALYZE ds_metric_series_groups` after
   `INSERT_MEMBERSHIP_SQL`. Note the join key omits `metric_name`, so the UPDATE rewrites every
   member row of every group on every analysis.
3. **A dashboard-wide rule sends EVERY panel down the grouped path**, including panels whose every
   series is a group of one. `buildGroupedExclusion` stops the work being duplicated, but the
   grouped path costs strictly more per point than `metrics_filtered` (an extra per-timestamp
   GROUP BY, a materialised tuplestore, a 3x rescan) for panels that gain nothing. A rule could
   skip panels on which `applySeriesGrouping` renamed nothing.
4. **`ds_metrics` remains an unbounded raw-hypertable read** (`test_run_id` with no `time`
   predicate) and is outside the 41+12-site conversion that bounded `requests_raw`,
   `transactions`, `requests_error` and `virtual_users` — root issue #56. Measured as NOT amplified
   by the grouped statement: 38 relation locks after planning the main statement, 44 after planning
   both, and the 6 additions are `ds_metric_series_groups` and its indexes, with zero additional
   `ds_metrics` chunk locks (the main statement already holds them). If `ds_metrics` is ever
   converted, `metrics_filtered` and the grouped CTE must take the window as bind parameters
   together — never via a subquery on `test_runs` in the same statement, which measured worse than
   no predicate at all.

**Verified on 2026-11-01** against `timescaledb-ha:pg15` with every migration through 1819 applied
(see the v0.2.97.43 CHANGELOG entry for numbers): the full preflight including the RLS suite (the
hand-edited coverage snapshot matches); the RLS policy matrix for `series_grouping_rules`; the
Postgres-backed SUT export/import round trip; the grouped statistics on 1.87 M compressed rows
with real Toolkit functions (which found the merge-join plan, fixed in v0.2.97.43); `lttb()` over
a grouped series; and every rules route through a running API. What is still owed:

### Measure the grouped statistics with several aggregations (P2)

**Origin:** v0.2.97.44 (`series_grouping_rules.aggregations`). Spec:
`docs/design/2026-11-02-series-grouping-multi-aggregation.md`.

A renamed group emits one series per ticked aggregation, so a rule with all four puts **4x** the
rows into `buildStatisticsCtes`, each carrying a `percentile_agg` sketch — which is what
`AGGREGATION_WORK_MEM` (128MB) is sized for. Measured on the dev database the multiplier matches
the group count exactly (8 groups -> 24 rows at three aggregations); what is unmeasured is the
spill behaviour at production scale. The case to measure is a dashboard-wide rule with all four
aggregations on a 20 M-row run — fold it into "Re-measure the grouped statistics at production
scale" below. What IS proven: the statement `PREPARE`s against the real schema, its placeholder
count matches its bind list at every batch size, and the arm computes a hand-checked
avg/sum/max/count from one `GROUP BY` pass.

**The quality tail, filed by decision.** Each is real but reads better as its own change:

- **The aggregation parse runs once per `grouped_points` row.** `CROSS JOIN LATERAL
  unnest(string_to_array(...))` re-parses an identical string for every point of a group — the plan
  shows one `Function Scan` loop per row — and `MAX(s.aggregations)` rides the per-member Sort for
  every grouped panel. Hoisting both into a `group_aggregations` CTE keyed on the group (rows =
  groups, i.e. tens) fixes them together.
- **The series name is composed twice, in JS and in SQL, and nothing couples the copies.**
  `groupSeriesName` and `group_name || ' (' || x.agg || ')'`; the two guards are independent
  assertions against the same literal in different packages, so changing the JS suffix and its own
  spec leaves the worker suite green and the series silently absent. A cross-package test that
  builds the expected SQL fragment from the helper would close it.
- **The table-presence probe is implemented twice** (`SeriesGroupResolver.ensureTables` and
  `SeriesGroupingInsightsService.groupingTablesPresent`), each with its own latch and a similar
  comment. One shared probe would do.
- **No `N pods` badge on a derived series.** `SeriesGroupSummary` now carries `aggregations`, so
  the client has what it needs to badge `api (sum)`; the picker does not use it yet. The Swagger
  description for `/ds-metrics/distinct-series` should name the derived series at the same time.
- **`compileSeriesGroupingRule` does not validate `aggregations`** although it is the worker's
  documented guard for a rule row the API did not write. The loader checks the list separately and
  skips an empty one with a warning, so the behaviour is right; the stated invariant lives in two
  places.
- **SUT import maps only 23505.** A hand-crafted bundle whose rule carries an unknown aggregation,
  or an empty list, raises 23514 and surfaces as an unexplained whole-bundle failure.
  `ds_metric_series_groups` has no CHECK of its own, though the resolver prefers it.
- **`SeriesGroupingRulesSection.tsx` has no spec file at all.**

Residues from the same version:

- **A stale derived comparison setting can outlive the series it describes, and shadow a real one
  of the same name.** `derivedSeriesConfigRows` writes a metric-level `ds_compare_config` row per
  derived name with `ON CONFLICT DO NOTHING`, and nothing deletes it when an extra is unticked, a
  rule is edited or a rule is deleted — so the row accumulates one per (edit x group x extra) and
  survives the feature being switched off. Inert in itself (a setting for a series that does not
  exist matches nothing, and the anomaly UI joins configs to results). The reachable failure needs
  a later name collision: if a **real** series named `api (sum)` appears on that panel in a later
  run, `applySeriesGrouping`'s `taken` guard drops the derived one but the stored metric-level row
  remains, and metric beats panel in config resolution — so that real series is permanently
  unclassified and ADAPT can never flag it. Same class as the `All aggregated` collisions in root
  `CLAUDE.md` #20, and narrower: it needs the real series to appear *after* the derived one.
  Recovery is to delete the row. The fix is an orphan sweep keyed on the membership table, in the
  `deleteOrphanedResults` mould — the `source` marker the golden-path fix added is what would make
  it safe, since a user's own edit rewrites `source` and would be preserved.
- **The derived row shadows the panel's whole `thresholds` object, not just its classification.**
  Config resolution picks a whole object rather than merging keys, which is why the row has to be
  metric-level — but `DERIVED_SERIES_CONFIG_DATA` therefore also replaces the panel's `aggregation`,
  `percentageThreshold`, `iqrThreshold` and `defaultValueIfControlGroupMissing` with the shared
  defaults — **and `minSampleCount`, which it does not even set**, so a panel-level
  `thresholds.minSampleCount` is discarded for every derived series and the floor falls back to
  `ADAPT_MIN_SAMPLE_COUNT`. (Not reachable today: the panels that set it to 1 are the perf-test
  scenario panels, and `seriesGroupingRulesSql` excludes those dashboards outright.)
  So on a panel configured for `median` at 50%, `api (sum)` is judged on `mean` at 15%.
  It cannot change a verdict (`higherIsBetter: null` keeps every derived series out of
  `regression_count`), but `thresholds.aggregation` decides which statistic is *displayed* as the
  compared value, so the derived row can show a different number from its siblings with nothing
  saying why. Fixing it means reading the resolved panel config at write time and copying it, which
  then goes stale if the panel's config changes later — hence not done in v0.2.97.44.
  Until v0.2.97.122 ADAPT never saw these rows when the group name contained a colon (`pod: api`):
  `CompareConfigCache` truncated metric names at `:`, so those series fell back to the panel's
  whole config instead. From that version the shadowing above applies to them as well.
- **The next migration needing a bounded lock wait should copy 1819's block, not 1813's.** It
  captures `current_setting('lock_timeout')` on entry and restores *that* on both exit paths.
  `'0'` is wrong (it means unlimited, so it strips a deployment's configured value from the rest
  of the batch) and so is `DEFAULT` (the conf value, which clobbers a `SET LOCAL` an earlier
  migration set for itself).
- **No nudge pairing `sum` with the pod count.** The v1 design recommends the pairing in prose and
  nothing enforces it; decided against auto-ticking in v0.2.97.44 (a checkbox that moves by
  itself). The default of average + pod count makes the common case right without one.

### Walk the series grouping UI end to end in a browser (P2)

**Origin:** v0.2.97.43, plan Task 12 for PR C. The web surfaces are covered by component tests and
the new `/ds-metrics/distinct-series` route was exercised against a running API, but nobody has
clicked through the real stack: analyse three runs with renamed pods (a Grafana Kubernetes dashboard
with a `{{pod}}` legend, or seeded `ds_metrics`) → the anomaly card shows the suggestion → **Group
series…** shows 0 % → 100 % → **Save and recalculate** → after the re-evaluate ADAPT compares the
groups and the per-pod rows are gone → Compare shows baseline values → the Graphs picker badges the
group and **show pods** works → a preset holding the group name draws after reload → a report
section from it renders → SUT export/import keeps the rule → SUT delete removes both tables' rows →
a copy to another workload reports its `origin` and skip reasons. Paste what you saw into the PR.
Since v0.2.97.104 the Graphs picker lists pods and groups together with no **show pods** switch
(Compare and Trends keep it); check that a pod added in Graphs draws its own line.

### Graphs: what the raw-series read left open (P3)

**Origin:** v0.2.97.104 review. `useGraphsData.fetchPanelSeries` re-reads a panel with
`members=true` for any series missing from its grouped answer, so a pod draws.

- **Preset load is unbatched.** `useGraphsPresets.loadPreset` calls `fetchSeriesData` once per
  series in a bare `Promise.all`, and each pod there is now two full-panel reads. Route it through
  `fetchSeriesBatch` (one or two reads per panel), as add, zoom and `loadView` already are.
- **A failed raw read is silent.** When the grouped read succeeds and the `members=true` read
  gives up, the pods get `[]` beside drawn groups, with only a `console.warn`: it reads as "no data
  in this window". Tell "failed" from "empty" in `fetchPanelRows` and surface it.
- **The raw read also fires for an empty series on any panel** while others on it have data (the
  client cannot tell a grouped panel here). Carry a pod marker on `SeriesConfig` if the cost shows.
- **A pod on a many-pod panel is coarser than its group.** The raw read spreads the 4000-point
  LTTB budget over every pod, the grouped read over a few groups.
- **A group the rule does not rename** (same name as one pod) is listed once, as the pod, but the
  chart's grouped read answers with the group's values for that name.

### Re-measure the grouped statistics at production scale (P2)

**Origin:** v0.2.97.43, plan Task 12. Measured at 1.87 M rows, not at the ~20 M of a large
production run: main INSERT 5.8 s with no rule, 5.4 s + 3.0 s (grouped statement, merge joins off)
with a dashboard-wide rule over 23 % of the rows, series read 85 ms. Repeat on a production-sized
run before rules are used widely: `EXPLAIN (ANALYZE, BUFFERS)` the grouped statement and confirm a
Hash Join to the member arrays, no `external merge`, and that its time stays well under
`AGGREGATION_STATEMENT_TIMEOUT_MS`. The grouped statement reads the run's whole segment (it filters
on `test_run_id` only, by design — see the worker CLAUDE.md section), so it scales with the run, not
with the grouped panels.

### The worker integration suite cannot run against a migrated database (P3)

**Origin:** v0.2.97.43. `apps/worker/src/test/integration/*.integration.test.ts` create their own
simplified tables with `CREATE TABLE IF NOT EXISTS` and never run migrations, so against a migrated
database the statements are no-ops and the fixtures no longer match the real schema; CI never runs
the suite (`pr-quality-gate.yml` runs `test:coverage` only). The series-grouping path was verified
instead by replaying the pipeline's own helpers against a migrated database. Give the suite its own
empty database (or migrations) and add the grouping case the plan's Task 3 step 6 describes.

### A fresh install cannot migrate in one batch: 1799 fails after 1791's COMMIT (P1)

**Origin:** found 2026-11-01 while building the series-grouping verification database; pre-existing.
Both runners (`packages/shared/ormconfig.js` and `Dockerfile.migrations`) use TypeORM's default
`transaction: 'all'`, so 1791's bare `COMMIT` ends the batch transaction and
`1799000000000-WidenCaggRefreshWindows.ts`'s `SAVEPOINT` then fails with `SAVEPOINT can only be
used in transaction blocks`. Existing deploys never saw it because 1791 and 1799 shipped in
different batches. `npx typeorm migration:run -d ormconfig.js -t each` completes cleanly. Make
both runners agree on `'each'` (or make 1799 savepoint only inside a transaction), and correct the
comments in 1799 and in "The consolidated schema's policy loops…" below that assume `'each'`.

### The resolver logs ERROR once per call when its lookup fails persistently (P2)

**Priority:** P2
**Origin:** v0.2.97.76 adversarial review. `SeriesGroupResolver.guarded` now logs a failed lookup at
ERROR with the panel reference, but with no latch: `groupsForPanel` runs per chart read and
`loadRun` per picker open, so a persistent failure (schema drift, a revoked grant) writes one ERROR
line per chart, ~20 per dashboard page view. Latch the first ERROR per distinct message per process
(like `tablesPresent`), log later ones at debug.

### A non-uuid `applicationDashboardId` reaches the resolver's SQL as a 22P02 (P3)

**Priority:** P3
**Origin:** v0.2.97.76 adversarial review. `metrics.controller.ts` takes `applicationDashboardId` as a
plain string (no `ParseUUIDPipe`) on the routes around lines 105, 161 and 249. A non-uuid reaches
`g.application_dashboard_id = $2` and Postgres raises `invalid input syntax for type uuid`. Since
v0.2.97.76 that degrades cleanly (SAVEPOINT) but still logs at ERROR, and any signed-in caller can
repeat it. Not verified whether an earlier statement on those routes rejects it first. Validate the
id at the controller, or treat a non-uuid as "no panel address" in `panelPredicates`.

### The resolver's rule fallback is never run against Postgres (P3)

**Priority:** P3
**Origin:** v0.2.97.76. `src/test/rls/series-group-resolver-sql.spec.ts` runs the membership and rule
lookups against the real schema, but with a run id that matches nothing, so
`applyRulesToStoredNames` (the `SELECT DISTINCT panel_id, metric_name FROM ds_metrics` fallback for a
live or unrecalculated run) never executes there. Seed one enabled `series_grouping_rules` row and a
`test_runs` row in a rolled-back transaction and assert the fallback runs without an error. The same
gap covers the other hand-written grouped SQL in `metrics.service.ts` (`readGroupedPanel`) and
`report-data-fetcher.service.ts` (`getAvailableMetricsPanels`), which only mocked specs exercise.

### A resolver ROLLBACK TO can undo a concurrent sibling's statements (P4)

**Priority:** P4
**Origin:** v0.2.97.76 adversarial review. `SeriesGroupResolver.guarded` serialises its own lookups
per request transaction, but other code can still run on that transaction between its SAVEPOINT and
a ROLLBACK TO, and the rollback reverts that work too (writes, `set_config(..., true)` GUCs). A
sibling read that lands between a failed lookup statement and its ROLLBACK TO gets 25P02 instead
(the Comparisons section's `Promise.all`, `comparisons-renderer.ts:171`). Every current caller only
reads and a lookup fails only on a real query error, so there is no live data loss. Revisit if a resolver caller ever shares a
transaction with concurrent writes.

### A failed grouping lookup is indistinguishable from "nothing grouped" (P3)

**Priority:** P3
**Origin:** v0.2.97.76 adversarial review. `groupsForPanel` / `loadRun` return the same value for "no
rule" and "lookup failed", so a caller cannot choose to degrade differently (a report could refuse
rather than print raw pod names that have no statistics). Return a discriminated result or a
`degraded` flag the response can carry.

---

## Profiles

### Renaming a profile from the UI

**Priority:** P2
**Origin:** /ship review of PR for v0.2.97.71 (profile edit dialog), maintainability specialist

The edit dialog's name field is `disabled` because a rename is not safe today. Two tables
reference a profile by its NAME as a plain `varchar` with no foreign key:

- `profile_grafana_dashboards.profile` (`packages/shared/src/entities/profile-grafana-dashboard.entity.ts`,
  indexed, no relation)
- `generic_deep_links.profile`

`ProfilesService.updateProfile` (`apps/api/src/modules/profiles/profiles.service.ts:1521`) writes
`profile.name` and touches neither, so a rename orphans both. Two measured consequences: `findAll`
keys its dashboard and deep-link counts on the name (`:321`, `:302`), so both columns drop to 0;
and grafana-sync's auto-config filters `profileNames.includes(d.profile)`
(`apps/grafana-sync/src/modules/auto-config/auto-config.service.ts:162`), so the profile stops
provisioning any dashboard. Nothing errors and nothing is logged.

`profile_benchmarks` is NOT affected — it uses `profile_id`, a real foreign key.

To enable renaming: in `updateProfile`, when `dto.name !== profile.name`, update both tables from
the old name to the new one inside the same transaction as the profile save, with service tests
covering each. Then drop `disabled={isEdit}` from the name field in `ProfileFormDialog` and revert
its helper text and the row tooltip wording.

### `PUT /profiles/:id` has no optimistic concurrency

**Priority:** P3
**Origin:** /ship review of PR for v0.2.97.71, security specialist

The edit dialog builds its outgoing tags array from the `Profile` object the list fetched at page
load, and `updateProfile` does `if (dto.tags !== undefined) profile.tags = dto.tags` with no
`updatedAt` or If-Match guard. A tag added by another org-admin, or by a provisioning script,
between the page load and the save is silently deleted — the same loss `profile-tags.ts` exists to
prevent, reached through staleness rather than through filtering. The window is the whole lifetime
of an open settings tab. Not cross-tenant: the server scopes by `requireScopedProfile` +
`requireOrgAdmin`.

Either re-fetch the profile in `openEdit` (or immediately before the PUT) and merge against that
fresh copy, or send `updatedAt` and have `updateProfile` answer 409 when it no longer matches, so
a concurrent edit surfaces instead of being overwritten.

### Profile tags have no size bounds

**Priority:** P3
**Origin:** /ship review of PR for v0.2.97.71, security specialist (advisory)

`CreateProfileDto.tags` and `UpdateProfileDto.tags`
(`apps/api/src/modules/profiles/dto/profile.dto.ts:34`, `:56`) are validated as `@IsArray()` +
`@IsString({ each: true })` with no `@ArrayMaxSize` and no per-element `@MaxLength`, while `name`
on the same DTO is capped at 255. The edit dialog is the first UI that lets a user type tags
freely and applies no limit either, so the only bound on what reaches `profiles.tags` (`text[]`,
unbounded) is `API_BODY_LIMIT` (2mb). Impact is storage and response bloat on an endpoint any
org-admin can call, not a trust-boundary crossing — profile tags are only read as comparison
material by `profileMatchesRun`, never copied into a narrower column.

Add `@ArrayMaxSize(50)` and `@MaxLength(255, { each: true })` to both DTOs and mirror the per-tag
cap in the dialog so the refusal is visible before the request. Flagged because this repo was
bitten once already (v0.2.97.70) by an unbounded string reaching a width-constrained writer.

### The tags field drops a chip without saying so

**Priority:** P3
**Origin:** /ship review of PR for v0.2.97.71, maintainability specialist

`mergeSystemProfileTags` discards three classes of chip the user can see in the Autocomplete
before submitting: a hand-typed system tag, an exact duplicate, and a blank. The dropping is
deliberate and correct; the gap is that the dialog never says so, so the chip is accepted, Save
succeeds, and the tag is simply absent when the list reloads. Either filter in the Autocomplete's
`onChange` so the chip is never added, or compare the merged array against the typed set in
`handleSubmit` and name the dropped tags in the Tags helper text.

Related, same file: text typed into the tags field but not committed with Enter is dropped on
Save, because `handleSubmit` reads the `tags` state and freeSolo input text lives in the field.
The helper text documents the Enter requirement, so this is a known MUI pattern rather than a
defect, but it matters more here than usual because tags decide what the profile provisions.
Tracking the Autocomplete's `inputValue` and committing a non-blank residue in `handleSubmit`
would close it; `mergeSystemProfileTags` already trims, dedupes and drops blanks.

### The dialog never says three tags are hidden but kept

**Priority:** P3
**Origin:** /ship review of PR for v0.2.97.71, design specialist

`visibleProfileTags` strips `perfana`, `perfana-template` and `no-anomaly-detection` from the
field and `mergeSystemProfileTags` puts them back on submit — the data handling is right, but a
user editing a profile that carries `perfana-template` sees a tag list that contradicts what the
profile does, with no indication that the missing tags are preserved or that typing one has no
effect. When `visibleProfileTags(profile?.tags).length < (profile?.tags?.length ?? 0)`, append one
sentence to the helper text naming the count, or render them as non-deletable outlined chips so
there is nothing to contradict.

### Profile edit dialog polish

**Priority:** P4
**Origin:** /ship review of PR for v0.2.97.71, design + maintainability specialists

Each of these is cosmetic and was deferred to keep the PR to the defects:

- **Field rhythm.** The three fields rely on `margin="dense"` alone (~12px apart) where every
  sibling dialog in this directory gives each field `sx={{ mb: 2 }}`. It compounds at the bottom:
  the Tags helper text is the last element in `DialogContent` with no bottom spacing, so it runs
  into `DialogActions` and reads as a caption on the buttons.
- **Chip parity.** The editor's tag chips are default MUI chips (grey, 24px) while the same tag
  strings render in the table one click away as 28px bordered blue gradient chips. The editor
  reads as a different object rather than the same row in edit mode. Preferably settle on one
  restrained token-based chip for both surfaces — see the pre-existing styling item below.
- **Title flip during the fade-out.** `setFormOpen(false)` and `setEditingProfile(null)` land in
  the same commit, but MUI's Dialog stays mounted through its exit transition, so `isEdit` flips
  immediately and the title reads "Create New Profile" and the button "Create" for ~200ms after
  every edit and every cancel. Clear the profile in `TransitionProps={{ onExited }}` instead.
- **Touch target.** The row's `<IconButton size="small">` with a 20px icon computes to ~30px
  square, under the 44px guideline. Consistent with the rest of this app's dense settings tables,
  so a house-pattern note rather than a defect.

### Pre-existing off-token chip styling on the profiles page

**Priority:** P4
**Origin:** /ship review of PR for v0.2.97.71, design specialist (advisory; NOT introduced by that PR)

`apps/web/app/settings/profiles/page.tsx` lines ~361-432 break four rules this project states for
itself in `apps/web/CODING_RULES.md`: hardcoded `rgba(...)`/hex colours and `linear-gradient` fills
instead of palette tokens; `theme.palette.primary.dark` as chip text, which `readable.primary` /
`readableShade` exists to replace; `transition: 'all 0.2s ease'`; and `backdropFilter: 'blur(8px)'`
on both chip types. The row hover at ~line 328 is the same class — a hardcoded
`rgba(25, 118, 210, 0.04)` where the pinned rows above it correctly use `action.hover`.

Both chip blocks pre-date merge-base 8d82fc98. Replacing them with
`<Chip variant="outlined" color="primary" size="small" />` (and `color="warning"` for the
provisioned one), `color: 'readable.primary'`, `backgroundColor: 'action.hover'` and a
`background-color`-only transition would also resolve the chip-parity item above.

### Profile edit: remaining test gaps

**Priority:** P3
**Origin:** /ship coverage audit for v0.2.97.71

Covered paths reached 83% value-weighted. Still untested:

- `ProfileFormDialog`: whitespace-only description → `undefined` (same expression as the
  already-asserted empty-string case, so low value), and `Cancel → onClose` (a one-line MUI
  prop pass-through whose consequence is already covered by the reopen test).
- `page.tsx`: the row's tag chips use `visibleProfileTags` and the "No tags" caption is suppressed
  for provisioned profiles. The integration test displays tags but never asserts the hiding, so
  the list row is the one unverified consumer of that helper.
- Two paths want a real browser rather than jsdom: that the dialog's error Alert is actually
  *visible* (jsdom cannot judge occlusion — the test asserts reachability instead), and the
  7-column table layout with its pinned and empty-row `colSpan`s.

### The three hidden profile tags may not be Perfana's at all

**Priority:** P3
**Origin:** /ship review of PR for v0.2.97.71, red team + adversarial passes (both grepped independently)

`apps/web/app/settings/profiles/profile-tags.ts` hides `perfana`, `perfana-template` and
`no-anomaly-detection` from the profiles list, the detail page and the edit dialog. **Nothing in
this repository writes any of those three onto `profiles.tags`.** The only writers of that column
are `ProfilesService.createProfile` and `updateProfile`; the similarly-named constants
(`PERFANA_TEMPLATE_TAG` in grafana-sync, `NO_ANOMALY_DETECTION_MARKER` in the worker, `isSystemTag`
in `@perfana/shared/utils` with its broader `/^perfana/i` rule) all tag GRAFANA DASHBOARDS. No
profile in `provisioning/profiles.yaml` carries one.

So the list is a display convention inherited from the pre-existing filter, not a system-set
invariant. Two consequences: the preserve half of `mergeSystemProfileTags` currently defends a loss
that cannot occur, and a profile stored with one of those tags (by hand, through the API) has an
ordinary tag that drives `profileMatchesRun` yet is invisible on every surface and re-appended on
every save — so it cannot be removed through the UI.

Decide it deliberately: either show stored ones as locked chips with a delete affordance, or keep
hiding them and accept the unremovable case. The module's doc comment now states what is actually
true; do not let it drift back.

### Removing a profile tag does not retract what it already provisioned

**Priority:** P2
**Origin:** /ship review of PR for v0.2.97.71, red team

This PR makes a profile's tags editable from the UI for the first time, and tag-driven
provisioning is one-way. `updateProfile` saves the row and writes an audit entry — no
re-provision, no disable (unlike `deleteBenchmark`, which calls `disableProvisioned`).
grafana-sync's auto-config is purely additive: it filters to `matchProfilesForRun(...)` and
processes the matched profiles, and `benchmark-processor.service.ts` has no disable or delete path
at all. The API's golden-path compare-config applier matches the same way.

So an operator who removes a tag to stop a profile reaching a workload leaves that workload's
provisioned application dashboards, SLOs (which decide whether a run turns red) and
`ds_compare_config` template rows in place and enabled, indefinitely, with nothing logged.

Cheap mitigation available first: the page already holds `dashboardCount`, `sloCount` and
`adaptTemplateCount`, so the dialog can warn when a tag is being removed from a profile that has
provisioned artifacts. The real fix is giving `PUT /profiles/:id` the de-provisioning half, and
deciding explicitly what happens to profile dashboards and compare-config templates. Either way
say so in `docs/reference/Features/Templates.md`.

### The Edit button is offered to users the API will refuse

**Priority:** P3
**Origin:** /ship review of PR for v0.2.97.71, adversarial pass

`/settings/profiles` sits in `sidebar.tsx` with no `isGlobalAdmin` gate, while `PUT /profiles/:id`
calls `requireOrgAdmin(userId, profile.organizationId, …)`. A non-admin gets an enabled Edit button
on every non-provisioned profile, fills the form, saves, and now sees the raw `ForbiddenException`
message in the dialog. The API enforces correctly, so this is not a hole — but the button
advertises an action the caller cannot perform, and the disabled-reason tooltip that exists for
`readOnly` was not extended to it. `Add Profile` had the same shape before this PR, so this doubles
it rather than introducing it. Gate both on the caller's capabilities.

### Saving a profile replaces the page with a spinner

**Priority:** P4
**Origin:** /ship review of PR for v0.2.97.71, adversarial pass (pre-existing, now more visible)

`loadProfiles()` sets `loading = true`, and `page.tsx` early-returns a bare `<CircularProgress/>`
when `loading`. `handleSubmitProfile` closes the dialog and then awaits `loadProfiles()`, so every
create and every edit flashes the whole page to a centred spinner and tears `ProfileFormDialog` out
of the tree with no close transition. Use a separate `refreshing` flag, or skip `setLoading(true)`
when `profiles.length > 0`.

### Profile tests live in two places

**Priority:** P4
**Origin:** /ship review of PR for v0.2.97.71, adversarial pass

`apps/web/app/settings/profiles/__tests__/` (dialog, tag helpers) and
`apps/web/__tests__/app/settings/profiles/` (page-level). Both run — `testMatch` includes
`<rootDir>/**/__tests__/**/*`, verified — so there is no silent coverage hole. But the in-`app/`
ones land inside `collectCoverageFrom: ['app/**/*.tsx']`, so test files are counted as covered
source, and inside knip's documented `app/**` blindspot. Pick one location for the whole repo.

## Profile SLOs

### A retargeted profile SLO goes unevaluated until the next sweep (P3)

**Origin:** v0.2.97.65, propagating profile SLO edits.

A source, uid-pattern or workload-pattern change cannot be applied in place, because which
dashboards a profile SLO covers is decided by grafana-sync's sweep. `ProfilesService` disables the
provisioned rows (`metadata.autoDisabled`) and the sweep re-enables the still-matched ones when a
run of that workload ends inside its 5-minute window — which can be after that run's
`checks-evaluation`, so the first run after the change may carry no verdict for it. Two smaller
residues: a re-enable refused by `uq_benchmarks_active_metric_target` is retried (and warned about)
on every sweep while the row keeps its marker; and propagation is scoped to the profile's
organization (an org admin's request must not write another tenant's rows), while provisioning
matches profiles by name across organizations — so rows a profile provisioned into another
organization's runs stay write-once. Fix the first by having the API enqueue a sweep for
the affected workloads after commit (`runAfterRequestCommit`).

---

## System under test deletion

### ds_metrics orphans: a deleted application dashboard leaves its measurement rows (P3)

**Origin:** v0.2.97.34 dropped `ds_metrics`' foreign keys (migration 1817); v0.2.97.120 stopped
deleting the rows. `ApplicationDashboardsService.delete` used to run `DELETE FROM ds_metrics WHERE
application_dashboard_id = $1`, a predicate on neither `compress_segmentby` (test_run_id) nor
`time`, so TimescaleDB decompressed whole chunks to apply it (root issue #23). In production it
then hit `timescaledb.max_tuples_decompressed_per_dml_transaction` (499,546 of 100,000) and every
dashboard delete with collected data answered 500.

The rows it would have removed are unreachable (every read filters on a live dashboard id; uuids
are not reused), so they only cost disk. Reclaim them with a sweep on the deletion queue's own
budget: per `test_run_id` (segment-targeted) for the runs whose rows name a dashboard id with no
`application_dashboards` row, outside any request transaction. Do not put the dashboard-keyed
DELETE back, and do not "fix" it by raising the decompression limit: that trades the 500 for
minutes of decompression and gigabytes of WAL inside a user's request.

### Nothing asserts the FK-index invariant (P3)

**Origin:** same version.

Migration 1816's 17 indexes were derived from a `pg_constraint`/`pg_index` query (recorded in
apps/api/CLAUDE.md). A new FK on a data-volume table re-opens the hole silently — the symptom
is a delete that gets slower, with nothing logged. `check:schema-constraints` is the natural
home for it, but that script needs two live databases and is not in preflight.

---

## Graph presets

### Saved presets cannot carry their metrics source

**Priority:** P2
**Origin:** api-contract review of v0.2.96.27 (confidence 8/10).

`SeriesConfigDto` (`apps/api/src/modules/graph-presets/dto/create-graph-preset.dto.ts`)
declares no `metricsSourceId`, but the web's own series type does
(`apps/web/lib/graph-presets.ts`) and the read path uses it — `useGraphsData` sets
`metricsSourceId` as a query param when present. With `whitelist: true` the field would
be stripped from the nested object anyway, and `convertToSeriesConfigDto`
(`graph-formatters.ts`) does not send it. Net effect: a saved preset can never carry its
metrics source, so a reloaded series queries `ds-metrics` unscoped — the ambiguous-source
class this repo keeps hitting. Now that presets are editable in place via PATCH, a
round-trip through the editor cannot restore it either.

Fix: add `@IsString() @IsOptional() metricsSourceId?: string` to `SeriesConfigDto`, the
matching field to `packages/shared` `GraphPreset.SeriesConfig`, and include it in
`convertToSeriesConfigDto`.

### `SeriesConfig.source` is missing a value the API and the web both have

**Priority:** P4
**Origin:** api-contract review of v0.2.96.27 (confidence 6/10).

`packages/shared/src/entities/graph-preset.entity.ts` types `source` as
`'grafana' | 'dynatrace'`, while `DataSource` in the API DTO and the web's own type both
carry `'performance-metrics'`. The persisted value is correct — only the shared type
lies — which is why `update()` and `mapToDto` both write through
`as unknown as SeriesConfig[]`. Adding the third member lets both casts go away.

### The preset save dialog's disabled state does not reach the radio

**Priority:** P3
**Origin:** test-coverage audit of v0.2.96.27. Pre-existing; current behaviour is pinned
in `SaveGraphPresetModal.scope.test.tsx` rather than fixed.

`disabled={!currentTestRunId}` sits on the `FormControlLabel`, so the rendered `<input>`
carries no `disabled` attribute. With no run id a user can still choose "Test Run
Specific", and the save now lands as a 400 ("testRunId is required") that the dialog
never surfaces. Put the prop on the `Radio`, and surface the server message.

### The graphs hook hand-rolls fetch instead of using the typed client

**Priority:** P4
**Origin:** maintainability review of v0.2.96.27 (confidence 8/10).

`useGraphsPresets.handleSavePreset` builds its own `authenticatedFetch` POST and PATCH,
while `GraphPresetsAPI.create` / `.update` already exist and carry the 403/404 error
mapping the hand-rolled copy lacks — it falls back to a generic message for every status.
Two client paths to one endpoint, and the typed one is the unused one for this flow.

### No controller spec for the graph-presets routes

**Priority:** P3
**Origin:** testing review of v0.2.96.27 (confidence 8/10).

`graph-presets` has only service specs, so the new `@Patch(':id')` route's wiring and its
`resolveIsAdmin` resolution are untested, as is the `UpdateGraphPresetDto` guarantee that
`testRunId` is stripped. A `plainToInstance` + `validate` test would pin the DTO half;
re-adding `testRunId` to it currently leaves every test green.

## Charts

### The analysis-only margin is 2.5% in two apps with nothing holding them together

**Priority:** P3
**Origin:** pre-landing review of `feat/graphs-analysis-range-only` (v0.2.97.18), maintainability
finding, deliberately not fixed in that version.

`analysisRangeClip` in `apps/web/.../graphs/utils/chart-utils.ts` and `ANALYSIS_ONLY_MARGIN`
in `apps/api/src/modules/reports/renderers/chart-svg.service.ts` both hard-code `0.025`, and
its docstring claims the two agree. Nothing enforces it: they sit in different apps (which
cannot import from each other), work in different units (sample index vs milliseconds) and
carry different floors (one sample vs 1000 ms). The repo already solved this exact shape once,
for the chart tokens, with a drift spec that preflight runs (`chart-tokens.spec.ts`).

**What:** either hoist the fraction somewhere both sides read, or add a case to that existing
drift spec asserting the two values still match. Low stakes on its own — a divergence shows up
as the Graphs card and the report drawing slightly different margins, never as wrong data.

### The six modebar copy buttons have no end-to-end test

**Priority:** P3
**Origin:** test-coverage and testing reviews of v0.2.96.27.

`apps/web/lib/plotly.ts` is well covered, but the six modebar adapters that call it are
not: no test asserts the filename, the toast, or that the download fallback fires. jsdom
has no CSP, so the original bug could not have been caught there either — this wants one
representative integration test (`transaction-graph-modal/utils/chart-config.ts` has a
pure `buildPlotConfig`, so it is the cheapest site) or a browser-level check.

### The chart standard has three export paths and one of them is the standard

**Priority:** P2
**Origin:** maintainability, testing and design reviews of the chart standard (v0.2.96.28).

`components/charts/ChartActions.tsx` documents the rule — copy and download are card
chrome, not Plotly modebar buttons, because the modebar floats over the plot and is styled
by Plotly — and exactly one card follows it. `GraphsChart.tsx` sets
`displayModeBar: false` and mounts `ChartActions`; `ComparisonPlot.tsx` and
`useTrendsPlot.ts` keep `displayModeBar: true` with a hand-rolled Copy button and no
download at all. So one card chrome reads three ways.

Three things travel with it, and they should move together:

- **Two export-figure builders.** `ChartActions.exportFigure` and `buildExportFigure` in
  `graphs/utils/chart-utils.ts` do the same job (put the chart name back on, turn the
  legend on for the export only, leave the live layout alone) and differ silently in title
  text, font, legend geometry and margins. Their `exportFilename` twins have **different
  contracts** — one returns `name.png`, the other `name` with callers appending `.png` — so
  mixing them gives `name.png.png` or no extension.
- **The modebar config is built and then disabled.** `buildChartConfig` assembles two
  custom buttons with 600-character SVG paths for a card that sets
  `displayModeBar: false`. Its only remaining consumer is `ErrorsOverTimeChart`. Split it
  into the base config and the buttons.
- **A ninth copy of `COPY_ICON`.** The same ~600-character path literal is now in
  `ComparisonPlot.tsx`, `graphs/utils/chart-utils.ts`, `useTrendsPlot.ts`,
  `chart-config.ts`, `slo-chart-utils.ts`, `trends-plot-utils.ts`,
  `RequestTimeSeriesModal.tsx` and `current-test-run-chart-utils.ts`. It belongs in
  `lib/plotly.ts` beside `dataUrlToPngBlob`.

`ChartActions` also has no test — the modebar path it replaces has an 11-case suite — so
whichever way this lands, the assertions that suite pins (`showlegend: true` on the export
only, the live layout untouched) need a home.

### Two chart palettes never made it onto the standard

**Priority:** P3
**Origin:** maintainability review of the chart standard (v0.2.96.28).

`lib/charts/tokens.ts` claims it replaced four palettes and three copies of the dark-mode
surfaces. Three of the four are gone; `METRIC_COLOR_PALETTE` in
`service-level-objectives/utils/slo-chart-utils.ts` is still live (used by
`useSLOMetricsChart`), and that file still hard-codes `#121212` / `#1e1e1e` for its dark
surfaces. `calculateUnitConversion` has a second, unmigrated copy there too, with its own
four-branch ms/s/percentunit ladder.

The SLO and anomaly-detection charts are the two surfaces the standard has not reached.
The tokens header was reworded in v0.2.96.28 to name what is actually migrated; this is
the work that would let it make the stronger claim.

### Three cards, three words for the same destructive action

**Priority:** P4
**Origin:** design review of the chart standard (v0.2.96.28).

Graphs says "Clear all" behind a two-click armed confirm that self-disarms after 3 s;
Trends says "Remove all" and fires on the first click; Compare says "Clear all" and also
fires immediately. The Graphs confirm is defended on the grounds that assembling 17 series
is real work to lose, which is equally true of the other two — Compare's button exists
precisely because the picker cannot reach series it is not currently showing. Pick one
word and one behaviour, and lift it into `AnalystChartCard` so the next card inherits it.

### An event label and an axis-unit caption can land on the same pixels

**Priority:** P4
**Origin:** design review of the chart standard (v0.2.96.28), confidence 3/10 — wants a
visual check with an event near each end of a run.

In `lib/charts/layout.ts`, `unitAnnotation` places the axis unit at `y: 1.02` anchored at
`x: 0` and `x: 1`; `eventShapes` places every event title at `y: 1`, `xanchor: 'left'`. An
event in the first or last few percent of a run therefore sits on top of a unit caption,
and a late event's label grows rightward into the paper edge against `margin.r` of 16.
Fix is a different band for the event labels plus a right anchor past ~0.9 of the x range.

### Plotly redraws on every mousemove where a chart tracks a cursor

**Priority:** P3
**Origin:** performance review of the chart standard (v0.2.96.28).

`cursorIndex` is in the dependency array of the plot `useMemo` in `ComparisonPlot.tsx` and
`useTrendsPlot.ts`, and of the rows memo in `GraphsChart.tsx`. Hovering a chart therefore
rebuilds the whole figure per pointer event. The cursor readout only needs the *values* at
an index, so the fix is to split the memo: the figure keyed on the data, the readout keyed
on the index. Not taken in v0.2.96.28 because it is a real regression risk on three charts
at once and the charts are not visibly slow today.

### Small controls in the chart card chrome are below touch-target guidance

**Priority:** P4
**Origin:** design review of the chart standard (v0.2.96.28).

The overlay/split toggle is 20px tall, `ChartActions`' buttons are 22x20, the unit chip is
18px, the visibility swatch is 14px, and the series row's remove `x` has `p: 0` around a
12px glyph (~8x12 of hit area). Defensible density on a desktop analyst surface, but the
`x` is the one destructive control per row and the smallest target on the card. Growing the
hit areas with padding costs nothing visually (`p: 0.5` + `inline-flex` on the `x` and the
swatch gives ~22x22).

### The Errors Over Time card is converted inside and not outside

**Priority:** P4
**Origin:** design review of the chart standard (v0.2.96.28).

`ErrorsOverTimeChart`'s plot moved onto the standard — mono ticks, `catColor` by slot, no
vertical gridlines, `ResponsivePlot` — but its card is still `Paper elevation={2}` with a
`borderLeft: '4px solid #f44336'` accent tab, where every Analyst card is
`boxShadow: 'none'` + a 1px divider border. `RequestTimeSeriesModal` is the same thing in
the other direction: its layout is fully on `chartTheme` while its three traces still carry
Plotly's Tableau blue and two fixed green/red hexes that do not move with the theme, and
its hovertemplates hard-code `color: #666` against a now-theme-aware label background.

### The collapsed Performance Analysis badge row uses orange for two different meanings

**Priority:** P4
**Origin:** design review of v0.2.96.27 (confidence 7/10).

The row reads blue (scenarios), green (txn/s), purple (req/s), orange (`Avg: Xms`), then
the error badge and `N poor Apdex`. `Avg` is a neutral readout tinted the same warm colour
as the two badges that report a fault, so colour no longer encodes severity. Either move
`Avg` to a neutral tint or differentiate the fault badges by weight or icon.

## RBAC

### A non-admin can read another organization's test runs by naming it in `organizationId` (P0)

**Priority:** P0
**Origin:** security specialist, review cycle 2 of /ship on `feat/test-run-tabs-keep-state`
(2026-11-01, v0.2.97.41). Pre-existing, not touched by that branch; proposed as its own session.
**Why:** `TestRunsCrudQueryService` (`apps/api/src/modules/test-runs/services/test-runs-crud-query.service.ts`)
takes an optional explicit `organizationId` and, when it is set, filters on
`sut.organization_id = :organizationId` **instead of** the caller's resolved `organizationIds` —
it never checks that the caller belongs to it. `findAllPaginated`, the list/count method beside
it and `findByTestRunIdAndParams` all have the shape (`if (organizationId) { … }` ahead of the
`organizationIds` arm). Only the admin bypass is meant to skip the membership set. On a
single-organization deploy this is inert; it becomes a cross-tenant read with the second org.
**What:** intersect an explicit `organizationId` with the resolved set for non-admins (outside it:
an empty result or a 404, never a 403, see item 48 in the root CLAUDE.md), and grep the rest of
`apps/api` for the same "explicit id wins" arm. RLS is no backstop on a default deploy.
**Where:** the three methods above, and their controllers' `organizationId` query params.

### Schema changes reach new databases only, and the code assumes otherwise

**Priority:** P3 (was P0 — part 1 shipped in v0.2.75.0; what is left is the dead-code cleanup at the bottom)
**Origin:** the 0.2.68.7 incident — "deploying the last version deleted all application
dashboards" (2026-08-21). Nothing was deleted.
**Status:** parts 2 and 3 are built (v0.2.68.14) — `assertEntityColumns` at boot and
`scripts/check-entity-migrations.mjs` in preflight. v0.2.72.0 closed the known example:
`1796000000000-BackfillOwnedResourceOrgIds` backfills and constrains `organization_id` on
`check_results`, `ds_metric_collection_status` and `ds_compare_config` (state-blind, fail-loud),
and every writer now stamps organization_id + team_id. Part 1, the general constraint audit,
shipped in v0.2.75.0 as `scripts/check-schema-constraints.mjs` — see below. The outage itself is fixed by
`1795000000000-AddApplicationDashboardDeletionStatus.ts` (v0.2.68.12). An automatic
organization_id backfill shipped in 0.2.68.11 and was removed in .13 — it addressed a different,
unreported condition and would have rewritten millions of rows during start-up.
**Why:** Phase 4 declared `organization_id` NOT NULL on the owned-resource tables, but only
inside `1700000000000-ConsolidatedSchema.ts`, which runs on a FRESH database. No migration ever
carried the constraint or the backfill to an existing one. Code was then written against the
declaration — v0.2.68.7 deleted ~35 `OR organization_id IS NULL` escapes because "the column
cannot be null" — and every deployment older than the consolidated schema lost the rows from
every list. The premise was true in dev and false in production, which is the worst shape a
premise can have. Any future "this column cannot be null, delete the dead branch" cleanup
repeats it, and so does any other constraint that lives only in the consolidated schema.
**It has now caused a production outage, not just a theory.** `application_dashboards.deletion_status`
(v0.2.68.7) landed in the consolidated schema alone. The entity declares it, TypeORM names every
declared column in its SELECT, and an existing database does not have it — so the dashboard list
query failed on the first request after the upgrade, and `useDashboardManagement.ts` turned the
failure into `setDashboards([])`: an empty list, no error on screen, every SUT, plus the compare
card. Fixed by `1795000000000-AddApplicationDashboardDeletionStatus.ts`, but only after the
column had been missing in production for a full release.

**What:** three parts.

1. **DONE (v0.2.75.0) — audit the constraints.** `scripts/check-schema-constraints.mjs`
   (`npm run check:schema-constraints`) diffs any database against a freshly migrated one and
   reports every missing NOT NULL, CHECK, UNIQUE, PRIMARY KEY, FOREIGN KEY and unique index,
   emitting the `ALTER TABLE` for each — and, for a NOT NULL, how many rows in the target would
   violate it, which is the whole apply/backfill decision. Read-only against both databases.

   ```bash
   # 1. build the reference: every migration, on an empty database
   createdb perfana_ref
   DB_NAME=perfana_ref npm run migration:run
   # 2. diff your deployment against it
   npm run check:schema-constraints -- \
     --target postgres://user:pass@prod-host:5432/perfana \
     --reference postgres://user:pass@localhost:5432/perfana_ref
   ```

   **The enumeration this item asked for, measured 2026-08-23 against a fresh database:**
   76 FOREIGN KEY + 76 PRIMARY KEY + 29 UNIQUE + 3 CHECK constraints and 586 NOT NULL columns —
   770 constraint facts, of which exactly **one** incremental migration carries any to an existing
   database (`1796000000000-BackfillOwnedResourceOrgIds`, 3 NOT NULLs on 3 tables). So the honest
   answer is that essentially the entire constraint surface reaches new databases only, and the
   response cannot be "write 770 migrations" — it has to be a tool the operator runs against the
   database that actually has the history. That is what shipped.

   Validated by pointing it at a database built from `schema-sql.ts` alone: it independently
   reports exactly the three `organization_id` columns migration 1796 exists to fix, plus a
   deliberately dropped FK and unique index. A database and its own reference report nothing.

   Not wired into `preflight`: it needs two live databases, and the one it must see is the
   deployment's, which CI does not have.

2. **DONE (v0.2.68.14) — boot assertion.** `apps/api/src/common/db/assert-entity-columns.ts`
   compares TypeORM's entity metadata against `information_schema` on whatever database the
   service is pointed at, and reports what is missing. Warns by default; `SCHEMA_DRIFT_CHECK=strict`
   refuses the boot. Warn is the default because a false positive that takes the API down on a
   healthy database trades a silent bug for a self-inflicted outage — and the log line alone
   turns this incident's day into a minute.

3. **DONE (v0.2.68.14) — pre-ship gate.** `scripts/check-entity-migrations.mjs`, wired into
   `npm run preflight`: adding an `@Column` in a branch with no new migration file fails, naming
   the column.

   **The check this item originally proposed would NOT have caught the bug.** "Compare entity
   metadata against a database migrated from scratch" passes, because a database migrated from
   scratch is built from the consolidated schema and therefore HAS the new column. Only an
   existing database lacks it. That is the whole shape of this failure, and it is why the two
   checks that shipped are a diff gate and a check against the live database rather than against
   a fresh one. Verified by running the gate against `deeb3990`, the commit that caused the
   incident: it fails, naming `application-dashboard.entity.ts → deletion_status`.

**Left over from the backfill:** resolved for three of the four tables in v0.2.72.0 —
`ds_metric_collection_status` inherits via its `test_runs` FK, and `check_results` /
`ds_compare_config` / `ds_metric_collection_status` are NOT NULL on both greenfield (Phase 6)
and existing databases (1796).

`ds_change_points` — **the backfill question is moot** (checked 2026-08-23 against the running
deploy): the column is already `NOT NULL` there, and the table holds 0 rows, so there is nothing
to backfill and no owner call to make. What is actually left is dead code:

- `ControlGroupsPipeline.ts:375` `(cp.organization_id = $5 OR cp.organization_id IS NULL)` and
  `:449` (the same escape on `test_runs`) can never match — both columns are NOT NULL.
  `ControlGroupStatisticsPipeline.ts` carries 8 more of the same shape on `application_dashboards`
  (also NOT NULL) and the Dynatrace query table.
- The only writers of `ds_change_points` anywhere are two worker integration tests
  (`control-groups-pipeline`, `adapt-pipeline`), and their `INSERT` omits `organization_id`. Against
  a Phase 4-shaped database that INSERT violates the NOT NULL constraint, so those cases only pass
  where the test database is older than the constraint. Worth confirming before the next time
  someone trusts them.

P3 cleanup, no data risk either way.

---

### Run the cold-cache p99 benchmark for `/api/users/me/permissions`

**Priority:** P3
**Origin:** /plan-eng-review on `docs/superpowers/plans/2026-04-27-rbac-completion.md` (2026-04-28).
**Status:** the harness landed in v0.2.68.4 —
`apps/api/scripts/bench-me-permissions.mjs`, no dependencies, exits non-zero when it
misses the criterion. What is still owed is the **measurement**, which needs a fixture
the local dev DB does not have.
**Why:** the endpoint parallelises per-org capability lookups with `Promise.all` and uses
a versioned cache key (never `redis.keys()`). Both should keep p99 at one round trip
regardless of org count — reasoned, never measured. For a user with 20+ orgs (a realistic
admin or support account) a regression would quietly add hundreds of ms to session start,
on the path every page load waits for.
**What:** seed a user into 20 organizations, flush `auth:*` from Redis, then
`PERFANA_TOKEN=<bearer> node apps/api/scripts/bench-me-permissions.mjs`.
Pass criterion (already encoded in the script): cold p99 < 200ms, warm p99 < 30ms.

---

---

### Nothing at runtime can create a table, so anything time-shaped must ship with the schema

**Priority:** P3
**Origin:** the empty-audit-trail bug (v0.2.73.0, 2026-08-23).
**Status:** the instance is fixed — `audit_logs` has a DEFAULT partition and retention is a
DELETE. The general rule is not enforced anywhere.
**Why:** `AuditPartitionManager` was written when the worker connected as the database owner.
Phase 5b moved every worker connection to `perfana_system`, which holds `USAGE` but not `CREATE`
on schema `public` and owns no table, so both of its jobs — create next month's partition, drop
the expired one — had been failing since that deploy. Nobody noticed for months because the
failure surfaced as one ERROR line a day and an empty table, and an empty audit table looks
exactly like a quiet system. Any future design that assumes a background job can issue DDL has
the same shape.
**What:**
1. Two leftovers to sweep once their rows age out (or now, as owner): `audit_logs_2026_05..07`
   are empty ranges that exist only because the consolidated dump was taken while they did.
   `DROP TABLE` as `perfana` whenever convenient; nothing reads them, the consolidated schema
   no longer names them (it drives RLS off `pg_inherits`), and the coverage snapshot excludes
   `audit_logs_YYYY_MM` by design, so dropping them breaks no test.
2. Do NOT re-create monthly partitions casually. A new partition does not inherit the parent's
   RLS — it comes out readable by any role holding the schema-wide grant — and ATTACH has to
   full-scan `audit_logs_default` under ACCESS EXCLUSIVE now that it holds every row.
3. If another partitioned table appears, it needs a DEFAULT partition in the consolidated schema
   and RLS on every partition. `rls-policy-coverage.snapshot.spec.ts` asserts both for
   `audit_logs` by shape (every partition RLS+FORCE with no policies of its own, and at least
   one DEFAULT); a new partitioned table needs its own equivalent.
4. Consider a boot-time assertion in the worker: if the connection's role cannot `CREATE` in
   `public`, say so once at startup rather than once per scheduled DDL attempt. Same family as
   "Fail fast when the API's DB role cannot bypass RLS" in Completed.

---

## Grafana dashboards

### A 412 on a referenced dashboard is a second, untouched restore loop

**Priority:** P2
**Origin:** Adversarial review during /ship on
`fix/grafana-dashboard-restore-loop-and-delete-conflict` (2026-08-30), which fixed the
placeholder restore loop but not this one.
**Why:** `RestoreDashboardService.restoreDashboard` treats a 412 from Grafana as "this
dashboard cannot come back" and drops the row with
`this.grafanaDashboardRepo.remove(dashboard)`. But
`application_dashboards.grafana_dashboard_id` is `ON DELETE NO ACTION`, so for any
dashboard that is actually referenced that remove raises 23503. The error is caught and
logged, the row survives, it is still missing from Grafana, and the next cycle tries
again — the same every-30-seconds loop v0.2.89.0 closed for placeholders, reached by a
different door. The API half of that release grew a 23503 guard; grafana-sync did not.
**Why it is P2 and not P1:** it needs Grafana to answer 412, which the placeholder rows
never reached (they were refused earlier, for missing JSON). No occurrence has been
observed in a live log. It is latent, not active.
**What to do:** decide what "cannot restore and cannot drop" should mean. Deleting the
referencing `application_dashboards` is wrong for the same reason the API refuses to
cascade — Grafana dashboards are shared. Most likely: catch 23503 around the remove, mark
the row so the sweep stops reconsidering it, and surface it once rather than every cycle.

### `concurrency: 1` deletion queues are per-process, not per-cluster

**Priority:** P3
**Origin:** Adversarial review during /ship on `fix/queue-grafana-dashboard-batch-delete` (2026-08-15).
Re-examined during /ship on `fix/queue-and-socket` (2026-08-20) and deliberately left open.
**Why:** Both deletion processors run their BullMQ `Worker` inside the API process with
`concurrency: 1`, which is what stops the hypertable cascades from deadlocking each other. That
guarantee holds only while exactly one API process exists — scale to N replicas and effective
concurrency becomes N, silently restoring the deadlocks the queue was built to prevent.
**Current state:** no replica count is configured anywhere in the repo (`docker-compose*.yml` sets
`deploy:` only on infra services), so the assumption holds today. That is what makes it a P3 and
not a P2 — and also what makes it easy to break without noticing.
**What:** Two real options, and one false one.
- Move both workers into the worker app, which is one replica by design. Largest change,
  smallest ongoing risk.
- Take a Redis `SET NX PX` lock around the delete, so concurrency stays 1 cluster-wide.
  Small diff, but it is deadlock-sensitive code and needs a multi-process test to be worth
  trusting — do not land it on a green unit suite alone.
- **Not** a heartbeat/registry that merely *detects* multiple workers: `redis.keys()` is banned
  here for good reason, a TTL-based set is more moving parts than the lock it replaces, and
  detection after the fact still leaves the deadlock.
**Where:** `apps/api/src/modules/grafana/processors/application-dashboard-deletion.processor.ts`
(~line 112), `apps/api/src/modules/test-runs/processors/test-run-deletion.processor.ts` (~line 155).

---

## Analysis time range

### Two re-evaluate stages are still unchunked against the 100-run bulk cap

**Priority:** P2
**Origin:** third-round review of `feat/apply-analysis-window-to-workload-v2` (2026-09-06),
finding M4. Deliberately not fixed in v0.2.95.0.
**Why:** v0.2.95.0 chunks `statistics-recalculation`, `control-group-statistics` and
`adapt-analysis` at `REEVALUATE_CHUNK_SIZE` (5), but `checks-evaluation`
(`simple-orchestrate-reevaluate-batch.ts`) and `control-groups-creation` still get the
whole id list in one job. `ControlGroupsPipeline` wraps its loop over every run in a
single `withTransaction`, so it holds one pooled connection for the batch; both must
finish inside the orchestrator's 600 s `JOB_WAIT_TIMEOUT_MS`. At the new cap of 100 runs
those two are the tightest remaining constraint in the chain, and the cap was chosen for
symmetry with `data-science.controller`'s existing `.slice(0, 100)` rather than measured
against them.
**What:** measure both at 100 runs, then either chunk them on the same constant or lower
`MAX_BULK_ANALYSIS_TIME_RANGE_RUNS` to what they actually sustain. Not urgent: a timeout
now removes the orphaned child job and fails the orchestration visibly rather than
silently half-applying.

### The scope preview returns an unbounded `skipped` array

**Priority:** P3
**Origin:** third-round review (2026-09-06), finding L2.
**Why:** `MAX_BULK_ANALYSIS_TIME_RANGE_RUNS` bounds the *applicable* set, not the skipped
one. A workload with three years of nightly runs can return several thousand
`{testRunId, completed, skipped}` objects in the preview body — on every debounced slider
settle — and again in the PUT response. The dialog only ever reads counts
(`skipped.length` and `skipCount(reason)`).
**What:** return counts by reason instead of the array, or cap it and send a total.

### A bulk re-evaluate that fails or is refused never reaches the user

**Priority:** P2
**Origin:** adversarial review during /ship on `feat/apply-analysis-window-to-workload-v2`
(2026-09-05), finding A1. Partially addressed in v0.2.95.0.
**Why:** `TestRunsMutationService.enqueueAnalysisTimeRangeFollowUp` enqueues
`reevaluateBatch` and logs on failure; the response has already been decided. v0.2.95.0
made the orchestrator throw on a scope-lock refusal and on a mid-run error, so the job
now fails and retries (`attempts: 2`) instead of being recorded as completed — but if it
exhausts its retries the offsets stay written with `ds_metric_statistics` never
recalculated, and the dialog said the re-analysis had started. `analyze.ts` takes the
same `sut:env:workload` lock after every run of the workload finishes, so a refusal is
routine rather than exotic.
**What:** report the batch outcome. The job id is already returned by `reevaluateBatch`;
either have the dialog poll `/api/data-science/jobs/{id}/status` after a bulk apply, or
emit a realtime event from the orchestrator's failure path through the existing test-runs
gateway. Also consider recording, per run, whether its statistics have been recalculated
since its offsets last changed — that is the invariant this whole feature depends on and
nothing currently asserts it.

## Worker pipeline

### `ds_metrics` clamp residues from the v0.2.97.70 pre-landing review

**Priority:** P3
**Origin:** /ship pre-landing review of v0.2.97.70 (2026-11-11), five specialists plus a
verification pass. The two CRITICALs were fixed on the branch (the whole-run dedup Map, and the
missing test for set-wide versus per-statement dedup). These are the residues, none a blocker:

1. **`SERIES_NAME_MAX_LENGTH` measures in UTF-16 code units, which v0.2.97.70 just stopped doing
   for the same 255 (P3).** `packages/shared/src/utils/series-grouping.ts` bounds a group series
   name with `name.length` and its own `truncateName`, i.e. code units, where `varchar(255)`
   counts code points — so a grouped series name holding astral characters is dropped or
   shortened though Postgres would store it. Same trap, same column width, as the one
   `ds-metrics-columns.ts` now documents; its docstring cross-references
   `MAX_RESPONSE_CODE_LENGTH` and should reference this too once fixed.
2. **The truncation report key is composed per row, not per panel.** Once a panel/column pair is
   recorded, `clampToDsMetricsWidths` still builds its ~100-character entry string (two
   `identityForLog` calls) for every truncated row before the `seen.has(entry)` guard discards
   it. Bounded work that scales with the run rather than with the number of panels named — on
   the one path this module exists for (a panel with no `legendFormat`, so every row truncates)
   a 100k-point panel composes 100k strings. A cheap `Set` of `panel_id|column` checked before
   composing would fix it; not done because it adds a second lookup structure for log
   formatting.
3. **The dedup key is millisecond-resolution while the column is microsecond.** `keyTime`
   reduces a `Date`, an ISO string and an epoch number to milliseconds, so two points less than
   1 ms apart would be distinct rows under `uniq_ds_metrics_upsert` and collapse here,
   last-write-wins. Not reachable with today's sources (Grafana/Prometheus and Dynatrace both
   emit epoch milliseconds); if a microsecond source ever appears, key on the raw ISO string.
4. **The widths drift guard reads the consolidated schema only.** `ds-metrics-columns.test.ts`
   parses `CREATE TABLE public.ds_metrics` out of `schema-sql.ts`, so a width changed *only* by
   an incremental migration would pass it. Acceptable while this repo lands schema changes in
   the consolidated migration by convention (see `project_consolidated_migration_greenfield`),
   and worth revisiting if that stops being true.
5. **`perf-metrics-writer.ts` clamps in its SELECT list while grouping on the raw name (P2).**
   `left(e.metric_name, 255)` is projected, but the `emitted` CTE's `GROUP BY` uses the untrimmed
   name, so two 255+ sampler names are two groups that the `left()` collapses into one conflict
   key *inside one statement* — 21000 on the incremental arm, 23505 on the full arm. The same
   clamp-then-collide shape the JS writers now dedup away, in the one `ds_metrics` writer that
   cannot use them because it never materialises rows in JS. Pre-existing and out of scope for
   v0.2.97.70; the fix is to push the `left(..., 255)` into the CTE's grouping key, as
   `scenario-processors.ts` already does, and to add truncation to the causes listed in that
   file's exposure comment. Likeliest to bite on a Kubernetes/MicroProfile workload, which is
   exactly where this release's evidence came from.
6. **`DynatracePipeline.storeMetricsDocuments` still builds a whole-run dedup Map (P3).** It
   accumulates every data point of the run and hands the lot to the incremental writer's
   unconditional `dedupeByDsMetricsKey`, which is ~310 MB per million rows. The Grafana full
   path shed that in v0.2.97.70 by deduping per panel document; this one can take the same
   shape, since its records are built per document too. Pre-existing.
7. **`docs-user` renders every `**Troubleshooting**` / `**Related**` list as a run-on paragraph
   (P3).** Those pages put the bullets on the line directly after the bold label with no blank
   line, so CommonMark treats them as a lazy paragraph continuation and the published HTML has
   literal `- ` text instead of a `<ul>`. Confirmed in the generated HTML for 15 pages;
   `connect-grafana.md` was fixed in v0.2.97.70 because this release added a bullet there, so
   that page is now inconsistent with the rest until they are fixed too. `mkdocs build --strict`
   does not catch it.
8. **A live verification against a real Grafana is still owed.** Every claim in this change is
   proven by unit tests and mutation testing against bound parameters; nothing exercised a real
   `>255`-character series name end to end through Postgres. The original bug shipped precisely
   because the incremental path had no test, so the shape of that gap is worth closing with one
   run against the reporting dashboard (Open Liberty mpMetrics on OpenShift, panels 26/43/61/
   71/73/81/103/108/128-130).

### Panel 304's follow-ups from the pre-landing review (errors/sec by response code)

**Priority:** P3
**Origin:** /ship pre-landing review of v0.2.97.19 (2026-10-14). Seven specialist passes; the two
CRITICALs were fixed on the branch (the analysis is the panel's only writer, and the zero-fill
grid is bounded by the data instead of the clock). These are the advisory residues, none of them
a blocker:

1. **`requests_error` still carries TimescaleDB's auto-created time-only index.**
   `requests_error_time_idx ON requests_error (time DESC)` is the same shape as
   `virtual_users_time_idx` and the `requests_raw` twin, both dropped in v0.2.96.10 / migration
   1813 after measuring 49x the buffers. Panel 304 adds a third whole-run scan of this table per
   analysis (the scenario `SELECT DISTINCT`, panel 301's cumulative `process()`, and
   `processOverTime`). Owed: `EXPLAIN (ANALYZE, BUFFERS)` of the 304 statement on an error-heavy
   run, read which index it picks and `Rows Removed by Filter`; if it chooses the time-only one,
   drop it in a migration following 1811's per-chunk pattern. The dev database's largest error
   run has 137 rows, so this cannot be settled locally.
2. **`requests_error_5s` already groups by exactly these columns and is unused here.**
   `ConsolidatedSchema.ts` defines it as `time_bucket('5 seconds', time), …, response_code,
   count(*)` with 1m/5m rollups and live refresh policies. Every perf-test bucket size except 1s
   is a whole multiple of 5s, so the rebuild path could read the CAGG instead of the raw
   hypertable — the pattern CLAUDE.md endorses for `summary-timeseries`. Blocker: the CAGG has no
   `test_run_id`, so the run must be bounded by `system_under_test` + `test_environment` + a time
   range passed as **bind parameters** (a run CTE seq-scans the aggregate: 58.5s vs ms).
3. **304 upserts across the whole run on BOTH write paths, and neither is covered by the
   decompression guard.** `decompressChunksForRange` runs only `if (finalPass)` and only over
   the **tail span**, while 304's grid spans the run — so on the tail plan the guard no longer
   covers what the statement touches, and on a force re-fetch (`isIncremental` with the full
   range, so `upsert` true and `finalPass` false) it does not run at all. 304's keys are all
   new, so there is nothing to `DO UPDATE`, but TimescaleDB still decompresses the matching
   segments to enforce `uniq_ds_metrics_upsert`, and `compress_segmentby = test_run_id` means
   that is the run's segments in every chunk the grid spans. The exposure is a run first
   analysed later than `compress_after` (2 days) — the retried-job / worker-outage case the
   guard exists for. Owed: confirm on such a run whether it logs a long `decompress_chunk` or
   `tuple decompression limit exceeded`; the two candidate fixes (widen the tail decompress to
   the run span, or bound 304's write to the pass's window) trade against CLAUDE.md's rule that
   widening decompression is not free. Fails loudly into BullMQ's retries rather than
   corrupting anything, which is why it is not a blocker.

8. **A force re-fetch never deletes, so a changed code set or bucket size leaves stale 304
   series behind.** `upsert = isIncremental || finalPass` and the `deletePerfTestMetricsForRun`
   sweep is `if (!upsert)`, so a force re-fetch upserts with no delete and nothing prunes a
   series the new top-20 no longer contains, or buckets off the new lattice. Mostly stable
   across re-analyses of unchanged data (the ranking is deterministic and the grid is the run's
   span), so it becomes real when the bucket size changes — a stale-closed run whose `end_time`
   is later corrected changes `final`, and both generations then coexist — or when
   `MAX_CODE_SERIES` / `MAX_RESPONSE_CODE_LENGTH` change in a future version. On the chart that
   is two interleaved series; to ADAPT it is a verdict for a code the run no longer has. A
   plain re-analyse afterwards self-heals (it fails `perfTestRowsOnGrid` and rebuilds); a force
   re-fetch never does.

9. **Panels 109/220 add a dense row per bucket per sampler and per transaction, on every run.**
   They are appended to `REQUEST_PANEL_VALUES` / `TRANSACTION_PANEL_VALUES`, so `ds_metrics`
   grows by roughly 1/9 and 1/8 — on the 1.9 M-row run cited in `perf-metrics-writer.ts`'s
   header that is ~+210 k rows, almost all zero — plus one `ds_metric_statistics` row and one
   compared ADAPT panel per sampler and per transaction. Issue #29 records
   `delete-orphaned-results` crossing the 120 s cap at ~25 k metrics (`AdaptPipeline` never
   calls `setAggregationBudget`), so this is ~+11 % on an already-tight budget. Owed: measure
   `adapt-analysis` on a large run before rolling this out widely. Related and not new: with
   `absoluteThreshold: null`, a baseline mean of 0 against any non-zero value is an unbounded
   percentage increase, and that now applies on two panels per series rather than one.

11. **The non-TimescaleDB bucket fallback is arithmetically wrong in the two older copies.**
   `requests-processor.ts:227` and `transactions-processor.ts:221` compute
   `date_trunc('second', time) + INTERVAL '1 second' * (FLOOR(EXTRACT(EPOCH FROM (time -
   origin)) / bucket) * bucket)` — the offset added to the ROW's timestamp instead of to the
   origin. With origin 0, bucket 10 and `time = 100s` that returns 200s, and ten rows spanning
   one bucket return ten distinct values. `processOverTime` fixed its own copy (adding to
   `$3::timestamptz`); these two still mislabel every bucket timestamp when `timescaledb` is
   absent. Unreachable on any real deploy, which is why it has survived, and why fixing it is
   a cleanup rather than a hotfix. Item 6 below covers extracting the one shared fragment.
4. **`parseRequestInfoFromMetric` cannot read 304's series names.**
   `anomaly-table-utils.ts` classifies by title prefix (`/^(Request|Transaction)\s+/i`). 109 and
   220 match and parse correctly; `Errors/sec by Response Code` falls to the legacy branch and
   uses the panel title as the transaction filter, discarding the `error_count.500` series name.
   Same shape as 301-303 today, but 304 is the first per-bucket scenario panel, so it appears in
   volume on the anomaly table.
5. **A profile SLO can target 304 with no match pattern.** The panel holds no total series, only
   `error_count.<code>`, so an SLO on it needs `matchPattern` — which is optional on all three
   DTOs, and `resolveDashboardColumns` only membership-checks the panel id. 304 could not be left
   out of `PERF_TEST_PROFILE_PANELS` (the pin test demands full equality against
   `METRIC_TYPE_PANEL_NAMES`), so the residue is inherent. Owed: a guard, or require the pattern
   in the form when the panel is 304.
6. **The TimescaleDB-or-fallback bucket CASE is now copy-pasted three times, with two casts.**
   `transactions-processor.ts` and `requests-processor.ts` cast the origin `$5::timestamp`;
   `processOverTime` casts it `::timestamptz`. The new cast is the defensible one, which is the
   problem — the three writers of a run's buckets should not compute boundaries two ways.
   Verified equal on the dev database (169 of 169 of 304's grid points coincide with panel 105's
   bucket timestamps), so this is latent, not live. Owed: extract one shared SQL fragment beside
   `samplerMetricNameSql` and settle on a cast.
7. **Nothing caps the SCENARIO dimension of panel 304's grid, and the code cap does not bound
   the intermediate.** Written rows are `codes x buckets x (scenarios + 1)`: `MAX_CODE_SERIES`
   bounds the first at 20 and `FULL_COLLECTION_TARGET_DATA_POINTS` bounds the second at ~250,
   but the third is whatever the run has — 50 scenarios is ~255 k rows, 500 is ~2.5 M, each
   carrying a 135-character `metric_name`. Separately, the cap is applied in `codes`, i.e.
   AFTER `base` and `counted` are materialised, so on the rotating-exception-text run the cap
   exists for, `|base|` is still ~`|requests_error|` and a 3 M-error run pushes that through a
   HashAggregate under the 128 MB `AGGREGATION_WORK_MEM`. The group-once rewrite removed the
   literal 2x, not the proportionality. Owed: a scenario-count guard, or apply the cap earlier.

8. **A straggler tick after completion does a full-run 304 pass.** The guard is
   `!testRun.completed`, and the scheduler ticks for ~30 s past `end_time`; such a tick has
   `completed = true`, so it runs the whole-run aggregate and upserts the full grid inside what
   is supposed to be a 60 s tick, and the tail pass then does it again. Cost, not correctness.

9. **`processOverTime` has no `panelConfigsCreated` dedupe, unlike `process()`.** Reachable only
   when a real scenario is literally named `all aggregated`, where it would emit two configs for
   one dashboard; `saveDsCompareConfigs`' `ON CONFLICT … WHERE metric_name IS NULL DO NOTHING`
   swallows the duplicate, so it is currently harmless.

10. **`unitLabel` answers `''` for the worker's own display units.** Fixed for `err/s` by
   registering it in `apps/web/lib/units.ts`; `txn/s` (panel 107), `count` and `threads`
   (301-303) are still unregistered, so `MetricsComparisonTable`'s unit set renders those
   columns with no unit at all. Pre-existing, one line each to fix the same way.

### Runs analysed before v0.2.97.17 have no statistics for the scenario-level panels (301-303)

**Priority:** P3
**Origin:** follow-up to the v0.2.97.17 fix of the P2 this replaces (2026-10-13).
**Why:** `Error Count`, `Avg Active Threads` and `Max Active Threads` hold one point per run.
Until v0.2.97.17 it was written AT `end_time`, which `RAMP_UP_EXPR` flags whenever the workload
has any ramp-down offset, so `ds_metric_statistics` held no row for them and every SLO and ADAPT
comparison on those panels silently evaluated nothing. `scenarioMetricTime` now writes the point
at `end_time - ramp_down` (inclusive boundary), and 301-303 are back in
`PERF_TEST_PROFILE_PANELS`. **Nothing backfills the runs already analysed**: a finalised run
takes the `skip` plan, so a plain re-analyse does not move the point, and the stale point at
`end_time` is only removed by the final pass's `time <> metricTime` delete, which that plan does
not reach. Measured on the dev database before the fix: every run with `ramp_down = 30` had 100%
of its 301-303 rows flagged and zero statistics rows.
**What:** a force-refetch re-evaluate per affected run recovers it. If that is too coarse for a
large history, a migration could shift the existing rows (`UPDATE ds_metrics SET time = ... WHERE
panel_id IN (301,302,303)`) — note `time` is part of the primary key and `compress_orderby`, so
that is a delete+insert on a compressed chunk, not an in-place update.

---

### Profile-provisioned SLOs come back after a delete, and can miss a scenario dashboard created late

**Priority:** P3
**Origin:** red-team review on `feat/profile-perf-test-slos` (2026-09-22, v0.2.96.6). Both
pre-existing for Grafana templates; a perf-test row fans out to N scenarios, so both now scale
with scenario count. Edits and deletes of the profile SLO itself propagate since v0.2.97.65.
**Why:** (1) a row deleted in the SUT SLO table is re-created within 2 min while any run of the
workload is inside the auto-config window (disabling it instead is the supported way out), and
provisioned rows are not marked read-only in the SUT UI, so a person's edit silently takes the row
out of profile propagation (`updated_by` is set). (2) That window is
`end_time >= now - 5 min`; a scenario dashboard written only by the analyze full pass (SUT import,
force re-fetch, a scenario first seen in the final tick) can land after the window closes when
analyze parks behind `HeavyStageMutex`, so that SUT/env/workload has no SLO until a later run.
**What:** (1) show provisioned rows as profile-owned in the SUT UI, and say there that an edit
detaches the row from its profile. (2) also select runs whose `application_dashboards`
rows were created in the last N minutes, or have `DashboardManager` enqueue auto-config after it
creates a scenario dashboard.

---

### Perf-test scenario dashboards never get their `metrics_source_id` linked

**Priority:** P3
**Origin:** found while fixing the perf-test error-rate SLO on `fix/perf-test-error-rate-slo-pooled` (2026-09-21).
**Why:** `DashboardManager.getOrCreateScenarioDashboard` inserts the `application_dashboards` row and
then upserts the `metrics_sources` row (`source_type = 'performance_test'`, `external_ref = <uid>`),
but never writes the returned id back onto `application_dashboards.metrics_source_id` — on the dev DB
all 76 perf-test dashboards have it NULL while all 76 sources exist. Anything that resolves a
dashboard's source type through that FK (the API's `findAll` artificial-row filter, `getSourceType()`
in the web) sees "no source" for these rows. `DataAggregator.pooledErrorRates` therefore resolves the
source through `(system_under_test_id, test_environment, external_ref = dashboard_uid)` instead of
the FK; once the FK is populated that lookup can become a plain join on `metrics_source_id`.
**What:** `UPDATE application_dashboards SET metrics_source_id = $id WHERE id = $dashboardId AND
metrics_source_id IS NULL` after the upsert, plus a one-off backfill migration joining on
`(system_under_test_id, test_environment, dashboard_uid = external_ref)`. Check `collectable-sources.ts`
and the web's `isArtificialDashboard` still classify the rows the same way once the FK is set.

---

### The error-rate SLO is now pinned to the transaction rollup, which has two known stale states

**Priority:** P3
**Origin:** adversarial review on `fix/perf-test-error-rate-slo-pooled` (2026-09-21, v0.2.96.1).
**Why:** `DataAggregator.pooledErrorRates` (panels 105/205, `avg` checks) reads
`test_run_transaction_stats` / `test_run_sampler_stats`, the same tables the Apdex fast path has read
since v0.2.95.25, so the SLO verdict now inherits their two residues: (a) an analysis-window change
enqueues the rollup and the re-evaluate independently (`test-runs-mutation.service.ts`), so a
`checks-evaluation` child that runs before the rollup lands judges the new window's statistics
against the old window's counts, and nothing re-runs the check when the rollup commits;
(b) a sampler half written while `requests_raw` was still ingesting is *partial*, not empty, so
`repairEmptySamplerRollup` / `ensureTransactionRollup` never fire and the 205 check is judged on an
undercount. Both fall back to the bucket mean only when the row is *absent*. Two smaller ones from the
same review: `average_all` on an error-rate panel is still an unweighted mean of the per-transaction
ratios, and on the `all aggregated` dashboard the pooled 205 figure excludes samplers outside any
Transaction Controller (the rollup drops NULL-transaction rows) while the stored series includes them.
**What:** (a) have the window-change handler enqueue the re-evaluate *after* the rollup job settles,
or make `checks-evaluation` await a `rollup-<id>` job when one is queued; (b) record the
`requests_raw` row count the rollup saw and re-run it when `getRollupStatus` finds the table has grown;
`average_all` → pool `SUM(failed)/SUM(total)` across the dashboard when the panel is 105/205.

---

### Force re-fetch deletes a run's perf-test ds_metrics even when there is nothing to rebuild from

**Priority:** P2
**Origin:** observed during /ship on `feat/adapt-impact-panels` (2026-09-17) while verifying on the dev DB.
**Why:** the analyze-path rebuild refuses to delete when the run has no `requests_raw`/`transactions`
(a SUT import without the `raw` group keeps its imported rows, v0.2.95.22), but the force-refetch
stage in `simple-orchestrate-reevaluate-batch.ts` calls `deletePerfTestMetricsForRun` unconditionally
and then finds `No requests_raw data found` / `No transactions data found`. On the dev DB that
emptied `SONAR-acceptatie-loadtest_perfana-00014` (1,954,352 rows) with nothing to put back. A
production SUT import re-evaluated with "force re-fetch" loses its only copy of the perf-test panels.
**What:** gate the force-path delete on the same "rebuildable" probe the analyze path uses (rows in
`requests_raw` or `transactions` for the run), and log a warn + skip otherwise.

---

### Four reevaluate stages render as raw ids in the progress UI

**Priority:** P3
**Origin:** red-team review during /ship on `fix/analyze-unknown-stage` (2026-08-23).
**Why:** `simple-orchestrate-reevaluate-batch.ts:279` pushes `gap-analysis`, `gap-filling`,
`force-refetch` and `statistics-recalculation` into its progress list and none of the four is in
`PIPELINE_STAGES` (`packages/shared/src/types/job-progress.types.ts`). `getStageName` falls
through to the raw id, so the UI reads "Stage 2 of 5: gap-filling". Same registry-mismatch class
as the data-sanity-check bug fixed in v0.2.74.0, one layer up.
**What:** add the four ids with human names, and type both workers' progress lists against the
registry so an unregistered id is a compile error rather than an ugly label.

---

### The data sanity check still runs after the pipeline aborts

**Priority:** P3
**Origin:** adversarial + red-team review during /ship on `fix/analyze-unknown-stage` (2026-08-23).
**Why:** under `errorHandling: 'abort'` a failure at, say, `metrics-collection` breaks the stage
loop, and `analyze.ts` then runs `DataSanityCheckPipeline` over a half-collected run and writes
its verdict unconditionally. Re-running an analysis during a Grafana outage can downgrade a
previously-good run to `valid=false` with reasons that blame data quality for an infrastructure
abort.
**What:** skip the check when `result.success` is false, or record the verdict with a qualifier
saying the pipeline did not finish.

---

### The worker has no RLS context and relies on its DB role holding BYPASSRLS

**Priority:** P3
**Origin:** the v0.2.93.1 investigation into a `control-group-statistics` statement timeout
(2026-09-02). The Postgres error context was
`where: 'PL/pgSQL function can_access_resource(uuid,uuid,text) line 4 at RETURN'` — proof that
RLS policies were being evaluated on a worker connection.
**Why:** unlike the API, the worker never runs `SET LOCAL ROLE perfana_app` and never sets the
four `app.current_*` GUCs — it has no `RlsTransactionInterceptor` equivalent. Its queries touch
`test_runs`, `application_dashboards` and `dynatrace_queries`, all of which are
`FORCE ROW LEVEL SECURITY`, so being the table owner is not enough: only a superuser or a role
with `BYPASSRLS` escapes them. Locally `DB_USERNAME=perfana` is `rolsuper=t rolbypassrls=t`, so
nothing surfaces. Deploy the worker under a least-privilege role — the normal shape on managed
Postgres, where the application user owns the tables but is not superuser — and
`can_access_resource` returns FALSE for every row, because with no GUCs set
`is_global_admin()` is false and `current_user_organizations()` is empty.
**Symptom if it happens:** not an error. `ds_control_group_statistics` comes out empty and ADAPT
reports INSUFFICIENT_DATA against a baseline that is fine — the same misleading message the
missing-`pct_agg` cause produces, so it will be misdiagnosed. Metrics collection would degrade
the same silent way.
**What to do:** either assert at worker boot that the connection can read a known
`application_dashboards` row (fail loud, the way `assertEntityColumns` does), or give the worker
a real RLS context under `perfana_system`. This is the worker-side twin of the API-key
deployment constraint already documented in apps/api/CLAUDE.md; nothing enforces either yet.

### `all_missing` / `pct_missing` are structurally unreachable

**Priority:** P4
**Origin:** adversarial review during /ship on `fix/statistics-lateral-last-value` (2026-09-02).
**Why:** in `StatisticsPipeline`, `metrics_filtered` already applies `AND m.value IS NOT NULL`, so
`n_missing` (`COUNT(CASE WHEN value IS NULL THEN 1 END)`) is always 0. Everything derived from it
is therefore constant: `all_missing` (`sa.count = sa.n_missing`) is always false, and
`pct_missing` / `missing_percentage` are always 0.0. Confirmed across all 58,319 rows currently in
`ds_metric_statistics`.
**Why it matters:** apps/worker/CLAUDE.md and the pipeline's own docblock describe `all_missing` as "every
observation in the group is NULL … ADAPT labels these incomparable", which is behaviour that
cannot occur. Anyone reasoning about missing-data handling from those docs is reasoning about a
dead branch.
**What to do:** decide which is true — either the columns are vestigial and should be dropped from
the INSERT along with their docs, or missing-data really should be counted, in which case the
count has to happen before the NULL filter rather than after it.

### The `transactions` per-run reads still take the wrong index, and it cannot be dropped

**Priority:** P3
**Origin:** slow-query investigation during /ship on `perf/live-stats-throttle-and-summary-caggs` (2026-09-22).
**Why:** `transactions` has the identical trap that migration 1811 fixed on `virtual_users`: a
per-run query with a time window takes `transactions_time_idx` and demotes `test_run_id` to a
filter. Measured on WERKNL-00012, warm: **7462 ms / 1,302,676 buffers** against **804 ms /
814,650** for the same aggregate with no time predicate. `requests_raw` is worse in kind — it
seq-scans (2453 ms vs 1017 ms). Dropping the index is NOT the fix here: it is what the
`transactions_5s` / `transactions_passed_5s` refresh policies scan (`Index Scan using
_hyper_4_566_chunk_transactions_time_idx`, 45,660 rows / 116 ms), twice a minute, ~1.49M recorded
scans against the two jobs' 74,284 + ~74,000 runs. The root cause is correlated-predicate
underestimation and `CREATE STATISTICS` does not survive on chunks — see "`virtual_users` has no
time-only index" in `apps/api/CLAUDE.md` for the full sweep.
**What to do:** nothing urgent — the biggest caller of that shape, `getSummaryTimeseries`, now
reads the CAGGs, and the remaining raw readers mostly go through the rollup tables. If it does
resurface, the candidate is a covering index on `(test_run_id, time) INCLUDE (...)` for the hot
query, weighed against the write cost on a continuously-ingested table. Measure the hot caller
first; do not drop the time index.

### `ds_metrics_time_idx` does 40k scans over 6.4 billion tuples and nobody knows whose they are

**Priority:** P4
**Origin:** same sweep (2026-09-22).
**Why:** `ds_metrics` has a default time index and no continuous aggregate over it, which is the
shape that made `virtual_users` droppable. It is NOT droppable on the evidence so far: its per-run
queries already take `uniq_ds_metrics_upsert` (an Index Only Scan with both predicates in the
`Index Cond`, because that index carries `time` fifth), yet the time index still shows 40,679
scans reading 6,375,822,490 tuples at 27% fetch. That is not application traffic — the LTTB series
query and `upsertPerfTestStatistics` carry no time predicate at all. Most likely the compression
policy walking chunks.
**Report-generator candidate REFUTED by production EXPLAIN (2026-09-23).**
`ReportDataFetcherService.getMetricsTimeSeries` was the leading suspect: the only
`ds_metrics` query in the repo that orders by raw `time`, run once per panel in a loop,
against a `uniq_ds_metrics_upsert` that carries `time` fifth. It does **not** use the
index. On WERKNL-00012 (2,742,970 rows) the plan sorts instead —
`Sort Method: external merge Disk: 122480kB` plus 104 MB and 109 MB in two workers,
12.6 s — and `ds_metrics_time_idx` appears **zero times** across the ordered, unordered
and per-panel variants. The cost crossover that local testing could not reach does not
exist at production volume either. Do not re-propose this one.

**What the same probe did surface**, and the better candidate: the three
`SELECT tr.test_run_id, MIN(m.time), MAX(m.time) FROM test_runs tr JOIN ds_metrics m …`
entries in `pg_stat_statements` (182 calls, 588 GB between them). A `MIN`/`MAX` over an
indexed column is precisely what a time index serves, and this is the stale-`ramp_up`
pre-check that already has its own entry above ("scans every `ds_metrics` chunk ever
created") — whose recorded fix, bounding it to the run's window, would remove these scans
as a side effect. Unproven: nobody has tied the 40,679 scans to it by count.
**What to do:** before anything else, confirm attribution — `EXPLAIN` that MIN/MAX query
and see whether it takes `ds_metrics_time_idx`. If it does, this item is a duplicate of
the stale-`ramp_up` one and closes with it.

### The stale-`ramp_up` pre-check scans every `ds_metrics` chunk ever created

**Priority:** P3
**Origin:** performance specialist during /ship on `perf/statistics-aggregation-timeouts` (2026-09-02).
**Why:** `findRunsWithStaleRampUpFlags` joins `ds_metrics` with no predicate on `time`, so the
planner gets no chunk exclusion and considers every chunk of the hypertable for the run. On a
deploy with years of retention that is thousands of chunk-planning steps before a row is read, and
v0.2.93.3 made it worse by replacing the early-exit `EXISTS` with an unconditional `MIN/MAX`
aggregate that runs on every statistics job.
**What to do:** bound it with `AND m.time >= tr.start_time - <margin> AND m.time <= tr.end_time +
<margin>`. Confirm first that no collected sample legitimately lands outside the run window — a
trailing scrape excluded by the bound would keep its stale flag forever — and take the margin from
the collector's step, not zero.

### `deletePerfTestMetricsForRun` locks every chunk, and the 2026-09-28 holder was never identified

**Priority:** P2
**Origin:** log investigation of `BMS-acceptatie-loadtest_perfana-00017` (2026-09-28).
**Why:** `DELETE FROM ds_metrics WHERE test_run_id = $1` carries no `time` predicate, so it takes
RowExclusive on every chunk of the hypertable instead of the run's own. Anything holding a
conflicting lock on ANY chunk blocks a delete that has nothing to do with it. Two stalls that day
on the same statement, with the worker and the API both idle and the pool at `11/11idle/0waiting`:
**238,643 ms** on 32,698 rows (`BMS-…-00017`, analyze total 247 s) and **290,980 ms** on 154 rows
(`WERKNL-acceptatie-combitest-00004`) — against **3,255 ms for 228,557 rows** on the same statement
an hour earlier. Duration is uncorrelated with row count, so it is queueing, not work. v0.2.96.18
bounds the wait at 30 s and times the three statements separately, so the next occurrence fails
visibly and names which statement; it does **not** identify the holder. Two candidates remain
unexcluded, neither visible in the worker or API logs: a second worker replica, and the TimescaleDB
job scheduler (the 02:00 compression policy is the wrong time of day, but the 15 CAGG refresh
policies are not). `perfana_compress_chunk` / `perfana_decompress_chunk` were ruled out for the
worker itself — zero such log lines all day. Note this is on the hot path for a recurring class,
not an edge case: **every aborted long test takes the rebuild path** (`tick !== final`), which is
exactly what `BMS-…-00017` was — 9000 s planned, aborted at 1196 s.
**What to do:** two independent steps. (1) Ask the deployment to set `log_lock_waits = on` and
`deadlock_timeout = 1s` on its Postgres — it logs the blocking PID and its query, costs nothing
when nothing waits, and is the only thing that names the holder. `docker-compose.infra.yml` is the
local stack and does not reach that deploy, the same footgun as `max_worker_processes`. (2) Consider
bounding the DELETE by the run's `[start_time, end_time]`, which would shrink the lock footprint
from the whole hypertable to the run's chunks and would **not** defeat the segment drop (`time` is
`compress_orderby`). That is not free and must not be done blind: a row outside the bounds would
survive the delete, and two are known to land there — the scenario-level points written at
`end_time`, and late-arriving Dynatrace rows (see `DYNATRACE_INGEST_LOOKBACK_MS`). Take the margin
from the collector's step, not zero, and prove the bound against a run of each shape first. Same
hazard and same reasoning as the stale-`ramp_up` item above; fix them together.

### Perf-test tick parity: three edges left open

**Priority:** P3
**Origin:** adversarial review during /ship on `feat/perf-test-tick-parity` (2026-09-13).
**Why:** v0.2.95.23 makes the live ticks write the analyze-time rebuild's shape and skips the
rebuild when they did. Three edges were seen and deliberately left:

1. **The tick size is re-derived from `planned_duration` on every tick**, and the keep-alive
   handler writes that column on every post. A client that changes it mid-run leaves rows on
   two grids; when the sizes are multiples (60 s then 15 s) the grid probe passes and the mixed
   run ships as final. Pin the size at the first tick (a column on the perf-test status row)
   rather than re-deriving it.
2. **The writers' bucket origin is `$5::timestamp`** (the session-zone trap already filed
   above) while the grid probe is timestamptz-only. A non-UTC worker with a bucket size that
   does not divide its offset (420 s on a >25 h run) fails the probe and rebuilds on every
   analyze — the safe direction, but the feature is then off. Fixing the writers to
   `::timestamptz` closes both items at once; it changes `timestep` on non-UTC deploys.
3. **The scenario processors scan `requests_error` / `virtual_users` from `start_time` on
   every tick** (cumulative by design). O(rows) per tick on an error-heavy run; keep running
   (sum, count, max) per scenario in the interim point if it ever shows on the analyze slots.

### A full perf-test collection is not atomic, and now fails wider

**Priority:** P3
**Origin:** adversarial review during /ship on `perf/perf-test-metrics-sql-insert` (2026-09-10).
**Why:** `PerformanceTestMetricsPipeline.execute` deletes the run's `ds_metrics` and then rebuilds
them, with no transaction around the pair. That was already true — the old code's DELETE was
followed by up to six concurrent batch INSERTs, any of which could fail — but the window widened
when the DELETE moved ahead of the requests/transactions processors: a statement timeout on the
aggregate, or a bind failure, now leaves the run with **zero** perf-test metrics rather than
partial ones. The catch block returns `{ success: false }` and nothing rolls back.

It is recoverable — the metrics are derived from `requests_raw`/`transactions` and a re-analyse
rebuilds them, and `analyze.ts` now genuinely fails the job so the retry policy fires — so this is
a widened blast radius, not a new class of loss. It stops being recoverable for a run whose source
tables have aged out of retention, which is the same shape as the `EXISTS` probes guarding
`StatisticsPipeline`'s DELETE and `repairEmptySamplerRollup`.
**What to do:** wrap the DELETE and all four processors in one `dataSource.transaction`. The
processors only ever call `.query`, so the change is to widen their constructor parameter from
`DataSource` to a minimal `{ query(sql, params?) }` and hand them the transaction's
`EntityManager`; the statistics upsert stays outside, after the commit, since it only reads back
what was written. Deliberately not done in the rewrite itself — it is a three-file change that has
nothing to do with the OOM, and doing both at once would have made the real-data diff harder to
attribute.

### `ds_metrics.timestep` depends on the writer's session TimeZone

**Priority:** P3
**Origin:** verifying the perf-test SQL rewrite against production data on the dev database
(2026-09-10) — a byte-for-byte diff of old vs new output came back with every one of 2,453,228
rows differing in `timestep` and nothing else.
**Why:** both perf-test aggregates compute
`FLOOR(EXTRACT(EPOCH FROM (bucket_time - $5::timestamp)) / $4)::integer as timestep`, where `$5`
is the run's `start_time`, a **timestamptz**. The `::timestamp` cast drops the zone using the
session's `TimeZone`, while `bucket_time` keeps it — so the subtraction is off by the session's
UTC offset and `timestep` shifts by `offset / bucket_size` buckets. Measured: a worker in
Europe/Amsterdam and a session in UTC produced timesteps 240 apart on a 30 s bucket (7200 s / 30).
The same expression is in `requests-processor.ts` and `transactions-processor.ts`; it predates the
rewrite and was not changed by it.

Nothing has broken visibly because `timestep` is only ever compared within a run, and in practice
every writer for a given run is the same container with the same `TimeZone`. It stops being true
the moment two writers disagree: a worker redeployed with a different `TZ`, an operator backfill
run from a laptop, or a deploy that moves across a DST boundary — after which a run's incremental
rows and its final full-collection rows carry different origins for the same instant. The
`time_bucket` origin has the same cast and the same exposure, but is harmless when the shift is a
whole multiple of the bucket size (it was, in the measurement above) and silently re-grids the
whole run when it is not.
**What to do:** drop the cast — `bucket_time - $5::timestamptz` — in both processors, and decide
what to do about existing rows. A rewrite is not obviously worth it: correcting stored `timestep`
means recomputing it per run against the origin the writer actually used, which is not recorded.
Check who reads the column before spending anything on it; if nobody does beyond ordering within a
run, fixing the expression and leaving history alone is enough.

### `StatisticsPipeline.test.ts` repeats the same four-line mock chain 35 times

**Priority:** P4
**Origin:** maintainability specialist during /ship on `perf/statistics-aggregation-timeouts` (2026-09-02).
**Why:** every test builds the aggregation mock chain inline, so adding or removing one query in
the pipeline is a 35-site hand edit — paid twice already in v0.2.93.3 (dropping the expected-rows
count, then adding `set_config`). The file already has the right abstraction: `aggregationMocks()`,
used by only the handful of tests in the `ramp_up refresh` describe block.
**What to do:** hoist `aggregationMocks()` to the top-level describe, parameterised on the deleted
and actual counts, and replace the inline copies. Pure test refactor, no behaviour change.

### `StatisticsPipeline` reads 34 GB per run — estimate half done, scan half open

**Priority:** P3 (was P2 — the estimate half shipped in v0.2.94.6)
**Origin:** performance investigation following /ship on `perf/adapt-disable-jit` (2026-09-04).
**Why:** recalculating statistics for one 20,598-metric run measured 157 s, reading 4,171,222 blocks
(~34 GB) and spilling 5.2 GB of temp. Two independent causes:

1. **A 408x group-count misestimate forces a disk sort.** 8,404,581 estimated groups against 20,598
   actual. The planner sizes the hash table off that, picks a sort, and spills. `work_mem` cannot
   fix it — the choice is made on the estimate.
2. **A 33 GB seq scan of the uncompressed chunk.** `_hyper_1_113_chunk` held 82.5 M rows over 7 days;
   the run's 20.65 M are 25% of it and scattered (`correlation` on `test_run_id` -0.027, because
   concurrent runs interleave). At that selectivity a seq scan is correct and no index helps.

**DONE in v0.2.94.6** for cause 1 (`1801000000000-AddDsMetricsGroupKeyStatistics`): one
`CREATE STATISTICS (ndistinct)` on the `ds_metrics` **parent** plus a daily `ANALYZE` job. Measured
on the real join-bearing query: estimate 741,991 -> 21,372 against 17,882 actual. An earlier draft
put the objects on chunks and was provably inert on that query — the joins block chunkwise
aggregation, so the estimate is made at the parent. See apps/worker/CLAUDE.md.

**Still to verify on production:** that the `external merge Disk:` sort actually disappears. The
estimate is fixed and measured, but the resulting plan switch was only ever inferred, and a dev
database reproduces the estimate and not the spill.

**Still open — the 33 GB scan (cause 2).** No code fix; it self-heals when the chunk compresses
(`compress_after` 7 days). Only runs 0-14 days old are affected, since `chunk_time_interval` is also
7 days so two chunks are uncompressed at any time.

**Explicitly ruled out:** adding a time bound (`m.time BETWEEN tr.start_time AND tr.end_time`).
Measured — identical `Rows Removed by Filter` (61,890,539) and 9 s *slower*. `test_run_id = X`
already selects exactly the run's rows. NOTE: that measurement was taken under 7-day chunks, where
the run sits inside one chunk and exclusion buys nothing. If the chunk interval is ever reduced,
re-measure — the conclusion does not carry over.

**Scope:** the pipeline runs only in `force` / `missing-data` refresh modes, gated on
`testRunsWithNewData > 0` (`simple-orchestrate-reevaluate-batch.ts:516,719`). A plain re-evaluate
never pays it.

### Decide whether to reduce `ds_metrics` chunk_time_interval from 7 days

**DONE in v0.2.95.17** (`1804000000000-ChunkIntervalAndChunkCompressionWrappers`): 1-day chunks on
`ds_metrics` and `requests_raw`, plus `max_locks_per_transaction=256` in `docker-compose.infra.yml`.
Forced by production on 2026-09-11: 227 GB of 228 GB on disk was the two open 7-day chunks, at
~16 GB/day of ingest (the compressed history averaged 1.4 GB/day). The same migration ships the
`SECURITY DEFINER` decompress/compress wrappers, so the worker can finally decompress (it never
could — `must be owner of hypertable`). Retention on `ds_metrics` is still undecided.

**`compress_after` 7 days → 2 days on `ds_metrics`: DONE in v0.2.95.18** (migration 1805, first run
at the next 02:00 UTC or `DS_METRICS_COMPRESS_INITIAL_START`). It refuses without the 1804 wrappers
but cannot prove they work on the deploy: **merge only after** an analysis-window change on a
run older than 7 days succeeds on production. Still to do under 1-day chunks: re-measure the
"time bound buys nothing" conclusion above — it was taken when a run sat inside one chunk.

**Original analysis (2026-09-04):**

**Priority:** P3
**Origin:** split out of the v0.2.94.6 work after adversarial review (2026-09-04).
**Why:** the active chunk was 79 GB / 82.5 M rows against `shared_buffers` of 4 GB, giving a 4.4%
buffer hit ratio (194,290 hits vs 4,171,222 reads) on the aggregation scan. Smaller chunks are the
only lever that reduces how much has to be read, since the run's rows are scattered and no index
helps. 1 day would give ~11 GB chunks at the measured ~11.3 GB/day, a ~7x smaller scan.

**Why it was NOT shipped with the statistics fix:**
- **Unbounded growth.** There is no retention policy on `ds_metrics` (the only `add_retention_policy`
  calls are 90 days on the 15 CAGGs). 7 days -> 1 day takes ~52 chunks/year to ~365, each with its
  indexes and compressed counterpart. `max_locks_per_transaction` is at the default 64.
- **No query can exclude chunks.** The hot `ds_metrics` paths all filter on `test_run_id` with no
  time predicate (`StatisticsPipeline`, `metrics.service.ts` panel render,
  `DataSanityCheckPipeline`, `PerformanceTestMetricsPipeline` DELETE, the reevaluate orchestrator,
  the SUT delete handler), so every one plans and locks every chunk. Planning cost was never
  measured.
- **Background workers are already starved.** ~36 TimescaleDB jobs against a default
  `timescaledb.max_background_workers` of 16, and the compression policy already logs 21
  `failed to start job`. 1-day chunks multiply compression-policy invocations 7x.
- **It is a one-way ratchet.** A revert restores the setting, not the chunks it created.

**What to do:** measure planning time on the panel-render path across a few hundred chunks before
changing anything, and pair any reduction with a retention policy and a `max_background_workers`
raise. The genuine win on the other side: `decompressChunksForRange` and the per-run bounded ramp-up
`UPDATE` both get *better* with narrower chunks (less collateral decompression).

### Heavy-stage serialisation follow-ups (v0.2.95.17)

**Priority:** P3
**Origin:** /ship review of `fix/heavy-stage-mutex` (2026-09-11). Rollout plan with timings:
`docs/superpowers/plans/2026-09-11-heavy-stage-mutex-rollout.md`.

- **Parked-ceiling abort cannot remove an `active` child.** `waitForJobs` gives up after 1 h of
  parked time and calls `job.remove()`, but BullMQ refuses `remove()` on a locked (active) job —
  a child parked behind the heavy-stage mutex is `active`. It later acquires the lock and runs the
  stale stage unobserved. Pre-existing shape for running children; needs a cancel flag the child
  polls before taking the lock.
- **API guard: never let a `waiting` frame replace an `active` scope entry** in
  `JobProgressService.handleProgressEvent`, and have `useJobProgress` ignore a `waiting` frame for a
  different run while it holds an `active` one. `QueuedJobAnnouncer` already skips runs whose
  scope lock is held, so this is belt-and-braces.
- **Measure planning time on the panel-render path (`metrics.service.ts`) against ~365 chunks**
  before the deploy gets there (about a year at 1-day chunks), and re-measure the "time bound
  buys nothing" conclusion above under 1-day chunks.
- **`QueuedJobAnnouncer` runs per worker replica** (N publishes per job per 30 s). Add a leader
  key when there is more than one replica.
- **No fairness in `HeavyStageMutex`.** `SET NX` polled every 5 s; whoever's timer fires first after
  a release wins, and each analyze job acquires three times. Under a burst of finished runs a
  re-evaluate child can lose every poll for an hour. Upgrade path: a FIFO ticket (`INCR` + serving
  counter) behind the same TTL'd holder key. Trigger: `stayed queued behind` in the log.
- **Legacy 7-day chunks make every first decompression slow** (~10 GB of row store each, 540 s
  cap, measured ~3 min per 7.7 GB locally). They age out only when nothing re-analyses them; a
  one-off `compress_chunk` after splitting is not possible. Accept, or hand-migrate the data of
  the busiest week into 1-day chunks (decompress → `CREATE TABLE ... AS` → reinsert) if the
  first re-evaluates on production keep hitting the cap.
- **Do NOT switch `ds_metrics` to a metric-first `compress_orderby`.** Measured 2026-09-11 on a
  2.45 M-row run: 8x faster single-series reads (2 ms vs 15–18 ms) and 30 % smaller, but 1.7x
  slower whole-run aggregation and 15x slower time-bounded reads (261 ms vs 18 ms), which the
  ramp-up refresh and decompression bounds use. Per-series reads on compressed runs are 15–18 ms
  on that run thanks to the bloom sparse index on `metric_name`; revisit only if a chart shows
  hundreds of ms per series on production.
- **A removed queued job shows "Queued" for up to 5 min.** The announcer's record has the 5 min TTL
  and nothing else clears it; `useJobProgress.isRunning` gates the analyze buttons meanwhile.

### The 2.5M ADAPT plan cost that triggers JIT may be an ANALYZE artifact

**Priority:** P3
**Origin:** adversarial review during /ship on `perf/adapt-disable-jit` (2026-09-04).
**Why:** `jit=off` in `AdaptPipeline` treats the symptom. The reason JIT fired at all is the
estimated plan cost of 2,561,177, and that estimate may be manufactured: `createTempConfigCache`
(`apps/worker/src/pipelines/helpers/adapt/compare-config-cache.ts`) creates and populates
`temp_config_cache` with no index and no `ANALYZE`, and `buildAdaptResultsSQL`
(`helpers/adapt/results/sql-builder.ts`) LEFT JOINs it four times. A table with no statistics
joined four ways is a standard way to inflate a cost estimate.
**What to do:** add `ANALYZE temp_config_cache` after the populate and re-`EXPLAIN`. If the cost
drops below `jit_above_cost` (100,000 on the deploy measured), the `jit=off` line becomes a
no-op belt-and-braces rather than the fix. Note what is ALREADY known: indexing + ANALYZE does
*not* speed up the join itself — measured 150 ms vs 176 ms on a standalone repro, the planner
hash-joins it fine either way. The open question is only whether it changes the COST ESTIMATE,
which was never tested. Three of the four joins are also dead on current data (metric-level and
dashboard-level configs are 0 rows, and `cfg_dashboard` / `cfg_global` can never match because
`ds_compare_config.panel_id` and `application_dashboard_id` are NOT NULL; since v0.2.97.122
`createTempConfigCache` copies rows as stored rather than skipping a `global` key) — worth deleting
regardless.

### The ADAPT upsert rewrites every result row even when nothing changed

**Priority:** P3
**Origin:** performance investigation during /ship on `perf/adapt-disable-jit` (2026-09-04).
**Why:** with JIT disabled the `ds_adapt_results` upsert is still ~8s of the ~13s ADAPT statement.
`EXPLAIN (ANALYZE, BUFFERS)` on a 20,598-metric run reports `Tuples Inserted: 0`,
`Conflicting Tuples: 20598`, `width=4080` — every re-evaluate rewrites the whole result set as
UPDATEs, ~84 MB of wide jsonb, at ~94 buffers per row. `ds_adapt_results` is 975 MB for 161,661
rows (6.3 KB/row), so the jsonb columns are TOASTed and each row update touches several pages plus
three index updates. Re-evaluating a run whose inputs are unchanged does the same work as the first
evaluation.
**What to do:** measure first — how many rows actually change value on a typical re-evaluate. If it
is a small fraction, add a `WHERE` clause to the `DO UPDATE` (`ds_adapt_results.conclusion IS
DISTINCT FROM EXCLUDED.conclusion OR ...`) so unchanged rows are skipped. Note that `checks`,
`thresholds` and `conditions` are regenerated jsonb and may not compare equal even when
semantically identical; compare the fields that matter, not the whole row. Also worth pricing:
several of the stored jsonb columns are derivable and may not need storing at all.

### The ADAPT trigger fires twice per upserted row

**Priority:** P4
**Origin:** performance investigation during /ship on `perf/adapt-disable-jit` (2026-09-04).
**Why:** `auto_mark_fresh_on_analysis` is `BEFORE INSERT OR UPDATE ... FOR EACH ROW` on
`ds_adapt_results`. `ON CONFLICT DO UPDATE` runs the BEFORE INSERT trigger, then the BEFORE UPDATE
trigger, so a 20,598-row upsert fires it 41,196 times — measured at 676 ms with JIT off (3,245 ms
with JIT on, since its expressions were being compiled too). Small next to the upsert itself, but
it scales with the same row count and is pure overhead on the insert half, whose `NEW.is_stale =
false` assignment the update half immediately redoes.
**What to do:** low value on its own; fold into the upsert work above, since skipping unchanged
rows removes most of these calls for free.

### A rollup job stuck in BullMQ's failed set silences the read-path repair

**Priority:** P3
**Origin:** /ship review on `fix/sampler-rollup-empty-repair` (v0.2.94.2, 2026-09-03).
**Why:** `repairEmptySamplerRollup` re-enqueues `transaction-stats-rollup` under a fixed jobId so
repeated row expands coalesce into one job. If that job exhausts its retries it stays in the failed
set under the same id, and every later `add` is a silent no-op — the run keeps serving row expands
from the CAGG path (95 ms warm / 737 ms cold against 0.95 ms) with nothing in the log saying the
repair stopped firing. The `statistics-calculation` escape hatch has the same shape and solved it by
not retaining the job record after it settles.
**What to do:** either drop the failed job record when the repair re-enqueues (matching
`enqueueStatisticsCalculation`), or log at warn when the probe says repairable and `queue.getJob`
finds an existing failed job, so the state is visible instead of silent.
**Where:** `apps/api/src/modules/test-runs/services/test-runs-performance-query.service.ts`
(`repairEmptySamplerRollup`) and `apps/api/src/modules/data-science/services/bullmq-client.service.ts`
(`enqueueTransactionStatsRollup`).

### Workload-level Apdex counts a multi-scenario transaction once per scenario

**Priority:** P2
**Origin:** /ship adversarial + red-team lanes on `perf/pipeline-quick-wins` (v0.2.95.32, 2026-09-17);
pre-existing behaviour, deliberately left unchanged in a perf PR.
**Why:** `evaluateWorkloadLevelApdex` iterates `getTransactionsWithScenarios`, which is DISTINCT
`(transaction_name, scenario_name)`, but both the old per-transaction rollup query and the new bulk
one (`calculateApdexFromRollupBulk`) answer per **name** — the join has no scenario predicate. A
transaction that runs in two scenarios therefore contributes the same name-wide counts twice to
`totalSatisfied/Tolerating/Frustrated/Count`, the overall workload score and `failedTransactions`,
and each per-scenario `transaction_results` row claims a scenario-specific Apdex that is really the
name-wide figure. `test_run_transaction_stats` is keyed by `(test_run_id, transaction_name,
scenario_name, ramp_up_excluded)`, so the per-scenario rows already exist. Verdicts are unchanged
from what production reports today; the dev database has no multi-scenario name to show the size
of the error.
**What to do:** unnest `(transaction_name, scenario_name, threshold_ms)` triples, join on
`s.scenario_name` (the rollup stores `''` for NULL; `getTransactionsWithScenarios` maps that to
`'default'`), `GROUP BY` both, key `rollupHits` by name+scenario, and give the raw-scan fallback the
same scenario predicate. Prove it on a multi-scenario run before and after, since it moves SLO
verdicts.
**Where:** `apps/worker/src/pipelines/checks/ApdexCalculator.ts` (`evaluateWorkloadLevelApdex`,
`calculateApdexFromRollupBulk`, `calculateApdexRaw`).

### Apdex floor: the rollup and raw paths disagree on the window, and "nothing evaluated" reads as passed downstream

**Priority:** P3
**Origin:** /ship adversarial lane on `feat/apdex-min-samples` (v0.2.95.34, 2026-09-17); two
pre-existing divergences that the sample floor promotes from a nudged score to a changed verdict.
**Why:** (1) The rollup fast path answers from the `ramp_up_excluded` row, which spans
`[start+ramp_up, end-ramp_down)` and is omitted when empty (a miss), while the raw fallback in
`calculateApdexRaw` applies only the start cutoff (`loadTestRunForChecks` does not load `ramp_down`)
and drops `response_time IS NULL` rows the rollup's `COUNT(*)` keeps. A transaction with 45 samples
in the window and 10 in the ramp-down band is "Too few" from the rollup and evaluated from the raw
scan; the raw path is reachable (rollup never written, `sp_apdex_rollup` failure, pre-#298 row).
(2) A run whose every SLO is `meets_requirement: null` (all below the floor) is `valid`, the
consolidated result reads `meetsRequirement: true`, and Slack/Teams and the dashboard announce
"SLOs Passed"; only the per-row chips and the checker message say nothing was judged.
**What to do:** (1) load `ramp_down` in `loadTestRunForChecks` and bound the raw scan by both
offsets, and either keep NULL `response_time` rows out of the rollup's `total_count` or count them
in the raw `observed_count` — pick one and pin it with a test on both paths. (2) carry a
"not evaluated" tri-state into `consolidated_result` (or count nulls there) so the message builders
can say "N SLOs not evaluated" instead of "Passed".
**Where:** `apps/worker/src/pipelines/checks/ApdexCalculator.ts` (`calculateApdexRaw`,
`calculateApdexFromRollupBulk`), `apps/worker/src/pipelines/ChecksPipeline.ts`
(`loadTestRunForChecks`, `updateConsolidatedResult`),
`apps/api/src/modules/notifications/message-builders/*.message-builder.ts`.

### The full Dynatrace collection materialises every point of the run before its first INSERT

**Priority:** P3
**Origin:** /ship performance lane on `perf/pipeline-quick-wins` (v0.2.95.32, 2026-09-17).
**Why:** `DynatracePipeline.storeMetricsDocuments` now reshapes every `PanelMetricsDocument` point
into a 19-field `FlattenedMetricRecord` and hands the whole array to
`MetricProcessor.upsertMetricsToDatabase`, which dedupes and batches it. The documents stay alive
beside the flat copy, so a large full collection (50 queries x 30 entities x 180 min ~ 270 k points)
holds ~80-100 MB more heap than the per-row loop it replaced, on a worker with a 2 GB heap. The
batching itself (200 rows per statement, one transaction) is the win and stays.
**What to do:** let `upsertMetricsToDatabase` take an iterable and flatten per document inside the
batch loop, or add an overload that takes the documents and flattens ~200 records at a time inside
the existing transaction. Keep the conflict-key dedupe: it has to see the whole set (or at least a
document's worth) to stay last-wins.
**Where:** `apps/worker/src/pipelines/DynatracePipeline.ts`,
`apps/worker/src/pipelines/helpers/incremental/metric-processor.ts`.

### Performance Analysis Apdex is still computed partly over failed executions

**Priority:** P3
**Origin:** fixing "a 100%-failing transaction reads Excellent" (2026-09-22, v0.2.96.7).
**Why:** the card's Apdex comes from `apdexScoreSql`, and four of its eight call sites feed it
the **all-rows** sketch (`pct_agg` / `rollup(trss.pct_agg)`) rather than the success-only
`pct_agg_passed` the four CAGG sites use. Failed executions are usually fast, so their response
times land in the satisfied bucket. v0.2.96.7 suppressed the two cases where that is
unambiguously wrong — no successful executions at all, and fewer than 50 — but a transaction
that failed, say, 90% of its executions still shows a rating lifted by the 90%.
**What:** switch the four `pct_agg` sites to `pct_agg_passed` and divide by `passed_count`, or
pool the per-bucket counts the way `DataAggregator.pooledErrorRates` does. The blocker is rows
written before #298, whose `pct_agg_passed` is NULL: `approx_percentile_rank` over a NULL digest
COALESCEs to 1.0, so the guard has to be `passed_count > 0 AND pct_agg_passed IS NOT NULL` and
the fallback for an un-re-rolled-up run decided deliberately (N/A regresses old runs' display).
**Where:** `apps/api/src/modules/test-runs/services/test-runs-performance-query.service.ts`
(`apdexScoreSql` and its call sites at the transaction rollup, the sampler rollup, the two raw
scans and the run-sampler rollup CTE);
`apps/web/app/test-runs/[id]/components/performance-analysis/utils/performance-formatters.ts`
(`apdexRating`, which would then have less to suppress).

### Trend SLO: floors are constants, the stored result does not say which floor applied, and the worker has no boot-time column check

**Priority:** P3
**Origin:** pre-landing review during /ship on `feat/trend-slo` (2026-09-21, v0.2.96.4).
**Why:** `DataAggregator` leaves a series unjudged when `|r| < TREND_MIN_CORR` (0.5) or
`count < TREND_MIN_POINTS` (10). Both are module constants, so a tenant with sparse or noisy
series cannot tune them per SLO, and — unlike the Apdex floor, which writes `min_samples` into
`check_results.requirement` — a stored trend result carries only `trend_corr`, not the floor it
was judged against, so the web tooltip has to stay generic. Separately, the worker's
`StatisticsPipeline` INSERT and `DataAggregator` SELECT name `trend_pct_per_hour`/`trend_corr`
with no boot-time probe: a worker rolled before migration 1809 fails every
`statistics-calculation` and `checks-evaluation` with 42703 until the migration lands; the API
has `assert-entity-columns` for this, the worker has nothing.
**What:** add `trend_min_corr` / `trend_min_points` to `benchmarks` (nullable, COALESCE to the
constants, same SUT-transfer caveat as `apdex_min_samples`) and expose them in both SLO dialogs;
write the applied floors into `requirement` so the UI can say which one fired; wire a worker
boot-time column assertion mirroring `apps/api/src/common/db/assert-entity-columns.ts`. Also
still open: `GET /metrics/ds-metric-statistics` default `evaluateType` list
(`metrics.controller.ts`) does not include `trend`. (The series chart's fitted line shipped in
v0.2.96.8.)
**Where:** `apps/worker/src/pipelines/checks/DataAggregator.ts`, `RequirementChecker.ts`,
`apps/api/src/modules/benchmarks/services/benchmark-mutation.service.ts`,
`MetricSeriesStatusChip.tsx`, `apps/worker/src/index.ts`.

### The trend chart's fitted line is normalised by the chart's own mean, not the worker's

**Priority:** P3
**Origin:** red-team and adversarial review during /ship on `fix/trend-slo-chart-readable`
(2026-09-22, v0.2.96.8).
**Why:** `buildTrendLineTrace` draws the stored `%/h` against the mean of the CHARTED points.
The worker normalised by `AVG(value)` over `ds_metric_statistics` (non-null, `ramp_up = false`,
org-scoped dashboards). The two populations differ whenever `/metrics/ds-metrics/:id/:panelId`
LTTB-downsamples (past 4000 points, which also drops `ramp_up` entirely). `%/h` is scale-free and
anchoring on the charted mean is what keeps the line inside the cloud the reader sees, so the
drawn line is right for the drawn data — but the absolute ms/hour it implies can differ from the
figure the SLO was judged on, and nothing says so. Related: that endpoint hardcodes
`metricName: undefined` (`metrics.controller.ts`), so a trend chart showing ONE series still
fetches and downsamples every series on the panel, spending the 4000-point budget as
`max(10, 4000/metricCount)` per series. On a 400-series panel that leaves 10 points each, and a
window filter can cut that to fewer than two — the fit line then silently does not render.
**What:** thread the resolved target through as `metricName` so a single-series chart spends the
whole budget on it; and either return the worker's normalisation base alongside the target so the
chart can use the same denominator, or mark the line approximate when the populations cannot be
shown to match.
**Where:** `apps/web/app/test-runs/[id]/components/service-level-objectives/utils/slo-chart-utils.ts`,
`apps/api/src/modules/metrics/metrics.controller.ts`, `metrics.service.ts`.

### A trend chart can show a stale %/h against a freshly-changed analysis window

**Priority:** P3
**Origin:** adversarial review during /ship on `fix/trend-slo-chart-readable` (2026-09-22).
**Why:** `PUT /test-runs/:id/analysis-time-range` writes the offsets synchronously and
re-evaluates asynchronously. Between the two, `check_results.targets[].value` still holds the
`%/h` fitted under the OLD offsets while the chart filters points with the NEW ones, so the drawn
line is reconstructed over a different population than the slope was fit over. No field on
`CheckResult`/`CheckResultTarget` records which offsets were in force, so there is no cheap
client-side guard.
**What:** record the offsets (or an evaluation timestamp) on the stored result so the chart can
suppress or mark the fitted line while it is stale.
**Where:** `apps/worker/src/pipelines/checks/`, `apps/web/.../useSLOMetricsChart.ts`.

### User-derived metric names are interpolated unescaped into Plotly hovertemplates

**Priority:** P3
**Origin:** adversarial and red-team review during /ship on `fix/trend-slo-chart-readable`
(2026-09-22).
**Why:** four builders in `slo-chart-utils.ts` (`buildBarTrace`, `buildLineTrace`,
`buildRequirementTrace`, `buildTrendLineTrace`) interpolate the series name straight into a
`hovertemplate` that Plotly renders as pseudo-HTML. The names come from JMeter/Gatling output, so
they are authored by whoever wrote the load-test script. **This is not an XSS hole:** Plotly's
`sanitizeHref` whitelists protocols (`PROTOCOLS = ['http:','https:','mailto:','',undefined,':']`
in `lib/svg_text_utils.js`), resolving both the raw and the `encodeURI(decodeURI())` form, so
`javascript:` is rejected. What does get through is markup — `<b>`, `<br>`, and `http(s)` links —
so a crafted sampler name can restyle a hover label or put a clickable external link in it.
**What:** pass the name via `customdata` + `%{customdata}` (which Plotly text-escapes) rather than
string-interpolating it, at all four sites at once.
**Where:** `apps/web/app/test-runs/[id]/components/service-level-objectives/utils/slo-chart-utils.ts`.

## First-row selection

A sweep on 2026-09-30 (four parallel audits over `apps/api`, `apps/worker`, `apps/grafana-sync`,
`packages/shared`, `apps/web`) found ~30 instances of one bug class: code picks index 0 /
`LIMIT 1` / `take: 1` / the first `.find()` hit out of a collection that can legitimately hold
more than one row, with no `ORDER BY` and no scoping predicate. Three recurring false premises
underneath it: **"a name is unique"**, **"a uid is unique"**, **"there is one instance"** — the
schema guarantees none of them.

Two were fixed in v0.2.96.25 (the Grafana dashboard-by-uid cluster, and
`findDashboardByLabel`); v0.2.96.23 and v0.2.96.24 fixed two more. The rest are below.

**Priority note:** there are no multi-organization production deployments yet (confirmed
2026-09-30), so everything whose trigger is "two organizations" is P3 housekeeping rather than
urgent — but it has to be closed *before* the first multi-org deploy, not after. Items whose
trigger is "two Grafana/Dynatrace instances" or "two workloads" are live today: the dev database
has 3 Grafana instances, 2 Dynatrace configs and 20 duplicated dashboard uids.

### Multi-instance: live today, no second organization needed

**Priority:** P2

- `apps/worker/src/pipelines/MetricsPipeline.ts:222` — Grafana collection loops over every
  instance (`groupPanelsByGrafanaInstance`) but stamps `ds_metric_collection_status` with
  `getGrafanaInstanceId()`, the cached singleton. On a run whose dashboards live on instance B
  that writes a status row for the wrong source: the orphan sweep deletes it each analyze,
  instance B's row never reaches complete, and `calculateCoverage` divides by a source that can
  never finish — issue #21's symptom with a cause not yet listed there. `IncrementalMetricsPipeline`
  already does this correctly with a per-job instance id; copy that.
- `apps/api/.../test-runs-data-sources.service.ts:513, 622, 693` — `tracingServices[0]`.
  `loadTracingServices` filters by SUT and loosely by environment, never by workload, and the
  unique key is `(sut, env, workload, tracing_instance_id)`. Slow traces, error traces and trace
  detail all query whichever Tempo came back first. Route them through the hierarchical
  `findTracingService` the same module already has.
- `apps/api/src/repositories/tracing-service.repository.ts:36-41, 121` — the read ignores
  `tracing_instance_id`; worse, `createOrUpdate` calls `findByExactMatch` without it, so
  configuring a **second** tracing instance for one scope overwrites the first row instead of
  inserting the second the unique index was designed to allow.
- `apps/api/.../dynatrace.service.ts:559-565` — `GET /dynatrace/entities` without a
  `dynatraceConfigId` falls back to `configs[0]` from the **unfiltered** `repository.findAll()`
  (`order: { host: 'ASC' }`), and uses that config's decrypted `apiToken`. The stale comment
  above it still says the entity has no `organization_id`; it has been NOT NULL since Phase 4.
  Make the parameter required, or resolve it from the caller's org and refuse when ambiguous.
- `apps/api/.../dynatrace.repository.ts` — the `SELECT id FROM grafana_instances LIMIT 1` inside
  `ensureArtificialDashboardExists` (cited by statement, not line: this file moves).
  Already filed under `## Dynatrace`; listed here so the class is complete in one place.
- `apps/web/.../useGraphsPresets.ts` — genuinely blocked: `SeriesConfig` is a **persisted** preset
  shape with no instance field, so scoping it means migrating stored presets.
- `apps/web/.../useBenchmarkForm.ts` — **cheap, not blocked.** `apps/settings/profiles/[id]/page.tsx`
  already holds `grafanaData.instances` and passes them to the sibling `DashboardFormDialog` on the
  line above `BenchmarkFormDialog`; it is one prop to thread, then resolve `grafanaLabel` → id. Copy
  `useDashboardManagement` (fetch per instance, match on `d.id`) rather than `useDashboardForm`'s
  `availableInstances.find(i => i.label === ...)`, which is itself a first-match on a label column
  with no unique constraint.
  Both log the ambiguity today rather than hiding it.
- `apps/web/.../useDynatraceEntityMappings.ts:231` — `setSelectedInstance(data[0].id)` on the
  deep-links config tab. Default to the instance this SUT's existing mappings already reference.
- `apps/api/.../metrics-sources.service.ts:160-180` — resolves a metrics source by
  `external_ref = <dashboard uid>` with no SUT/environment/workload predicate, then `.getOne()`.
  `application_dashboards.metrics_source_id` is the correct single-valued link and is right there.
- `apps/api/.../benchmark-tag.helper.ts:76-83` — looks an application dashboard up by
  `(sut, env, dashboard_uid)`, two columns short of the unique key, then inherits its tags. Tags
  drive notification routing. Use the `application_dashboard_id` the benchmark already carries.
- `apps/web/.../edit-slo/hooks/useEditSLOForm.ts` — `availableDashboards.find((d) => d.dashboard_uid === benchmark.dashboard_uid)`,
  a first-match over a list that can hold the same uid on two instances. The panel-fetch half of
  this file WAS fixed in v0.2.96.25; only this match remains, and note the fix made it quieter —
  the instance it picks is now forwarded, so the scoped query returns one row and the ambiguity
  warning never fires.
- `apps/web/components/reports/report-generation/MetricSelectionCascade.tsx:158` — the same
  label-is-unique assumption in the report cascade.
- `apps/api/.../dynatrace.repository.ts:88-102` — `ensureMetricsSourceExists` reads back with 5
  of the upsert's 6 conflict columns (`displayName` omitted), so renaming a Dynatrace config
  leaves two rows and the read-back picks arbitrarily.

### Batch jobs where one run stands in for a heterogeneous set

**Priority:** P2

- `apps/worker/.../adapt/results-processor.ts:106, 343` — `testRunInfo[0]` after a
  `SELECT DISTINCT sut, env, workload`; the `DISTINCT` is itself the admission that the batch can
  span scopes. One arbitrary workload's compare-config cache is then applied to every run:
  wrong thresholds, wrong `minSampleCount`, wrong ignore rules, plausible-looking verdicts.
- `apps/worker/.../simple-orchestrate-reevaluate-batch.ts:410` — the `sut:env:workload` scope
  lock is taken from `testRunIds[0]`, so runs from other workloads in the batch execute with **no**
  lock, which is exactly the contention the lock exists to prevent.
- `apps/api/.../bullmq-client.service.ts:346-352` — the compare-config *scope* (metric vs panel)
  is decided from `testRunIds[0]` for the whole batch.

Either reject a heterogeneous batch at the orchestrator, or group by `(sut, env, workload)` and
do the work per group. `POST /reevaluate-batch` asserts per-run access but never homogeneity.

### Arbitrary-but-stable picks worth tightening

**Priority:** P3

- `apps/worker/.../PerformanceTestMetricsPipeline.ts:738` — the workload Apdex threshold is a
  `LIMIT 1` with no `ORDER BY` over a table that allows one apdex benchmark **per application
  dashboard**, plus an `OR organization_id IS NULL` arm that widens it further. The same run
  re-analysed twice can get different Apdex numbers. Masked whenever a `workload_apdex_thresholds`
  row exists, which is unique on the scope.
- `apps/worker/.../checks/DataAggregator.ts:322` — `panelAverage = values[0]` from an unordered
  statistics query. The verdict is safe (only consumed when `average_all` is true) but the stored
  `check_results.panel_average` is an unlabelled arbitrary series. **No longer *displayed* in
  reports** as of v0.2.97.24: `SloRenderer.actualText` derives the ACTUAL column from the worst
  judged target, keyed on the **verdict** rather than on `average_all`, so the arbitrary value is
  only reached as a fallback (a passing averaged check, a FAIL with no failing target, no operator
  direction, or nothing judged). The stored column is still arbitrary, and the SLO
  card in the web app and `getSloSummary` still read it directly — fixing the writer would make
  all three honest at once.
- `apps/api/.../metrics.service.ts:155-161` — `firstDashboard` resolves a dashboard from
  `(test_run_id, panel_id)`, and low panel ids recur on every dashboard a run collected.
- `apps/api/.../test-runs-data-sources.service.ts:793` — `configs.find(...) ?? configs[0]` returns
  another service's Pyroscope hotspots labelled as the requested one. Drop the fallback and let
  the `NotFoundException` two lines below fire.
- `apps/web/.../JobProgressBanner.tsx:34-35` — takes the system id from a list row while
  environment and workload come from props; the list is filtered by system **name**.
- `apps/api/.../report-data-fetcher.service.ts:2495` — a report graph section is titled and
  united from `rows[0]`, which under `ORDER BY time ASC` means "earliest data point".
- `apps/worker/.../simple-orchestrate-reevaluate-batch.ts:585` — `LIMIT 10` on
  `grafana_instances` silently truncates an 11-instance deploy. Different class, noticed in passing.

### Multi-org: the first-row class is closed in code, not prevented

**Priority:** P3
**Origin:** v0.2.97.39, which fixed all six groups of the multi-org release gate.

The six site groups are fixed and tested, but nothing stops the seventh. The durable fix
below is still the durable fix: **a lint rule is the only thing that closes the class.**
The shape to flag: an index-0 access, a `take: 1`, a `findOne` or a SQL `LIMIT 1` with no
`ORDER BY`, on a query whose `where` omits a column of the table's unique key.

Two concrete gaps the v0.2.97.39 sweep deliberately left:

- **`resolveApplicationDashboardId` refuses on ambiguity rather than resolving it.** In
  `findDSMetricsForPanel` an ambiguous metrics source now yields `undefined`, which falls
  through to "first dashboard with rows for this panel/run" — correct, but it means the
  caller never learns the source was ambiguous. Passing `applicationDashboardId`
  explicitly from the web client is the real fix; the warn line is the stopgap.
- **`ApplicationDashboardsService.copyToScope`'s `makeKey` still collapses every
  workload's artificial Dynatrace row for one host to one key** (`instance|uid|label`,
  all three of which now match since the instance column went NULL). Pre-existing, noted
  in apps/api/CLAUDE.md, untouched here.

Two unique indexes would make most of this unrepresentable rather than merely checked:
`(organization_id, label)` on `grafana_instances`, and one on
`dynatrace_queries(application_dashboard_id, label)`. Both need a dedupe migration first,
on the 1812 model.

### Latent — no callers today, shaped to be misused by the next one

**Priority:** P4 (all three re-verified against `main` at v0.2.97.38 on 2026-10-28)

- `apps/api/src/repositories/application-dashboard.repository.ts:87, 96` —
  `findByGrafanaDashboardId` and `findByDashboardUid`, both unscoped `findOne`s. One
  `grafana_dashboards` row is referenced by many application dashboards, and a uid is unique only
  within an instance.
- `apps/worker/src/common/database.service.ts:1219` (**was :1241**) —
  `getDynatraceConfigBySystemUnderTest` returns the first entity mapping's config.
  `dynatrace_entity_mappings` holds one row per mapped entity by construction.
- `apps/worker/src/services/dynatrace/DynatraceRepository.ts:127-151, 157` — dead code
  (`getDynatraceConfig(host)` on a non-unique `host` column), no caller anywhere.

Delete them, or make them return the set and force the caller to choose.

### The durable fix

A lint rule is the only thing that closes the class. The shape to flag: an index-0 access, a
`take: 1`, or a SQL `LIMIT 1` with no `ORDER BY`, on a query whose `where` omits a column of the
table's unique key. Until then this list is the record, and the three premises at the top are the
thing to keep in mind when reviewing.

## Dynatrace

### The API and the worker write the same artificial dashboard row with different ownership

**Priority:** P3
**Origin:** Maintainability and testing review during /ship on
`fix/dynatrace-artificial-dashboard-per-workload` (2026-09-29, v0.2.96.23). Found twice
independently; deliberately deferred rather than folded into a bug fix.
**Why:** `ensureArtificialDashboardExists`
(`apps/api/src/modules/dynatrace/dynatrace.repository.ts`) inserts
`(id, system_under_test_id, test_environment, grafana_dashboard_id, dashboard_name,
dashboard_uid, dashboard_label, organization_id)` — no `team_id`. Its twin in the worker,
`dynatrace-dashboard-manager.ts`, writes `organization_id, team_id, created_by, updated_by`
from the SUT's ownership. The two compute the **same deterministic uuid**, so whichever runs
first decides whether the row carries a team, and `createDsCompareConfigForMetric` now
forwards that value to every `ds_compare_config` beneath it.
**Why it is P3:** `can_access_resource(org, team, created_by)` checks the organization
first and returns true for any org member; the team branch is an additional grant, not a
restriction. A NULL team therefore denies nobody who is in the organization. The only
affected principal is a user in a team but **not** in that team's organization, who sees the
worker-written row and not the API-written one.
**What to do:** thread `teamId` through `ensureArtificialDashboardExists` and its four
callers (`createQuery`, `createQuerySmart`, `bulkImportQuery`, `createHostMetricQueries`),
sourced from the SUT the way the worker's `getSutOwnership` does, and make the two inserts
produce identical rows. Existing rows need a backfill or the population stays mixed. The
spec case `forwards a NULL team_id unchanged — the API path never sets one` pins today's
behaviour and should flip to asserting propagation.

### A Dynatrace query can be created against another organization's system

**Priority:** P2
**Origin:** Security review during /ship on
`fix/dynatrace-artificial-dashboard-per-workload` (2026-09-29). Pre-existing; the branch
touches its blast radius but does not open it.
**Why:** `requireDynatraceMutationCapability` resolves `organizationId` from the parent
Dynatrace config and gates on it, so the **org** is never caller-supplied. But
`dto.systemUnderTestId` and `dto.testEnvironment` come straight off
`CreateDynatraceQueryDto` and are forwarded unvalidated into
`ensureArtificialDashboardExists` (`dynatrace.service.ts` lines ~923, ~975, ~1035) and into
`createDsCompareConfigForMetric` (~2082). Nothing checks the named SUT belongs to the parent
config's organization. A caller with `IntegrationDynatraceUpdate` in org A can therefore
write an `application_dashboards` row — and a `ds_compare_config` — carrying org B's
`system_under_test_id` with `organization_id` = A. RLS does not backstop it: this is the
documented "RLS does not backstop a caller-named `organization_id` on create" shape from
[apps/api/CLAUDE.md](apps/api/CLAUDE.md), with `system_under_test_id` in the place of the org.
**What the branch changed here:** nothing, except that filling `grafana_instance_id` used to
make `uq_application_dashboards_unique` block the narrow sub-case where the attacker reused a
label already present on org B's SUT in that environment. The primary case — a fresh label —
was never blocked.
**What to do:** apply the check the copy path already uses. `copyQueries` /
`copyEntityMappings` call `requireCopyTargetOrg`, which compares
`getSystemOrganizationId(targetSystemUnderTestId)` against the source org and 400s on a
mismatch. The four create paths need the same guard before `ensureArtificialDashboardExists`.
`getSystemOrganizationId` reads through `withRequestQuery`, so an invisible system and a
nonexistent one stay indistinguishable to the caller.

### Mapping a Dynatrace host answers 201 even when its metric queries failed

**Priority:** P2
**Origin:** API-contract review during /ship on
`fix/dynatrace-artificial-dashboard-per-workload` (2026-09-29). Pre-existing.
**Why:** on `POST /dynatrace/entities/mappings`, the catch around `createHostMetricQueries`
in `dynatrace.controller.ts` logs and falls through with
`// Don't fail the entity mapping creation if query creation fails`, then returns the
mapping. So the endpoint answers **201 Created** for a HOST mapping that has no metric
queries and no `ds_compare_config` rows, with nothing in the body to say so — the user gets a
host that will silently never collect. The same catch swallows real `HttpException`s raised
inside `createHostMetricQueries`, including the 403 from `requireDynatraceMutationCapability`
in `createQuery`. That is the inverse of the anti-pattern documented in
[apps/api/CLAUDE.md](apps/api/CLAUDE.md): instead of a deliberate 4xx becoming an opaque 500,
it becomes an opaque 201.
**Related, same shape:** `POST /dynatrace/entities/mappings/copy` calls
`createHostMetricQueries` **unguarded** inside its per-mapping loop
(`dynatrace.service.ts` ~2304), so one failure aborts the whole request with a 500 while every
mapping copied before it stays written. `copied`/`skipped` are local counters and there is no
enclosing transaction, so the caller cannot tell how much of the copy landed, and Swagger
declares only 200 and 400.
**What to do:** rethrow `HttpException` in the controller catch so an authorization refusal is
never reported as success, and return a provisioning flag in the 201 body
(`{ ...mapping, metricQueriesCreated: false, metricQueriesError }`) so the web client can say
"mapping created, metric queries failed". For the copy path, record per-mapping failures
instead of aborting and extend the response to `{ copied, skipped, total, failed: [...] }`,
mirroring the skip reasons the bulk analysis-window apply already reports.

### Copying application dashboards collides two per-workload Dynatrace rows

**Priority:** P3
**Origin:** Checklist pass during /ship on
`fix/dynatrace-artificial-dashboard-per-workload` (2026-09-29). Pre-existing — the worker has
always written NULL-instance rows — but the branch makes more rows take this shape.
**Why:** `ApplicationDashboardsService.copyToScope` dedupes with
`makeKey = ${grafana_instance_id ?? ''}|${dashboard_uid ?? ''}|${dashboard_label}`. Two
artificial Dynatrace dashboards for different workloads in one (system, environment) share a
uid and a label and now both have a NULL instance, so they collapse to one key: the
`existingByKey` map keeps only the last, and an `overwrite` copy updates whichever that is.
The row is scoped by system + environment only, so the key has no workload to tell them apart.
**What to do:** either include something workload-distinguishing in the key, or — better —
skip artificial rows in this copy entirely, the way `isArtificialDashboard` already does on the
web side. They are recreated on demand by `ensureArtificialDashboardExists`, so copying them is
not useful.

### The artificial Dynatrace dashboard is stamped with an arbitrary Grafana instance

**Priority:** P2
**Origin:** Red-team and adversarial review during /ship on
`fix/dynatrace-artificial-dashboard-per-workload` (2026-09-29). Pre-existing; the branch
removed this value from `application_dashboards` but not from the synthetic
`grafana_dashboards` row, so the pick still matters.
**Why:** `ensureArtificialDashboardExists` opens with
`SELECT id FROM grafana_instances LIMIT 1` — no `ORDER BY`, no organization filter, on the
plain pooled (RLS-bypassing) connection. That instance is written to the synthetic
`grafana_dashboards` row, whose own `grafana_instance_id` is NOT NULL. Three consequences:

1. **Unstable.** Heap order changes after UPDATE/VACUUM, and the dev database has three
   instances. The reuse probe on the next call is `WHERE uid = $1 AND grafana_instance_id = $2`,
   so a call that draws a different instance **misses and inserts a second synthetic
   `grafana_dashboards` row** for the same uid. There is no unique index on
   `(grafana_instance_id, uid)` to refuse it.
2. **Cross-organization.** The row is stamped with the caller's `organization_id` but FKs to an
   instance that may belong to another org. This is the recurring first-instance-selection bug.
3. **It reaches the SUT export.** `sut-resource-graph.ts` must pull that instance into the
   bundle to satisfy the FK, and `grafana_instances` carries `api_key`, `username` and
   `password`, exported verbatim by `row_to_json`. So a Dynatrace-only SUT's bundle contains a
   Grafana credential for an instance it has no relationship to. **This is not new** — before
   v0.2.96.23 the same instance id sat on `application_dashboards.grafana_instance_id` and the
   export's original join picked it up identically — but the export arm added in that version
   is what keeps it true, so fixing the pick is what removes it.
4. **A Dynatrace-only deployment cannot map a host at all:** with no `grafana_instances` row
   the method throws `No Grafana instances found in database`.

**What to do:** the real fix is for the synthetic `grafana_dashboards` row to stop needing an
instance — either relax `grafana_dashboards.grafana_instance_id` for artificial rows
(`grafana_json IS NULL`), or stop creating the synthetic row and give the SLO dialog another way
to resolve a Dynatrace panel by uid (it is the only reason the row exists — see trap 1 of
"`grafana_dashboards` is a mixed table" in the root CLAUDE.md). Until then, at minimum scope the
pick to the parent config's organization and add `ORDER BY id` so it is stable, and drop the
synthetic dashboard from the export rather than following it to a credential.

### The worker's copy of the artificial-dashboard insert has no spec

**Priority:** P3
**Origin:** Testing review during /ship on
`fix/dynatrace-artificial-dashboard-per-workload` (2026-09-29).
**Why:** the fix's stated contract is parity with the worker — the two sides compute the same
deterministic uuid, so they must agree on whether it is insertable. The API side is pinned by
`expect(sql).not.toContain('grafana_instance_id')` in `dynatrace.repository.spec.ts`. The
worker side is pinned by nothing: `apps/worker/src/pipelines/helpers/dynatrace-dashboard-manager.ts`
has no spec file at all, so if it ever regains that column the bug returns on the worker path
with no test failing. Compare the `HOST_METRICS` parity test, which
[apps/api/CLAUDE.md](apps/api/CLAUDE.md) itself calls "the only thing stopping a private copy
of the list from reappearing" — that is exactly the pattern missing here.
**What to do:** add `dynatrace-dashboard-manager.spec.ts` asserting the emitted
`INSERT INTO application_dashboards` omits `grafana_instance_id`, and cross-reference the two
tests in a comment on each.

### The Dynatrace disk latency unit is assumed, not verified

**Priority:** P2
**Origin:** Shipped as a deliberate assumption in `feat/dynatrace-copy-scope-and-disk-metrics`
(2026-09-29, v0.2.96.22). Nothing reachable from this machine could answer it.
**Why:** `HOST_METRICS` in `apps/api/src/modules/dynatrace/dynatrace.service.ts` declares
`unit: 'ms'` for `builtin:host.disk.readTime` and `builtin:host.disk.writeTime`. That is a
guess — Dynatrace has shipped both MilliSecond and MicroSecond descriptors for these across
versions — and `infra/dynatrace-mock` stubs only `builtin:host.cpu.usage`, so there is no
local fixture to check it against. If it is µs, every disk-latency axis and every SLO
threshold expressed against those panels is off by 1000x, silently: the numbers render, they
are just the wrong magnitude.
**Why it is P2 and not P1:** the unit drives the axis suffix and the SLO threshold
comparison, not collection. The stored values are whatever Dynatrace returned either way, so
fixing the declaration later does not require re-collecting anything, and a user can already
override it per query in the edit dialog.
**What to do:** `GET /api/v2/metrics/builtin:host.disk.readTime` against a real tenant and
read `unit` from the descriptor. Fix the two entries in `HOST_METRICS` if it says
MicroSecond, and add the descriptor to the mock so the next person has a fixture. The
`ponytail:` comment above the list names the same command.

### The host details "Open in Dynatrace" link uses a SaaS route on a Managed cluster

**Priority:** P3
**Origin:** Adversarial and API-contract review during /ship on
`feat/dynatrace-client-url` (2026-09-01).
**Why:** `HostPropertiesSection.handleOpenInDynatrace` builds
`${base}/ui/apps/dynatrace.classic.hosts/ui/entity/${hostId}` for every config. That
`/ui/apps/...` path is a Dynatrace **platform** route; a Managed cluster does not serve
it. Before v0.2.92.0 the base was also mangled — `createPlatformUrl` grafted
`.apps.dynatrace.com` onto the managed host, so the link failed at DNS. That release
added the `dynatraceType === 'saas'` branch the other builders already had, so the link
now reaches the real managed host and 404s there instead. Closer, still wrong.
**Why it is P3:** it only affects Managed deployments, only the host-details button (the
service deep links in `buildDeepLinkUrl` branch correctly), and it has been broken since
the button was added — nobody has reported it.
**What to do:** supply the correct Managed host-entity route (the classic
`#newhosts/hostdetails;id=HOST-…` hash form is the likely shape, but it needs confirming
against a real Managed cluster rather than guessing), then move this link into
`dynatrace-formatters.ts` so it shares the `isSaaS` branch and the test suite instead of
carrying its own copy.

### A late-publishing Dynatrace host still loses its last one or two minutes of a run

**Priority:** P3
**Origin:** Adversarial review during /ship on `fix/dynatrace-incremental-ingest-lag`
(2026-09-14).
**Why:** v0.2.95.27 re-queries the previous two minutes on every live tick, which is what
recovers the minute buckets some hosts publish more than a minute late. The lookback is
deliberately off once the run is `completed` (the gap-fill paths decompress exactly
`[from, to]` and count what comes back as new data), and the collected range is recorded
from the *maximum* timestamp any host returned — so a run whose fast hosts answered for
the final minute marks it collected while a slow host's last one or two buckets are still
in flight, and the analyze-time gap fill never asks for them. Two costs come with the fix
as well: every live Dynatrace row is now written up to three times (the upsert has no
`IS DISTINCT FROM` guard, so each pass is a new heap tuple on the hot chunk), and a DQL
config scans three minutes per query instead of one, which Grail bills by bytes scanned.
**Why it is P3:** before the fix those hosts lost almost every minute; two at the tail is
the residue. The write amplification is a few thousand rows a minute on the tenant this
was measured on.
**What to do:** either have the analyze-time gap fill re-query the last
`DYNATRACE_INGEST_LOOKBACK_MS` of a run that completed within the last few minutes (its
chunk is still row store, so the decompression concern does not apply), or record the
Dynatrace range per host rather than per config. Add `WHERE ds_metrics.value IS DISTINCT
FROM EXCLUDED.value OR ds_metrics.ramp_up IS DISTINCT FROM EXCLUDED.ramp_up` to the
incremental upsert only for the live path — on a compressed chunk that guard is the
expensive part (apps/worker/CLAUDE.md, "ADAPT's baseline depends on the `pct_agg` sketch", item 6).

## SLO configuration

### Perf-test panel units have no guard beyond the units table

**What:** Add `count`, `threads` and `txn/s` to `apps/web/lib/units.ts`, and a drift test pinning `perfPanelUnitCode` against `METRIC_TYPE_PANEL_UNITS` in `apps/worker/src/constants/performance-metrics.ts`.

**Why:** A unit code missing from the table converts nothing and rejects nothing, so `500ms` on Avg Active Threads is saved as 500. A new perf unit string added in the worker would reach `metric_unit` raw.

**Context:** v0.2.97.58 started carrying these units onto perf-test panels. `unitLabel` returning `''` is what makes `convertThresholdToPanelUnit` pass the value through. Adding entries also gives those columns a unit in comparison tables, which `err/s` already does. `/metrics/ds-metrics/panels-by-dashboard` picks the unit with `MIN(s.unit)` across every run, so a legacy blank row hides the unit. That degrades safely, but taking the latest run's unit is more correct.

**Effort:** S
**Priority:** P3
**Depends on:** None

### `PUT /benchmarks/:id` takes an untyped inline body, so nothing validates it

**Priority:** P2
**Origin:** api-contract and security review during /ship on `fix/duplicate-slo-and-perf-analysis-width` (2026-09-24).
The `@Body()` on `update` (and on `create`) is an inline TypeScript interface, not a
class-validator DTO. The global `ValidationPipe` (`main.ts`, `whitelist: true`) resolves its
metatype to `Object` and so validates and strips nothing. `enabled` became load-bearing in
v0.2.96.15 — the edit dialog sends it on every save and it is the only way to recover a
disabled Duplicate clone — and it is written straight through by `buildUpdateData`
(`if (dto.enabled !== undefined) data.enabled = dto.enabled;`). There is no `@ApiBody` either,
so the field is absent from the Swagger request schema that API-key consumers generate from.
Promote the inline body types to `class UpdateBenchmarkDto` with `@IsOptional() @IsBoolean()
@ApiPropertyOptional() enabled?: boolean` and the rest.

### `update()` has no modify-capability check, and `enabled` raised the stakes

**Priority:** P2
**Origin:** security review during /ship on `fix/duplicate-slo-and-perf-analysis-width` (2026-09-24).
`BenchmarkMutationService.update` checks READ access only — it calls `queryService.findOne`,
which runs `canAccessResource` — and then carries the stale comment `// NOTE: Permission check
will be added here when Benchmark entity has organization_id`. That column has existed since
Phase 4. Flipping `enabled` off makes `BenchmarkMatcher` skip the SLO entirely, so a failing
SLO silently disappears and the run verdict reads as passing; with `DB_ENABLE_RLS_ROLE=false`
(the documented default) there is no `can_modify_resource` backstop either. Gate `update()` and
`delete()` on `authzService.getCapabilities(userId, roles, benchmark.organizationId)`, per the
repo's own rule against relying on RLS for a service-layer gate. At minimum treat
`enabled`/`valid` as privileged fields.

### `POST /benchmarks/copy` overloads `skipped` with two different outcomes

**Priority:** P3
**Origin:** api-contract review during /ship on `fix/duplicate-slo-and-perf-analysis-width` (2026-09-24).
Before v0.2.96.15, `skipped` meant only "the caller asked for `conflictStrategy: skip` and the
row was already there". It now also means "`uq_benchmarks_active_metric_target` refused the row
because the target scope has an enabled SLO the `conflictKey` probe could not see". The response
is still `{copied, skipped, total}` with no per-item detail, so a CI script asserting
`skipped === expectedAlreadyPresent` passes while SLOs it asked for were never created. Only a
server log line records the difference. Widen the response additively, e.g.
`{copied, skipped, total, refused?: string[]}`, and document both on the route.

### The Enabled checkbox is filed under Advanced Options and has no Add-dialog counterpart

**Priority:** P4
**Origin:** design review during /ship on `fix/duplicate-slo-and-perf-analysis-width` (2026-09-24).
The control added in v0.2.96.15 sits in `edit-slo/components/SLOThresholdConfig.tsx` under the
`{/* Advanced Options */}` marker, beside "Apply to analysis timerange only" and "Average All
Values". Its markup is consistent with those siblings, but enabled/disabled is the SLO's
lifecycle state rather than a tuning knob — it decides whether the row evaluates at all, and the
SLO table now renders a badge for it. The Add dialog imports a different `SLOThresholdConfig`
(`add-slo/components`) with no such field, so the control exists only on edit. Decide explicitly
whether Add needs parity; if new SLOs are always created enabled, say so in the Add dialog rather
than leaving the control silently absent.

### ~20 ad-hoc copies of the "read the server's error message" rule

**Priority:** P4
**Origin:** maintainability review during /ship on `fix/duplicate-slo-and-perf-analysis-width` (2026-09-24).
v0.2.96.15 added `serverErrorMessage` to `apps/web/lib/errors.ts` as the canonical parser for a
NestJS error body (`message` as string or string[], non-JSON guarded). An identical inline
implementation already exists at
`app/test-runs/[id]/components/test-run-details/components/AnalysisTimeRangeDialog.tsx`, differing
only in the join separator, plus roughly twenty `errorData.message || 'Failed to …'` sites
(ApdexSloDialog, ApdexThresholdDialog, useApdexConfigDialog, useBaselineApdex, useAnomalyDetection,
TestRunActionsMenu and others). Migrate them to the shared helper so the rule has one
implementation.

## Test run detail tables

### An anomaly row's settings form is keyed by list position, not by the row

**Priority:** P3
**Origin:** inline adversarial pass during /ship on `feat/anomaly-all-dashboards-scope` (2026-10-06).
Pre-existing; v0.2.97.5 amplified the blast radius without introducing the defect.

`handleConfigSave` resolves which metric it is saving with
`paginatedData[parseInt(rowKey.split('_').pop() || '0')]`
(`apps/web/app/test-runs/[id]/components/anomaly-detection/hooks/useAnomalyDetection.ts`), and the
expanded-form state is keyed on that same `rowKey` string (`showConfigForm[rowKey]`). Sorting,
filtering or paging the table re-derives `paginatedData` while the key stays put, so a form opened
before the change saves against whatever row now occupies that index — silently, with a success
toast. Every row handler in the file shares the resolution (`handleRowToggle`, `handleDrawerToggle`,
`handleConfigFormToggle`), so a drawer can also show one row's statistics under another row's
heading.

The new `all-dashboards` scope makes the consequence worse rather than more likely: a mis-resolved
row now writes a panel-level config to every dashboard sharing the *wrong* panel's title instead of
to one panel.

Fix by keying rows on identity rather than position — `${application_dashboard_id}|${panel_id}|${metric_name}`
is unique per row and already available on `AnomalyData` — and resolving the item by that key via a
`Map` instead of indexing `paginatedData`. The `rowKey` format is internal to this feature (built in
`AnomalyTableRow`/`AnomalyDetectionTable` and consumed only by these handlers), so no stored data or
API payload carries it.

### "This Panel On All Dashboards" does not check that the targets share a unit

**Priority:** P4
**Origin:** inline adversarial pass during /ship on `feat/anomaly-all-dashboards-scope` (2026-10-06).
Accepted characteristic of title matching, recorded so the choice is visible rather than discovered.

The scope matches panels by **title** across every dashboard of the workload, deliberately: a panel
id means something different on each dashboard, and reaching a differently-named dashboard with the
same panel is the point ("CPU Usage" on a Grafana node dashboard and on a `dynatrace-*` host
dashboard). But `collectPanelTargets` compares nothing except the title, so a generic title can span
panels whose series carry different units, and one `absoluteThreshold` then means 5 ms on one target
and 5 % on another. `ds_metric_statistics.unit` and `ds_panels` both carry the unit per panel.

Worth a confirmation step rather than a silent refusal: resolve the units of the matched targets and,
when they disagree, name the mismatch in the dialog before writing. A hard block would be wrong —
applying one percentage threshold across differently-united panels is still legitimate when the
threshold is a percentage.


### The error-details lookup is coarser than the row that opens it

**Priority:** P3
**Origin:** cycle-2 review during /ship on `fix/unify-error-details-view` (2026-09-27). Pre-existing
on both drill-down paths; v0.2.96.17 only stopped the new caption from asserting an attribution
the endpoint cannot guarantee.

`GET /error-analysis/details` discriminates on `transaction_name`, `sampler_name` and `url` only
(`test-runs-error-analysis.service.ts:478-483`), and returns the globally latest match. Two
problems follow:

1. **Response code is not a predicate.** The overview's rows are grouped by
   `error_type, response_code, response_message, sampler_name, system_under_test,
   test_environment, normalized_url, url_hash`
   (`test-runs-performance-query.service.ts:2157`), so one URL failing with both 500 and 503 gives
   two rows whose Details icons open the *same* occurrence. The Error Analysis tab's
   `by-transaction` grouping also includes `response_code` and also passes only the url, so it has
   the same defect.
2. **No time filter at all.** The sibling `getErrorsByTransaction` applies `${time.clause}`
   (`:361`); the details query applies none. `ErrorsModal` defaults `excludeRampUp` to true, so a
   windowed list can drill into a ramp-up or ramp-down occurrence the list deliberately excluded —
   under a count computed over the narrower window.

Fix both together, since each alone leaves the row/occurrence relationship fuzzy: add an optional
`responseCode` query param and an `excludeRampUp` flag to the endpoint, apply the same
`getAnalysisBounds`/`buildTimeFilter` clause `getErrorsByTransaction` uses, and pass both from
`fetchErrorDetails`' two callers (`ErrorsModal` and `useErrorAnalysisData`). Then restore the
stronger caption — `ErrorsModal.tsx` currently reads "One of N occurrences on this sampler and
URL" precisely because it cannot promise more.

### `/test-runs/:id/errors` still aggregates a response body no client reads

**Priority:** P3
**Origin:** performance and maintainability review during /ship on `fix/unify-error-details-view`
(2026-09-27). The error-groups CTE in `test-runs-performance-query.service.ts` carries
`(ARRAY_AGG(re.response_data ORDER BY re.time DESC))[1] as sample_response_data`, so every
response body in a group is materialised server-side to keep one of them, and one full body per
group (up to `LIMIT 100`) ships in the JSON. Since v0.2.96.17 nothing in `apps/web` reads it: the
drill-down fetches the body from `/error-analysis/details` on demand, which is what made the field
redundant.

It was left in place rather than deleted because it is a **documented public field** of this REST
endpoint (`test-runs-errors.controller.ts` Swagger schema, `ErrorGroup` in
`types/test-run.types.ts` and `test-runs.service.ts`), reachable by any API-key client, and two
specs assert it. Dropping it is a breaking change to that response shape.

Two ways to close this, in order of preference:
1. Drop it — from the CTE, the outer SELECT, the row mapper, both type declarations, the Swagger
   property and the two spec assertions. Check first whether any external consumer reads it.
2. Keep the field but stop aggregating the whole group for it: replace the `ARRAY_AGG(...)[1]`
   with a lateral `SELECT response_data ... ORDER BY time DESC LIMIT 1`.

### 11 hand-rolled clipboard handlers left under `apps/web`

**Priority:** P4
**Origin:** simplification review during /ship on `fix/unify-error-details-view` (2026-09-27).
v0.2.96.17 extracted `CopyButton` (`apps/web/components/ui/copy-button.tsx`) — a Tooltip +
IconButton + `navigator.clipboard.writeText` with a transient "Copied!" confirmation, an
unmount-safe revert timer and a >=24px hit area — and converted two callers (the error-details
dialog and `SamplerDetailsModal`). Eleven files still hand-roll the same trio, most of them
without the confirmation, several without the >=24px target, and none clearing their timer:

`app/settings/hooks/useApiKeys.ts`, `app/test-runs/hooks/useTestRunsFilters.ts`,
`deep-links/components/DeepLinkDialog.tsx`, `reporting/ReportCard.tsx`,
`test-run-details/components/TestRunDetailsCollapsedView.tsx`,
`test-run-details/components/TestRunIdentitySection.tsx`,
`performance-analysis/hooks/usePerformanceAnalysisHandlers.ts`,
`awr/sql/SqlStatementCard.tsx`, `awr/sql/SqlTextViewer.tsx`,
`systems/[id]/config/components/TemplateTable.tsx`, `components/reports/HtmlReportViewerModal.tsx`.

Not a mechanical sweep: some are hooks that also raise a snackbar (`useApiKeys`). The two Plotly
modebar buttons that used to be on this list — `trends-plot-utils.ts` and
`current-test-run-chart-utils.ts` — are off it as of v0.2.96.27: they copy a PNG rather than text,
were never `CopyButton` shaped, and now share `copyPlotToClipboard` in `apps/web/lib/plotly.ts`
with the other six chart copy buttons. The rest are plain icon-copies-text.

### `alpha()` on an already-transparent theme token, in four more places

**Priority:** P3
**Origin:** maintainability and design review during /ship on `fix/slo-table-contrast` (2026-09-23).
MUI's `alpha()` **replaces** a colour's alpha channel rather than multiplying it, so
`alpha(theme.palette.divider, 0.6)` is a 60% border where `divider` itself is 12% — five times
stronger, not weaker. v0.2.96.14 fixed the SLO sites (`MetricSeriesEmptyState`, `SLOList`) and left
these, which belong to features that were not visually verified in that session:

- `apps/web/app/test-runs/[id]/components/compare/ComparePresetsTable.tsx:164,172`
- `apps/web/app/test-runs/[id]/components/graphs/GraphPresetsTable.tsx:222,230`

Four `stroke={alpha(theme.palette.divider, 0.5)}` chart gridlines in `awr/charts/` are the same
call but a deliberate judgement call on a different surface — decide rather than sweep them.

The class is only closable by a lint rule: an eslint `no-restricted-syntax` banning `alpha()` whose
first argument is `theme.palette.divider` or any `theme.palette.action.*` member. The explanatory
comment added in v0.2.96.14 guards exactly one call site.

### Frosted-glass blur left on the SLO list and its status chips

**Priority:** P4
**Origin:** design and performance review during /ship on `fix/slo-table-contrast` (2026-09-23).
`backdropFilter` with nothing translucent behind it renders identically and still forces a
compositing layer per element. v0.2.96.14 removed it from the metric-series rows, value chips,
status-chip base and the anomaly rows/header, and kept it on the sticky `SortableTableHeader` and
the floating tooltips, where content genuinely passes underneath. Still present with nothing behind
it at `SLOStatusChip.tsx:43,123,218` and `SLOList.tsx:215,242,377,411`.

### Contrast regression tests for `AnomalyDetectionTable`

**Priority:** P3
**Origin:** coverage audit and testing review during /ship on `fix/slo-table-contrast` (2026-09-23),
recorded as an accepted gap at the 20-test cap.
Two one-line token swaps in `AnomalyDetectionTable.tsx` (the "No results found" panel, the
pagination footer) ship without a render-level assertion, while every sibling site got one. The
component needs an anomaly-data + pagination harness that does not exist yet. Two smaller gaps in
the same audit: the `getApdexScoreColor` arm of the value-colour ternary in `MetricSeriesTableRow`,
and `AnomalyTableRow`'s `is_stale` arm, which must bypass the changed expanded-background
expression. Hover tints are not assertable at all — jsdom never applies `sx['&:hover']`.


### Page, filter and sort the Anomaly Detection table server-side

**Priority:** P2
**Origin:** investigation of the 2026-09-15 08:00–08:15 UI stall (v0.2.95.30 closed the collapsed-card half).
**Why:** `GET /test-runs/:id/anomaly-detection` still returns every `ds_adapt_results` row when
the card is expanded — 21,231 rows / ~14 MB on `SONAR-acceptatie-loadtest_perfana-00014`,
26,223 on WERKNL-00004 — and `useAnomalyDetection` filters, sorts, facets and pages that array in
the browser. v0.2.95.30 stopped the collapsed card from pulling it at all (a one-row
`/anomaly-detection/summary` instead) and dropped `compare_config` from non-stale rows (~5 MB of
it), but opening the card on a large run is still a full download and a full client-side pass on
every `evaluatingAdapt` status change.
**How:** move `page`/`rowsPerPage`/`sortBy`/`sortDirection` and the five filters into the query
string; return `{ rows, total }`. The four faceted dropdowns
(`dashboardsForDropdown` … `classificationsForDropdown`) need their own aggregate endpoint or a
`facets` block in the same response, since each is "distinct values given all OTHER filters".
`classification` is derived in JS from the compare-config hierarchy, so filtering on it
server-side means either materialising it onto `ds_adapt_results` at write time or reproducing
the four-level fallback in SQL. `DeleteAnomalyDialog`, `feedback-utils` and the tracked-regressions
tab read `anomalyData` too — check each before shrinking it.

### Redo the long-table virtualisation that was reverted in v0.2.86.0

**Priority:** P2
**Origin:** shipped in v0.2.85.0, reverted in v0.2.86.0 after a four-specialist review
(performance / testing / maintainability / design) found 9 CRITICAL issues, and a live
reproduction showed 208 of 218 Environment Configuration rows unreachable.
**Why:** `unmountOnExit` (kept) fixed the reported card-open freeze and cut page-load DOM from
~20,000 nodes to ~1,300. What it does not fix is the cost of opening a card containing a very long
table: Environment Configuration ~293ms on a 218-row run, and a large Apdex SLO row is worse.
Virtualisation is still the right answer; the implementation was wrong.

**The unexplained fault - start here.** The config table's virtualiser held its scroll element
(`hasScrollEl: true`) and the correct `scrollMargin` (810), yet reported ~10 items
(`first: 0, last: 9`) and did not change after scrolling 6,000px. Ten items is roughly
`overscan(8) + 2`, which is what virtual-core yields when the viewport measures zero. The Apdex
table used the same hook on the same page and tracked scroll correctly, so it is specific to that
call site. Ruled out by isolation builds: the ResizeObserver (stubbed, no change) and `padBottom`
(fixed, scroll height grew 810px, no change).

**Defects already found and fixed on the reverted branch - re-apply, do not rediscover:**

1. **`padBottom` mixed coordinate systems.** An item's `start`/`end` INCLUDE `scrollMargin`
   (`runningStart = paddingStart + scrollMargin`), but `getTotalSize()` SUBTRACTS it
   (`end - scrollMargin + paddingEnd`), so `getTotalSize() - last.end` is short by exactly
   `scrollMargin`. Correct: `getTotalSize() - (last.end - scrollMargin)`.
   `padTop = first.start - scrollMargin` is already right.
2. **A measured element must not carry a margin.** `measureElement` reads the border box, which
   excludes margins, so `sx={{ mb: 3 }}` on the measured Box recorded every Apdex group 24px short
   (~400px over 17 groups). Use padding inside the measured box, or the virtualiser's `gap` option.
3. **`useWindowVirtualizer` is wrong here and fails silently.** The window never scrolls;
   `main.content-area` owns the overflow, so window `scrollY` stays 0 and the list appears to end
   after a dozen rows.
4. **`scrollMargin` is not stable.** A card expanding above the list slides it down without
   re-rendering it - measured 12,260px of drift - so it must be re-measured, not measured once.
5. **`measureRef` has an undocumented `data-index` requirement.** virtual-core reads
   `node.getAttribute('data-index')`; without it measurement silently no-ops and rows keep the
   estimate. Return a spreadable props bag rather than a bare ref.
6. **A row needs a box to be measured.** `display: contents` generates none - the config rows had
   to become subgrid. `content-visibility` on a measured row is also wrong: off-screen rows report
   the `contain-intrinsic-size` placeholder and poison `measureElement`.
7. **Gate on the right count.** The Apdex table virtualises 17 scenario groups but pays for the
   ~292 rows inside them; gating on its own item count switched virtualisation off exactly where it
   was needed.

**Testing, which is the part that actually failed.** The reverted branch had 4109 green tests and
they caught none of this. A mutation run against the new hook showed all 6 mutations surviving -
zeroing `padTop`, zeroing `padBottom`, inverting the scroll-parent predicate, gutting the
ResizeObserver. Reverting both `unmountOnExit` props also left 238 tests green. jsdom performs no
layout, so the virtualised path is structurally untestable there, and there is a hard cliff at the
threshold: 59 rows render fully under jsdom, 60 render zero. A redo needs a browser runner
(Playwright) for the windowing, plus jsdom tests asserting a collapsed card's children are absent
from the DOM.

**Also outstanding from the same review, independent of virtualisation:** with `unmountOnExit` on
the SLO row Collapse, collapsing and re-expanding a *metric* SLO now refetches its chart -
`useSLOMetricsChart` holds `useState` + an uncached `authenticatedFetch` with no dedupe. Apdex SLOs
are unaffected. Either scope `unmountOnExit` to the Apdex branch or give the chart a cache.

---

## Test run detail tabs

Follow-ups from /ship on `feat/test-run-tabs-keep-state` (2026-11-01, v0.2.97.41), which kept
visited tabs mounted and made "Open in Graphs / Compare / Trends" hand its series to the card
in-page. All were judged edge cases or judgment calls and deferred on purpose.

### Two quick "Open in…" clicks into the same card can drop the first

**Priority:** P3
**Why:** the page holds one `CardLinkRequest` slot (`page.tsx`), and `MetricSeriesCascade` remounts
`CascadeBody` keyed on the request id. A second link into the same card before the first walk has
finished fetching replaces the request, the first walk's body is unmounted mid-fetch, and its
series is never added. No toast, nothing logged.
**What:** a per-card FIFO of pending requests, popped when a walk adds or disarms. Not a debounce:
both clicks are real instructions.

### A new link remounts the picker, discarding its draft

**Priority:** P3
**Why:** the per-link `key` on `CascadeBody` is what re-arms the walk, and a remount drops any
staged-but-not-added selection in an open picker. Compare's primary selection, fed by
`onPrimaryChange`, keeps the old dashboard until the walk selects again.
**What:** re-arm the walk without a remount (reset `preselect` on a new `linkKey` inside one
body), so the draft survives and `onPrimaryChange` fires once for the new link.

### A re-click that collapses cards can land right after a link switched the tab

**Priority:** P3 (judgment call)
**Why:** clicking the active tab collapses that tab's cards (single pointer click only,
`e.detail === 1`). An "Open in…" link or a drill-down switches tabs programmatically, so the user's
next click on that tab, often just to orient, collapses the card the link opened.
**What:** if it shows up in use, ignore a collapse within ~1 s of a programmatic tab switch, or only
collapse when the click started on the already-active tab before any switch. Do nothing until a
real report.

### The tracing and Pyroscope iframes keep running while the RCA tab is hidden

**Priority:** P3
**Why:** hidden tabs stay mounted and `TabBody` stops React re-renders, but an embedded iframe is
its own document: `distributed-tracing/components/VisualiseTab.tsx` and
`pyroscope/components/PyroscopeFlameGraph.tsx` keep their pages, scripts and any polling alive.
`TabActiveContext` gates only our own timers (AWR reports, the rollup poll).
**What:** read `TabActiveContext` in those two and unmount the iframe (or swap `src` to
`about:blank`) while hidden, if their cost shows up. Losing the iframe's own scroll/zoom is the
trade.

---

## Web charts

### Three residues of the Graphs card's zoom refetch

**Priority:** P3
**Origin:** performance and design review during /ship on `feat/graphs-zoom-granularity`
(2026-10-14, v0.2.97.20). All three are deliberate scope, not oversights.
**Why:** a drag-zoom on the Graphs chart refetches the window so the API's per-panel 4000-point
LTTB budget is spent on it (`applyZoomRange` in
`apps/web/app/test-runs/[id]/components/graphs/hooks/useGraphsData.ts`). Three things it does not do:

1. **The synthetic "All aggregated" series is refetched on every zoom, and its data is
   window-independent.** `/test-runs/:id/aggregated-metric-timeseries` has no range parameter
   (fixed 60s buckets) and the window is applied client-side, so each zoom re-pulls the whole run's
   buckets to discard most of them. Caching it per series would fix that for a finished run and
   freeze it for a **live** one, where the aggregate grows and a zoom is the only thing that
   refreshes it today — which is why it was left alone. A fix needs a cache keyed on something that
   expires while a run is running.
2. **There is no zoom-out stack.** A second drag narrows within the window already held, and only
   `reset zoom` (or Plotly's double-click) widens — back to the whole run, not one step out. The
   chart holds only the window's points, so a step-out would have to refetch the previous window
   from a kept stack of them.
3. **A panel's batch shares one failure.** `fetchSeriesBatch` issues one request per
   (dashboard, panel, source) and shares the answer, so a failed panel request blanks every series
   on that panel rather than one. Nominal rather than a real regression — every series in the group
   sends the identical URL, so the old per-series fan-out failed for all of them too — but the
   outcome is a silent "no data" for the group, with only a `console.warn`. Surfacing it needs a
   toast path on the zoom side, which has none today.

**Where:** `apps/web/app/test-runs/[id]/components/graphs/hooks/useGraphsData.ts`,
`apps/web/app/test-runs/[id]/components/graphs/utils/aggregated-series.ts`.

### Two autoranged axes no longer share gridlines

**Priority:** P4
**Origin:** design review during /ship on `feat/graphs-zoom-granularity` (2026-10-14,
v0.2.97.22). Deliberate scope, the accepted price of scaling y to the visible data.
**Scope widened in v0.2.97.23:** first this was narrowed views only (Graphs zoom and analysis
range only). Trends now passes `zeroBase: false` unconditionally, so it is the DEFAULT view of
a card, not an opt-in one. Same cause, same fix, more visible.
**Why:** `yAxis` in `apps/web/lib/charts/layout.ts` gives a zero-pinned axis an explicit
`[0, topTick]` range AND explicit `tickvals`, and that shared tick set is what makes the right
axis land on the left axis' gridlines (only the left one draws them — `grid = overlaying ===
undefined`). A narrowed view (`zeroBase: false`: a drag-zoom, or analysis range only) takes the
autorange branch instead, which omits `tickvals`, so with two unit families each axis picks its
own ticks and the right axis' labels no longer sit on the drawn gridlines. Visual only; the same
thing has always happened to a group with negative values.

**What:** if it reads as noise in practice, compute a shared tick set across both autoranged
groups rather than handing the range to Plotly — which means deriving the range here from
`groupExtent` instead, and then owning the "don't clip the extremes" problem autorange solves
for free. Not worth it until someone complains.

**Where:** `apps/web/lib/charts/layout.ts` (`yAxis`, `buildTimeSeriesLayout`).

### A card-link that resolves nothing fails silently, with the picker closed

**Priority:** P3
**Origin:** same review.
**Why:** all three preselect effects `disarm()` on a miss and say nothing. A metric name that has
drifted (a collapsed percentile twin, a `transaction.sampler` composite, a renamed sampler) gives the
user a new tab, an empty chart, a **closed** picker and no indication the link failed. Before
v0.2.97.0 the picker was on screen, so the half-filled dropdowns were at least a clue; that clue is
gone by design now. The cascade has a `showToast` prop as of v0.2.97.1 (added for the wildcard cap),
so the channel already exists.
**What to do:** toast on each `disarm()`-without-match path, naming which level failed ("that
dashboard is not on this run", "that panel no longer exists", "that series was not recorded").
**Also since v0.2.97.41:** a plain click now hands the link to the card in the same tab, and a
card's dashboard list is fetched once per page. On a live run a dashboard can appear after that (a
Dynatrace host mapped mid-run), so a link naming it misses at the dashboard step for a reason a
refetch would fix. Refetch once on a dashboard- or panel-level miss before toasting.

### The report's transactions table is a legend that cannot repeat its header in print

**Priority:** P3
**Origin:** adversarial review of v0.2.97.4 (confidence 7/10). Pre-existing omission, newly
load-bearing now that this table is the Response times chart's legend.
**Why:** `renderTransactionsTable` emits `<table style="width: 100%; border-collapse: collapse;">`
with no `class="data-table"`, so the two print rules in `report-html-compiler.service.ts`
(~1144-1149) — `.data-table thead { display: table-header-group }` and
`.data-table tr { page-break-inside: avoid }` — do not apply. On paper a 60-transaction
scenario's legend spans several pages with neither the chart nor the column headers in sight.
**Why it was not just fixed:** adding that class is not cosmetic-free. `.data-table th` repaints
the header with `background-color: ${primaryColor}` and `.data-table tr:nth-child(even)` adds its
own striping on top of the inline per-row backgrounds this table already sets, so the table would
change appearance on screen as well as on paper.
**What to do:** either lift the two print rules onto a new class that carries no screen styling,
or reconcile this table with `.data-table` deliberately (apdex and trends already use it).

### A series can be both drafted and already added, and the two look identical

**Priority:** P4
**Origin:** adversarial review of v0.2.97.4 (confidence 6/10).
**Why:** `seriesChecked` in `MetricSeriesCascade.tsx` is `pickedSeriesKeys.has(...) || isAdded(s)`
in draft mode, so a row that is in the draft AND already on the chart renders exactly like an
added-only row — checked and disabled — while only the former is counted by the footer's
"selected" half and re-sent by Add. `disabled` means the checkbox cannot clear it; only unpicking
the panel can. Reachable because Graphs and Trends keep the picker mounted while closed
(v0.2.97.1), so a card link can add a series while a draft already holds it.
**What to do:** drop a drafted series from `selectedSeries` once it becomes added — an effect on
the `addedKeys` memo doing `setSelectedSeries((prev) => prev.filter((s) => !isAdded(s)))` — so the
two states cannot coexist. That also makes `selectableSeries` exact rather than approximately right.

### The Trends cascade still re-renders on every chart hover

**Priority:** P3
**Origin:** adversarial review of v0.2.97.1; measured at 20 parent updates → 20 renders of the
closed panel.
**Why:** the add-series panel is now mounted while closed (the card-link walk needs it), so it
re-renders whenever its chart does. `GraphsChart` is fixed — `cursorIndex` lives inside it, so the
`cascade` prop from `GraphsExpandedContent` is stable across hover and the `useMemo` added in
v0.2.97.1 holds. `TrendsChart` is not: `cursorIndex` lives in **`TrendsCard`**, which also builds
`cascade={(close) => …}` inline, so every Plotly hover gives the memo a new input and it rebuilds.
The work repeated is the full dashboard column — every dashboard on the system, 22 here and 371 on
one field system per the note in `metric-options.ts`.
**What to do:** move `cursorIndex` down into `TrendsChart` the way `GraphsChart` already holds it.
Wrapping the `cascade` prop in `useCallback` instead is the trap — its deps include
`trendsData.getAllDashboardsMerged()`, which returns a fresh array per call, and a memo that never
invalidates would serve a stale dashboard list.


### Three Plotly call sites still resize on `window` only

**Priority:** P3
**Origin:** deliberate scope cut in v0.2.95.2 (`fix/plotly-hover-align-resize-observer`), which
fixed the three anomaly-detection charts and left the rest. Six of the nine it left have moved
over since.
**Why:** `react-plotly.js` 2.6.0's `useResizeHandler` is a `window` resize listener and nothing
else, so a chart whose *container* changes size without the window changing keeps Plotly's cached
geometry. The visible symptom is a hover label whose text and background box drift apart — the text
lands over the chart title and an empty box sits near the data point. It needs a container-only
resize to reproduce, of which two are known: a MUI drawer animating a chart narrower, and a classic
Windows scrollbar taking ~15px off a container the moment it appears. macOS overlay scrollbars take
nothing, so none of this shows on a Mac and it will keep arriving as a Windows-only report.
**What:** Swap `const Plot = dynamic(() => import('@/components/plotly-cartesian'), { ssr: false })`
for `import Plot from '@/components/ResponsivePlot'`. (v0.2.95.11 moved every call site off
`react-plotly.js` onto the cartesian bundle, so that is the string to grep for now — the swap
itself is unchanged, and `ResponsivePlot` loads the same module.) It is a two-line change per file, but it is not
unconditionally free: `ResponsivePlot` adds a wrapper div at `width/height: 100%` between the call
site and the chart, so anywhere the chart is sized or positioned by the element the call site
currently renders needs a look. Do them in small batches with a visual check, not as one sweep.
(Chart export is unaffected — the modebar handler is handed the graph div by Plotly itself, see
`apps/web/lib/plotly.ts`.)
**Where:** `dynatrace/HostPerformanceGraphs.tsx`, `service-level-objectives/AggregatedSloChart.tsx`
and `service-level-objectives/SLOMetricsChart.tsx`, all under
`apps/web/app/test-runs/[id]/components/`.

**Do not delete the `onEntered` resize kicks as part of this.** MUI clips a `Collapse` rather than
resizing its content, so the observed box holds its final size for the whole animation and the
observer fires only on `observe()`. The one-shot window kick is the only thing covering that case,
and `ResponsivePlot` does not replace it. Same for `kickPlotlyResize` in
`shared/ExpandableCardHeader.tsx`, which the Compare, Trends and Graphs cards use.

### Card-level window resize kicks relayout charts on hidden tabs

**Priority:** P3
**Origin:** review cycle 2 of /ship on `feat/test-run-tabs-keep-state` (2026-11-01, v0.2.97.41),
decision D12.
**Why:** visited test-run tabs now stay mounted while hidden. The page resizes only the shown
panel's charts on a tab switch, but `kickPlotlyResize`, DynatraceCard's `onEntered`,
`HostPerformanceGraphs` and the SLO charts dispatch a **window** resize, which every Plotly
listener on the page answers, hidden tabs included. Wasted relayouts, and `Plots.resize` rejects
on a hidden graph div.
**What:** fold into the `ResponsivePlot` sweep above: a chart that observes its own container
skips a zero-width box (hidden panel) and needs no window kick, except the `Collapse` case that
section says to keep.


---


## Compare card


### `ComparePresetsService.findAll` post-filters in a loop, and one shape escapes it (P2)

**Priority:** P2
**Origin:** browser verification during /ship on `fix/compare-preset-restore-baseline` (2026-10-23),
while confirming the baseline-restore fix.
**Why:** `findAll` resolves `accessibleOrgIds` via `withOrgFilter` but never puts it in the SQL. It
loads every preset matching `createdBy = userId OR isGlobal = true`, then filters in application
code: for each preset the caller does not own it calls `validateTestRunAccess` on
`baselineTestRunId` and again on `createdForTestRunId`. Two problems ride along:

1. **A generic global preset carrying NEITHER run id escapes the check entirely.** `hasAccess`
   starts `true` and is only reassigned inside those two `if` blocks, so such a row is pushed
   unchecked — visible across organizations. The SQL explicitly ORs
   `preset.createdForTestRunId IS NULL`, so that shape is reachable by design, not an edge case.
   Since v0.2.97.51 a preset whose baseline is the `control-group` sentinel counts as carrying no
   run id too (`baselineRunOf` returns undefined for it), so a global preset with that baseline and
   no created-for run is the same shape. Only the API can create one; the web UI always sends a
   created-for run. Found by the security review of PR #711; kept here rather than fixed there.
2. **It is an N+1**: two access queries per preset per list, where the org filter could be one
   predicate. Invisible at 2 presets; not at 200.

Neither is observable as a global admin — `withOrgFilter` returns `null` and the whole loop is
skipped — which is why it survived the live check that found the baseline bug.

**What:** Copy the shape `graph-presets` adopted in v0.2.96.27 (see "Graph presets are scoped by
their series' dashboards, and `findAll` alone is half a fix" in `apps/api/CLAUDE.md`): resolve
`accessibleOrgIds` once, pass it as a **required** parameter to every route, filter in SQL, answer
404 not 403 for a resource outside it, and return `[]` early on an empty org list. Note
`compare_filter_presets.organization_id` is NOT NULL already, so the predicate has something to key
on. **There is no RLS backstop** — `DB_ENABLE_RLS_ROLE` defaults to `'false'` and is set in none of
the shipped compose files.

**Where:** `apps/api/src/modules/compare-presets/compare-presets.service.ts`, `findAll` and the
`validateTestRunAccess` loop. Check `trends-presets` for the same shape while in there.

---


### The series dropdown is not virtualised, so a whole-system selection renders every option

**Priority:** P3
**Origin:** Adversarial review during /ship on `fix/compare-and-report-metric-pickers` (2026-08-21),
where the picker became multi-select at all three levels.
**Why:** With select-all on dashboards and panels, the series list is the product of both — on a
system with tens of dashboards it can reach several thousand options. MUI's `Autocomplete` renders
every option matching the current filter with no virtualisation, so the popup gets slow to open and
to type in. Nothing breaks; it degrades, and only for a selection the user opted into. The request
fan-out behind those levels is already bounded (`OPTION_FETCH_CONCURRENCY` in
`apps/web/app/test-runs/[id]/components/shared/metric-options.ts`) — this is rendering, not
fetching.
**What:** Either a `ListboxComponent` backed by a virtualiser (the pattern MUI documents for large
option sets), or a cheaper cap: stop rendering past N options and tell the user to type to narrow.
Measure before choosing — the threshold where it actually hurts has not been established.
**Where:** `apps/web/app/test-runs/[id]/components/compare/components/CompareSelectionPanel.tsx`,
the Series `Autocomplete`.

**Update (v0.2.85.0):** `@tanstack/react-virtual` is now a dependency and
`apps/web/hooks/useScrollParentVirtualizer.ts` exists, so the virtualising half of this is no longer
a from-scratch job. Two cautions that cost real time on the SLO and config tables, both of which
apply here: `useWindowVirtualizer` is wrong for this app (the window never scrolls,
`main.content-area` does), and a virtualiser's `scrollMargin` has to be re-measured — anything above
the list that expands slides it down without re-rendering it. An `Autocomplete` popup is its own
scroll container, which may make the shared hook unnecessary; check before reaching for it.

---


## Reports

### A control-group Comparisons section with no selection labels per-bucket percentiles as P90/P95 (P3)

**Priority:** P3
**Origin:** review of PR #711 (2026-11-08), control-group baseline.
**Why:** With no dashboard selected, a performance-metrics section against the control group reads panel 101
(Transaction RT Avg) from `ds_metric_statistics`, so its P90/P95 columns are percentiles of the per-bucket averages. The
run-vs-run default computes the same headers with `PERCENTILE_CONT` over raw `transactions`. Switching a template from
`previous` to `control-group` therefore lowers the CURRENT run's P90/P95 for the same run under identical headers. The avg
column is unaffected. Reading raw percentiles for the group is not an option (it would scan every member run, and it is
not what ADAPT compares), so the fix is a header or caption that says what the columns are on this path.
Two more differences the red-team pass found: the statistics cover the analysis window only
(`ramp_up = false`) where the run-vs-run default reads the full run, and the read keeps the
`metrics_source_id IS NULL` arm, so a legacy or SUT-imported Grafana panel that happens to have id
101 and no source would join the default. Options: read p90/p95/p99 from their own panels
(102/103/104), restrict the control-group default to avg, or label the columns; and drop the NULL arm
for the default.
**Where:** `getControlGroupComparison` (`PERF_TXN_RT_AVG_PANEL_ID`) in `report-data-fetcher.service.ts`; the column
headers in `comparisons-renderer.ts`.

### Control-group baseline: deferred findings from the PR #711 review (P3)

**Priority:** P3
**Origin:** /ship review of PR #711 (2026-11-08): seven specialists plus a red-team pass. The real bugs
were fixed in that PR; these were judged follow-ups.
**Why / what, one line each:**
1. **The Compare card counts baseline-less rows as "within range".** The report shows an empty state
   when nothing pairs with the group; the card has no such rule, so a panel whose group statistics
   are missing reads "N within range". `MetricsComparisonTable`'s band tally treats a null diff as ok.
2. **ADAPT's sample floor is not applied.** ADAPT folds `ADAPT_MIN_SAMPLE_COUNT` (or a config's
   `thresholds.minSampleCount`) into `control_exists`, so a 1-vs-1 artefact series is incomparable
   there. The report and the card draw a regression band for it. Panels 301-303 need a floor of 1.
3. **Membership and pooled statistics can describe different groups.** A re-evaluate rewrites
   `ds_control_groups` before `control-group-statistics` runs (heavy stage, softFail, upsert with no
   DELETE), and `delete-test-run`'s `updateControlGroup` deletes the group's statistics without
   recomputing them. The heading names the current members beside numbers from another membership,
   or none. Candidate: read only rows with `s.updated_at >= g.updated_at`.
4. **Unscoped and fanned-out reads.** The report reads the group's whole `ds_control_group_statistics`
   per section; the card sends one `/metrics/control-group-statistics` per panel, each re-authorizing
   and re-resolving the group. Scope by `cur`'s dashboard and panel ids; add a batch endpoint.
5. **Units.** The worker picks a control row's unit by `DISTINCT ON` order, not recency, and the card
   does not rescale control values by unit while the report does.
6. **Design polish.** The graph's series table shows equal min/mean/max for the flat mean line; an
   empty "Control group" row and footer remain when there is no mean; the caption under the picker
   lists up to five long run ids and repeats the run count; the field label still says "Select Test
   Run"; the two pickers describe the control group in different words; `SavePresetModal`'s baseline
   chip uses mode-blind `error.dark` (pre-existing styling).
7. **Simplification (advisory).** `ParseUUIDPipe`/`ParseIntPipe` instead of the hand-rolled checks in
   `getControlGroupStatistics`; `ControlGroupInfo` duplicates `ControlGroupSummary`;
   `ControlGroupSqlRunner` duplicates `series-grouping/run-scope.ts`'s `SqlRunner`;
   `getControlGroupComparison` re-implements the run-vs-run selection helpers.
8. **The card's CURRENT side still lets the metrics source win.** v0.2.97.52 made the control side
   AND the dashboard and source ids, but `findDSMetricStatisticsMultiple` (shared with run-vs-run
   and Trends) still takes the source alone, and the card pairs by series name on a response that
   carries no dashboard id. On a source shared by two dashboards the current value can be the other
   dashboard's. Predates the control group; fix on the shared read and check Trends.
9. **A partly paired report section still counts never-compared rows as "within range".** The
   empty-state rule covers a section where NOTHING pairs; beside pooled series, every URL or "All
   aggregated" row (and in run-vs-run, every series missing from the baseline run) is rank 0 and
   lands in the ok tally and its filter chip. Needs a "not compared" band in the renderer, which
   touches the CSS-only filter contract (see "The Comparisons groups and filters run with no script"
   in `apps/api/CLAUDE.md`).
10. **Failures read as facts.** `getControlGroupForRun` maps a database error to "no control group
    yet" in a stored report; the web caches a failed `fetchControlGroup` as "no group" for the
    session, and maps a 4xx/5xx statistics answer to "not pooled".
11. **A zero baseline reads as "within range".** `percentDiff` returns null for a 0 baseline, so a
    healthy group's 0% error rate against 5% now is neutral. Pre-existing, but common in this mode.
12. **The sentinel is not reserved.** A run whose id is literally `control-group` (or `previous`,
    `previous-successful`) would be read as the sentinel. Reserve the names at ingestion.

### Two Compare-card wirings for the control group have no test

**Priority:** P3
**Origin:** review of PR #711 (2026-11-08).
**Why:** Both were checked by hand in the running app, and nothing pins them. `CompareCard` hands `useComparePresets`
`compareData.baselineOptions` rather than `relatedTestRuns`; revert that and a preset saved against the control group
silently stops restoring its baseline (series load, card renders nothing). `MetricsComparisonTable` passes
`{ mean: row.byColumn.avg?.selected_value }` to `ComparisonPlot`; mis-key it and the flat mean line disappears. The
existing tests feed the hook and the plot hand-built props, so neither revert fails a test. Needs a render of each
parent, not of the child.

### A late template load in the settings dialog can overwrite a different template

**Priority:** P2
**Origin:** the adversarial pass on `feat/report-sections-drag-drop` (2026-11-04). Found by reading the source, not
reproduced. Predates that feature.
**Why:** `TemplateManagementDialog`'s load effect has no cleanup. Edit template A, close, edit template B, and if A answers
last the form holds A's name, description and sections while its save calls `updateTemplate(editingTemplate.id, ...)`
(`useReportingTemplateManagement.ts`) with B's id: A's content is written over B. The only tell is A's name in the field. It
needs a slow answer and a quick close and reopen. A's `finally` also clears the spinner while B is still loading.
**Fix:** a `cancelled` flag in that effect guarding the state writes and the `finally`, as `templateLoad` does in the
builder.

### Report builder drag and drop: follow-ups from v0.2.97.46

**Priority:** P3
**Origin:** the /ship reviews of `feat/report-sections-drag-drop` (2026-11-03 and 04). None blocks shipping or loses
data. The user stopped the review loop and chose to file these rather than run another cycle.
**Where:** `apps/web/components/reports/report-generation/`.

**Design calls, approved as follow-ups:**
- **The drop slot can sit out of view beside an expanded card taller than the canvas.** `insertIndexFor` puts it at
  that card's far edge and nothing scrolls it in. The drop still lands correctly. Do not just `scrollIntoView` the slot:
  the jump can flip which half of the card the pointer is over, which moves the slot, which scrolls again.
- **The first Test Comparisons section shifts the layout.** It mounts the baseline picker above the builder, in a
  `flexShrink: 0` block, so the cards jump down about 150 px (estimated) on release. A click does the same. Moving the
  picker below the canvas is the likely fix.
- **Section accents and order badges are fixed hexes, some below readable contrast.** Icon on its tint on dark paper:
  `text_block` 1.76, `index` 1.81, `dynatrace_hosts` 1.84, `awr` 2.01. White order digits: `trends` 2.37,
  `top_10_lists` 2.50, `graphs` 2.74. Same class as trap 2 in `apps/web/CLAUDE.md`, across all fourteen types.
- **Keyboard reorder next to an expanded card is unreliable.** The reorder collision is `closestCenter` on tall rects, so
  an expanded card does not move and a collapsed one jumps two places. Same as before this feature.

**Polish left by the second review pass:**
- **Shared baseline picker copy.** "Sections currently use different baselines" is wrong for one pinned section plus
  one unset, where only one baseline is in use. "Select from 0 available test runs" reads as a dead end, though the list
  still offers the resolved-per-report options. "Applied to all N" stands beside an empty field when the pinned id does
  not resolve to an option (a deleted run, or a failed candidate fetch).
- **The focus ring is clipped** on the starting-point buttons and palette rows: both are full width in an `overflowY: auto`
  scroller and the ring paints outside it. `outlineOffset: -2` showed all four edges in a scratch render.
- **`baselineBlockReason` shows on the starting-point screen**, where there is no Generate button and no picker to act
  on it, after Cancel or Back with an unpinned comparisons section. Gate it on `!showTemplateSelector`, as the button is.
- **`overflowAnchor: 'none'` is permanent** on the canvas, though its reason applies only during a palette drag. Scope it
  with the `enabled` prop.
- **Stale comments.** The baseline seed in `handleAddSection` still says the picker reads "Applied to all", and the
  `SECTION_CONFIG` docblock says thirteen and eleven types where there are fourteen.
- **Tests owed**, each with a mutant that survives today: the `cancelled` guards on `setError` and `setTemplatesLoading`;
  the `to >= 0` half of the reorder guard; the helper text when nobody has pinned a baseline; the seed with one section
  pinned and one unset, which also needs a decision on what should happen there.
- **Optional simplifications.** `allOnSharedBaseline` could merge into `sharedBaselineId` by tightening its meaning; three
  declarations in `STARTING_POINT_SX` are no-ops in Chrome (not measured in Firefox or Safari); the two starting-point
  cards could share a `StartingPointCard` (about 22 lines).

**Found by the final adversarial pass, by reading the source, none reproduced:**
- **The builder stays live during an in-flight Generate.** `sections` is captured at the click, so a drop made while the
  request is out is silently missing from the report. The response can also close the dialog mid-drag: dnd-kit does not
  detach its sensor when `DndContext` unmounts, and `ClearDragWhenIdle` unmounts with it, so after a keyboard drag the arrow
  keys are swallowed page-wide and `dragging` stays true until a Space, Enter, Tab or Esc. Lock the builder while
  `isSubmitting`, and call `clearDrag` where the render phase handles `open`.
- **Holding Escape cancels the drag, then closes the dialog.** MUI's modal does not filter `event.repeat`, so the first
  auto-repeat lands after `dragging` cleared, and the report in progress is out of reach on reopen. Ignore a repeated
  `escapeKeyDown` in `onClose`.
- **Space or Enter during a pointer drag of a palette row adds a section**, because a keyboard click has `detail === 0`.
  Return early from the row's `onClick` while `isDragging`.
- **A failed template fetch after a scope change leaves the old scope's templates clickable.** `setTemplates([])` at the top
  of the effect.

**Coverage:** the three fixes that landed last (late template load, reopen, keyboard drag hint) had no specialist pass and no
browser run; the adversarial pass read them and found no defect in them. The second Red Team pass was stopped before
reporting. See the PR.

### Comparisons group filters: review follow-ups deferred from v0.2.97.40

**Priority:** P3
**Origin:** the second /ship review pass on `feat/report-collapsible-scenario-groups`
(2026-10-31). Nothing critical; the user chose to ship with these listed rather than run a
third full review cycle.
**What:**
- **Band vocabulary is hand-listed in four places** (`BANDS` and `GROUP_FILTER_TONES` in
  `report-style.ts`, `BAND_CHIPS` and the `groupFilter` options in `comparisons-renderer.ts`).
  `satisfies readonly ReportBand[]` rejects an unknown band but does not require every band. Key
  the per-band metadata on a `Record<ReportBand, …>` and derive the lists from it.
- **"Show only" depends on build order.** `groupDisclosure` pushes each group's bands into a
  closure array that `groupFilter()` reads later, and "only group" is computed twice (map size
  for `open`, array length for the filter). Build an explicit `{ bands, html }` list per branch
  and derive both from it.
- **The chip rules anchor `:has()` on the whole group**, so a row hover re-walks the group. The
  cheaper anchor (`.report-band-filter:has(…) ~ div tr`) works in browsers, but jsdom's nwsapi
  misses `~ div tr` on this markup, so the contract spec could no longer check it. Needs a
  selector the spec's engine also evaluates, or a hand-resolved sibling step in
  `hiddenByFilterCss`.
- **Test strength:** the row-graph chip spec never checks the graph of a row that stays visible;
  the print-guard regexes only reject the exact old selectors; the downloaded-HTML counter spec
  uses a hand fixture rather than the renderer's output; nothing runs the closed-group print rule
  in a real Chromium (PDF text extraction was manual).
- **`jsdom` and `jest-environment-jsdom` are not declared in `apps/api`** — both resolve only
  because `apps/web` hoists them. The contract spec's meaning depends on that jsdom's selector
  engine, so a bump on the web side changes what it proves.

### The SLO ACTUAL column carries three statistics with nothing marking which

**Priority:** P2
**Origin:** adversarial review during /ship on `fix/report-slo-actual-worst-target` (2026-10-14),
finding 7. Labelling was offered as an option when the fix was extended to averaged SLOs and
declined for v0.2.97.24, so this records the cost rather than reopening the choice.
**Why:** after v0.2.97.24 `SloRenderer.worstTargetValue` makes that one column mean three
different things depending on the row: the worst **failing** target (any FAIL), the target
closest to the threshold (PASS on a per-target check), or `panel_average` (PASS on an averaged
check, or a FAIL where the average itself is what failed). Nothing on the page distinguishes
them, and the Requirement column beside it still reads "Average value should be less than 500 ms"
from `requirementSubject`. So a reader of a FAIL row on an averaged SLO sees a requirement about
an average next to a number that is not the average, indistinguishable from the row above it
where the same column *is* one.
**The sharper half:** for that row the mean the check nominally evaluated appears **nowhere** in
the report — the per-series breakdown is opt-in (`showFailureDetails`) and lists targets, not the
panel average — so "the mean passed, one series failed" is not reconstructible from the stored
artefact. That is information loss, not just ambiguity.
**Options, cheapest first:** a `worst` marker chip beside the value when `worstTargetValue`
supplied it; a column footnote; or a second column carrying the average. The renderer already
knows which branch produced the number, so the plumbing is a return-shape change
(`{ value, kind }`) rather than new data.
**Related:** the same column disagrees with the web SLO card and the Slack/Teams summary, which
still read `panel_average` directly — see "First-row selection" for the `DataAggregator:322`
writer.

### A chart's series table is uncapped, and one chart can carry 300 legend rows

**Priority:** P2
**Origin:** performance specialist during /ship on `feat/chart-standard-sweep` (2026-10-03).
**Why:** `transaction-response-times-renderer.ts` maps `scenarioData.transactions` with no
slice, `error-analysis-renderer.ts` maps every distinct response code, and
`graphs-renderer.ts` has one chart per preset with uncapped series. The series table replaced
a swatch strip and carries five cells per row, so the HTML per chart grew even after the
inheritance fix in this release (type and colour declared once on the container rather than
per cell). A JMeter scenario with 300 transactions therefore emits a 300-row legend — which
is also 300 lines on the chart above it, so the readability problem predates the legend.
**Measured before the inheritance fix:** 1 series 4,028 B, 10 series 23,216 B, 30 series
65,876 B, against 440 B / 3,473 B / 10,233 B for the strip it replaced. The report HTML is
stored in Postgres, emailed and run through Puppeteer, so this lands against mail size limits.
**What:** cap both the drawn series and the legend rows at a top-N with a "+N more" row, the
way `comparisons-renderer.ts` caps itself at `MAX_ROW_CHARTS = 20`. Re-measure after the cap.

### The graphs section emits one chart per panel with no cap, and each now carries a hover layer

**Priority:** P2
**Origin:** performance + adversarial reviews during /ship on `feat/report-chart-hover-legend`
(2026-10-03).
**Why:** `graphs-renderer.ts` auto-discovery maps `timeSeriesData` to one chart per panel with
no `slice`, where `comparisons-renderer.ts` caps itself at `MAX_ROW_CHARTS = 20`. Each chart
now also carries up to 48 pre-rendered cursor readouts. Measured after the constants moved into
`CHART_HOVER_CSS`: **19.2 KB of hover layer on a 3-series chart** (was 29.4 KB), rising with the
series count because each band names up to ten of them. At 200 charts that is megabytes of HTML
in a document stored in Postgres, served from the share page and run through Puppeteer, and
nothing guards the total — `report-generation.service.ts` only *records* the byte length.
**What:** cap the charts a graphs section may emit (and say so in the section, the way the
50-series link cap does), then re-measure. Related: the uncapped series table in the
previous item.
**Not** by making the bands coarser — 22px is a usability dial and halving it only buys ~9 KB.

### `Math.max` of an all-zero scenario renders `-Infinity` on the y axis

**Priority:** P3
**Origin:** coverage audit during /ship on `feat/chart-standard-sweep` (2026-10-03). Pre-existing,
not introduced by that branch.
**Why:** `transaction-response-times-renderer.ts` computes
`Math.max(...dataPoints.flat().filter((v) => v > 0))`. If every bucket of every transaction in a
scenario is 0 — or parses to 0 via `parseFloat(...) || 0` — that is `-Infinity`, `yMax` is
`-Infinity`, and the tick labels render the literal string `-Infinity`.
**What:** fall back to a sensible axis (`yMax = 1`) when the filtered set is empty, the way
`chart-svg.service.ts`'s `range()` already does for a unit with no in-window points.

### The Unit column repeats a unit the values already carry

**Priority:** P4
**Origin:** design specialist during /ship on `feat/chart-standard-sweep` (2026-10-03).
**Why:** `chart-svg.service.ts` formats its stats through `formatValue`, which suffixes ms/s/%,
so a row reads `287.36 ms` next to a Unit column reading `ms`. The column is NOT redundant for
every unit — `req/s` and other unsuffixed units are only named there — and the stats legitimately
rescale per value (`900 ms` and `1.2 s` on one axis), so it was left alone rather than half-fixed.
**What:** decide one display unit per series table, strip the per-value suffix, and let the Unit
column carry it. Only worth doing together with the cap above, since both are about the width of
that table.


### Prose `{perfana-previous-*}` and a `previous-successful` comparison name different runs

**Priority:** P2
**Origin:** adversarial review during /ship on `chore/misc-improvements` (2026-08-30), finding F3.
**Why:** the four Comparison variables are resolved ONCE per report by
`ReportHtmlCompilerService.lookupVariableValues`, which always takes the immediately preceding
run. A comparisons section set to `previous-successful` resolves its own, potentially older,
SLO-passing baseline through `getPreviousTestRun(testRun, { sloPassedOnly: true })`. So prose
reading "Compared against {perfana-previous-test-run-id} ({perfana-previous-start-datetime})"
names one run while the table under it compares against another. Before this release only the
run id was exposed and the mismatch was one token; the release adds start time, end time and
release, which makes the sentence read as a full and confident provenance claim that is wrong.
**Why it was not just fixed:** the variables are document-scoped and the baseline is
section-scoped, and one report may hold several comparison sections with different baselines —
so there is no single "the previous run" for the document to resolve. That is a design question,
not a bug to patch.
**What:** either (a) document the variables explicitly as "the run before this one", never "this
section's baseline", and say so in the picker hint, or (b) add a second set of section-scoped
variables that resolve against the section's own baseline. (a) is cheap and honest; (b) is what
an author actually wants when writing a sentence about a comparison.
**Where:** `apps/api/src/modules/reports/services/report-html-compiler.service.ts`
(`lookupVariableValues`), `packages/shared/src/utils/report-variables.ts` (the Comparison group
hints), `apps/api/src/modules/reports/renderers/comparisons-renderer.ts` (`resolveBaseline`).

### Report preset lookups run in the system context, so a template can name any organization's preset

**Priority:** P2
**Origin:** adversarial review during /ship on `fix/trends-series-identity-and-report-graphs`
(2026-09-16). The reviewer proposed gating the lookups on owner/global in the system context; the
decision at the time was to ship without it and track it here.
**Why:** `getGraphPresetPanels` and `getTrendsPresetSeries` in
`apps/api/src/modules/reports/services/report-data-fetcher.service.ts` resolve preset ids from
`graph_presets` / `trends_presets` by id. Report HTML generation runs with an empty `userId`
(the system-call convention, see `project_report_renderers_system_context`), so the org filter
is empty and any uuid a template's section config names is looked up. A section config is
caller-supplied JSON on the template, so a member of org A who guesses a preset uuid from org B
gets that preset's dashboard labels, panel titles and metric names rendered into their report —
the series *values* still come from A's own run, so it is metadata disclosure, not data. The uuid
guard added in this release only stops non-uuid ids from reaching the query.
**What:** at template save / section preview time, where a real `userId` exists, refuse preset
ids the caller cannot read (`AuthorizedBaseService`-style check); in the generation path, join the
preset to the template's organization rather than trusting the id. Both graph and trends presets.
**Where:** `report-data-fetcher.service.ts` (`getGraphPresetPanels`, `getTrendsPresetSeries`),
`report-templates` save/preview handlers.

### The trend-preset chart encodes the run index as a Date

**Priority:** P4
**Origin:** adversarial review during /ship on `fix/trends-series-identity-and-report-graphs`
(2026-09-16).
**Why:** `renderTrendPresetCharts` in `apps/api/src/modules/reports/renderers/graphs-renderer.ts`
reuses the time-series chart for a categorical axis by writing `new Date(i)` for run `i` and
reading the run back with `runs[dp.time.getTime()]`. It works and is pinned by the renderer spec,
but it couples the chart's x values to the run window's array order, and a future `ChartStyle`
that sorts or dedupes points by time would silently relabel runs.
**What:** give `ChartStyle.categorical` its own `{ label, value }[]` input and let `renderChart`
lay out categories without going through `Date`.
**Where:** `graphs-renderer.ts` (`renderTrendPresetCharts`, `renderChart`).

### An SLO-passing predecessor lookup scans the whole scope when nothing ever passed

**Priority:** P4
**Origin:** performance + adversarial review during /ship on `chore/misc-improvements`
(2026-08-30), findings F11 and the performance specialist's index note. Both judged it acceptable
as shipped; recorded so the shape is known rather than surprising.
**Why:** `consolidated_result ->> 'meetsRequirement' = 'true'` is not indexable, so it becomes a
per-row heap filter. `idx_test_runs_system_env_workload_start` still carries the three equality
columns and the `ORDER BY start_time DESC`, so the planner walks that index backwards and stops
at the first passing row — cheap in the normal case. The pathological case is the one the feature
exists for: a system/environment/workload where nothing ever passed walks the entire history for
that scope and returns nothing, on every report render and every section preview.
**MEASURED on production 2026-09-23: not worth fixing, and this item can be closed.**
Five scopes have never had a passing run, and the deepest holds **9 runs** — not the hundreds the
note below assumed. Walking 9 index entries backwards costs nothing, so the pathological case the
partial index exists for does not exist on this deployment. Re-measure before reopening; the query
that answers it is in `perfana-open-hypotheses-probes.sql` section 3.
**What:** if a deploy is seen spending time here, add the partial index
`CREATE INDEX CONCURRENTLY idx_test_runs_sew_start_slo_ok ON public.test_runs
(system_under_test_id, test_environment, workload, start_time) WHERE completed AND
(consolidated_result ->> 'meetsRequirement') = 'true';` — or put a start_time floor on the
lookup. Measure first; run counts per scope are in the hundreds today.
**Where:** `apps/api/src/modules/reports/services/report-data-fetcher.service.ts`
(`getPreviousTestRun`, `previousRunSloMiss`).

### Report values can still be restyled by a CI-supplied config value

**Priority:** P3
**Origin:** the escaping work during /ship on `chore/misc-improvements` (2026-08-30).
**Why:** `renderMarkdown` does not consume backslash escapes — it HTML-escapes and then
pattern-matches — so a backslash inserted by `escapeMarkdownValue` survives verbatim into the
published HTML. That forced the escaper to be narrowed to the constructs a backslash genuinely
breaks (the `](` link join, line-leading heading and list markers); escaping every CommonMark
character printed `Release 1\.2\.3` into reports, and escaping `` ` `` and `*` never neutralised
anything because the inline patterns do not look at the preceding character. What remains is that
emphasis and code spans inside a test-run configuration value can restyle a phrase in a report
served unauthenticated over a share link. No href, no HTML — defacement, not injection.
**What:** teach `renderMarkdown` to consume backslash escapes. That closes the gap and lets the
escaper go back to being broad without printing artifacts.
**Where:** `packages/shared/src/utils/markdown.ts` (the `INLINE` pattern in `inline()`),
`packages/shared/src/utils/report-variables.ts` (`escapeMarkdownValue`).

---


## Metrics dropdowns

### Row-menu drill-downs reconstruct scenario/transaction from a series NAME, which is lossy

**Priority:** P3
**Origin:** adversarial review during /ship on `feat/metric-card-links` (2026-09-22).
**Why:** "View in Performance Analysis" on an anomaly or SLO series row goes through
`parseRequestInfoFromMetric`, which splits `metric_name` at the first `.` and takes the scenario from
the dashboard label. Two shapes the worker writes are ambiguous on the way back: a transaction or
bare sampler containing a dot (`/v1.2/users`, `login.php`) yields the wrong transaction fragment and
seeds the overview's substring filter with it; and the literal `default` is overloaded — the worker
labels a NULL scenario `default`, so `scenarioFilterKey` maps it onto the overview's "No Scenario"
group, which means a JMeter scenario genuinely *named* `default` cannot be drilled into (and an
empty-string `scenario_name` is labelled `Performance test metrics ` with a trailing space, which
`perfTestSeriesRef` never composes). Pre-existing for the tracing/Dynatrace drill-downs; v0.2.96.5
widened the surface.
**What to do:** either carry `scenario_name` / `transaction_name` / `sampler_name` structurally on
the rows that offer the drill-down (`ds_adapt_results`, `check_results.targets`) so no parse is
needed, or normalise the two edge shapes in the worker (`COALESCE(NULLIF(scenario_name, ''), …)`)
and document the dot limitation next to `samplerMetricNameSql`.

### Retire the synthetic "All aggregated" option once every retained run has the real dashboard

**Priority:** P3
**Origin:** simplification + adversarial review during /ship on `feat/all-aggregated-perf-dashboard` (2026-09-08).
**Why:** v0.2.95.4 gave the perf-test pipeline a real `Performance test metrics all aggregated`
dashboard carrying a genuine `All aggregated` series on every panel. The older synthetic path —
which fabricates the same name on four RT panels and answers it from `/aggregated-metric-timeseries`
— now duplicates it, which is why that release had to add a collision guard in six places
(`shouldOfferAllAggregated`'s `existingNames` parameter, `isAllAggregatedDashboard` at the three
web add-series sites, and `isSyntheticAllAggregated` in the API report fetcher), and v0.2.95.5 a
seventh (`presetAggregateSpec`, for saved graph presets). The guard is permanent overhead for a
transitional state.
**What to do:** once no retained run predates the real dashboard, delete `AGGREGATABLE_PERF_PANELS`,
`offerAggregatedOption`, `shouldOfferAllAggregated`, `fetchAggregatedSeriesData`,
`fetchAggregatedStatistics`, `normaliseLegacyAggregatedSeries`, both `/aggregated-metric-*`
endpoints, the `getAggregatedSeriesRows`/`getAggregatedTrends` branches, `presetAggregateSpec` +
`AGGREGATED_PERF_SPECS` and the `aggregate` arm of `GraphsRenderer.renderPresetCharts`, and the
collision guard itself — roughly 230 web lines plus the API endpoints.
**Blocked on:** presets store `isAggregated: true` with a metric name of `All aggregated — <panel>`
(`apps/web/lib/trends-presets.ts`, `compare-presets.ts`), so this needs a preset migration, not just
a deletion. Do not do it before that.

### The synthetic "All aggregated" reroute ignores `source` — in the card AND the report

**Priority:** P3
**Origin:** adversarial review during /ship on `fix/report-graph-preset-aggregated-series` (2026-09-08).
**Why:** `useGraphsData.fetchSeriesData` (`apps/web/.../graphs/hooks/useGraphsData.ts:393`) and
`presetAggregateSpec` (`apps/api/.../reports/services/url-perf-panels.ts`) both reroute a series to
the run-wide rollup on `metricName.startsWith('All aggregated')` + `!isAllAggregatedDashboard(...)`
+ a panel id in 101-105/201-205. Neither checks `source === 'performance-metrics'`, which IS stored
in `series_config`. Panel ids are not unique across metrics sources — this dev DB has Grafana
dashboards with panel id 101 — so a Grafana series whose legend begins `All aggregated` is silently
answered from the transaction rollup. `shouldOfferAllAggregated` gets this right and its test pins
it (`expect(shouldOfferAllAggregated('grafana', 102, [])).toBe(false)`); the two restore paths do not.
**What to do:** add the `source` condition to BOTH sites in one change. Fixing only the API
reintroduces the card/report divergence that v0.2.95.5 removed.
**Blocked on:** `packages/shared/src/entities/graph-preset.entity.ts:9` declares
`source: 'grafana' | 'dynatrace'` while the DTO (`create-graph-preset.dto.ts`) and every stored
perf-test preset carry `'performance-metrics'`. Widen that union first, and rebuild
`packages/shared/dist` — `apps/api` type-checks against dist, not src.

### `GraphsRenderer` draws a preset's aggregate series after its stored ones, not in authored order

**Priority:** P4
**Origin:** pre-landing review during /ship on `fix/report-graph-preset-aggregated-series` (2026-09-08).
**Why:** `renderPresetCharts` partitions `preset.panels` into stored and aggregate and concatenates
stored-first, so a preset authored as `[All aggregated, Heap]` draws `[Heap, All aggregated]`. That
changes each series' colour (`CHART_COLORS[(colorOffset + i) % …]`) and, on a multi-unit chart, which
unit owns the left axis. Not a regression — before v0.2.95.5 a preset holding an aggregate rendered
nothing at all — but reports are compared run to run, so a stable colour per series matters.
**What to do:** re-sort the combined result back onto `preset.panels` order after the two fetches.
The results are sparse (a selector with no rows is skipped), so match on
`(dashboardLabel, panelTitle, metricName)` rather than by index.

### `buildPresetAggregatedPanels` fetches its series serially

**Priority:** P4
**Origin:** adversarial review during /ship on `fix/report-graph-preset-aggregated-series` (2026-09-08).
**Why:** the loop awaits one `getAggregatedSeries` at a time, and each is a `test_runs` round trip
plus a full-run aggregation over `transactions` / `requests_raw` held inside the request's RLS
transaction. Measured 1,128 ms per series on a 1.4 M-row run, and a preset can legitimately hold
three (avg/p90/p95 of the same metric). The sibling `getAggregatedSeriesRows` already uses
`Promise.all`. v0.2.95.5 removed the sort (t-digest instead of `PERCENTILE_CONT`), which is the bulk
of it, so this is now a smaller win than it was.
**What to do:** `Promise.all` the selectors, and hoist `getAnalysisWindowBounds` out of the loop —
it returns the same answer for every selector on the same run.

### `MetricSelectionCascade` re-implements the "don't offer it twice" rule inline

**Priority:** P3
**Origin:** maintainability + coverage review during /ship on `feat/all-aggregated-perf-dashboard` (2026-09-08).
**Why:** `apps/web/components/reports/report-generation/MetricSelectionCascade.tsx` builds its own
predicate (`source === 'performance-metrics' && spec && RT-metric && !names.includes(...)`) rather
than calling `shouldOfferAllAggregated`, because its panel set is deliberately narrower (RT panels
only, excluding the error-percentage panels 105/205). The `!names.includes(ALL_AGGREGATED_OPTION)`
clause now lives in two files with two independently-worded comments. Functionally correct today;
it is where a future change to the rule will be missed.
**What to do:** give the cascade its own named predicate next to `shouldOfferAllAggregated` in
`apps/web/lib/aggregated-perf-series.ts` so both are visible in one file.

### The VU roll-up's max is an upper bound, and its average is sample-count weighted

**Priority:** P3
**Origin:** eng + adversarial review during /ship on `feat/all-aggregated-perf-dashboard` (2026-09-08).
**Why:** `VirtualUsersProcessor` computes the all-aggregated thread figures from the per-scenario
aggregates: the average is weighted by each scenario's sample count against the longest-running
scenario (correct duration weighting), but the max is the plain sum of per-scenario maxima, which
overstates the peak whenever scenarios do not peak simultaneously. The exact answer needs a common
time grid. Grouping the raw rows on `time` does NOT give one — measured on a real run, samples are
sub-second and independent per scenario, so 128,919 of 128,919 timestamps carry one scenario each and
the sum degenerates to individual sample values (65.7 against an actual 1249).
**What to do:** `time_bucket_gapfill` + `locf` per scenario onto a 1s grid, then `SUM` per bucket and
`AVG`/`MAX` over buckets. Needs both window bounds, and `end_time` is null on a running test, so the
incremental path needs a fallback.


### An unmatched dashboard/panel pair is an unindexed scan of the whole ds_metrics hypertable

**Priority:** RESOLVED in v0.2.96.13 — scoped + bounded; the covering index was deliberately not added (see below)
**Origin:** adversarial review during /ship on `perf/metric-dropdown-statistics-source` (2026-09-08).
**Why:** Called without `testRunId` — the report-template path, where `MetricSelectionCascade`
makes it conditional and fans one request out per selected panel — `getDistinctMetricNames` filters
on `panel_id` + `application_dashboard_id` only. Neither `uniq_ds_metrics_upsert` nor
`idx_ds_metrics_panel_lookup` leads with those, so there is no usable index prefix and no chunk
exclusion. There is no `statement_timeout` on this path either (only
`test-runs-performance-query.service.ts` sets one). Combined with the missing authorization above,
an authenticated caller can aim it deliberately. Note the *scoped* call is fine and needs nothing:
TimescaleDB applies a native `Custom Scan (SkipScan)` there — measured 3.9 ms, `Heap Fetches: 0`.
**MEASURED on production 2026-09-23, and it is as bad as the shape suggests.**
`pg_stat_statements`, same window for both: the **unscoped** form is 7 calls at a **54,077 ms
mean**, 3,211,340 blocks (25 GB); the **scoped** form is 827 calls at a **10.1 ms mean**, 12,757
blocks (100 MB). A direct `EXPLAIN` of one pair gave 6,720 ms / 583,333 buffers unscoped against
**13.9 ms / 34 buffers** scoped — 484x the time and ~17,000x the buffers, and the production mean
is worse than the pair I probed. So the answer to "is it hot" is: rare but pathological. Seven
calls spent 378 seconds; whoever made them waited the better part of a minute per panel.
**FIXED in v0.2.96.13.** `getDistinctMetricNames` now resolves the dashboard's most recent run
when the caller gives none — through `application_dashboards` -> `test_runs`, never through
`ds_metrics`, since asking `ds_metrics` which run touched a dashboard last is the same unindexed
scan — and answers scoped to it. That is also the better answer: the report-template picker wanted
today's series, not every name the panel ever recorded. When the resolved run has no rows for the
panel (a dashboard added after it, or a failed collection) the unscoped scan still runs so the
picker is never silently empty, now wrapped in `SET LOCAL statement_timeout = '10000ms'` —
matching `TestRunsPerformanceQueryService.LIVE_QUERY_STATEMENT_TIMEOUT_MS`. Both halves are
mutation-tested independently.

**The covering index was deliberately NOT added.** It would be a full index over every row of a
27 GB continuously-written hypertable, on top of the 17 GB of `test_run_id`-leading indexes
already there, to fix a query that ran 7 times. If the fallback turns out to be hot after this
ships, revisit — the `pg_stat_statements` line to watch is the unscoped `SELECT DISTINCT
"dsMetrics"."metric_name"` shape, which should now approach zero calls.

**Residue:** the latest-run resolution has only been EXPLAINed on a dev database (47 runs, where
it seq-scans `test_runs` because that is cheaper at that size). It is *expected* to use
`idx_test_runs_system_env_workload_start` at production scale, since `workload` is unconstrained
and only (sut, env) is fixed, leaving a few hundred rows to top-N sort. Confirm that with the
probe rather than assuming it.

**Original options considered:** A covering index for the unscoped shape (`application_dashboard_id, panel_id,
metric_name`), a `SET LOCAL statement_timeout` on the path, or require `testRunId`. The index is
the real fix but it is a full index over every row of a 27 GB continuously-written hypertable,
on top of the 17 GB of `test_run_id`-leading indexes already there — weigh the write cost. Cheapest
correct option given only 7 calls: scope the report-template path to the dashboard's most recent
run, which also fixes the staleness the comment below describes (it currently offers series from
runs whose naming has since changed). That is a behaviour change and wants a decision, not a
drive-by.
**Where:** `apps/api/src/modules/metrics/metrics.service.ts` (`getDistinctMetricNames`).

---

### The panel list is still ~0.9s, and the client refetches the whole run's aggregate per dashboard

**Priority:** P2
**Origin:** performance review during /ship on `perf/metric-dropdown-statistics-source` (2026-09-08),
after the DISTINCT-first rewrite took it from 2035 ms to 927 ms.
**RE-MEASURED on production 2026-09-23: 2,740 ms.** `pg_stat_statements` for the same statement:
64 calls, 1,358 ms mean, 941 MB.

**The visibility-map diagnosis is REFUTED — do not chase vacuum.** A first reading of that
re-measurement blamed `Heap Fetches: 41316` on a cold visibility map. Probed against production the
same day (probe pack: `~/Downloads/perfana-vm-heapfetch-probes.sql`), every part of that fails:

- `Heap Fetches: 0` on all three index-only scans, not 41,316.
- `relallvisible / relpages = 100.0%` on every chunk that has pages.
- `n_dead_tup 0`, `dead_pct 0.00` on all three hot chunks; `last_autovacuum` two hours before the probe.
- Worker budget has headroom: `max_worker_processes` 32 against `timescaledb.max_background_workers`
  16 + `max_parallel_workers` 8.
- And execution came in at **3,657 ms — a second SLOWER than the 2,740 ms** that prompted the
  investigation, with heap fetches at zero. Whatever costs the time, it was never the heap.

**The real shape, from that same EXPLAIN.** The run lives in exactly one chunk
(`_hyper_1_698_chunk`, uncompressed, 7,357 MB); every other chunk contributes 0 rows and costs ~2 ms.

```
Index Only Scan .. _hyper_1_698_chunk_idx_ds_metrics_panel_lookup
    rows=3,198,212   2,749 ms   Heap Fetches: 0
  -> Merge Append    rows=3,198,212   3,110 ms
  -> Unique          rows=23,523      3,596 ms
  -> GroupAggregate  rows=643         3,632 ms
```

3.2 M index tuples read to emit 643 rows, a 5,000:1 ratio, and 2.7 s of the 3.6 s is that one scan.
`Unique` dedups a sorted stream, so it must consume every row and nothing downstream can shortcut
it. This is not a regression in the index — it is the **"still linear in the run"** property this
entry already described, showing up as the runs get bigger. That also explains the recorded dead
end where a single-column `DISTINCT` is SkipScanned in 3.9 ms while this five-column one is not:
the fix has to make the scan sublinear, not make the heap cheaper.

**Incidental, and worth correcting in the record:** `ds_metrics` is not append-only. Production
shows 154 M updates against 1.14 B inserts (13.5%), and on chunk `_hyper_1_698_chunk` specifically
`n_tup_upd` (12.99 M) *exceeds* `n_tup_ins` (7.49 M) — the ramp-up `UPDATE`, force-refetch upserts
and perf-test re-insert paths from migration 1805. Autovacuum is keeping up at the default 0.2
scale factor today, so there is nothing to fix, but do not reason about this table as append-only.
**Why:** 927 ms is an index-only scan over `idx_ds_metrics_panel_lookup` of every distinct
(panel, metric) tuple in the run — better than walking every data point, but still linear in the
run. The client makes it worse: `useGraphsData.fetchPerformanceTestPanels` and
`useTrendsData.fetchPerformanceTestPanels` fetch the entire `/ds-metrics/available/:testRunId`
aggregate and filter by `dashboard_label` in JavaScript, so selecting each dashboard re-runs the
whole-run query. The response is also unbounded — one run here carries 381 panel rows and 4,631
metric names in a single payload.
**What:** Accept a `dashboardLabel` (or `applicationDashboardId`) query parameter so the client
stops pulling the whole run to render one dashboard's panels. `ds_metric_statistics` is NOT the
answer — see the comment in `getAvailableDashboards` for why it is both faster and wrong.
**Where:** `apps/api/src/modules/metrics/metrics.service.ts` (`getAvailableDashboards`),
`apps/web/app/test-runs/[id]/components/{graphs,trends}/hooks/`.
**Constraint added in v0.2.97.6:** the narrowing parameter must be **additive** — default to
today's whole-run answer, and always include `metric_names` for every panel of the requested
scope. The cascade now reads its series dropdown out of that field, and its fallback is silent:
`if (!row.metric_names?.length) continue` sends it straight back to one `/distinct-names` per
panel with nothing logged. Prefer `applicationDashboardId` over `dashboardLabel` — it would also
close the ambiguity below for free, where the label cannot.

### `/ds-metrics/available` groups by `dashboard_label`, which is not a dashboard identity

**Priority:** P2
**Origin:** three independent review lanes during /ship on `perf/series-picker-dashboard-index`
(2026-10-06).
**Why:** `getAvailableDashboards` groups by `(dashboard_label, panel_title, panel_id, unit)` with
no dashboard id, but `uq_application_dashboards_unique` includes `grafana_instance_id` — so two
application dashboards in one system and environment can share a label, with the same uid and
therefore the same panel ids (20 of 152 uids are duplicated across instances on dev; see item 43
of the root CLAUDE.md). Their rows collapse into one group and the response carries the union of
both dashboards' series. The merge is **server-side**, so it has already happened whichever
dashboards the client has selected.
**Mitigated, not fixed, in v0.2.97.6:** `ambiguousLabels` in `metric-options.ts` detects a label
claimed by more than one dashboard on the system and declines the map for it, so those panels fall
back to the per-panel `/distinct-names` call that is scoped by `application_dashboard_id`. That is
correct but it gives up the speed-up exactly where the system is most complicated.
**What:** add `application_dashboard_id` to the SELECT and GROUP BY, and let the client key on it.
**Do not do this without measuring:** that column is absent from `idx_ds_metrics_panel_lookup`
`(test_run_id, dashboard_label, panel_title, panel_id, unit, metric_name)`, so adding it to the
grouping costs the index-only scan over the run's ~2 M entries — the entry above measures that scan
at 2.7 s of a 3.6 s query. It likely needs the index widened first, which is the same work as
making that scan sublinear.
**Where:** `apps/api/src/modules/metrics/metrics.service.ts` (`getAvailableDashboards`),
`apps/web/app/test-runs/[id]/components/shared/metric-options.ts` (`ambiguousLabels`).

### `/ds-metrics/available` has no response DTO, and two clients hand-rolled its shape

**Priority:** P3
**Origin:** API-contract review during /ship on `perf/series-picker-dashboard-index` (2026-10-06).
**Why:** the route carries only `@ApiOperation` and the service returns
`Promise<Record<string, unknown>[]>`, so Swagger publishes no response schema at all. The shape
exists instead as two divergent hand-written copies — `AvailablePanel` in
`apps/mcp/src/perfana-client.ts` (`unit: string | null`, `metric_count: string`, `metric_names`
required) and `AvailablePanelRow` in `metric-options.ts` (`unit?`, no `metric_count`,
`metric_names?`). Neither comes from `@perfana/shared`. `metric_names` became load-bearing for the
web cascade in v0.2.97.6 and has been a live MCP contract longer than that.
**What:** an `AvailablePanelDto` in `@perfana/shared`, `@ApiOkResponse({ type: [AvailablePanelDto] })`
on the route, both clients importing it. Swagger is built at runtime from decorators, so there is
no spec to regenerate. A spec assertion on the `ARRAY_AGG` projection landed in v0.2.97.6 as the
cheap half of this.
**Where:** `apps/api/src/modules/metrics/metrics.controller.ts`, `apps/mcp/src/perfana-client.ts`,
`apps/web/app/test-runs/[id]/components/shared/metric-options.ts`.

### Measure the write-side cost of `idx_ds_metric_statistics_app_dashboard`

**Priority:** P3
**Origin:** performance review during /ship on `perf/series-picker-dashboard-index` (2026-10-06).
**Why:** `application_dashboard_id` is a random uuid, so every statistics row insert now dirties a
random leaf page in the new index — extra WAL and random I/O inside transactions that already run
against the 540 s `AGGREGATION_STATEMENT_TIMEOUT_MS` budget, on a pipeline that deletes and
rewrites every row for a run. The read-side win is measured; this cost is assumed to be small and
has not been checked.
**What:** compare a `statistics-calculation` stage duration on a large run before and after the
index exists.
**Where:** `apps/worker/src/pipelines/StatisticsPipeline.ts`, migration 1814.

---

## Quality gates

### Nothing runs the migrations against an empty database, and nothing forbids a `SAVEPOINT` above 1791

**Priority:** P2
**Origin:** v0.2.97.45 (2026-11-03), after a `clean.sh` + `init-demo.sh` on the dev stack died at
migration 1799 with `25P01 SAVEPOINT can only be used in transaction blocks` and left 20 later
migrations unapplied.
**Why:** two gaps, one of which is the reason the other went unnoticed for months.

1. **No greenfield migration run exists in any gate.** `npm run preflight` runs lint, type-check, two
   check scripts, the RLS suite and the chart-tokens spec, none of which executes a migration; the RLS
   suite targets an already-migrated dev database. `.github/workflows/pr-quality-gate.yml` is
   `workflow_dispatch` only. So the only path that applies migration 1 to migration N in one batch is
   a real fresh install, and the failure was invisible to every existing deployment — an incremental
   deploy applies each migration in a batch whose earlier members have already run, which is exactly
   the condition that hides this class.
2. **No rule stops the next one.** The constraint is now written down in `apps/api/CLAUDE.md` and
   symptom #64, and `cagg-refresh-windows.spec.ts` pins it for 1799 specifically, but nothing checks
   the invariant: *no migration numbered above the lowest bare-`COMMIT` migration (1791) may issue a
   `SAVEPOINT` or depend on the batch transaction.* That is a cheap static check — scan
   `packages/shared/src/database/migrations/*.ts`, find the files issuing a bare `COMMIT`, find the
   files matching `SAVEPOINT`, and fail when a savepoint user sorts after a commit user.
   `ConsolidatedSchema` is the legitimate exception (it runs first).

**Shape:** add the static check to `npm run preflight` beside `check:entity-migrations` — it needs no
database, so it costs nothing. A docker-compose smoke test that migrates an empty Postgres is the
stronger fix and the one that would also catch a broken `down()`, a missing grant and a column that
only reaches `ConsolidatedSchema.ts` (the `SCHEMA_DRIFT_CHECK` class); it belongs in CI rather than
preflight because it needs a container.

### `apps/api` spec files are type-checked by nothing

**Priority:** P3
**Origin:** the v0.2.97.24 testing-specialist review (2026-10-14), while reviewing a change that
added a required field to `SloCheckResult`.
**Why:** `apps/api/tsconfig.json` lists `**/*.spec.ts` and `**/*.test.ts` in `exclude`, so
`npm run type-check` never sees them, and `apps/api/jest.config.js` runs ts-jest with
`isolatedModules: true`, which is transpile-only and reports no diagnostics. `tsconfig.test.json`
additionally turns `strictNullChecks` and `noUncheckedIndexedAccess` off. So a spec can reference
a field that does not exist, or drop a now-required one, and nothing anywhere fails — the only
signal is a test that happens to assert on the value.
**Symptom this produced:** adding the required `average_all` to `SloCheckResult` left ~25 existing
`makeSloResult()` fixtures silently producing `average_all: undefined`, a shape the
`boolean DEFAULT false NOT NULL` column can never return. The fix shipped behind a runtime
assertion on the emitted SQL instead, because a type would not have been enforced.
**Fix:** either drop the spec globs from `exclude` so preflight's type-check covers them (expect a
tail of errors to work through first), or keep the exclusion and type the shared fixture factories
as `(overrides?: Partial<T>): T` so a contract change at least fails the next edit of that file.
Note the `Partial<T>` route alone buys nothing while the files are excluded from `tsc`.

### The worker integration suite is dead code, not dormant coverage

**Priority:** P3
**Origin:** the v0.2.93.2 testing-specialist review (2026-09-02). The specialist flagged
`apps/worker/src/test/integration/` as excluded from the default run; running it showed it is
worse than that.
**Why:** `apps/worker/vitest.config.ts` excludes `src/test/integration/**` and `src/test/e2e/**`,
so neither `npm run test` nor `npm run preflight` touches them, and no CI workflow calls
`test:integration`. Nothing has noticed that the suite stopped working. `clearTestData`
(`apps/worker/src/test/helpers/database.ts:265`) issues `DELETE FROM ds_panel_metrics` and
`DELETE FROM ds_panels` — tables that no longer exist in the schema — so every one of the 33
tests in `statistics-pipeline.integration.test.ts` errors in `beforeEach` before reaching an
assertion. Verified against a freshly created `perfana_test` with timescaledb + toolkit
installed: `error: relation "ds_panel_metrics" does not exist`, 33 failed.
**What it costs:** this is where the only *behavioural* coverage of `StatisticsPipeline` lives —
`last_value` (line 611), `is_constant` / `constant_value` (lines 869, 899), benchmark id
extraction, dashboard metadata. The unit suite only asserts on the SQL *string* against a mocked
EntityManager, so it can prove the query says what we meant and never that Postgres agrees. The
v0.2.93.2 `last()` / `MIN=MAX` change had to be verified by hand against a live database instead.
**What to do:** repair `clearTestData` against the current schema, run the suite once to find the
rest of the rot, then wire it into a gated job so it fails instead of silently never running.
Until then do not count it as coverage.

### Three gates report success for code they never examine

**Priority:** P3
**Origin:** discovered while building the report index + anchors feature (v0.2.76.0). Each was
found the hard way, by a defect the gate did not catch.
**Why:** three of this repo's own checks are structurally blind to part of the codebase, and each
one reports green for files it never looked at:

1. **`packages/shared` jest runs ts-jest in transpile-only mode**, so it cannot see type errors.
   A spec file with a genuine TS2345 sat green through a full task review; `npm run preflight`
   would have blocked on it, but the suite said 15/15 passing the whole time.
2. **`apps/web/tsconfig.json` excludes every test file** — `__tests__/**/*`, `*.test.ts(x)`,
   `*.spec.ts(x)` — so `tsc --noEmit` type-checks no test code at all. A required prop can be
   added and every test that omits it still compiles, then throws at runtime.
3. **`apps/web`'s lint script is `eslint app lib`**, so the entire `components/` tree is unlinted.
   Three pre-existing errors live there today, invisible to `npm run lint`.

The shared thread is worse than any single gap: a green check is read as "this was verified", and
in each case it means "this was not looked at". The knip entry below is the same family — a
dead-code check whose entry globs exempt most of the frontend.

**What:** each is its own piece of work and none should be bundled with a feature branch.
For (1), either type-check specs in `packages/shared`'s own gate or drop transpile-only. For (2),
add a second tsconfig that includes tests and run it in preflight. For (3), widen the lint script
to `components/` and burn down whatever it surfaces. Doing (3) first is cheapest and will produce
the smallest backlog.

### The workspace-exports gate has three blind spots, and only a real build closes the third

**Priority:** P3
**Origin:** shipped alongside the gate itself in v0.2.96.16, after v0.2.96.15 took grafana-sync
down at boot with `MODULE_NOT_FOUND` on `@perfana/shared/utils/duplicate-slo-target`.
**Why:** `scripts/check-workspace-exports.mjs` derives the legal specifier set from each package's
`exports` map and refuses an undeclared subpath, in the working tree and in `HEAD`. It is a static
read of source, so three cases get past it, all in the direction of a missed import rather than a
false block:

1. A `"./*"` wildcard key in an `exports` map is taken at face value — the target is never
   resolved on disk, so such a key legalises its whole subtree. `packages/shared` has no wildcard
   key today; nothing stops one being added.
2. A specifier built at runtime (`require(base + name)`) is invisible, as it is to every other
   static check.
3. A **declared** export whose `default` points at a file the build never emits passes the check
   and still fails at boot. This is the same failure the gate exists to prevent, arriving by the
   other door, and no static read can see it.

**What it costs:** (3) is the one that matters. The gate's green now reads as "this branch's
imports will resolve in the container", and for a declared-but-unbuilt export that is false. Same
family as the three gates above: green means "not looked at".

**What to do:** for (3), assert after `packages/shared`'s build that every `exports` target exists
in `dist` — cheap, deterministic, and it belongs in the shared package's own build script rather
than in preflight, which does not build. For (1), refuse a wildcard key outright unless the check
also resolves its targets. (2) is out of reach of a static check; leave it.

### `npm run test` and `npm run preflight` disagree about the RLS database

**Priority:** P3
**Origin:** /ship on `feat/report-dynamic-values-and-top10-impact` (2026-08-25). Ten API suites
failed on a clean machine and nobody had noticed.
**Why:** the jest setup points the RLS and sut-transfer suites at a `perfana_test` database, but
nothing creates it and no doc mentions it, so `npm run test` fails 10 suites out of the box with
`database "perfana_test" does not exist`. `npm run preflight` runs the same RLS suite against the
dev database (`perfana`) instead, so the pre-push gate stayed green the whole time. Two commands
that both claim to run the RLS suite disagree about what they run it against, and the one wired to
the git hook is the one that never sees the failure. Same family as the three gates above: green
means "not looked at".

**What:** pick one database for the RLS suite and make both entry points use it. Then either add a
bootstrap script (`create database` + `npm run migration:run` with `DB_NAME`) or document it in
CLAUDE.md's Quick Start, so a fresh clone can run `npm run test` to green. Recovery for now:
`docker exec perfana-postgres psql -U perfana -d postgres -c 'CREATE DATABASE perfana_test'` then
`DB_NAME=perfana_test npm run migration:run`.

### Two residues of the v0.2.96.21 Snyk sweep that nothing asserts

**Priority:** P3
**Origin:** /ship on `fix/snyk-critical-bumps` (2026-09-28), which cleared 3 criticals and most of
59 highs on the `perfana-api` image.
**Why:** both are cases where the fix lives in a file no check reads back.

1. **`overrides.sharp: ^0.35.4` in the root `package.json` is a floor with no dependency behind
   it.** sharp arrived only as `next`'s optional `next/image` dependency, is unused (Perfana
   optimises no images), and was dropped from the tree — which also removed ~40 platform binaries
   from the web image. The override stays because `next`'s `optionalDependencies` range still
   admits the vulnerable 0.34.5, so a lockfile regen would pull it straight back. Nothing records
   that: an override whose package appears nowhere in `dependencies` reads as dead config, and the
   obvious cleanup ("no one depends on sharp, drop the override") silently reopens four highs. Same
   shape as the `maplibre-gl` override, which at least has `plotly.js` declaring it.
2. **typeorm 0.3.31's empty-`WHERE` throw is not pinned by a test.** The bump turns an unfiltered
   `UPDATE`/`DELETE` from a write `QueryBuilder` into a `TypeORMError` instead of a whole-table
   write — strictly safer, and the reason the bump is worth having. Every write-query call site
   today passes a literal fragment or a required id, so none can reach it, but the guarantee is a
   runtime behaviour of a transitive library with no assertion anywhere in this repo; a downgrade
   or a resolution drift restores the silent whole-table write with nothing going red. Documented
   in `apps/api/CODING_RULES.md`, "A write QueryBuilder must never reach an empty `WHERE`".

**What to do:** for (1), the cheap version is a line in the `overrides` block's own documentation
(there is none today) plus an entry in whatever dependency-hygiene check comes next — ideally a
script that fails when an override's package is absent from every workspace's `dependencies` **and**
absent from this allowlist of deliberate floors. For (2), one spec that builds a write
`QueryBuilder` with an empty criteria object and asserts it throws; it belongs in `apps/api` next
to the rule it guards, and it is ~10 lines.

---

## TimescaleDB continuous aggregates

### The consolidated schema's policy loops swallow errors that have already killed the transaction

**Priority:** P2
**Origin:** found while fixing the CAGG refresh windows in v0.2.84.0 — the new migration had the
identical bug, caught by review before it shipped.
**Why:** `ConsolidatedSchema1700000000000.up()` wraps each `add_continuous_aggregate_policy` and
each `add_retention_policy` in a bare `try`/`catch` that logs `Warning: Could not add ... policy`
and continues. Migrations run under `runMigrations({ transaction: 'each' })`, so that does not
work: the first failing statement aborts the transaction, and every statement after it — the
remaining 14 policies, all 15 retention policies, and TypeORM's own `INSERT` into the migrations
table — fails with `25P02 current transaction is aborted, commands ignored until end of
transaction block`. The catch turns one recoverable failure into a greenfield install that
cannot bootstrap, while printing warnings that read like it degraded gracefully. Verified
against Postgres directly:

```
BEGIN;
SELECT remove_continuous_aggregate_policy('does_not_exist_5s', if_not_exists => TRUE);
-- ERROR: relation "does_not_exist_5s" does not exist
SELECT 1;
-- ERROR: current transaction is aborted, commands ignored until end of transaction block
```

Not reachable in practice today, because on a greenfield install the CAGGs were created a few
statements earlier in the same migration, so the policy calls do not fail. It becomes reachable
the moment any of those calls can fail independently.

**What:** wrap each iteration of the CAGG-creation, refresh-policy and retention-policy loops in
`SAVEPOINT` / `RELEASE SAVEPOINT` / `ROLLBACK TO SAVEPOINT`, the way
`1799000000000-WidenCaggRefreshWindows.ts` now does. Deliberately not bundled into that fix: it
touches three more loops in a 900-line migration that only greenfield installs run, and it wants
its own branch. Note that mock-based unit tests cannot catch this class of bug at all — the mock
query runner happily continues after a throw — so any test must either drive a real transaction
or assert the savepoint statements.

### Runs older than the refresh window are never materialised

**Priority:** P3
**Origin:** v0.2.84.0, the same investigation.
**Why:** widening `start_offset` to 7 days fixes every run from here on, and the first policy pass
after the migration backfills anything ingested in the last week. A run older than that stays
unmaterialised, so opening its details page still falls back to scanning the raw hypertable —
2766 ms vs 521 ms on the run this was measured against. The data is all still there; nothing is
lost, it is just slow, and slow with no error is exactly why this went unnoticed for so long.

**What:** decide whether to backfill history once per deployment, with
`CALL refresh_continuous_aggregate('<view>', NULL, now() - interval '1 minute');` for each of the
15 views. It cannot go in a migration: `refresh_continuous_aggregate` cannot run inside a
transaction, and the full-history form takes minutes to hours. Either an operator runbook step or
a worker job that walks the views one at a time. Worth measuring the real cost on a production-
sized database before committing to either.

---

## Log viewer

### The full log download cannot be cancelled, shows no progress, and has no first-byte heartbeat

**Priority:** P4
**Origin:** /ship on `feat/logviewer-full-download` (v0.2.95.21, 2026-09-12). Adversarial-review
findings deliberately left out of scope; none lose data.
**Why:** the download exists to fetch logs that are too big for the tab, so the rough edges show
up exactly on the large logs it was built for.

1. **No cancel and no byte counter.** The button is disabled while downloading and the
   `AbortController` in `apps/web/app/admin/logs/download.ts` fires only on failure. Navigating
   away does not abort the fetch: on the Blob path (Firefox/Safari) the chunks keep accumulating
   in the detached component until the tab dies, and the server holds the daemon connection and
   its zlib handle until the browser finally closes the socket. `readWithProgress` already reports
   bytes; the page discards them. Mirror `ExportSystemDialog`: hold the controller in a ref, abort
   on unmount, show the count, turn the button into a cancel while running.

2. **Nothing is written until zlib fills its first 16 KiB output chunk.** The SUT export
   sync-flushes gzip every 2 s (`GZIP_FLUSH_INTERVAL_MS`) so a proxy never sees an idle socket;
   `GET /logs/containers/:id/download` does not, so a daemon that is slow to deliver the first
   frames (journald driver decompressing rotated files, host under I/O pressure) can trip nginx's
   60 s `proxy_read_timeout` before byte one, which the dialog reports as a bare error.

3. **No concurrency cap and no audit entry.** Each download occupies a libuv threadpool slot for
   zlib for the duration, and the route exfiltrates every container's complete history in one
   admin request with no `auditService` record. A `Semaphore(2)` and a read-audit line would
   close both.

4. **`DockerLogDemux` trusts a validated header's length.** A TTY container whose first 4 bytes
   happen to be `\x00-\x02` followed by three zeros is treated as framed, and an absurd `len`
   then makes every chunk `Buffer.concat` into the heap with nothing pushed. Cap `len` (a daemon
   frame is one log message; treat > 16 MiB as raw). No compose service sets `tty: true` today.

**What:** (1) first — it is the one an admin will hit. (2) is a two-line copy of the export's
timer. (3) and (4) are hardening.

---

## SUT transfer

### The SUT export has no completion signal, and leaves an empty file behind on cancel

**Priority:** P4
**Origin:** /ship on `fix/sut-export-stream-to-disk` (v0.2.94.3, 2026-09-04). Three gaps the
review surfaced and the fix deliberately left out of scope.
**Why:** the fix made a large export possible; these are the rough edges around it. None of them
lose data, which is why they were deferred rather than fixed.

1. **No completion confirmation on the disk-stream path.** Chrome shows no download UI for a
   File System Access write, so a multi-minute export ends with the dialog simply closing. The
   buffered fallback gets the browser's own download shelf for free, so the two paths give
   different feedback for the same action. Blocked on there being no toast/snackbar system in
   `apps/web` — a terminal "Export complete, <size>" state in the dialog is the cheaper fix.

2. **Cancelling leaves a 0-byte file at the chosen location.** `showSaveFilePicker()` creates
   the entry before the first byte arrives, and `FileSystemWritableFileStream.abort()` discards
   the swap file, not the entry. Reads as a successful-but-empty export. `handle.remove()` would
   clear it, but that means holding the handle rather than only the writable.

3. **`Content-Disposition` and the filename the client writes have never agreed.** The server
   sends `sut-<SUT uuid>-<date>.ndjson.gz`; the dialog writes `sut-<system name>-<date>.ndjson.gz`
   for both `a.download` and the picker's `suggestedName`. A scripted client honouring the header
   and a browser client get different names for the same bundle, and each computes its own date,
   so a request straddling UTC midnight disagrees with itself. Fixing it properly means the
   client reading the header, which needs `Access-Control-Expose-Headers`.

**What:** (1) is the only one a user would notice. Do it first, or decide the dialog state is
enough. (2) and (3) are correctness tidiness, not bugs.

---

## Dead code detection

### knip treats every file under `apps/web/app/**` as an entry point, so nothing there is ever unused

**Priority:** P3
**Origin:** deleting `trends-chart-utils.ts` for v0.2.70.0 (2026-08-22). That file was 387 lines
of dead code that knip had never reported.
**Why:** `knip.json` sets `apps/web.entry` to `["app/**/*.{ts,tsx}", "lib/**/*.{ts,tsx}"]`. An
entry point is a root of the reachability graph, so declaring the whole App Router tree as entries
means no file or export under `app/` can ever be reported unused — the largest part of the
frontend is exempt from the dead-code check that `npm run knip` implies is covering it. The
blanket glob also disables the benefit of knip's built-in Next.js plugin, which already knows the
real entry conventions (`page`/`layout`/`route`/`loading`/`error`/`not-found`/`template`/`default`,
plus `middleware.ts` and `instrumentation.ts`).
**Evidence:** a probe run with those conventions as the entry set reports **323 unused exports**
under `app/`, including all eight exports of the file deleted in v0.2.70.0. The default config
reports 12 findings for the whole monorepo and none of them.
**What:** replace the blanket entry glob with the Next.js conventions, then triage the backlog.
It cannot land as one change — 323 findings is a release of its own, and per
`docs/` history much of it is the known false-positive classes: barrel files that re-export a
component both named and default (removing the named export breaks runtime rendering and `tsc`
does not catch it — that is why `"exclude": ["duplicates"]` is already set), and type vocabularies
consumed only by feature code. Suggested order: land the config change with the current backlog
captured in a baseline/ignore list, then burn the list down by directory so each PR stays
reviewable.

## Slow-request logging

### Two residues from the v0.2.95.33 slow-request line

**Priority:** P3
**Origin:** pre-landing review of v0.2.95.33 (2026-09-17).
**What:** `SlowRequestMiddleware` logs `req.originalUrl` verbatim. On the `@Public()` share
routes (`/reports/share/:shareId`, `/:shareId/pdf`) the path segment IS the anonymous
capability token, and PDF rendering routinely crosses the 1 s default, so every slow share
hit writes a live share UUID into the WARN stream (server log, admin-only log viewer — the
same place the share controller already logs it on denials, so an extension of an existing
pattern, not a new exposure). Mask it: `url.replace(/(\/reports\/share\/)[^/?]+/, '$1<redacted>')`.
Separately, `forRoutes('{*splat}')` under `setGlobalPrefix('api')` derives `['/api$',
'/api/{*splat}']`, and `$` is a literal under path-to-regexp 8, so a request to the bare
`/api` is never timed. No controller is mounted there today; if one is, add
`forRoutes({ path: '', method: RequestMethod.ALL })` beside the wildcard.

---

## requests_raw indexes

### The chain-decoration scan now spends more time planning than executing

**Priority:** P3
**Origin:** pre-landing review of v0.2.96.26 (2026-10-01), performance specialist.
**What:** `attachParallelGroups`' bounded scan
(`apps/api/src/modules/test-runs/services/test-runs-performance-query.service.ts`) carries no
time predicate, so ChunkAppend plans across every chunk of `requests_raw` — 22 on production.
With `idx_requests_raw_run_tx_time` in place (migration 1813) execution fell to 9.6 ms while
**planning is 27.9 ms**, so planning is now the dominant term and it scales with chunk count no
matter how cheap each chunk's execution is. Measured on the dev DB's 6-chunk hypertable, adding
`AND time >= $3 AND time <= $4` bound to the run's own start/end cut planning from 4.516 ms to
1.728 ms (-62%) via chunk exclusion; reproduced independently at 4.855 ms unbounded. At 22 chunks
the effect should be larger.
**Why it was not done in 1813:** the reported bug was 49,321 ms and is now ~37 ms end to end, so
this is a refinement, not the fix. It also needs the run's `start_time`/`end_time` threaded into
`attachParallelGroups`, which today only receives `resolvedTestRunId` — either an extra lookup or
a signature change. `getSummaryTimeseries` in the same file is the worked example of the
resolve-then-pass-scalars pattern to copy, including its warning that a `run` CTE joined to the
aggregate destroys chunk exclusion instead of enabling it.

### `idx_requests_raw_transaction_name` looks like dead weight

**Priority:** P4
**Origin:** pre-landing review of v0.2.96.26 (2026-10-01), performance specialist (confidence 5).
**What:** `idx_requests_raw_transaction_name (transaction_name) WHERE transaction_name IS NOT NULL`
is a single-column partial index, and no query in the repo filters `requests_raw.transaction_name`
without also filtering `test_run_id` — every such query is served better by
`idx_requests_raw_run_tx_time` or `idx_requests_raw_grouping`. It is also exactly the shape that
tempts the planner into the mistake migration 1811 documents. Pre-existing, not introduced by 1813.
**Before dropping it,** give it the same evidence pass 1811 gave `virtual_users_time_idx`:
confirm nothing ad-hoc or external depends on it, and confirm no continuous-aggregate refresh
policy scans it (the reason `requests_raw_time_idx` had to stay). Dropping an index on the
strength of a grep is how the CAGG refreshes would have been broken.

**Do not read usage off the parent relation.** `pg_stat_user_indexes WHERE relname =
'requests_raw'` reports every index at 8192 bytes with `idx_scan = 0` on a 32 GB table — the
hypertable's parent indexes are empty stubs and carry no counters. Measured that way on
production 2026-10-01 and it looks exactly like "nothing uses any of these", which is false for
all eight. Aggregate over the chunks instead:

```sql
SELECT regexp_replace(i.indexrelname, '^_hyper_\d+_\d+_chunk_', '') AS parent_index,
       count(*) AS chunk_copies,
       pg_size_pretty(sum(pg_relation_size(i.indexrelid))) AS total_size,
       sum(i.idx_scan) AS idx_scan, sum(i.idx_tup_read) AS idx_tup_read
  FROM pg_stat_all_indexes i
  JOIN timescaledb_information.chunks c
    ON c.chunk_schema = i.schemaname AND c.chunk_name = i.relname
 WHERE c.hypertable_name = 'requests_raw'
 GROUP BY 1 ORDER BY sum(i.idx_scan) DESC;
```

Compressed chunks keep their own indexes on the `compress_hyper_*` tables, which this query
deliberately leaves out — scan counts for reads of compressed data land there, so a low count
here on an old-data index is not proof either.

---

## Templated datasource

### A dashboard where NO panel names a datasource still does not import

**Priority:** P3
**Origin:** Plan-completion audit during /ship on `fix/657-templated-datasource-collection`
(2026-10-08, v0.2.97.9), which closed the sibling-panel half of issue #657's "Also still
open, smaller" item.
**Why:** `resolvePanelDatasource` (`apps/grafana-sync/src/modules/grafana-sync/store-dashboard.service.ts`)
opens with `if (ds == null || ds === '') throw new Error('No datasource found in panel')`, and
`storeDashboard` now picks `graphPanels.find(namesADatasource) ?? graphPanels[0]`. So a
dashboard with one graph panel that inherits Grafana's org default still fails wholesale, for
a column (`grafana_dashboards.datasource_type`) that is display-only.
**Why P3:** every panel Perfana collects from in practice names its datasource, and the
sibling-panel case — the common shape — now imports. Recorded as remaining in the v0.2.97.9
CHANGELOG and in CLAUDE.md item 52.
**What to do:** the org default is only discoverable through `GET /api/datasources` (look for
`isDefault`), which needs an admin-scoped Grafana token. Either call it once per instance and
cache, or stop treating an unresolvable type as fatal and store the dashboard with
`datasource_type` NULL — but note the second option swallows a genuine Grafana API failure,
which is why v0.2.97.9 did not take it (three existing specs assert that a transport error
still fails the dashboard).

### A panel that inherits the org default imports but stays invisible to every picker

**Priority:** P3
**Origin:** Red team + adversarial review during /ship on
`fix/657-templated-datasource-collection` (2026-10-08, v0.2.97.9) — both found it independently.
**Why:** v0.2.97.9 made such a dashboard import by picking the first graph panel that *names* a
datasource, but `extractPanels` (`store-dashboard.service.ts`) still filters on
`panel.datasource`, so the panel that used to fail the import is dropped from
`grafana_dashboards.panels` — the list the SLO dialog, graph presets and report series all read.
The worker reads `grafana_json` instead and `shouldStorePanel` passes a panel whose
`datasourceType` is null, so that panel **is** collected. Net: metrics exist for a panel no
picker offers and no SLO can target, with nothing logged. Issue #18's shape, by a new door.
**Why it is not fixed in v0.2.97.9:** the two options are not equivalent and the choice is a
real one. Dropping the filter admits datasource-less panels into a list the web pickers assume
is datasource-bearing; keeping it means teaching the worker to skip them, which loses metrics
that are currently collected. Previously unreachable because the whole dashboard failed.
**What to do:** pick one and assert the two sides agree in a test.

### Repeat-by-datasource expands to a single panel

**Priority:** P4
**Origin:** Red team + adversarial review during /ship on
`fix/657-templated-datasource-collection` (2026-10-08).
**Why:** `firstCurrentValue` (worker) and `datasourceVariableUid` (grafana-sync) both take the
first selection of a multi-select datasource variable, on the stated grounds that Perfana
collects one series per panel. That does not hold for a panel with `repeat: 'datasource'`, which
is the main reason Grafana offers multi-select on a datasource variable at all: the repeat
expansion reads its values from `appDashboard.variables[].values`, and grafana-sync now writes
a one-element array there, so the dashboard expands to one panel and silently collects from the
first datasource only.
**Why P4:** before v0.2.97.9 such a dashboard collected nothing at all, so this is a smaller
gap than what it replaced, and no deployment is known to use the pattern.
**What to do:** decide whether `datasourceVariableUid` should write the whole array, and make
the pre-flight uid collection resolve every value (it already loops over `variable.values`).

### The new override-uid collection is not instance-scoped

**Priority:** P4
**Origin:** Red team + adversarial review during /ship on
`fix/657-templated-datasource-collection` (2026-10-08). Same class as the "First-row selection"
section above.
**Why:** the override loop in `createPanelDocuments` matches application dashboards on
`dashboard_uid` alone, and a dashboard uid is unique only within a Grafana instance (20 of 152
uids on the dev database are duplicated across instances). Instance A's pass can therefore pick
up instance B's override uid and look it up against instance A's Grafana. Benign today — the
maps are per-instance, so the usual outcome is a 404 and a wasted call — but when the same uid
exists on both instances pointing at different datasources it yields a numeric id for the wrong
datasource with no warning.
**Why P4:** `matchingAppDashboards` immediately below has had the same shape for far longer, so
this is a new instance of an existing hole rather than a new hole; fixing only the new loop
would be the half-fix shape.
**What to do:** add `ad.grafana_instance_id` to the SELECT in
`getApplicationDashboardsForTestRun`, add it to the `ApplicationDashboard` interface, and
require it to match (treating NULL as a match) in BOTH the override loop and
`matchingAppDashboards`.

### The `current.value` reader and the template-ref regex exist in two apps

**Priority:** P4
**Origin:** Maintainability + simplification specialists during /ship on
`fix/657-templated-datasource-collection` (2026-10-08) — two independent agents converged on it.
**Why:** `firstCurrentValue` (`apps/worker/src/pipelines/panels/helpers.ts`) and
`getDatasourceVariableUid` (`apps/grafana-sync/src/modules/auto-config/variable-discovery.service.ts`)
apply the same rule — flatten a multi-select `current.value` to its first element, reject a
non-string or empty value — in four lines each. Separately, the worker's `TEMPLATE_REF_RE` is
the exact alternation of the two regexes `parseTemplateVariableRef`
(`store-dashboard.service.ts`) already uses. A change to the ref grammar (Grafana's
`${name:raw}` format suffix, which `[^}]+` currently captures as part of the variable name in
both copies) has to be made twice or the two apps disagree about whether a uid is templated.
**Why P4 and not done in v0.2.97.9:** `packages/shared` is the right home and
`check:workspace-exports` makes it safe, but it costs a new file, a declared `exports` subpath,
two imports and a shared rebuild for the api type-check — more moving parts than eight
duplicated lines. The two readers also take different sources (`grafana_json` vs the entity),
so they are not drop-in interchangeable.
**What to do:** if a third caller appears, or the ref grammar changes, extract
`firstCurrentValue` + the ref parser to `packages/shared/src/utils` behind a declared export
and keep the per-app wrappers thin.


### Panel 301's per-response-code series have no cardinality cap

**Priority:** P2
**Origin:** security + performance + test-coverage review on `feat/error-count-by-status-code`
(2026-10-13, v0.2.97.16).
**Why:** `ErrorsProcessor` emits one `ds_metrics` series per distinct response code per scenario,
plus one per code on the roll-up dashboard. `requests_error.response_code` is unbounded `text`
and the JTL importer writes `row.responseCode` straight through, so JMeter lands a Java exception
sentence there rather than three digits. v0.2.97.16 bounded the code's **length** (120 chars, in
SQL, so the truncated value is the GROUP BY key) but not the **number** of distinct codes. Every
new series becomes a `ds_metric_statistics` row and a per-metric ADAPT comparison, and issue #29
in the root CLAUDE.md puts the ceiling for that path at ~25k metrics before `adapt-analysis`
crosses its 120 s statement timeout. A run with several scenarios times a pathological code set
multiplies panel 301's metric count by (1 + codes), permanently, because it lands in `ds_metrics`.
**Fix:** keep the top N codes by count per scenario (10-20) and fold the tail into a single
`error_count.other` series, so the totals stay exact while the series count becomes a constant.
Deliberately deferred at ship time — real status codes and tool exception names are a small set,
and `error_count.other` is a new concept in the panel that deserves its own decision.
**Marker:** `ponytail:` note in `apps/worker/CLAUDE.md`, Error Count section.
**Update (2026-10-14, v0.2.97.19):** panel **304** ships exactly this shape —
`MAX_CODE_SERIES` (20) with `ROW_NUMBER() OVER (PARTITION BY scenario_name ORDER BY SUM(errors)
DESC, response_code)` — so the pattern is now proven in the codebase and 301 can copy it. 304 has
no `error_count.other` fold either, for the same reason. 301 itself is **unchanged and still
uncapped**; the two panels therefore disagree about which codes exist on a pathological run, 304
keeping the busiest 20 and 301 keeping all of them.

### The `unknown` response-code sentinel is spelled twice, and the two normalise differently

**Priority:** P3
**Origin:** maintainability review on `feat/error-count-by-status-code` (2026-10-13, v0.2.97.16).
**Why:** the worker folds NULL **and** empty string into `'unknown'`
(`COALESCE(NULLIF(response_code, ''), 'unknown')`, `scenario-processors.ts`), while the API's
report fetcher folds only NULL (`String(row.response_code ?? 'unknown')`,
`report-data-fetcher.service.ts:418,431`). So for the same run an empty-string response code
appears as `error_count.unknown` in `ds_metrics` and as an empty-named bucket in the report's
error-code table. Neither site references the other. Confirmed empirically: the k6 run
`PerfanaWebshop-acc-loadTest-k6-00011` writes empty response codes for all 579 of its errors, so
this is the common case on that tool, not an edge case.
**Fix:** export the sentinel and its normalisation from one place — `UNKNOWN_RESPONSE_CODE` in
`apps/worker/src/constants/performance-metrics.ts` plus an `?? ''`-aware read in the report
fetcher — so the two halves cannot drift.


### Two web metric-name parsers mis-handle a dotted response code on panel 301

**Priority:** P3
**Origin:** adversarial review on `feat/error-count-by-status-code` (2026-10-13, v0.2.97.16).
**Why:** both parsers split `metric_name` on `.` with no panel-id guard, and v0.2.97.16 put a
free-text response code after a dot on panel 301 for the first time.
`parseRequestInfoFromMetric` (`anomaly-table-utils.ts:337`) takes its legacy branch for the
`Error Count` title and, when the split yields exactly 3 parts, sets `sampler = parts[0]` — so a
code containing exactly ONE dot (`java.net`, a version string) makes the error-analysis
drill-down filter on a sampler named `error_count`, which cannot exist: zero rows, nothing
logged. `parseAggregatedMetricSource` (`AnomalyExpandedContent.tsx:35`) has the same shape — a
code ending `.error_rate` makes it return `{ metric: 'error_percentage' }` and the expanded chart
fetches the wrong aggregate. A bare `error_count.404` is 2 parts and unaffected, which is why
this was not caught by the panel-301 trace; it needs a dot INSIDE the code.
**Fix:** both call sites already have the panel id and title in hand — exclude 301 in each
(two lines). Note the panel-301 drill-down is already a no-op for the bare `error_count` total
(it filters on `transaction = 'Error Count'`), so the fix is about not making a broken
drill-down differently broken, not about restoring working behaviour.


## Dependency hygiene

### Four Snyk findings need a human decision

**Priority:** P1
**Origin:** `/investigate` of the Snyk `@perfana/api` snapshot of 2026-10-16 (33 issues: 1 critical, 11 high, 21 medium). v0.2.97.29 cleared 29 of them with a plain `npm update axios qs @grpc/grpc-js body-parser engine.io` — every one was already inside the declared range.

**Why:** two things, either sufficient on its own, kept the lockfile frozen. (1) `gh api repos/perfana/perfana --jq .security_and_analysis` reported `dependabot_security_updates: disabled`, so GitHub never opened a security PR; alerts themselves were on (`/vulnerability-alerts` → 204) but the alert list was empty, so GitHub was not a second signal — Snyk was the only thing watching. (2) `.github/dependabot.yml` sets `open-pull-requests-limit: 10` on the npm lane and there were exactly 10 open npm PRs, saturated since **2026-04-06**; five were obsolete (#107 proposes `@nestjs/common 10.4.22 → 11.1.18` while `apps/api/package.json` declared `^11.1.24`; same for #108, #105, #15, #14). With the lane full nothing new could open, and `npm ci` freezes transitives until a human runs `npm update`. The previous manual sweep was #640 on 2026-09-29 — it was recurring on a ~3-week cycle.

**Both causes are closed as of 2026-10-18.** Security updates are enabled (`gh api -X PUT repos/perfana/perfana/automated-security-fixes`; verified `{"status":"enabled"}`), and #107, #108, #105, #15, #14 are closed, leaving the npm lane at 5 of 10. The five still open — #11 eslint-config-prettier, #12 jest-environment-jsdom, #103 pg, #104 lucide-react, #106 @playwright/test — are **not** obsolete and will hold their slots until someone acts on them; three are major bumps. Watch the lane: at 10 again, the same freeze returns silently.

**What enabling it does not buy you.** GitHub reports **0** Dependabot alerts, before and after, while Snyk reports 33. Alerts were already on, so that zero is a database gap, not a setting: several of these are Snyk-only ids (`SNYK-JS-AXIOS-20245060` and siblings) with no GHSA twin. So Dependabot will catch a future GHSA-published vulnerability, and Snyk stays the earlier and broader signal. Do not read a quiet Dependabot as a clean tree.

**What to do:** decide on the four findings a lockfile refresh cannot reach, each needing a judgement call:

| Finding | Severity | Fix | Why it is not automatic |
|---|---|---|---|
| `csv-parse` Prototype Pollution | M 6.9 | `csv-parse@7.0.2` | major; `apps/api` declares `^6.1.0` |
| `zod` Allocation of Resources Without Limits | H 8.7 | `zod@4.6.6` | major; `packages/shared` declares `^3.22.0`, no 3.x fix exists |
| `ioredis` Uncontrolled Recursion | H 8.7 | `ioredis@6.0.0-beta.1` | fix is a **beta**, and the root `overrides` pins `"ioredis": "5.10.1"` deliberately |
| `uuid` Improper Validation of Index | M 6.3 | `uuid@11.1.1` or `@14.0.0` | `dockerode@4.0.12` pins its own `uuid@10`; needs dockerode 5.x (major) or an override |

Note the Snyk UI also reports "You have used your limit of private tests this billing period", so the CI `snyk monitor` step may be degraded — worth checking before trusting the next snapshot's freshness.

**Update 2026-10-19 (v0.2.97.30).** The next snapshot (12 issues: 2 critical, 8 high, 2 medium) added
a wave of seven **undici** disclosures, both criticals among them, reached through `@perfana/shared`
and through `cheerio`. All seven were one patch behind their fix and were cleared by `npm update
undici` (6.29.0 → 6.29.1, 7.30.0 → 7.30.1). Two things that wave teaches: a transitive is only as
current as the last `npm update` naming it — the v0.2.97.29 sweep named five packages explicitly and
undici was not one of them — and `undici@5.29.0` under the worker's `testcontainers@10.28.0` is out
of range for every fix, a dev-only dependency that will keep reporting until that testcontainers
major is bumped to match `apps/api`'s 11.x. The four findings in the table above are unchanged; only
`uuid` did not appear in the 2026-10-19 snapshot's listing, and `uuid@10.0.0` is still in the tree
under `dockerode@4.0.12`, so treat its absence as a listing artefact rather than a fix.


### Next's new `sharp` stack is built for musl and shipped into glibc images

**Priority:** P1
**Origin:** the v0.2.97.35 supply-chain review (2026-10-26), while reviewing the `next` 15.5.25 → 15.5.28 advisory bump that first introduced `sharp` into the tree at all.

**Why:** `sharp` was **absent from the lockfile** before that bump, so `/_next/image` was already inert — but not because Next did not ask for it. `next` 15.5.25 already declared `sharp` as an optional dependency (`^0.34.3 || ^0.35.4`); the lockfile had simply been version-bumped without re-resolving, so nothing reified. That is a trap worth remembering on its own: a declared-but-unreified optional dependency can appear at any future lockfile refresh with no manifest change at all. 15.5.28 declares `sharp` (`^0.34.3 || ^0.35.5`) and eight `@next/swc-*` binaries; `sharp` in turn declares 25 `@img/sharp-*` platform packages, with a 26th arriving transitively. Optional is **not** omitted by default: npm's `omit` default is `NODE_ENV === 'production' ? ['dev'] : []` (npm 11.19.0 `definitions.js:1603`), `dev` only. So `npm ci --only=production --ignore-scripts` at `Dockerfile:79` and `:174` installs the platform-matching pair.

The builder is `node:24-alpine3.23` (musl), so npm's `libc` filtering selects `@img/sharp-linuxmusl-*`. `runtime-prep` then copies `/app/node_modules` wholesale (`Dockerfile:257`) into `gcr.io/distroless/nodejs24-debian12` (glibc) for web, api, worker and grafana-sync. sharp's loader resolves the runtime as linux-x64/glibc, finds no `@img/sharp-linux-x64`, and throws. Only `perfana-report` (also Alpine) gets a loadable copy, and nothing there uses it.

**Not a regression** — image optimization was already dead — but roughly 18 MB of native libvips, librsvg and libheif now ships, unusable, in five images, including api and worker. Expect scanner findings against those three C libraries for the first time.

**Related, same override:** the root `sharp` pin is `^0.35.5`, which on a 0.x version means `>=0.35.5 <0.36.0` — a ceiling as well as a floor. If the next libvips fix ships as 0.36.x, neither `npm update sharp` nor `npm audit fix` can cross it, and nothing fails loudly because sharp's advisories are rated high while the build gate only fails on critical. Revisit the range shape when sharp's minor moves; this is the same trap `"ioredis": "5.10.1"` and `"multer": "^2.4.0"` already carry in this file. Note the pin went from inert to load-bearing in v0.2.97.35: before it, `sharp` was not in the tree at all.

**What to do:** either omit optional dependencies for the stages that do not need them, or make the builder's libc match the runtime's. Either way leave a one-line comment at the install, because the next person debugging "sharp failed to load" in the web container will not guess the builder is Alpine and the runtime is Debian.

**Effort:** S

### LGPL-3.0 code now ships inside images labelled PROPRIETARY — needs an owner decision

**Priority:** P1
**Origin:** the same v0.2.97.35 review. A GPL census of both lockfiles: base = **0** packages with GPL in the license field, after = **14**, all from that one bump.

**Why:** ten `@img/sharp-libvips-*` are `LGPL-3.0-or-later`, three `@img/sharp-win32-*` are `Apache-2.0 AND LGPL-3.0-or-later`, and `@img/sharp-wasm32` adds MIT to that. They are optional, but per the finding above optional still installs, so the platform-matching `@img/sharp-libvips-linuxmusl-x64` (LGPL-3.0-or-later) lands in all five runtime images — each of which carries `org.opencontainers.image.licenses="PROPRIETARY"` (`Dockerfile:276, 323, 364, 405, 443`).

Shipping a prebuilt LGPL-3.0 shared library inside a proprietary distributed container is the ordinary dynamic-linking compliance question. It is normally satisfiable, but it carries obligations — library source availability, or the ability to relink — that the PROPRIETARY label asserts the opposite of, and nothing in the repo tracks it today.

**This is a licensing call, not an engineering one, and it is open.** If the answer is "we do not want the obligation", the omit-optional change in the item above removes the LGPL code from the four images that cannot use it anyway. If the answer is "fine", the image label and any customer-facing attribution need to say so.

**Effort:** S (engineering) once the licensing answer exists
**Depends on:** a decision from whoever owns licensing

### The `deps` Dockerfile stage is built on every image build and consumed by nothing

**Priority:** P3
**Origin:** the same v0.2.97.35 review.

**Why:** stage `deps` (`Dockerfile:63-79`) runs `npm ci --only=production --ignore-scripts`, but none of the file's 28 `COPY --from=` directives reads from `deps` (`grep -c 'COPY --from=deps'` returns 0); they read from `builder`, `runtime-prep` or a patch stage. It also derives from `security-base` and never sets `NODE_ENV`, so unlike the audit at `:159` — which is double-covered by `ENV NODE_ENV=production` at `:143` — it depends on the deprecated `--only=production` alone. If a future npm major drops that flag (npm only warns on unknown cli config, it does not fail), the stage silently becomes a full dev install. Harmless today precisely because nothing consumes it.

**What to do:** delete the stage. Modernising its flag to `--omit=dev` treats the symptom of a stage that should not exist.

**Effort:** S

### The advisories that are left all need a major, and the biggest number is the least reachable

**Priority:** P2
**Origin:** the v0.2.97.36 in-range sweep (2026-10-28), which cleared everything fixable without a manifest change and left exactly this.

**State after that sweep.** Production: **12 high, 3 moderate, 0 critical** (15 total). Dev included: **4 critical, 15 high, 10 moderate, 9 low** (38 total). Verified: `npm audit` reports **zero** advisories with `fixAvailable: true` and zero with no fix at all, so every one of the 38 needs a semver-major bump. None of it is a lockfile refresh.

| group | advisories | target | reachable here? |
|---|---|---|---|
| puppeteer chain | 9 high | `puppeteer@25.16.0` | **No.** `PUPPETEER_SKIP_CHROMIUM_DOWNLOAD=true` (`Dockerfile:478`) with `PUPPETEER_EXECUTABLE_PATH` pointed at the apk chromium means `@puppeteer/browsers` never runs the download path that `extract-zip`, `basic-ftp`, `get-uri`, `proxy-agent` and `pac-proxy-agent` all hang off. `chromium-bidi` -> `zod` needs the BiDi transport and puppeteer defaults to CDP, so that path is dead too — but the `zod` high is still counted in its own row below, because first-party code reaches zod directly. |
| vitest toolchain | 4 critical, 1 high | `vitest@5.0.5` | Dev only, but it executes in CI with repo credentials. `tinypool` is prototype-pollution-to-RCE; `vitest`/`@vitest/ui` are arbitrary file read and execute when the UI server listens, plus a `@vitest/mocker` path traversal. Scope is **one** workspace: `vitest`, `@vitest/ui` and `@vitest/coverage-v8` are declared only by `apps/worker` (98 test files; the suite reports 78 passed + 5 skipped). `packages/shared` runs jest, so its 509 tests are not in scope. vitest majors do move mocking and config APIs. |
| express/multer | 2 high | `@nestjs/platform-express@12.3.2` | `multer` yes — three live `FileInterceptor` endpoints (`jtl-upload.controller.ts:38`, `sut-transfer.controller.ts:99` at a 500 MB limit, `awr-reports.controller.ts:151`). Authenticated DoS via a pending async `fileFilter` after request teardown. The fix is clean, if major: the vulnerable range is bounded (`10.4.18 - 10.4.22 || 11.1.2 - 12.2.x`) and `fixAvailable` points at **12.3.2**, above it. What blocks a transitive-only fix is the root `overrides` pin of `multer: ^2.4.0`, which sits at the top of multer's own vulnerable range and has to move with it. |
| zod | 1 high | `zod@4.6.7` | **No 3.x fix exists**, and the scope is four workspaces, not one: `packages/shared` `^3.22.0`, `apps/web` `^3.25.76` (the binding floor, which puts the hoisted copy at 3.25.76), `apps/worker` `^3.22.4`, `apps/mcp` `^3.22.4`, with eight first-party importing files. Memory exhaustion while validating oversized constrained collections. Reachable through first-party code, independently of `chromium-bidi`'s nested copy — which is why it is counted here and not in the puppeteer row. |
| csv-parse, dockerode/uuid | 3 moderate | `csv-parse@7.0.3`, `dockerode@5.0.1` | `csv-parse` is already tracked in the Snyk item above; `dockerode` carries `uuid` with it. |

**Why the order is not by count.** The puppeteer bump clears nine of the twelve production highs for one version change, which makes it look like the obvious first move. It is the lowest-value one here: those nine are unreachable in this deployment. The two that actually buy something are the vitest chain (CI credential exposure, four criticals) and `multer` (a reachable authenticated DoS on three upload endpoints) — and both are the expensive ones.

**What to do:** take them one major at a time, each as its own PR with its own gate run. Suggested order: vitest 5 (clears all four remaining criticals), then platform-express/multer, then puppeteer and zod whenever convenient. Do **not** batch them; a failed vitest migration should not block a security bump.

**Effort:** M (vitest — one workspace, 98 files), M (platform-express + the multer override), S (puppeteer), L (zod — four workspaces, eight importing files)

### `API_BODY_LIMIT`'s documented default is a fifth of the real one

**Priority:** P3
**Origin:** the v0.2.97.36 adversarial pass (2026-10-28), surfaced while tracing whether `body-parser` 2.4.0 changed request-size handling. It did not — the limit is enforced by `raw-body` 3.0.2, which has not moved — but the trace walked into this.

**Why:** `apps/api/src/main.ts:42` reads `const bodyLimit = process.env.API_BODY_LIMIT || '10mb';` while `CLAUDE.md:124` documents the default as `2mb`. A deploy that leaves the variable unset and trusts the documentation is accepting **five times** the body size it thinks it is, on `app.useBodyParser('json')` and `('urlencoded')` — so the unauthenticated request-size ceiling is 5x the documented one.

**What to do:** pick one. Either correct `CLAUDE.md:124` to `10mb`, or lower `main.ts:42` to `'2mb'` and confirm the report-section preview payload still fits (that payload is why the limit was raised above Express's 100 kB in the first place, so check before tightening).

**Effort:** S

### The image build audits production dependencies only, so nothing guards the dev tree

**Priority:** P2
**Origin:** noticed while reading the v0.2.97.35 Snyk job, which printed `45 vulnerabilities (16 moderate, 24 high, 5 critical)` where the release notes had said 18 high and 0 critical.

**Why:** both numbers were right and they are different populations. `Dockerfile:159` runs `npm audit --audit-level=critical --production`, so it audits only what ships in the image — correct for an image gate. The consequence is that **no gate anywhere looks at development dependencies**: at that moment the tree held 5 criticals, all in the vitest toolchain, and every build was green. Snyk does see them but is monitor-only and warn-not-fail (`|| echo "::warning::"` in `docker-build.yml`), so it cannot stop anything either.

Dev dependencies execute in CI with credentials that can push images. A prototype-pollution RCE in `tinypool` or a path traversal in `vitest` is a supply-chain path, not a test-only inconvenience, and "dev" is not a severity ceiling.

**What to do:** add a CI step that fails on critical dev advisories. It will go red immediately on the four vitest criticals, so it needs either an allowlist with expiry dates or the vitest 5 bump first — which is the argument for doing vitest 5 ahead of the other majors. Keep it in CI rather than in the Dockerfile: the image gate's production scope is right for the image.

**Effort:** S (the step), gated on the vitest work above
**Depends on:** vitest 5, or an allowlist

## Documentation

### The build gate that can stop every release is documented nowhere

**Priority:** P2
**Origin:** the v0.2.97.35 docs audit (2026-10-26), run on the release that gate caused.

**Why:** `Dockerfile:159` runs `npm audit --audit-level=critical --production`, and from 2026-10-23 a single critical advisory held **five of the six image builds** — api, worker, grafana-sync, perfana-report and web — across two releases: v0.2.97.33 and v0.2.97.34 both failed at it, and nothing has published since v0.2.97.31 on 2026-10-19. The migration runner survived only because `Dockerfile.migrations` has no `npm audit` step; it copies `apps/web/package*.json` (`:28`) and installs from the same root lockfile (`:34`), so it carries `next` as well. The gate is stage-scoped, not image-scoped: it sits in the shared `builder` ancestor, so one critical anywhere in the production tree stops every target derived from it. Document that, not per-image dependency scope. Neither `docs/reference/Operations/Docker.md` nor `docs/reference/Operations/CI-CD.md` mentions it: CI-CD's pipeline diagram stops at Lint / Type Check / Test / Build / SonarQube and its Quality Gates list has no audit line, and Docker.md's Build Commands and Security Hardening sections never say a build can fail on an advisory. The only record is CHANGELOG prose — and this is the second time (see v0.2.95.10).

**What to do:** `/document-generate` against those two files. The audit left it alone deliberately: a new section is new content, not a factual correction.

**Effort:** S

### The Node floor is stated three different ways

**Priority:** P2
**Origin:** the v0.2.97.35 docs audit.

**Why:** `README.md:45` and its badge on line 3 say Node.js 18+, `.github/workflows/README.md:236` says "Node 20 (required by worker dependencies)", and root `package.json` declares `engines.node >=24.0.0 <25.0.0` while the Dockerfile builds on `NODE_VERSION=24`. With `engine-strict=true` in `.npmrc`, the README promises an install the repo's own engines field refuses — a first-contributor trap. Observed live this release: `npm install` under the shell's default Node v22.14.0 refused with EBADENGINE, and the work had to run under nvm's 24.21.0.

**What to do:** pick one source of truth and make the other two point at it.

**Effort:** S

### Patch-level version pins in prose drift by construction

**Priority:** P3
**Origin:** the v0.2.97.35 docs audit, which found two of them, plus that release's own red-team pass, which caught the fix re-introducing the same pattern.

**Why:** `docs/reference/Architecture/Tech Stack.md:24` and `docs/reference/Apps/Web/Web Overview.md:18` both carried `Next.js 15.5.9` — stale through four Next bumps. The first fix replaced them with `15.5.28`, which is the same defect one patch later; both now read `15.5`, matching the neighbouring `React 18.2` and `MUI 7.3` rows. Under a caret range the installed patch floats, so any patch-level version in prose is wrong as soon as anything moves.

**What remains:** the two files above are fixed. Sweep the rest of the docs tree for other restated dependency versions and give them the same treatment, or point at the manifest instead of copying from it.

**Effort:** S

### `docs/reference/Operations/Docker.md` describes a repo that no longer exists

**Priority:** P3
**Origin:** the v0.2.97.35 docs audit, found adjacent and left alone as out of that release's scope.

**Why:** it lists six Dockerfiles where two exist (`Dockerfile`, `Dockerfile.migrations`), builds its entire Security Hardening section on a `Dockerfile.security` that is gone, and points at `./docker-security-scan.sh` and `./build-m1.sh`, neither of which is in the repo. Separately `docs/readmes/web-README.md` tells a reader to run `pnpm dev` and `vitest` where `apps/web` uses npm and jest, and its port (4001, matching README and `docs/reference/index.md`) disagrees with `next dev -p 4000`.

**What to do:** removals and rewrites, not corrections — which is why the audit did not attempt it.

**Effort:** M

## Realtime WebSocket gateway

### Four Keycloak JWT verifiers, none of them checking audience, and no one place to change it

**Priority:** P2
**Origin:** the v0.2.97.37 tenant-isolation fix (2026-10-28), whose first pass added an audience check to two of the four and would have taken realtime updates out for every logged-in user.

**Why:** the repo verifies Keycloak tokens in four independent places, each with its own copy of the issuer list, clock tolerance and options object: `apps/api/src/modules/auth/keycloak-jwt.service.ts` (the REST path), `modules/test-runs/gateways/test-runs.gateway.ts`, `modules/test-runs/guards/websocket-auth.guard.ts` and `modules/data-science/gateways/job-progress.gateway.ts`. None validates `aud`, and all four now say why in a comment — but a comment per file is four places to drift, and the first version of v0.2.97.37 changed two of them without touching the other two, which is exactly the shape that produces a half-migrated realm.

The reason none of them can check it today is a realm fact, not an oversight: the browser authenticates against the `perfana-web` client, so its token's `aud` never contains `KEYCLOAK_CLIENT_ID` (`perfana-api`), and the shipped realm defines no audience mapper. Enforcing it rejects every browser connection, and silently — in all four the throw lands in a debug-level catch, so the symptom is "realtime stopped working" with nothing in the log at WARN or above.

**What to do:** two steps, in order and separable.
1. Add a dedicated audience mapper to the shipped `perfana-prod` realm export so a `perfana-web` token carries `perfana-api` in `aud`, and document the upgrade for existing deploys (an existing realm has to be edited; a token minted before the mapper exists keeps working until it expires).
2. Collapse the four verifiers onto `KeycloakJwtService` — the gateways cannot use the HTTP guard, but they can inject the service — and turn the check on there once. One file, one option, one test.

Do not do 2 without 1, and do not do either one verifier at a time.

**Effort:** M (realm + rollout), S (the collapse)

### Two job-progress REST routes still answer on a caller-supplied id

**Priority:** P2
**Origin:** v0.2.97.38, closing the gateway's three holes. These are the same shape over REST and
were deliberately left out of a branch that was already two unrelated fixes wide.

**Why:** `GET /api/data/jobs/active/:systemId/:env/:workload` and `GET /api/data/jobs/:jobId/progress`
(`modules/data-science/controllers/data-science.controller.ts`) authorize nothing beyond "is
authenticated", exactly as `subscribe:scope` and `query:job` did. The all-scopes sibling
`GET /api/data/jobs/active` was closed with `@AdminOnly()` in the same version because no client
calls it; **these two cannot take that fix.** `apps/web/hooks/useJobProgress.ts:156` calls the
per-scope route on every mount for every user, so a role gate would break the UI for non-admins.

**What to do:** the per-scope route needs `mayReadSystemUnderTest`'s check — resolve the caller's
memberships, read `systems_under_test.organization_id`, require membership, fail closed on a
non-uuid id / unknown system / NULL org / error. The by-job route needs the same thing keyed on the
progress record's own `systemUnderTestId`, and should answer identically for "no such job" and "not
yours" so it cannot be used to probe ids. The controller already injects `AuthorizationService` and
`DataSource`, so the parts are there.

**The reason it is not a 20-line copy:** `JobProgressGateway.mayReadSystemUnderTest` would then
exist in two places with the uuid guard, the fail-closed branches and the error logging duplicated
— which is the shape that drifts. Extract it (a small `SystemUnderTestAccessService` in
`common/services/`, or a method on `AuthorizationService` beside `canAccessResource`) and point the
gateway at it in the same change, or the next fix to either copy only lands in one.

**Effort:** M

### A DELETED realtime event cannot name its organization, so it only ever reaches admins

**Priority:** P3
**Origin:** v0.2.97.37, which made unresolved targeting admin-only instead of a broadcast and left this one caller unable to resolve.

**Why:** `TestRunDeletedEvent` carries `testRunId` and `id` but no `testRun`, so the ownership fallback v0.2.97.37 added has nothing to read. `realtime.service.ts:332` (`broadcastTestRunDeleted`) passes `undefined` for user, organization and team, because its input is a Redis message that does not carry them. Delivery is therefore the global admin room only, logged at ERROR — correct and deliberate, but it means a non-admin's test run list does not update itself when a run is deleted on another instance.

Note `delete-test-run.handler.ts:328` is a separate caller and may well have the organization to hand; check it before assuming both are affected.

**What to do:** put `organizationId` (and `teamId`) on the Redis payload that `broadcastTestRunDeleted` reads, or look the run's ownership up before it is deleted and pass it. Either way the ERROR line stops firing, which is the signal that this is done.

**Effort:** S

### `WebSocketAuthGuard` is dead code with a live-looking spec

**Priority:** P3
**Origin:** v0.2.97.37, which had to decide whether to fix it or delete it and chose neither.

**Why:** nothing references `WebSocketAuthGuard` in a `@UseGuards` anywhere. `TestRunsGateway` authenticates in its own Socket.IO middleware (`afterInit`), and the guard is only a provider in `TestRunsModule`. It is nonetheless a near-copy of the gateway's verifier, so an edit to one does not reach the other — and v0.2.97.37 had to change both to keep them consistent, which is the cost of leaving it.

It is not a simple `knip` deletion: `AuthenticatedSocket` is exported from that file and imported by the gateway and its spec, so the type has to move first.

**What to do:** move `AuthenticatedSocket` to `modules/test-runs/types/`, delete the guard and its spec, drop it from `TestRunsModule`'s providers. If instead it should become the real auth path for both gateways, that is a different and larger change — pick one, do not leave it as a copy.

**Effort:** S

### `emitTestRunStatusChanged` has no callers

**Priority:** P3
**Origin:** v0.2.97.37, found while routing all four emit helpers through one room resolver.

**Why:** `TestRunsGateway.emitTestRunStatusChanged` and the `TestRunStatusChangedEvent` type it takes are never used — no handler, service or realtime path emits `test-run:status-changed`. The web client may or may not listen for it; check before deleting, because a listener with no emitter is a different and more interesting bug than an emitter with no listener.

**What to do:** if nothing listens, delete the method and the event type. If something does, find out what was meant to emit it.

**Effort:** S

## Performance Analysis live refresh

Follow-ups from the v0.2.97.42 refresh-rate dropdown.

### Live refresh load and ordering gaps left by v0.2.97.42

**Priority:** P2
**Origin:** /ship review cycles 1-3 and adversarial review, 2026-11-01 (user decisions D7, D10, D11).
**Why:** each gap is bounded or pre-existing, but the user-picked cadence (as fast as 10 s) makes them
more frequent than under the old ~30 s WebSocket trigger.
**What:**
- Only `/transactions` has the latest-request guard. `/virtual-users`, `/throughput` and the threshold
  still write whichever answer arrives last — after a ramp-up toggle, or at run completion when a slow
  last-tick answer lands after the completion refetch (then nothing corrects it until reload). Give
  each refresh pass one generation token that all four fetches check.
- The ≥5 s pause times `/transactions` only; `/virtual-users` and `/throughput` (the multi-second reads
  in root CLAUDE.md #34) are not timed and not deduped, so they can overlap at 10 s. The 5 s threshold
  is also absolute, ~50% duty cycle per viewer at 10 s.
- The timer runs while the browser tab is hidden and while the card is collapsed (it does stop while
  the Results tab is hidden behind another details-page tab). Skip ticks while
  `document.visibilityState !== 'visible'` and refresh once on return.
- A `/transactions` request that never settles keeps the background gate closed until it does
  (bounded by the API's 300 s `query_timeout`); add `AbortSignal.timeout(~60 s)` and abort superseded
  requests (they are dropped, not cancelled).
- A failed background refresh blanks the table (`setTransactions([])`) and nulls the stats; keep the
  last good figures like `fetchSamplesFor` does.
- Editing the analysis window on a live run no longer refetches immediately; refetch when
  `analysis_start_offset` / `analysis_end_offset` change on the `testRun` prop.
- `sortedTransactions` / `scenarioGroups` are rebuilt every render; memoize them.
**Where:** `.../hooks/usePerformanceAnalysisData.ts`.

### Completion and resume can still show stale figures

**Priority:** P2
**Origin:** /ship red-team cycles 2-3 and adversarial review, 2026-11-01.
**Why:** v0.2.97.42 refetches once on completion and resumes the timer on a pick, but:
- The completion refetch fires the instant `completed` flips, before late `requests_raw` rows
  (up to ~36 s) and the analyze rollup land; nothing fetches after. Schedule one more refetch
  (~60 s later, or when the analysis result arrives).
- Resuming from a pause (or picking a rate) does not fetch at once; the first refresh comes a full
  period later (5 min at 5m).
- An expanded row whose sampler fetch is still out at completion keeps pre-completion figures:
  `inFlightSamplesRef` skips the completion refetch, and it is keyed on name only, ignoring the
  samples epoch, so a re-expand during a window change can show an empty request table.
- If the browser misses the completion WebSocket event (sleep, API restart), the card polls on, and a
  "Last N minutes" window drains to empty after the run. Refetch the run on socket reconnect
  (`useTestRunRealtime` re-subscribes but never refetches).
**Where:** `.../hooks/usePerformanceAnalysisData.ts`, `apps/web/app/test-runs/[id]/hooks/useTestRunRealtime.ts`.

### Live refresh polish and accessibility

**Priority:** P3
**Origin:** /ship review cycle 3, 2026-11-01 (user decision D11).
**What:**
- The caption gains `role="status"` in the same render as its "· auto-refresh paused" text, so the
  entry into paused is likely not announced. Keep one always-mounted live region whose text changes
  only with the refresh state.
- The paused copy (tooltip, button label, caption) says why but not how to resume.
- The manual refresh button sits at the start of the live-controls row, away from the Refresh
  select that summons it; the select is labelled "Refresh" while the tooltips say "auto-refresh",
  beside a button named "Refresh metrics" ("Auto-refresh" would read unambiguously).
- The LIVE dot keeps pulsing when refresh is Off or paused, and ignores `prefers-reduced-motion`.
- The manual refresh button drops keyboard focus because it disables itself while loading
  (`aria-disabled` instead).
- The comment above the manual button's `aria-label` gives the wrong reason (with `describeChild` the
  tooltip is a description, so the icon button needs its own name).
- `autoRefreshDisabled` now means "paused"; rename it `autoRefreshPaused`, or return `refreshState` from
  the hook so the card and the timer guard cannot drift.
- One comment still says expanded rows update "in realtime"; the 5 s threshold is spelled out in two
  user-facing strings; `REFRESH_OPTIONS` is a mutable exported array (`as const`); `lastUpdatedAt` is
  not reset when the run changes; a superseded response body is never cancelled.
**Where:** `.../components/LiveWindowSelector.tsx`, `.../PerformanceAnalysisCard.tsx`, `.../hooks/usePerformanceAnalysisData.ts`.

### Tests the live refresh review proposed but did not add

**Priority:** P3
**Origin:** /ship coverage reassessment and testing review, cycle 3, 2026-11-01 (both generation passes
were used). Each is correct code without a test; mutations noted survive today.
**What:**
- Only the newest request re-opens the background gate: moving `latestTransactionsSettledRef.current = true`
  above the stale check passes all tests. A ready stub: mount request 3 s, window change at 1 s
  answering at 15 s, 10 s period; expect 2 requests and `['call-2']`.
- Off outranks paused (pick Off, slow manual refresh): swapping the `refreshState` ternary passes all tests.
- The gate re-opens after the latest request *fails* (a fast 502 on a tick, then a 200 on the next).
- The post-json stale check: delay `json()` (not `fetch`) on the older request, then change the window.
- The caption carries no `role`/`aria-live` while refresh is on.
**Where:** `.../hooks/__tests__/usePerformanceAnalysisData.test.ts`,
`apps/web/__tests__/app/test-runs/performance-analysis/PerformanceAnalysisCard.test.tsx`.

## Compare-config templates

Design: `docs/design/2026-11-08-compare-config-templates-design.md` (ADAPT templates in the UI with
a YAML round trip). Both items came out of its eng review (D13, D15).

### Release provisioned compare-config templates to the UI (P3)

**What:** A global-admin action on the ADAPT templates tab that clears `read_only` on chosen
provisioned template rows, so they become UI-editable instead of being deleted.

**Why:** Once templates are provisioned from `template_ds_compare_configs.yaml` they are locked in
the UI. A customer who stops using provisioning has one exit: commit `items: []`, which prunes every
provisioned template, then re-create each one by hand. A missing file is "no opinion" and changes
nothing, so simply removing the file leaves them locked forever.

**Pros:** Leaving provisioning keeps the templates and the rows they own. Small: one action, a
confirmation and an audit entry.

**Cons:** One more admin control to explain, and a released row reappearing in a later file is taken
over again, which has to be said in the confirmation.

**Context:** Prune and takeover are keyed on `read_only` (design §3). Releasing a row is
`read_only = false` plus `updated_by` set to the admin; the next boot then treats it as a UI row,
and a file that declares its key takes it over again. Nobody has asked for this yet; build it when
the first customer leaves provisioning.

**Effort:** S (human ~3h / CC ~20min)
**Priority:** P3
**Depends on:** nothing since v0.2.97.55, which shipped the ADAPT templates page
(`/settings/profiles/adapt-templates`) and the `/compare-templates` API. The action belongs in its
table, beside the lock.

### Retire `POST /test-runs/:testRunId/classify-metric` and its system-scoped template rows (P3)

**What:** Remove the classify-metric endpoint (`test-runs-analysis.controller.ts:370`,
`TestRunsMetricsService.classifyMetric`) and decide whether to delete the rows it wrote into
`provisioned_template_ds_compare_configs` (those with `system_under_test_id` set).

**Why:** It is a second writer to the template table. Its rows are read by nothing found on
2026-11-08: the golden-path applier reads only `system_under_test_id IS NULL`, and no `apps/web`
code calls the endpoint. Every new template path has to fence those rows off with the same filter.

**Pros:** One writer to the table; the `system_under_test_id IS NULL` fence becomes belt and braces
rather than load-bearing.

**Cons:** An external script or CI step may call the endpoint; removal breaks it. The rows'
fate (delete or keep) is a data decision.

**Context:** Before removing, check API access logs or customer CI configs for callers, and check
`apps/mcp` (its `helpers.ts` `classifyMetric` is an unrelated local function, not a caller). The
compare-config templates design keeps every PR 1 and PR 2 path scoped to
`system_under_test_id IS NULL`, so nothing there depends on this cleanup.

**Effort:** S (human ~2h / CC ~15min, plus the caller check)
**Priority:** P3
**Depends on:** None (independent of the design's PRs).

### Measure, then index, the stale trigger a template re-merge fires (P2)

**What:** Read the golden-path summary line (`rewrote=<rows> in <ms>ms`) on a production install after
a template edit. If the time is material, add a partial index on
`ds_adapt_results (application_dashboard_id, panel_id) WHERE is_stale = false` (1814/1822's plpgsql
`lock_timeout` retry), or move the applier out of the completion request into the first stage of the
analyze job ahead of `adapt-analysis`.

**Why:** Each row the re-merge rewrites fires `trigger_mark_stale_on_config_update`, whose `UPDATE`
reaches `ds_adapt_results` only through the single-column `idx_ds_adapt_results_app_dashboard`, so it
visits the dashboard's results across every run and workload. Before v0.2.97.54 the trigger fired at
most once per row ever; now one edit to a wildcard or regex template rewrites every row it owns on each
workload's next completion, inside the CI's completion request with its RLS transaction open.
Raised by the performance review (2026-11-08); unmeasured because the dev database is small.

**Context:** `EXPLAIN (ANALYZE, BUFFERS)` the trigger's `UPDATE` on the largest dashboard first.
The second rewrite of an already-stale panel is cheap once the partial index exists.

**Depends on:** a production template edit to measure against. The /ship adversarial review
(2026-11-08) adds a reason to move it out of the request: a CI client that times out on completion
retries `completed=true` and starts a second applier. That is safe since v0.2.97.54 (writes are
conditional on the author read, a 23505 insert is skipped), but it doubles the work.

### Derive a real base for rows the pre-1822 applier inserted (P3)

**What:** In a migration, set `template_base` for `ds_compare_config` rows with
`created_by = updated_by = 'system:golden-path' AND template_base IS NULL`: their `config_data` with
`metricClassification` reset to `{classification: 'none', higherIsBetter: null}`,
`thresholds.absoluteThreshold` set to null, and `ignore` / `ignoreMeanDiffSmallerThan` removed.

**Why:** Today such a row takes its current, already-merged config as its base on its first re-merge
after the upgrade, so the old template's values are baked in and removing the template never strips
them. For rows the old applier INSERTED (64 of 80 golden-path rows on the dev database) the true base
is derivable, because the old insert wrote only those fields over fixed defaults. Merged rows keep
the current behaviour; their seeded original is gone. Raised by the data-migration review (2026-11-08).

**Context:** Do not use `INSERT_BASE` as-is: it would drop later non-template edits such as migration
1806's `minSampleCount`. And keep v0.2.97.54's rule: a pre-1822 row whose template would change it is
left alone, because before v0.2.95.42 a hand edit kept `updated_by = 'system:golden-path'`. A derived
base is safe only for a row whose `config_data` equals what the old insert would have written.

**Depends on:** nothing.

### An empty template file prunes every provisioned template (P3)

**What:** Refuse to prune more than a set share of provisioned templates in one boot unless the file
says so explicitly (for example `pruneAll: true`), and log what was held back.

**Why:** `items: []` is deliberately "declared empty" and prunes everything, which a spec pins. But a
Helm default or an empty ConfigMap produces exactly that file, and the consequence is wide: on each
workload's next completion every template-owned row reverts to its base, and restoring the file
recreates the templates under new ids, so every row is rewritten again. Raised by the /ship
adversarial review (2026-11-08). Worse since v0.2.97.57: rows the applier inserted are now DELETED when
no template wins them, so an accidental `items: []` also removes those rows at each workload's next
completion, marks that panel's ADAPT history stale and moves the panels to ADAPT's default aggregation
(median). Restoring the file re-inserts them on the next completion.

**Depends on:** nothing.

### Stale flags from the applier's row removal are never cleared (P3)

**What:** Clear (or re-key) `ds_adapt_results.is_stale` when a removed compare-config row is
re-inserted, or stop marking metric-level-governed series stale when a panel-level row is removed.

**Why:** Removing a panel-level row marks every metric of that panel stale in every historical run of the
workload (the trigger's own predicate), and re-inserting it on the next tagged run marks nothing and
un-stales nothing (`trigger_mark_stale_on_config_update` was AFTER UPDATE only; since migration 1848 it also fires on INSERT, but it only ever sets the flag). A workload whose runs
alternate tags accumulates stale flags on runs nobody re-analyses; `auto_mark_fresh_on_analysis` clears a
run's flags when it is re-analysed and its results change. No verdict reads the flag, but users see it:
`test-runs-anomaly.service.ts` counts it into the anomaly card's "N outdated results" badge and returns
the stale row's compare config, so those runs show a re-analyse prompt that a re-analyse may not need.
Raised by the /ship adversarial review of PR #716.

**Effort:** S **Priority:** P3 **Depends on:** nothing.

### The applier's one-failure bound on stale marking: three gaps (P3)

**What:** In `applyGoldenPathClassifications` (`test-runs-metrics.service.ts`), `staleMarkingFailed`
stops the hand-written `UPDATE ds_adapt_results` after the first failure in a pass. Three gaps remain:
(1) it does not cover the stale marking `trigger_mark_stale_on_config_update` does inside each rebuild
`updateRow`, which runs in the same request and is unbounded per row; (2) any error sets the flag,
including a one-off that a retry would clear, so one transient failure leaves every later removal in
the pass unmarked (counted as `staleUnmarked`, never retried); (3) the spec for the bound checks that one
UPDATE is issued and the error is logged, but not the `staleUnmarked` count in the summary line.

**Why:** The bound was added to keep a slow or locked `ds_adapt_results` from stalling a completion request
once per removed row. Gap 1 is the same cost on the rebuild path; gap 2 trades accuracy of the
re-analyse badge for that bound; gap 3 means the summary count can regress unnoticed. Raised by the
/ship adversarial review of PR #716, after the fix cycles the user authorized.

**Effort:** S **Priority:** P3 **Depends on:** nothing.

### A profile created without an organization lands in the Default Organization for its admins (P3)

**What:** Prefer a non-default organization in `resolveCreateOrganization`'s sorted fallback, or require
`organizationId` when the caller administers more than one organization.

**Why:** The fallback sorts the caller's organizations for determinism, and the seeded Default
Organization (`00000000-0000-0000-0000-000000000001`) sorts first, so an API or CLI caller who omits
`organizationId` and administers it always creates the profile there. The web sends the selected
organization, so only direct API callers hit it. Raised by the /ship adversarial review of PR #716.

**Effort:** XS **Priority:** P3 **Depends on:** nothing.

### Runs closed by stale detection never run the golden-path applier (P3)

**What:** Call `applyGoldenPathClassifications` from `TestRunsStaleDetectionService` before it enqueues
the analysis, the way `TestRunsMutationService` does on `completed=true`.

**Why:** A run whose client never posts completion is closed by stale detection
(`triggerAnalysisForStaleRun`), which only enqueues analysis. Such a workload never gets template
inserts, and since v0.2.97.54 never gets template edits either. Pre-existing for inserts. Raised by the
/ship adversarial review (2026-11-08).

**Depends on:** nothing.

### A wildcard `panelId` template reaches panels with that number on every dashboard (P3)

**What:** For a template with `panelId` and no `dashboardUid`, apply it only on dashboards that
actually carry that panel (`ds_panels`, or the perf-test panel list for perf-test dashboards).

**Why:** Grafana panel ids are per dashboard, so `panelId: 105` meant for the perf-test Transaction
Error Rate panel also classifies, direction included, Grafana panel 105 on any large dashboard of the
system. Pre-existing; the re-merge now re-asserts it on every completion. Raised by the /ship
adversarial review (2026-11-08).

**Depends on:** nothing.

### The template parser accepts values the insert rejects (P3)

**What:** Bound `panelId` to the int4 range and `dashboardUid`, `metricName` and `dashboardLabel` to
255 characters and `panelTitle` to 500 in `parseTemplateItem`.

**Why:** Such a value passes parsing, fails the INSERT, counts as a write failure, and so suppresses
the prune on every boot until the file is fixed. Failing the item at parse time keeps its key known and
lets the prune run. The failure is safe today, just noisy. Raised by the /ship adversarial review
(2026-11-08).

**Depends on:** nothing.

### Judge a run on the profile templates its own tags chose (P2)

**What:** Record the profiles a completing run matched, and have analyze and re-evaluate re-apply the
golden path for that run's tags under the `sut:env:workload` scope lock before ADAPT reads the config.

**Why:** Profile templates are chosen by the completing run's tags but stored per workload in
`ds_compare_config`, and ADAPT reads them when the run's analysis starts (`CompareConfigCache`), which
can wait as Queued behind `HeavyStageMutex`. A differently tagged completion of the same workload in
between, or a re-evaluate of an older run, judges that run on the other set. Before v0.2.97.57 the set
changed only when a template was edited, so ordering did not matter. Raised by the /ship red-team
review of PR #716 (2026-11-09); documented as a caveat in the reference page and apps/api/CLAUDE.md.

**Effort:** M (human ~2d / CC ~1h) **Priority:** P2 **Depends on:** nothing.


### Profile dashboards resolve a Grafana instance by label across organizations (P2)

**What:** Scope the `grafanaInstanceRepo` lookups by label in `ProfilesService.createDashboard`,
`updateDashboard` and `findDashboardsByProfileId` to the profile's organization.

**Why:** `grafana_instances.label` has no unique constraint and duplicate labels across organizations are
required (root CLAUDE.md, "The first-row class"), so these `findOne`/`find` by label can match another
tenant's instance: an org admin who guesses a dashboard uid and label can validate against it and read
its name and tags back. Left out of the v0.2.97.57 profile-scoping fix because it assumes a profile's
organization always equals its Grafana instance's, which was not verified against provisioned data; if
that is wrong, scoping breaks dashboard creation. grafana-sync already resolves the label in the run's
organization (`dashboard-finder.service.ts`). Also: profile names are unique install-wide, so create and
rename answer "already exists" for a name another tenant holds (a schema change, since
`profile_grafana_dashboards.profile` is keyed on the name).

**Effort:** S (human ~4h / CC ~25min) **Priority:** P2 **Depends on:** confirming profile org = instance org.

### ADAPT templates: label profile copy targets with their organization (P3)

**What:** In the panel's Copy dialog, show `Profile jvm · Acme` and list the template's own organization's
profiles first, as organization targets already name their organization.

**Why:** `fetchProfiles()` is unfiltered, so a global admin sees every profile on the install and a member
of several organizations all of theirs; copying to "Profile jvm" gives no hint which tenant receives the
template. Raised by the /ship red-team review of PR #716.

**Effort:** S (human ~2h / CC ~15min) **Priority:** P3 **Depends on:** nothing.

### ADAPT templates tab polish and a component test for the panel (P3)

**What:** From the /ship design review of PR #716, left out as polish: the panel's nested Card inside the
tab Card (two borders), its Add button on the right while the sibling tabs lead with theirs on the left,
its own filled Snackbar beside the page's standard one, the empty state's `<h6>` and "in this scope" copy,
a first-load error with no Retry and an empty Card under it, the read-only view drawn as a disabled form
(about 2.7:1), the profile badge above the tab copy repeating what the page already says, the long
delete-confirmation sentence, the tab label's casing ("ADAPT templates" beside Title Case siblings), the
hard-coded gradient on the page's other Add buttons, and `GET /profiles` fetched on every panel mount for
copy targets alone. Also the one coverage gap the /ship audit left: `AdaptTemplatesPanel`'s save, copy,
delete and load-error handlers have no component test (they moved out of the page untested).

**Effort:** S (human ~1d / CC ~45min) **Priority:** P3 **Depends on:** nothing.

### No CHECK keeps `profile_id` NULL on system-scoped template rows (P3)

**What:** Add `CHECK (system_under_test_id IS NULL OR profile_id IS NULL)` to
`provisioned_template_ds_compare_configs`, beside 1822's `ck_..._panel`.

**Why:** Only system-scoped rows travel in a SUT bundle (`bySut`), and no writer sets `profile_id` on them
today, but nothing enforces it: a system-scoped row carrying a `profile_id` would FK-fail (23503) and abort
an import into an environment without that profile. Raised by the /ship data-migration review of PR #716.

**Effort:** XS **Priority:** P3 **Depends on:** a new migration.

## Completed

- **More Dynatrace reads load a config by id with no organization check (P1)** — **Completed:** 2026-12-07 (unreleased).
  `fetchEntities` (by id, and its no-id fallback, which was the oldest-host config of the whole
  table) and `getRequestAttributesForConfig` go through `findConfigForCaller` (404 outside the
  caller's orgs). `fetchRequestAttributes` and `findByHost` resolve the host with the caller's orgs
  in the query (`findByHostInOrgs`, `take: 2`) — `dynatrace_configs.host` is not unique — answering
  404 for none and 409 rather than picking for several; `getRequestAttributesForConfig` now queries
  with its own config instead of re-resolving by host. `fetchHostsOverview` / `fetchHostsReport`
  refuse a config whose organization differs from its host mappings' (`findConfigForMappings`), and
  `copyEntityMappings` reads its source within the caller's orgs. Still unscoped, same shape:
  `copyQueries`' source read (`findQueryBySystemAndEnvironment`), and `create`'s duplicate-host
  check, which is global — one org configuring a tenant blocks another org from configuring it.

- **`test-run-stories.spec.ts` races the local worker and fails its cleanup (P0)** — **Completed:** v0.2.97.100 (2026-11-25).
  `deleteSystemFixtures` (`apps/api/src/test/rls/delete-system-fixtures.ts`) locks the spec's systems,
  metrics sources and dashboards and deletes every NO ACTION child found in `pg_constraint` before
  them, so a worker write mid-cleanup no longer fails `afterAll`. Nine RLS specs use it.

- **The SUT import writes NULL for every column a bundle predates** — **Completed:** v0.2.97.91 (2026-11-20).
  The import now names only the catalog columns present in the bundle rows, so a column an older
  bundle lacks takes its DEFAULT; a NOT NULL column with a DEFAULT no longer rejects it. It bit as
  `notify_on_comment` (0.2.97.89) on every older bundle with a notification channel. New columns on
  exported tables can be NOT NULL again. A row missing a key that other rows in the SAME batch carry
  still gets NULL, which a normal export never produces. No fixture bundle from an older schema was
  added; the live-database test in `sut-import.service.spec.ts` imports rows without the newer columns.

- **Implement `defaultValueIfControlGroupMissing` in ADAPT, the anomaly card and the template dialog** — **Completed:** v0.2.97.66 (2026-11-10).
  A series with no baseline row is judged against the configured value instead of reading `incomparable`,
  only when the config holds an explicit number; absent or `null` is off. A baseline row with too few
  samples stays `incomparable`, and the IQR check is invalid against a constant. The three writers that
  stored `0` by default no longer do, and migration 1824 strips the stored 0s. The anomaly card's settings
  have the field, the template dialog no longer files it under "not yet read", and the anomaly table and
  the report's Regressions section mark a control value that was configured.

- **Remove `ignoreMeanDiffSmallerThan` from compare-config templates** — **Completed:** v0.2.97.64 (2026-11-10).
  ADAPT never read it and `absThreshold` covers it (product owner, 2026-11-10). The template codec, the
  applier and the template dialog no longer carry it; a file item that still names it is provisioned with
  a warning pointing at `absThreshold`, and the API refuses it in a body. `defaultValueIfControlGroupMissing`,
  filed with it in the same P3, is now its own P1 above.

- **A completion call that omits tags wipes the run's tags, and now its profile templates** — **Completed:** v0.2.97.63 (2026-11-10).
  An update that leaves `tags` out keeps the stored ones (`TestRunsMutationService` passes it through as
  omitted, `UpdateTestRunHandler` falls back to the row's tags); an explicit `[]` still clears them. A create
  still starts with none.

- **Strict `@IsUUID()` refuses the Default Organization in six more DTOs** — **Completed:** v0.2.97.63 (2026-11-10).
  Every organization and team id validated with the strict default is `@IsUUID('loose')`: the six the item
  named plus `CreateSystemUnderTestDto`, found by sweeping the API for the same shape.
  `src/common/validation/default-organization-uuid.spec.ts` pins all of them.

- **`profiles.yaml` upserts a profile by name across organizations** — **Completed:** v0.2.97.62 (2026-11-10).
  `provisionProfiles` refuses a same-name profile in another organization than the file's instead of
  moving it, and the refused name is skipped by the dashboard, SLO and template files for the rest of the
  boot. Keying profiles on organization plus name was not done: `profiles.name` stays install-wide unique.
  A file without `organizationId` still takes a profile over by name, leaving its organization alone.

- **The Edit SLO dialog decides its unit in more than one place** — **Completed:** v0.2.97.60 (2026-11-09).
  Edit holds one `thresholdUnit`, set from the record at open, from the live panel only when the
  record has none, and from the picked metric in Duplicate. Display, validation, conversion and the
  saved `configuration.yAxesFormat` all read it. See apps/web/CLAUDE.md, "A perf-test panel's unit
  arrives as a display string, and the SLO dialogs store codes".

- **Delete an applier-inserted row when its template is gone** — **Completed:** v0.2.97.57 (2026-11-09).
  A row the golden path inserted (`created_by = 'system:golden-path'`, base equal to `INSERT_BASE`) that
  no template wins any more is deleted and its ADAPT results marked stale, so ADAPT's own default applies
  again. Raised to a merge blocker by the /ship adversarial review: profile tags made it normal operation.

### A landed card-link could not be recovered after a tab switch, and its key omitted the run

**Shipped in v0.2.97.41** (`feat/test-run-tabs-keep-state`). Visited tabs stay mounted, so a
card's added series survive a switch, and the module-level `consumedLinks` became a page-scoped
set on `CardLinkRequestContext` whose URL-link key carries the run id. Closes both the P2 entry
and the P4 "`consumedLinks` key omits the test run id" entry from the v0.2.97.1 review.

### RELEASE GATE: multi-org tenancy

**Shipped in v0.2.97.39.** All six groups fixed, with tests. The item was raised to P1 in
the same version because a second organization is planned this quarter; it closed before
one existed, which is the only cheap time to do it.

What each group turned out to be:

1. **grafana-sync's six label lookups** — `grafana_instances.label` has no unique
   constraint and grafana-sync sets no RLS context, so these saw every organization.
   Now one `resolveGrafanaInstanceByLabel` (its own file, used by both services that need
   it) that **fails closed on ambiguity** and asks for two rows so the ambiguity is
   visible at all. Separately, the four `*ByLabel`/`*WithLabel` methods on
   `GrafanaApiService` were **replaced** by instance-taking ones rather than scoped:
   every caller already held the resolved entity and was passing `.label` only because
   that was the public method, so the round trip could return a different instance and
   then query it with its API key.
2. **11 system-under-test-by-name lookups** — 8 in `test-runs-config.service.ts` now
   share one `resolveSystemIdByName`; plus `alerts.service.ts` (the sharpest: matched runs
   reach `checkAbortConditions`, which can abort a running test), `events.service.ts`
   (**both** arms, uuid as well as name) and `systems-under-test.service.ts`
   `findByName`. The plumbing was the story: four facade delegations in
   `test-runs.service.ts` **took** the caller as `_userId`/`_roles` and **discarded** it,
   underscore-prefixed so lint was satisfied while the controllers were already passing
   real context. `config.controller.ts` had no `@UserCtx()` at all.
3. **`getDefaultTeam()`** — now takes the organization both callers already hold. Its
   "create a Default Organization" branch was unreachable and is gone.
4. **`metrics.service.ts`** — the no-run branch of `getDistinctMetricNames` authorized
   against one arbitrary dashboard resolved from the metrics source while the query
   filtered on the caller's `applicationDashboardId`. The subject is now what the query
   reads; with no dashboard named, `validateSourceAccess` requires **every** dashboard the
   source backs, because that is what filtering on `metrics_source_id` actually spans.
5. **The worker's Grafana singleton** — `PanelsPipeline` and `MetricsPipeline` were gated
   on `tryGetGrafanaConfig()`, the oldest row in the whole table, which throws `invalid`
   on a bad row — so **one misconfigured legacy instance failed both stages for every run
   in the deployment**, including runs on a healthy second instance. The gate is now
   `hasUsableGrafanaForRun`, a count over the run's own dashboards' instances, each
   resolved through the per-instance `getGrafanaConfigById`. It returns **true** on a
   lookup error, deliberately: a transient database fault must not read as "this run has
   no Grafana", which would record it as analysed with no panels.
6. **`settings/teams/page.tsx`** — stopped guessing `organizations[0].id`. A user with
   exactly one organization still needs no extra click; a multi-organization user with the
   filter on "all" is asked, through a Select in `CreateTeamDialog` that is deliberately
   **not** defaulted (defaulting it would reintroduce the silent first-row pick behind a
   control that looks deliberate).

Two things worth keeping from the fixing:

- **`withOrgFilter` does NOT short-circuit on an empty userId** — it calls `isGlobalAdmin`
  and then `getAccessibleOrganizations('')`, which answers with an empty list. Every new
  resolver needs an explicit system-call arm or ingest breaks: without it every CI
  pipeline posting to `/api/config` would 404. That arm is pinned by its own test, because
  it is the one that breaks ingest rather than security.
- **Four of the sites were already half-plumbed.** The controllers passed `ctx.userId` and
  `ctx.roles`; the facade dropped them. Grep for `_userId` and `_roles` before concluding
  a service has no access to the caller.

The remaining residue is filed as "Multi-org: the first-row class is closed in code, not
prevented" above — the lint rule, and the two unique indexes that would make most of this
unrepresentable.

### job-progress.gateway had no tenant isolation at all

**Shipped in v0.2.97.38.** All three paths closed. `subscribe:scope` resolves the caller's
memberships through `AuthorizationService.getAccessibleOrganizations`, reads the system under
test's `organization_id` and requires membership, failing closed on a non-uuid id (denied before
the statement is issued, since the id is bound as a uuid), an unknown system, a NULL organization,
an empty membership list and any error in either lookup. `query:job` is gated on the job's own
scope and answers a job in another organization identically to one that does not exist.

Two decisions worth keeping: **the connect acknowledgment's `getAllActiveJobs()` was dropped
rather than scoped** — nothing in the repo ever read the field, the only client subscribes and
reads `activeJob` off the authorized `subscribe:scope` ack, and admins keep the whole picture
through the `job:all` room they already join. And the impact question this item asked to size
first was answered by the type: `JobProgress` carries `testRunId`, `systemUnderTestId`,
`testEnvironment` and `workload`, so it was run-identifying detail, not metadata.

`job-progress.gateway.spec.ts` is new — the gateway had no spec. 13 cases, mutation-verified
(6 fail on reverting the membership comparison or restoring the job list). The REST siblings are
still open, as "Two job-progress REST routes still answer on a caller-supplied id" above.

### A Comparisons section reads another organization's run through the statistics path

**Shipped in v0.2.97.38.** `getBaselineRunComparisonFromStatistics` inner-joins `test_runs` and
carries `resolveOrgFilter`'s clause, mirroring the sibling transactions branch ~100 lines above.
The background report job's empty-userId convention still bypasses the filter and a spec case
pins it, alongside the `$n` ordering (the dashboard-scope param is pushed first, so the org params
have to start one past it) and the `AND FALSE` arm for a user with no memberships.

The read deliberately stays on `this.dataSource` rather than `withRequestEm(this.testRunRepo)`
like its siblings: the API's login role is `rolbypassrls`, so RLS adds nothing today, and the
switch costs ~18 spec rewirings. Marked with a `ponytail:` comment naming the condition that
would change it (`DB_ENABLE_RLS_ROLE` becoming the default).

Two sites checked and NOT changed, recorded so the next reader does not re-derive it:
`getMetricTrends` reads the same table on caller-supplied `testRunIds`, but both call sites
(`graphs-renderer.ts`, `trends-renderer.ts`) derive those ids from `getTrendRunWindow` /
`getTrendsData`, which are org-scoped — so it is not reachable today, only shaped to be misused.
`resolveTrendWindowStart` reads one `start_time` for a caller-pinned run id unfiltered; it leaks a
single timestamp used as a window floor, and threading `userId`/`roles` through it is the fix if
it is ever worth doing. The other seven raw `dataSource.query` sites in the file all key on the
run the report is for, which the caller is already authorized for.

### `follow-redirects` can leak the Grafana/Dynatrace token on a cross-origin redirect

**Completed:** v0.2.97.36 (2026-10-28) — `follow-redirects` 1.16.0 -> 1.16.2 via an in-range `npm update`, exactly as this item predicted: no `package.json` change, a one-line lockfile delta. The two advisories it carried are gone from the production tree.

**Priority:** P1
**Origin:** the same v0.2.97.35 review, triaging the 18 high advisories that bump left behind. This is the one with a live credential path and an in-range fix.

**Why:** `node_modules/follow-redirects` sits at 1.16.0, which `npm audit` reports as the exact vulnerable version for two advisories: array-form headers bypassing cross-origin credential stripping, and `sensitiveHeaders` regex escaping exposing credential headers. Its sole dependent is `axios` (`"follow-redirects": "^1.16.0"`), and api, worker and grafana-sync all reach Grafana and Dynatrace through axios with `Authorization` headers across five importing files. A hostile, compromised or merely misconfigured endpoint answering with a cross-origin 30x can therefore receive the stored credential.

Unlike the ten puppeteer-chain highs (unreachable: `PUPPETEER_SKIP_CHROMIUM_DOWNLOAD=true` at `Dockerfile:478` means `@puppeteer/browsers` never runs the `extract-zip`/`basic-ftp`/`proxy-agent` download path), and unlike `source-map-js` (build-time), `probe-image-size` (browser bundle) and `@modelcontextprotocol/sdk` (`apps/mcp`, which no Dockerfile stage copies), this one is on a live outbound authenticated request path.

**What to do:** `npm update follow-redirects` — the fix is inside axios's existing `^1.16.0` range, so no `package.json` change and a one-line lockfile delta. `ip-address` (three SSRF/trust-boundary misclassification advisories) and `body-parser` are likewise `fixAvailable: true` and in range; worth the same small PR. `multer` 2.4.0 is **not** cheap: its `fixAvailable` points at `@nestjs/platform-express` 11.1.1 while the vulnerable range starts at 11.1.2, so it is a flagged downgrade, and the root `overrides` pins `multer: ^2.4.0` — at the top of the vulnerable range.

**Effort:** S


### `findDashboardByLabel` matches a label across every system and environment

**Priority:** P2
**Origin:** Documentation review during /ship on
`fix/dynatrace-artificial-dashboard-per-workload` (2026-09-29). Pre-existing.
**Why:** `apps/api/src/modules/dynatrace/dynatrace.repository.ts`:

```ts
async findDashboardByLabel(dashboardLabel: string) {
  const result = await withRequestEm(this.queryRepo).findOne({
    where: { dashboardLabel },
    ...
```

No system, no environment, no workload — it returns the `applicationDashboardId` of the
first `dynatrace_queries` row anywhere with that label. `createQuerySmart` uses it as its
reuse arm, so a query created for system A / acceptatie can be handed system B / productie's
artificial dashboard id purely because the labels match, and its metrics then land on the
other scope's dashboard. Labels like `Dynatrace host metrics <hostname>` are exactly the ones
that repeat across systems. RLS narrows the blast radius to rows the caller can see, which is
why this has not been loud.
**The contrast is now in the same function.** v0.2.96.23 changed the *fallback* beside it to
`generateDynatraceDashboardUuid(systemUnderTestId, testEnvironment, dashboardLabel, workload)`
— scoped to all four. The reuse arm is the only unscoped half left.
**What to do:** scope the lookup to `(systemUnderTestId, testEnvironment, workload,
dashboardLabel)`. At that point it returns exactly what the deterministic derive would
compute, so the cleaner end state is deleting it and always deriving — check first whether any
caller depends on picking up a dashboard created under a different workload.
**Completed:** v0.2.96.25 (2026-09-30) — scoped to (dashboardLabel, systemUnderTestId, testEnvironment, workload). The reuse arm was kept rather than always deriving: rows predating the deterministic scheme carry a randomUUID id and would be orphaned.


### Make the perf-test ticks write the rebuild's shape, so the rebuild can be skipped

**Priority:** P2
**Origin:** adversarial review during /ship on `fix/perf-test-status-swept-as-orphan` (2026-09-13).
**Why:** `performance-test-metrics` always ran at analyze time (v0.2.95.22) because the
per-minute ticks did not produce what the rebuild produced — 1 s buckets from the tick window,
a boundary bucket kept as whichever half landed second, late `requests_raw` rows never
aggregated, and one scenario-level point per minute instead of one run total. 102 s on BMS,
~7 min on a SONAR-sized run, on the last multi-minute stage of a gap-filled run.
**What was done:** one bucket rule (`perfTestBucketSizes`: planned duration for ticks, actual
length for a completed run), a 60 s aligned overlap per tick, cumulative scenario counts written
at `start_time` and moved to `end_time` by the full pass, and `planFullCollection` choosing
skip / tail / rebuild from `is_complete` plus a grid probe. Three edges left open are filed
above under "Perf-test tick parity: three edges left open".
**Completed:** v0.2.95.23 (2026-09-13)

### `analyze.ts`'s catch-all still reports failure by returning

**Priority:** P3
**Origin:** carried over from v0.2.95.0 (only the scope-lock branch was fixed then); re-surfaced
during /ship on `fix/dynatrace-disabled-queries-coverage` (2026-09-10).
**Why:** `simple-workers.ts` does `return await processor(job)`, so `analyze.ts:243`'s
`{ status: 'failed' }` resolves the promise and BullMQ records the job **completed** — no retry, no
failed-set entry, nothing for an operator to find. A failed analysis is indistinguishable from a
successful one at the queue level. Documented as design-debt in apps/worker/CLAUDE.md ("A worker that reports
failure by RETURNING is silently succeeding") and `apps/worker/README.md`, but never filed.
**What to do:** throw from the catch-all, after deciding the retry policy — `analyze-test` is
enqueued from several places and an analysis retried blind re-runs ten stages. Check the enqueue
sites' `attempts` before flipping it, the way the reevaluate orchestrator's fix did.
**Completed:** v0.2.95.13 (2026-09-10)


### plotly.js shipped maplibre-gl in its prebuilt bundle, and we never drew a map

**Completed:** v0.2.95.11 (2026-09-10)
**Origin:** clearing the critical `npm audit` advisories that broke every image build (v0.2.95.10).
**Was:** `react-plotly.js` imports `plotly.js/dist/plotly` — the full prebuilt bundle, with
`maplibre-gl` inlined (101 references in the dist file; the cartesian build has 5, all stylesheet).
So the `maplibre-gl: ^6.4.1` override added in v0.2.95.10 cleaned the dependency TREE and satisfied
`npm audit` while changing nothing about the JavaScript actually served. That was acceptable only
because the code was unreachable — no `scattermap`, `scattermapbox`, `choropleth`, `densitymap` or
`scattergeo` trace exists in `apps/web`, so `DOM.sanitize()` was never called — but the next
advisory in that bundle would have got the same non-answer.
**Fixed by:** `apps/web/components/plotly-cartesian.ts`, which builds the component with
`createPlotlyComponent(plotly.js/dist/plotly-cartesian)` from `react-plotly.js/factory`; all ten
call sites load it through `dynamic()` as before. Chart chunk 4,616,818 -> 1,379,632 bytes (-70%),
zero maplibre JS symbols in the output. The override stays: `plotly.js` still declares the
dependency, so the tree still needs it pinned.
**Guarded by:** `apps/web/__tests__/components/plotly-cartesian.trace-coverage.test.tsx`, which
asserts against the real bundle that the used trace types are registered and draw marks, and that
the excluded ones are absent — a swap back to the full build fails there.

### `GET /metrics/ds-metrics/distinct-names` and `panels-by-dashboard` had no authorization

**Completed:** v0.2.95.3 (2026-09-08)
**Origin:** security + adversarial review during /ship on `perf/metric-dropdown-statistics-source`.
**Was:** Neither `getDistinctMetricNames` nor `getPanelsByApplicationDashboard` took a principal —
both controllers bound it as `@UserCtx() _ctx` and discarded it — and there is no RLS policy on
either `ds_metrics` or `ds_metric_statistics` (120 policies in the consolidated schema, none names
them). Any authenticated principal, including an API key from any organization, could enumerate
another tenant's metric names by supplying arbitrary UUIDs. On panel 201 those names are
`transaction_name.sampler_name`, i.e. the customer's business flow names.
**Fixed by:** a private `validateDashboardAccess` alongside the existing `validateTestRunAccess`,
which resolves the dashboard's `(organization_id, team_id, created_by)` and defers to
`AuthorizationService.canAccessResource`. It fails closed on an unknown id. `getDistinctMetricNames`
checks the run when `testRunId` is supplied and the dashboard otherwise — one check suffices because
the query filters on both, so a row can only be returned when they belong to the same organization.
Both controllers now thread `ctx.userId`/`ctx.roles` and validate their UUID query parameters, so a
malformed id is a 400 rather than a caught 22P02. Four tests cover it, each verified to fail when
the guard is removed.
**Left open:** the underlying question of whether `ds_metrics` and `ds_metric_statistics` should be
brought under Phase 5b RLS. They are policy-free by omission, not by a documented decision like the
`api_keys` carve-out, so the service layer remains the only control on that data.

### "Apply analysis time range to all test runs" — blast-radius work

**Completed:** v0.2.95.0 (2026-09-05)
**Origin:** pre-landing + adversarial review during /ship on
`fix/adapt-orphaned-results-analysis-window` (2026-09-05); the feature was split out of
v0.2.94.7 rather than shipped, and all eight items landed together in v0.2.95.0.

1. Cap and chunk the batch — `REEVALUATE_CHUNK_SIZE` (default 5) chunks ADAPT and
   statistics inside the orchestrator, sequentially. Chunking there rather than by
   issuing several batch jobs, because the scope lock is keyed on `sut:env:workload`.
2. Do not let one batch mix live and aged-out runs — `StatisticsPipeline`'s metrics
   probe is now per run and the DELETE/INSERT bind to the probed subset.
3. Authorize every sibling — `partitionAnalysisTimeRangeScope` skips runs outside the
   target's `(organizationId, teamId)` as `not-writable`.
4. Re-enqueue `transaction-stats-rollup` for every affected completed run.
5. Filter siblings to `completed = true`; running runs are skipped and reported. The
   second half of this item — a blocked batch reaching the user — landed only in part:
   the orchestrator now THROWS on a lock refusal instead of returning a `failed` result
   that BullMQ recorded as completed, so the job genuinely fails and retries. The API
   enqueue is still fire-and-forget and the UI still reports success optimistically. See
   the open item below.
6. Branch on `applyToAll` alone, not `applyToAll && length > 1`.
7. Validate the offsets against each run's duration, using the SUM of both offsets
   (`AdaptValidator.checkTooShortTestRuns` only ever tested `ramp_up`).
8. Quantify the blast radius — new `GET :id/analysis-time-range/scope` preview plus a
   two-step confirmation naming the count.

Also closed: `recalculateStatistics` combined with a `refreshMode` was silently ignored,
and the flag is now printed in the orchestrator's config line so a rolling-deploy skew
(an older worker strips the unknown field) shows up in the log instead of as an
unexplained no-op.


### Job locks are renewed for as long as the job runs

Landed in v0.2.75.0 (2026-08-23).

`JOB_DEFAULTS.LOCK_TTL_SECONDS` is 300 while every orchestrator stage races a 600s timeout and a
pipeline runs ten of them, and `analyze.ts` never called `JobLockService.extendLock`. A slow run
dropped its lock five minutes in and a second analyze for the same system/environment/workload
could start while the first was still writing `ds_*` rows for the same test run.

`JobLockService.startLockRenewal()` now heartbeats `extendLock` at a third of the TTL and returns
a stop function the worker calls in its `finally`, before `releaseLock`. Both `acquireLock`
callers use it — `analyze.ts` and `simple-orchestrate-reevaluate-batch.ts`, the batch being the
longer-running of the two. Renewing rather than raising the TTL on purpose: a TTL long enough to
cover a ten-stage pipeline is also how long a crashed worker would block the scope. A failed
renewal logs at ERROR but does not abort — the pipeline has no cancellation path and killing a
run mid-write is worse than the overlap. The class comment claiming a 30-minute TTL is fixed.

### Graphs card analysis markers, chart-export rejections, section-type registries, shared card header

Landed in v0.2.75.0 (2026-08-23).

**Graphs card: analysis time range markers.** The Graphs chart shaded only the leading
ramp-up with a flat grey rect and ignored `analysis_end_offset` entirely, so the ADAPT
window it drew disagreed with the Compare and SLO charts. `calculateRampUpEndIndex` is
now `calculateAnalysisWindowIndices` (start *and* end, in sample-index space) and
`buildChartLayout` renders the same overlay `ComparisonPlot` does: dimmed excluded
regions at both ends with an amber (`#f59e0b`) dashed boundary line at each edge.

**Chart export: the copy-to-clipboard handler no longer leaks a rejection.**
`buildChartConfig`'s clipboard fallback called `.then()` on the *same already-rejected*
`blobPromise`, so a failed export surfaced as an unhandled rejection and a button that
did nothing. The fallback now carries its own `.catch`, the download path's Plotly
fallback is chained rather than fire-and-forget, both end at a `console.warn`, and
`renderExportPng` defers its `window.Plotly` access so a missing Plotly rejects instead
of throwing out of the modebar handler. `ClipboardItem` is feature-detected alongside
`navigator.clipboard.write` — Firefox has the latter without the former, and the
`ReferenceError` used to take the whole handler down. Covered by three tests that assert
no `unhandledRejection` fires.

**Reports: the section-type registry is down from six copies to two.**
`SECTION_TYPE_LABELS` in `@perfana/shared` is now the single source — it is a
`Record<ReportSectionType, string>`, so a new union member that misses it is a compile
error, and `REPORT_SECTION_TYPES` / `SECTION_TYPES_WITH_TEXT` are derived from its keys.
`create-report.dto.ts` re-exports the shared list instead of keeping a third copy behind
`@IsEnum`. The web keeps its own copy on purpose — apps/web has no dependency on
`@perfana/shared` and adding one would pull TypeORM into the browser bundle — but
`apps/web/__tests__/lib/report-section-types.test.ts` now imports the shared *source*
(test-only, never bundled) and fails the moment the two lists diverge.

**Compare/Trends/Graphs: one sticky header, one presets accordion.**
`shared/ExpandableCardHeader.tsx` (plus the exported `kickPlotlyResize` handler) and
`shared/PresetsAccordion.tsx` replace the three byte-identical copies. Trends and Graphs
picked up Compare's `unmountOnExit` on the accordion for free — their preset rows were
rendering into a hidden `height:0` subtree on every card render. The orphaned
`shared/CardHeader.tsx` and its 366-line test are deleted: they had no production
importer, and knip could not see that because every file under `apps/web/app/**` is an
entry point.


### Compare card: parallelised aggregate fetch, aggregate-row marker, legacy preset restore

**Parallelise and dedupe the aggregated-series fetch loop.** One request per *distinct
metric* now, issued with `Promise.all`. `stat` stopped changing the SQL when the aggregate
moved onto the merged sketch, so two series sharing a metric were issuing byte-identical
requests one after the other — panels 105 and 205 both map to `error_percentage`, so it was
reachable without a legacy preset. Applied to the twin in `useTrendsData.ts` as well.
`spec.stat` stays on the series side; `buildAggregatedComparisons` still needs it for the
value-only fallback.

**Distinguish the aggregate row.** An outlined `aggregate` chip next to the metric name, and
the row is excluded from the panel-header `reg`/`warn`/`ok` tallies and from the band-chip
filter (it is always rendered). Counting the roll-up alongside its own constituents meant "3
regressions" could be two transactions plus their own aggregate.

**Normalise legacy per-percentile aggregated series on preset restore.**
`normaliseLegacyAggregatedSeries` rewrites 102/103/104 → 101 and 202/203/204 → 201, rebuilding
the name from the keeper title, and preset restore runs every series through it. Returns the
input untouched for the keepers, the error-rate panels, non-aggregated series (panel ids are
not unique across sources — a Grafana panel 202 is not an RT panel) and unknown panels; all
six cases are tested.

Web: 3957 passing (12 new), lint and tsc clean.
**Completed:** v0.2.68.8 (2026-08-20)

### Surface failed background dashboard deletions in the UI

`application_dashboards` gains `deletion_status`, mirroring `test_runs`: null when idle,
`'queued'` set before the jobs are enqueued, `'deleting'` when the worker picks one up, and
`'failed'` from the `failed` handler once retries are exhausted. The API returns it on the list
DTO, and `DashboardTable` renders a badge. The UI no longer drops the rows optimistically — that
was the actual defect: it told the user "queued for deletion" and then nothing ever contradicted
it, so a permanently failed job surfaced only as the dashboard reappearing after a reload with
the reason buried in the API log.

**Also fixed here: twelve more dead null-org escapes that the previous sweep missed.** That
sweep grepped `organization_id IS NULL` — the SQL-column form — and TypeORM query builders spell
it `ad.organizationId IS NULL`, against the entity *property*. Those did not match.
`application-dashboards` (4), `grafana-dashboards` (2), `metrics-sources` (6) are now clear, and
`grep -rn "organizationId IS NULL" apps/api/src` returns nothing.
**Completed:** v0.2.68.7 (2026-08-20)

### Consider clearing `persistedListeners` on manual `disconnect()`

Yes — it clears them. The investigation settled the open question: **nothing in the app calls
`disconnect()`**, and reconnection does not go through it (that path is `scheduleReconnect` →
`connect` → `reapplyPersistedListeners`, which builds a fresh socket). So the method is a full
teardown by definition and there is no manual-vs-reconnect distinction to build — which would
have been machinery for a case that does not exist. Clearing the map also removes the state leak
that made one suite's socket `on()` test grab another's stale handler, which had been worked
around in the test rather than the source.
**Completed:** v0.2.68.7 (2026-08-20)

### Reports: SLO all-clear card, prose measure, table scrolling, builder floor, section accents

Five items from the Reports section, in one pass over the same files.

**SLO section rendered a green "all clear" card when the query failed** (P2). Two separate
faults, both fixed. `getSloCheckResults` now returns `null` on failure instead of `[]`, and
the renderer draws an explicit amber "Section incomplete" card for it — an empty array still
means the run genuinely has no checks. And the `(requirement->>'value')::numeric` cast is
guarded by a regex, so one uncastable row yields NULL for that row rather than throwing and
collapsing *every* SLO into the green card. The guard admits scientific notation, verified
against the live database (`1e5` → 100000, `abc` → NULL, no error).

**Prose measure and body size.** `max-width: 75ch` on `.section-text` and section `<p>`, and
a screen-only `body { font-size: 16px }`. Tables keep the 340mm measure; print keeps 11pt.

**Wide tables scroll in their own container.** All twelve `<table>` emitters across the nine
renderers are wrapped in `<div class="table-scroll">` and the `overflow-x` rule moved off
`section` onto it. On the section the scrollbar sat at the bottom of the whole 30px-padded
card, the card's right padding collapsed at the end of the scroll, and per spec `overflow-y`
computed from `visible` to `auto`.

**Report builder ~662px floor.** The palette now auto-collapses below 900px, and
`DialogContent` scrolls instead of clipping — the clipping is what made the overflow
unreachable rather than merely off-screen.

**Section accents and icons are all distinct.** Eleven distinct accents, contrast-checked for
dark-mode paper (the brown and blue-grey are gone), and the four duplicated icons resolved:
`text_block` → Notes, `slo` → Rule (was AssignmentIcon rotated 180°), `transaction_response_times`
→ Timeline (was TrendingUp, same as `trends`). Kept as literals rather than theme tokens: it is
a closed set of eleven that does not vary by theme, and a palette extension for them would be
indirection for its own sake.

API 733 report tests passing, web 3945, lint and tsc clean in both.
**Completed:** v0.2.68.6 (2026-08-20)

### Turn on `strict` in apps/web

`"strict": true` in `apps/web/tsconfig.json`; all 81 errors cleared. `tsc --noEmit` 0,
lint clean, 3945 tests passing.

Most were real nullability the types had been hiding. The one **behaviour** bug it caught:
`GraphsChart` built its Plotly traces with `allSeries.map(... => null)` for series with no
data and passed the array — nulls included — straight to `<Plot data=...>`. Now filtered.

Judgement calls worth knowing about:

- **Plotly props stay `unknown` at the hook boundary**, narrowed with a cast at each
  `<Plot>` call site. Typing the trace builders through `@types/plotly.js` is a real job
  (its `Layout` is structurally strict about things like `xanchor`) and buys no
  null-safety, so it is not this change.
- **The anomaly config payload stays `unknown` through the component tree** and is
  narrowed once at `AnomalyDetectionSection`. Its six declarations genuinely disagree on
  which threshold fields are nullable; unifying them is a separate refactor. The first
  attempt propagated `ConfigFormData` downward and cascaded — reverted.
- **`DrawerData | null` was propagated**, because the fetch really does store `null` on
  failure and every consumer was claiming otherwise.
- **The zod `.default('saas')` was NOT removed.** Dropping it made the types line up and
  the tests immediately failed on `should default to "saas" when not provided` — it is
  load-bearing. Fixed properly with `useForm<Input, unknown, Output>` plus an exported
  `CreateDynatraceConfigFormInput`.
- A leftover `console.log('UnresolvedRegressionTable Debug:', ...)` block was the source
  of four of the 81 errors and is gone.

Not turned on: `noUncheckedIndexedAccess`, `noImplicitReturns`, `noUnusedLocals`,
`noUnusedParameters`, `strictPropertyInitialization`. Each is its own error budget and the
item asked for `strict`.
**Completed:** v0.2.68.5 (2026-08-20)

### Fail fast when the API's DB role cannot bypass RLS

`assertRlsBypass` runs in `bootstrap()` before the app listens: it queries `pg_roles` for
`current_user` and refuses to start unless the role is `rolsuper` or `rolbypassrls`, with an
error naming `api_keys`, the FORCE ROW LEVEL SECURITY dependency, and the fix. Postgres does
not inherit role attributes through membership, so the current role's own attributes are the
thing that matters. Unit-tested for superuser, bypassrls, the least-privilege deploy the item
describes, and the unresolvable-role case (which also refuses, rather than assuming).
**Completed:** v0.2.68.4 (2026-08-20)

### Live-DB RLS regression test for API-key organization resolution

`apps/api/src/test/rls/rls-api-key-org-resolution.spec.ts`, 7 cases. It pins the *policy
outcome* the unit guards cannot show: an RLS-scoped read of `api_keys` returns nothing for the
key itself (the circularity that forces the carve-out), the unscoped read the production code
actually uses returns the row, and `api_keys` really is FORCE ROW LEVEL SECURITY.

The test corrected the item's premise. An unresolved organization is **partial** blindness, not
total: `can_access_resource` has a creator branch, so a key keeps reading the runs it uploaded
itself and silently stops seeing everything else in its own org. That is why the failure reads
as a confusing bug in the field rather than an outage — and it is now asserted in both
directions. RLS suite: 142 passing, up from 135.

### Extend `_permissions` enrichment to Dynatrace sub-resources

`findAllQuery`, `findQueryBySystemAndEnvironment`, `findQueryById` and `getEntityMappings` now
attach `_permissions`, batched one capability lookup per unique org rather than per row. The
flags read the same `IntegrationDynatraceUpdate`/`Delete` capabilities `updateQuery` /
`deleteQuery` / `deleteEntityMapping` enforce, so the button state and the eventual 403 cannot
disagree. There is no `getEntityMappingById` on the service (the item listed it; it exists only
on the repository), and no update endpoint for mappings — delete only.

No `isGlobalAdmin` short-circuit: `getCapabilities` already returns the full admin set
regardless of org scope, which is both less code and what the `no-direct-is-global-admin` lint
rule requires.

Frontend: `QueriesTable` (edit + delete) and `EntityMappingsTable` (delete) wrap their buttons
in `<RequiresPermission>`. The button is the *direct* child in both — a MUI `Tooltip` in between
would have received the injected `disabled` prop instead of the button. `organizationId` and
`_permissions` are carried through `DynatraceQueryLocal` and the `useDynatraceQueries` mapper,
and `mapEntityMappingToDtoFieldsWithLabel` now emits `organizationId` (it did not).
**Completed:** v0.2.68.4 (2026-08-20)

### Add Grafana panel for `auth_capability_denied_total` — closed, not built

The counter never shipped, and the item assumed an observability stack this repo does not have:
no `prom-client`, no `/metrics` endpoint, no scrape config, and `infra/grafana/dashboards/` holds
only Perfana's own product dashboard templates. Standing up a metrics pipeline to serve one
denial counter is disproportionate for a P3.

The ops signal already exists: `CapabilityGuard` emits a structured WARN on every denial with
capability, userId, orgId and route, and the admin log viewer (`LOG_VIEWER_ENABLED`) reads it.
Reopen this only alongside a decision to add Prometheus metrics to the API generally — at which
point the counter is a few lines and the panel follows.
**Completed:** v0.2.68.4 (2026-08-20)

### Twenty-three more dead `organization_id IS NULL` branches

All gone, across 13 files. Two shapes:

- `... IN (:...orgIds) OR ... IS NULL` — the null half only ever matched a LEFT JOIN
  miss, so it was deleted outright. Where the surrounding code passed a possibly-empty
  array straight into `IN (:...orgIds)`, it now uses the same all-zeroes sentinel the
  other services already used (`profiles.service.ts`, `report-generation.service.ts`).
- `orgIds.length === 0 → organization_id IS NULL` as the *entire* filter — the no-access
  case spelled as a filter. Now `AND FALSE` / `1 = 0` / an empty CTE. The outcome was
  already "see nothing" (the column is NOT NULL), so this is a correctness-of-intent fix,
  not a behavior change: it stops reading as a legacy-data allowance that someone would
  later "restore".

`resolveOrgFilter` in `report-data-fetcher.service.ts` was checked first — system calls
(no userId) and global admins return an empty clause *before* reaching the filter builder,
so an empty org list there genuinely means a user with zero memberships.
`apps/api/src/modules/grafana/README.md` documented the null-org allowance as intended
behavior and was corrected. Five specs that asserted the old contract now assert the new
one. API suite green at 5203 passing.
**Completed:** v0.2.68.3 (2026-08-20)

### Test-run mutations have no write-permission check

`TestRunsMutationService` now gates every mutation of an existing run on
`Capability.TestRunUpdate`, which `org-viewer` does not hold. Covers the five endpoints the
item named plus three it did not — `deleteTestRun`, `abortTestRun`, `updateAdaptConfig` — and
the update branch of `updateRunningTest`; all four stale "Permission check will be added here"
NOTEs are gone. RLS is not this gate and cannot be: `rls_test_runs_update` calls
`can_modify_resource`, whose final branch grants modify to any org member and whose own comment
defers precision to the service layer. Delete is gated on `TestRunUpdate`, not `TestRunDelete`,
so org-members keep the delete they have today; viewers lose it either way. API-key principals
are exempt and the exemption is asserted in a test — a key has no `organization_members` row,
so `getCapabilities` returns an empty set for every key and gating on it would deny all CI
writes; issuing one requires `api-key:create`, which only org-admins hold.
**Completed:** v0.2.68.2 (2026-08-20)

### Five test-run handlers write outside the RLS transaction

All five now use `withRequestQuery(this.dataSource)`. `init-test.handler.ts` turned out to be a
`SELECT MAX(...)` rather than a write; it was scoped anyway, and the comment records why that is
safe (every row it can see belongs to the caller's own org, and `test_run_id` is UNIQUE, so a
hypothetically hidden row fails loudly rather than reusing a counter). `rls-write-routing.spec.ts`
pins all five with *distinct* spies for `dataSource.query` and `dataSource.manager.query` — the
obvious shared-spy mock passes either way and pins nothing.
**Completed:** v0.2.68.2 (2026-08-20)

### Delete the dead `sut.organization_id IS NULL` branch in filter-options access filter

Both sites in `test-runs-crud-query.service.ts` deleted (the item named one; the sibling audit it
asked for found a second, in the system-name lookup at ~line 759). Verified against the local DB
first: zero dangling `test_runs.system_under_test_id`, and `systems_under_test.organization_id` is
NOT NULL, so the branch could only ever match a LEFT JOIN miss. The wider sweep — 23 more sites
across 13 files — is filed as its own item rather than smuggled into a security PR.
**Completed:** v0.2.68.2 (2026-08-20)

### Move `--fix` out of the lint check scripts

`lint` in `apps/api`, `apps/grafana-sync` and `apps/perfana-report` now reports
instead of repairing; the repair pass moved to a new `lint:fix` script in each.
All three still pass clean, so nothing was being silently auto-fixed.
**Completed:** v0.2.68.1 (2026-08-20)

### Three more places still say 50

All four leftovers now key off `MAX_REPORT_SECTIONS` (20): the `createAdHocReport`
backstop, `ReportSectionConfigDto.order`'s `@Max`, and the three `create-template.dto.ts`
caps. A fourth site the item did not list — `report-template.service.ts`
`validateSections` — was aligned too. Decision taken on the open question: **templates
share the report cap**, since a template holding more sections than a report can render
can never be generated.
**Completed:** v0.2.68.1 (2026-08-20)

### `apps/api/.test-db-config.json` is tracked but machine-generated

`git rm --cached` plus a `.gitignore` entry. No `.example.json`: both readers
(`setup-database.ts`, `phase5-migration-validation.test.ts`) guard with `existsSync`
and fall back to defaults, so the shape needs no separate documentation.
**Completed:** v0.2.68.1 (2026-08-20)

### Fix pre-existing DynatraceCard test failures (23 tests)

Root cause was not label/markup drift but the expanded card's primary tab order: Hosts rendered at index 0 (default) and Services at index 1, contradicting the component's own "Services | Hosts" comment. Since Hosts is disabled with zero host entities, a services-only run opened to a disabled empty tab and all Services content (service sub-tabs, request filtering, analysis, comparison) stayed hidden. Swapped Services to index 0. DynatraceCard suite back to 47/47.
**Completed:** v0.2.61.61 (2026-07-15)

### Regenerate ADAPT golden-file snapshot

Resolved by gating instead of regenerating. The failure was environmental: the guard ran the strict comparison against *any* PerfanaWebshop data, so dev DBs with a different row count (771/1,041 vs the fixture's 950) produced false failures. `dbAvailable` now requires `storedCount === goldenFile.resultCount`, so the test runs only against the exact golden snapshot and skips (with a reseed warning) everywhere else. The golden file (950) is left intact as the regression baseline — exactly what the old Note asked for.
**Completed:** v0.2.61.61 (2026-07-15)

### Fix pre-existing web test failures (socket + TestRunDetailsCard)

Updated stale test assertions to match intentional source changes: socket transport order (polling-first, #377), socket `on()` listener registration (state-leak workaround + rename), and abort UI (`<Chip label="Aborted">` instead of removed text). Full web suite back to 3963/3963.
**Completed:** v0.2.61.2 (2026-05-31)

### Cap the `testRunIds` query param on the aggregate endpoint

**Priority:** P4
**Origin:** /ship performance specialist on `feat/aggregated-percentiles` (2026-08-14).
**Why:** `testRunIds` is parsed from an unbounded comma-separated param straight
into `= ANY($1::text[])`. Materially de-risked now that each id costs an indexed
rollup read instead of a raw-table scan, but Trends passes every run in the
selected range, so a wide range on a busy SUT still fans one request into an
arbitrarily large aggregate.
**Where:** `apps/api/src/modules/test-runs/controllers/test-runs-aggregated-timeseries.controller.ts`
— alongside the existing metric/stat validation (~line 124).
**Completed:** v0.2.63.4 (2026-08-18)

### `metric-options.ts` contains literal NUL bytes, so git treats it as binary

**Priority:** P2
**Origin:** security review during /ship on `feat/all-aggregated-perf-dashboard` (2026-09-08).
**Why:** `apps/web/app/test-runs/[id]/components/compare/utils/metric-options.ts` uses a real 0x00
byte as a key separator (`panelKey`/`seriesKey`), so `file` reports `data` and every diff of it
renders as `Bin 7776 -> 7783 bytes` in `git diff` and in GitHub PR review. Any future edit to this
file passes code review showing nothing at all. Pre-existing; surfaced because v0.2.95.4 touched it.
**What to do:** replace `\0` with a separator that cannot appear in a dashboard label or metric name
but is not a NUL — `\u001f` (unit separator) keeps the same collision-avoidance property and leaves
the file textual. Verify with `git diff --stat` showing line counts rather than bytes.
**Completed:** v0.2.95.31 (2026-09-16) — the option loaders moved to `shared/metric-options.ts` with a plain-text key separator; `compare/utils/metric-options.ts` is a re-export shim.

## Comments

### Cross-run comment memory (P3)

**What:** when ADAPT flags a regression on a metric, show comment threads from earlier runs of the same SUT, environment and workload whose markers' `chart_context` includes that metric ("last time this spiked it was GC").

**Why:** turns run comments into team memory across runs, which ADAPT alone cannot give.

**Pros:** reuses `chart_context` (`MetricSeriesRef[]` per marker), so nothing new is captured.

**Cons:** needs a metric lookup across `chart_context` jsonb (an expression index or a side table) and UI on the ADAPT results card.

**Context:** proposed by the second opinion in the comments design (docs/designs/test-run-comments.md, "Cross-Model Perspective"); kept out of v1 by the eng review. Start in the ADAPT results card with a query over `test_run_comments` joined to runs of the same workload.

**Depends on / blocked by:** PR2 of the comments feature (graph markers) shipped.

### Show comment markers on every time-series card (P3)

**What:** draw each run's comment markers (number plus a dashed line at `marker_time`) on the other time-series cards of the run, each linking back to its thread.

**Why:** makes a marker a shared timeline across the run ("one marker, every chart"), so a correlation between, say, a p95 spike and a host metric is visible without hunting.

**Pros:** `marker_time` is stored by v1; several charts already render event lines.

**Cons:** each card has its own x-axis model (indexed or time), so each needs its own timestamp lookup and a visual check in the browser.

**Context:** v1 renders markers on the Graphs card only (docs/designs/test-run-comments.md, premise 2 and eng review R14). Start with cards that already draw event lines through `apps/web/app/test-runs/[id]/components/shared/event-lines.ts`.

**Depends on / blocked by:** PR2 of the comments feature (graph markers) shipped.

### @mentions with per-user notification (P3)

**What:** `@user` in a comment body resolves to a member of the run's organization; the mentioned user gets an individual notification and a distinct "mentioned you" badge, separate from the batched channel post.

**Why:** the standard collaboration pattern: mentions break out of the digest, which is how a specific person gets pulled into a review.

**Pros:** builds on v1's per-card unread model and author identity.

**Cons:** needs a personal delivery channel Perfana does not have (email/SMTP, or a Slack user id per Perfana user) plus a member picker in the reply box.

**Context:** v1 deliberately posts only to team channels via `notification_channels` (docs/designs/test-run-comments.md, premise 5). Decide the per-user delivery mechanism first; it is useful beyond comments.

**Depends on / blocked by:** a per-user notification mechanism.
