# CLAUDE.md — apps/api

NestJS REST API. Root [CLAUDE.md](../../CLAUDE.md) has the stack, env vars, the dual-auth contract
and the symptom index ("Common Issues") that points back here.
Coding rules: [CODING_RULES.md](CODING_RULES.md).

## Role-Based Access Control (RBAC)

Perfana implements a multi-tenant RBAC system for fine-grained access control across organizations and teams.

### RBAC Implementation Status

| Phase | Description | Status |
|-------|-------------|--------|
| Phase 1 | Role definitions & constants | ✅ Completed |
| Phase 2 | Membership & ownership infrastructure | ✅ Completed |
| Phase 3 | Service-layer authorization enforcement | ✅ Lint-enforced (2026-05-02 — `.rbac-migration-allowlist.json` is empty; Bucket B 100%, Bucket A 70/131 lint-only (53.4%) or 68/127 strict (53.5%); 2 user-owned preset `findAll` sites are the remaining strict-legacy sites (they filter by row-level ownership and have no `withOrgFilter` equivalent); see `docs/superpowers/audits/2026-04-26-audit-decisions.md` Phase C37) |
| Phase 4 | Data migration for existing resources | ✅ Completed (2026-05-02 — null-org escape hatch closed; `organization_id` is NOT NULL on all 26 owned-resource entities; `audit_logs` keeps nullable for documented reasons; null-org defensive branches deleted from `AuthorizationService`, `AuthorizedBaseService`, `dynatrace.service.ts`, `api-keys.service.ts`, `systems-under-test.service.ts`, `test-runs-crud-query.service.ts`; extended in v0.2.72.0 to `check_results`, `ds_compare_config`, `ds_metric_collection_status` and `ds_change_points`, NOT NULL on both greenfield and migrated databases) |
| Phase 5a | Audit logging | ✅ Completed (2026-05-04 — `apps/api/.audit-migration-allowlist.json` is empty; 29 services migrated with paired `auditService.log{Create,Update,Delete}` calls across PRs 5–17, 27 files closed via the lint rule's `POLICY_EXEMPT` batch in PR20 (bucket-2 system writes + NO-decision admin config + repo-layer follow-ups); see `docs/superpowers/audits/2026-05-02-audit-phase5a-decisions.md` for per-PR burndown). Note: on deploys upgraded before v0.2.73.0 the trail is empty from 2026-08-01 until the default-partition fix lands — the rows were rejected, not hidden. |
| Phase 5b | Row-Level Security | ✅ Shipped — `RlsTransactionInterceptor` (`apps/api/src/common/interceptors/`) opens a per-request transaction, runs `SET LOCAL ROLE perfana_app` and sets four `app.current_*` GUCs that the policies read. Owned-resource repository calls go through `withRequestEm()`; `apps/api/.rls-em-migration-allowlist.json` is empty. Policies, helper functions, and the `perfana_app`/`perfana_system` roles live in the consolidated migration; `npm run preflight` runs `apps/api/src/test/rls/`. One deliberate carve-out — see "API-key organization resolution" below. |

### Role Hierarchy

**System Roles** (defined in `apps/api/src/constants/roles.constants.ts`):
- `super-admin` - Full system access across all organizations
- `system-admin` - System administration capabilities
- `support` - Support staff with read access
- `user` - Standard authenticated user

**Organization Roles**:
- `org-admin` - Full control over organization
- `org-member` - Standard member access
- `org-viewer` - Read-only access

**Team Roles**:
- `team-admin` - Full control over team
- `team-member` - Standard member access
- `team-viewer` - Read-only access

### Ownership Tracking

All resource entities implement the `OwnedResource` interface with four ownership columns:
- `created_by` - User ID (Keycloak sub or api-key:{id}) who created the resource
- `updated_by` - User ID who last modified the resource
- `organization_id` - Organization the resource belongs to (NOT NULL on all owned-resource entities as of Phase 4; nullable only on `audit_logs`, for system-level events with no org context). `test_runs.organization_id` is NOT NULL in the DDL and `rls_test_runs_select` reads it directly, but the **service-layer** per-resource check in `TestRunsCrudQueryService` still goes through the joined `systems_under_test.organization_id`
- `team_id` - Team the resource belongs to (nullable)

**Entities with Ownership Tracking** (~25 entities):
- Test runs, benchmarks, systems under test, profiles
- Grafana dashboards, instances, application dashboards
- Tracing instances/services, Pyroscope instances
- Dynatrace configs/queries/entity mappings
- Report templates, generated reports
- API keys, notification channels
- Graph presets, filter presets
- Deep links, URL patterns, expected config changes

### Key Services

**OrganizationMembersService** (`apps/api/src/modules/organizations/`):
- CRUD operations for organization membership
- Role checking: `isMember()`, `isOrgAdmin()`, `hasRole()`
- Bulk operations for managing members

**TeamMembersService** (`apps/api/src/modules/teams/`):
- CRUD operations for team membership
- Role checking: `isMember()`, `isTeamAdmin()`, `hasRole()`
- Bulk operations for managing members

**AuthorizationService** (`apps/api/src/common/services/`):
- Centralized permission checking with Redis caching
- `isGlobalAdmin()` - Check global admin roles
- `canAccessResource()` - Read permission check
- `canModifyResource()` - Write permission check
- `getAccessibleOrganizations()` / `getAccessibleTeams()` - Cached membership lookups
- Cache invalidation on membership changes

### Organization Loading in Services

**CRITICAL**: Do NOT rely on `ctx.organizations` from `@UserCtx()` for organization-based access checks. The decorator only has access to organizations embedded in the JWT or API key, which may be empty. `ctx.organizations` will often be `[]`.

**Correct pattern**: Services must load organizations themselves using `AuthorizationService.getAccessibleOrganizations(userId)`. Pass `userId` and `roles` from the controller — not `organizationIds`.

```typescript
// Controller: pass userId and roles
@Get()
async findAll(@UserCtx() ctx: UserContext) {
  return this.myService.findAll(ctx.userId, ctx.roles);
}

// Service: load orgs from DB via AuthorizationService
async findAll(userId: string, roles: string[]) {
  if (this.isGlobalAdmin(roles)) { /* bypass filtering */ }
  const organizationIds = await this.authzService.getAccessibleOrganizations(userId);
  // ... use organizationIds for filtering
}
```

This is how `test-runs` and all working services implement it.

### API-key organization resolution (deliberately outside RLS)

An API-key principal (`api-key:{uuid}`) gets its organization from the `api_keys` row itself, not from `organization_members`. `AuthorizationService.isOrganizationMember` and `getAccessibleOrganizations` read that row through the **plain pooled repository**, not `withRequestEm()` — the two sites carry an `eslint-disable-next-line owned-resource-must-use-request-em`.

This is not an oversight, and it must not be "fixed" back:

- **Scoping it is circular.** `RlsTransactionInterceptor` calls `getAccessibleOrganizations` to *build* `app.current_user_organizations`, which is exactly what `rls_api_keys_select` then reads. A key would have to already be in the organization to prove it is in the organization, and the answer would change with whichever GUCs happened to be in force.
- **The membership cache demands a context-free answer.** `buildOrgMembershipKey` carries no RLS context, so a context-dependent result would be cached and replayed.
- **It is safe only because `userId` is the authenticated principal.** Every caller passes `ctx.userId` or a self-derived id. Passing a third-party `userId` here would turn it into a cross-org membership oracle that RLS would otherwise have blocked.

**Deployment constraint**: `api_keys` is `FORCE ROW LEVEL SECURITY`, so this read returns rows only because the API's login role is `rolsuper`/`rolbypassrls`. Deploy the API under a least-privilege role without that bypass and **both** api-key branches return zero rows: every API key silently loses all organization access, surfacing as the misleading denial `user is not a member of organization X`. Nothing enforces this yet — a boot-time assertion is filed in TODOS.md.

`api_keys` rows are treated as immutable and delete-only. The membership cache is keyed on `api-key:<id>` and invalidated in `ApiKeysService.deleteApiKey`. Add a revoke flag or an org-move endpoint and that invalidation has to grow to match.

### RLS does not backstop a caller-named `organization_id` on create

`can_access_resource` is a chain of ORs and `created_by = current_user_id()` is its **last** branch — a fallback, not a short-circuit. On an INSERT the org check runs first and fails (the caller is not a member of the organization the body named), the team check fails too, and then the creator check returns TRUE anyway: a row the caller is inserting is self-created by definition. So `WITH CHECK (can_access_resource(...))` admits the row no matter which organization it carries. `rls_dynatrace_configs_insert` is the worked example, and the shape is shared by every owned-resource insert policy.

The consequence: **a create endpoint that reads `organizationId` out of the request body must check membership itself.** RLS will not catch it. Before v0.2.92.0 `DynatraceService.create` passed `dto.organizationId` straight through, so any authenticated user could plant a Dynatrace configuration — including the browser-facing `client_url` that org members then follow out of Perfana — into an organization they do not belong to.

The fix is the standard two-line pair, and it is what a new create path should copy:

```typescript
// Body may name a target org; default to the caller's own.
const organizationId =
  dto.organizationId ?? (await this.authzService.getAccessibleOrganizations(userId))[0];
if (!organizationId) throw new ForbiddenException('User has no accessible organization');

// getCapabilities is scoped to that org and already grants global admins the full
// set, so this is the whole check.
const caps = await this.authzService.getCapabilities(userId, roles, organizationId);
if (!caps.includes(Capability.IntegrationDynatraceCreate)) throw new ForbiddenException(...);
```

A controller-level `@RequiresCapability(Capability.X, { orgIdFromBody: 'organizationId' })` is the equivalent declarative gate and is preferred where the create path has no other org-resolution work to do.

### Per-resource authorization in test-runs

`TestRunsCrudQueryService` splits two patterns that look similar and are not:

- **List methods** use `withOrgFilter` / `withTeamFilter` to compute the accessible sets once.
- **Per-resource methods** (`findByTestRunId`, `findOne`, `getTestRunByTestRunId`) delegate to the private `denialReason()` helper, which calls `isOrganizationMember` / `canViewTeamResources` on the single row. The service-layer check reads the **joined `SystemUnderTest`'s** `organization_id` / `team_id`, not the run's own column. (The DB does have `test_runs.organization_id NOT NULL` and `rls_test_runs_select` uses it directly — the service check predates that and still goes through the system. The TypeORM entity also still declares the column `nullable: true`, which is drift against the DDL.)

`denialReason()` **fails closed**: a missing `systemUnderTest` relation is a denial, not a skip. `system_under_test_id` is NOT NULL, so a null relation never means "this run has no system" — it means the LEFT JOIN produced nothing, which under RLS is a legitimate refusal (a run can be visible via its own `created_by` while its system is policy-filtered).

All five denial causes return an indistinguishable refusal to the caller (404, or `null` from `getTestRunByTestRunId`) so nobody learns whether a run exists. The **server log is the only place the causes are distinguishable**, so any new caller of `denialReason()` must log the returned reason before refusing. Caller-supplied ids are passed through `forLog()` first — `testRunId` is a raw path parameter and Express percent-decodes path segments, so an unsanitized `%0A` would let an authenticated caller forge lines in the denial stream.

### Ownership column nullability

- `organization_id` is **NOT NULL** on all 26 owned-resource entities (Phase 4, 2026-05-02). The "null org = visible to all authenticated users" backward-compat rule is gone.
- Exception intentionally kept nullable: `audit_logs.organization_id` (system-level events with no org context). `test_runs.organization_id` was previously vestigial; Phase 5b backfilled and tightened it to NOT NULL so the standard RLS policy works without subqueries.
- `audit_logs` is RANGE-partitioned by month and carries an `audit_logs_default` DEFAULT partition (v0.2.73.0). Nothing at runtime creates partitions — `perfana_app`/`perfana_system` hold `USAGE` but not `CREATE` on schema `public` — so the default is what keeps an audit write from being rejected once the shipped months run out, and it is where every row lands from here on. Every partition has RLS enabled with no policies of its own: the parent's policies cover parent-routed access, and direct access (`SELECT * FROM audit_logs_2026_07`) is deny-all. A partition does **not** inherit the parent's RLS, so one created by hand needs `ENABLE` + `FORCE` immediately, and attaching it full-scans `audit_logs_default` under ACCESS EXCLUSIVE. Retention is `AuditRetentionManager`'s nightly batched `DELETE` of rows past `AUDIT_RETENTION_MONTHS` (default 24), never `DROP TABLE` — that needs an ownership the worker's role lacks.
- `team_id` remains nullable on all entities — teams are optional even on owned resources.
- Authorization enforcement (Phase 3) is now lint-enforced and the data layer (Phase 4) prevents the escape hatch.

### Idempotent Provisioning Endpoints

Some endpoints are designed for CI/CD pre-provisioning. They return the existing resource with HTTP 409 instead of failing, so pipeline scripts can call them unconditionally:

```typescript
// Service returns a conflict flag instead of throwing
if (existing) return { ...existing, conflict: true };

// Controller converts the flag to a 409 with the resource body
if (result.conflict) {
  const { conflict: _, ...resource } = result;
  throw new HttpException({ message: 'Already exists', resource }, HttpStatus.CONFLICT);
}
```

Example: `POST /api/systems-under-test` — creates the SUT (with optional environments and workloads) or returns the existing one with 409.

### `virtual_users` has no time-only index, and that is the fix, not an omission

TimescaleDB creates a default index on the time column of every hypertable.
`virtual_users_time_idx` was dropped in v0.2.96.10 (migration 1811) because no query in
this repo can use it and the planner kept choosing it anyway, at ~50x the buffers.

Measured on production 2026-09-22, `GET /test-runs/:id/virtual-users` on a 3h07m run,
both plans warm and with **literal** timestamps:

| via | buffers | time | rows read -> returned |
|---|---|---|---|
| `virtual_users_time_idx` | 592,940 | 473 ms | 590,949 -> 261,597 |
| `idx_virtual_users_test_run_id_time` | 11,975 | 265 ms | 313,617 -> 261,597 |

The extra 329,352 rows are other tests. Four nightly runs share the 7-day chunk's time
range, so the time index matches all of them and `test_run_id` is only a post-filter
(`Rows Removed by Filter: 109784` per worker). Deployment-wide that index had read
**1.65 billion tuples**, with `idx_tup_fetch` at 99.97% of `idx_tup_read`.

Four things worth keeping straight:

1. **It is not stale statistics, so do not go looking for an ANALYZE to schedule.** The
   chunk had been autoanalyzed 52 times, most recently the same day, and `test_run_id`
   carries all 18 of its distinct values in the MCV list. It is correlated-predicate
   underestimation: each nightly run occupies its own band of the night, so the two
   predicates are strongly correlated and Postgres multiplies their selectivities as if
   they were not — estimating 26,315 rows per worker against 87,199 actual. `time` also
   has correlation 0.9974, which makes a range scan on it look nearly sequential.
2. **Extended statistics would not have held.** `CREATE STATISTICS` on `(test_run_id,
   time)` is the textbook answer, but the planner reads the **chunk's** statistics for a
   per-chunk scan and the object is not propagated to chunks created later, so it would
   silently stop working for every new chunk. Same parent-versus-chunk trap as
   `ds_metrics_groupkey`, in the opposite direction — see "`ds_metrics` carries one
   group-key statistics object, on the PARENT" in [apps/worker/CLAUDE.md](../worker/CLAUDE.md).
3. **Every reader must keep filtering by `test_run_id`.** That is what makes the drop
   safe: the five read sites (the two queries in `test-runs-performance-query.service.ts`,
   the two in `report-data-fetcher.service.ts`, and the worker's `scenario-processors.ts`)
   all do, and the composite index carries `time` second so a time-ordered scan within one
   run is still fully index-served. A new query filtering on time alone would fall back to
   a scan bounded by chunk exclusion — correct, but much slower than it looks.
4. **Removing the `CREATE INDEX` from `schema-sql.ts` would not have worked on its own.**
   `createHypertables()` calls `create_hypertable()` with the default
   `create_default_indexes => TRUE`, which recreates a time index when none exists, so it
   would come back under the same name on every new install. The migration runs after the
   consolidated schema so greenfield and existing databases share one code path.

**The other four hypertables were swept on 2026-09-22 and only `virtual_users` was
droppable.** Do not generalise this migration; the sweep is recorded here so nobody
repeats it:

| hypertable | per-run + time window query | CAGG reads it by time? | verdict |
|---|---|---|---|
| `virtual_users` | `virtual_users_time_idx`, 49x buffers | **no** | dropped (1811) |
| `transactions` | `transactions_time_idx`, 7462 ms / 1.30M buffers vs 804 ms / 815k | **yes**, 2 jobs every 30 s | **keep** |
| `requests_raw` | `Parallel Seq Scan`, 2453 ms vs 1017 ms | **yes**, 2 jobs every 30 s | **keep** |
| `requests_error` | `idx_requests_error_test_run_id_time`, correct | yes | fine |
| `ds_metrics` | `uniq_ds_metrics_upsert`, Index Only, correct | no CAGG | fine |

Two things that sweep settled:

- **`transactions` has the identical trap and still must not be dropped.** Its time index
  is what the `transactions_5s` / `transactions_passed_5s` refresh policies scan — proven
  directly, `Index Scan using _hyper_4_566_chunk_transactions_time_idx`, 45,660 rows in
  116 ms, and the ~1.49M recorded scans line up with the two jobs' 74,284 + ~74,000 runs.
  Drop it and every refresh becomes a sequential scan of a multi-million-row chunk twice a
  minute. `requests_raw` and `requests_error` are the same story. The per-run cost is real
  but it is the smaller of the two, and the biggest caller of that shape —
  `getSummaryTimeseries` — now reads the CAGGs instead (above).
- **`ds_metrics` does not have the trap**, even though it has a time index and no CAGG.
  `uniq_ds_metrics_upsert` carries `time` as its fifth column, so a per-run query with a
  window gets a Parallel Index Only Scan with both predicates in the `Index Cond`. Its
  time index still shows 40,679 scans over 6.4 billion tuples, which is not application
  traffic — most likely the compression policy walking chunks — so it is not a drop
  candidate without establishing what those scans are.

Do not "restore the missing time index" on a hypertable that has a composite leading with
the column every query filters on. Verified on TimescaleDB 2.28.3: after the drop, a newly
created chunk carries only `idx_virtual_users_test_run_id_time`.

### The chain decoration on a transaction expand is bounded by an index, not by its LIMIT

`attachParallelGroups` (`modules/test-runs/services/test-runs-performance-query.service.ts`)
labels each sampler with the chain of controllers it ran under. The sampler rollup does not
carry the chain, so it is a separate lookup against `requests_raw`, shaped as

```sql
... FROM requests_raw
 WHERE test_run_id = $1 AND transaction_name = $2
 ORDER BY time LIMIT 5000
```

Measured on production 2026-10-01, WERKNL-acceptatie-combitest-00006 /
`WNL_AN_WZ_HP_02_DeWerkhoek` (680 rows in a 4,040,185-row run), warm:

| | buffers | time | rows |
|---|---|---|---|
| with `transaction_name` | 3,887,755 | 19,270 ms | 680 |
| without `transaction_name` | 2,364 | 13 ms | 5000 |
| with `idx_requests_raw_run_tx_time` | 601 | 9.6 ms | 680 |

**The LIMIT bounds nothing.** A comment on that query used to claim the bound was on rows
*scanned* rather than rows *matched*, because the chain filter sits outside the subquery.
Only the chain filter is outside; `transaction_name` sits **inside**, next to the LIMIT. A
transaction with 680 rows never fills 5000, so `ORDER BY time` with no time predicate makes
ChunkAppend walk every chunk of the hypertable — 22 of them, back four months. 19,263 ms of
the 19,270 was a single node: today's uncompressed chunk, read through
`_hyper_2_897_chunk_requests_raw_time_idx` (TimescaleDB's time-only default index) as an
`Index Scan Backward` with `Rows Removed by Filter: 4,753,041` — every other nightly run
sharing that day's chunk, fetched from the heap and discarded.

Fixed in v0.2.96.26 by migration 1813: `idx_requests_raw_run_tx_time (test_run_id,
transaction_name, time)`, paid for by dropping `idx_requests_raw_test_run_id_time`, which was
an exact duplicate of `idx_requests_raw_test_run_time` (same columns, opposite direction, and
btree scans either way). Net index count on the ingest path is unchanged.

Four things worth keeping straight:

1. **Dropping `requests_raw_time_idx` would not have fixed it.** That is the reflex this
   repo already has — migration 1811 did exactly that for `virtual_users`, and this is the
   same correlated-predicate underestimation (estimated 1161 rows, actual 680 after 4.75 M;
   a time-ordered scan under a LIMIT looks almost free). But the fallback here is
   `idx_requests_raw_test_run_time`, which index-conds `test_run_id` and then post-filters
   `transaction_name` across all 4,040,185 of the run's rows. Only an index carrying **both**
   equality columns turns this into a bounded ordered scan, and it wins on cost outright
   rather than by a margin the planner can mis-estimate away. `requests_raw_time_idx` also
   must stay for a second reason: the `requests_raw_5s` refresh policies scan it twice a
   minute — see the sweep table in "`virtual_users` has no time-only index" above.
2. **`idx_requests_raw_grouping` cannot serve it.** It is `(test_run_id, scenario_name,
   transaction_name, sampler_name, time)`, and `scenario_name` sits between the two equality
   columns while being unbound here.
3. **The 21 compressed chunks are not the problem.** `ColumnarScan` reaches them through the
   `compress_segmentby` key (`test_run_id`) and — since TimescaleDB started keeping sparse
   bloom filters on the other columns — excludes `transaction_name` with
   `bloom1_contains_any_hashes` before decompressing anything, at ~0.04 ms per chunk. Adding
   a time window from the run would buy nothing measurable. It is the one uncompressed chunk
   that carries the whole cost.

   The flip side: at 22 chunks, planning this query (27.9 ms) now costs three times its
   execution. That is the floor for any unbounded-time query on this hypertable and is not
   worth chasing, but do not read a 30 ms expand as a regression.
4. **Keep the chain filter outside the subquery.** A run with no tagged requests — every run
   recorded before `source_element_path` existed — would otherwise scan the whole transaction
   hunting for matches that cannot exist.

**Adding an index to `requests_raw` has exactly one legal shape, and it is neither 1791's nor
1807's.** This is the hottest write table in the deployment, so 1807's "plain CREATE INDEX, the
table is small enough" does not transfer — a plain build holds a SHARE lock that blocks INSERTs on
every chunk for the whole build. 1791's `COMMIT` + `CREATE INDEX CONCURRENTLY` is not available
either. All four constraints were probed against TimescaleDB 2.28.3, the version production runs:

| statement | result |
|---|---|
| `CREATE INDEX CONCURRENTLY` | `ERROR: hypertables do not support concurrent index creation` |
| `WITH (timescaledb.transaction_per_chunk)` | works — built on all 6 dev chunks |
| the same, inside a transaction block | `ERROR: cannot run inside a transaction block` |
| `DROP INDEX CONCURRENTLY <parent>` | `ERROR: does not support dropping multiple objects` |

So the shape is 1791's `COMMIT` escape followed by a **per-chunk** build, and a **plain** DROP.
There is a second, independent reason a single-transaction build is wrong on this table, in the
`max_locks_per_transaction` note in `docker-compose.infra.yml`: its 1-day chunks have no retention
policy, one statement locks every chunk **plus its compressed twin**, and the lock table is
`max_locks_per_transaction x max_connections`. The local stack raises that to 256; a deploy on the
Postgres default of 64 hits `out of shared memory` once a few hundred chunks exist.

**A partial per-chunk build is silent, self-masking, and lands on the worst possible chunk.** This
is reproduced, not theorised — hold a conflicting `ROW EXCLUSIVE` lock on the live chunk with
`lock_timeout` below the hold time and:

1. the build takes the parent index and 5 of 6 chunks, then fails on the live chunk with
   `canceling statement due to lock timeout`;
2. re-running the **identical** statement prints `NOTICE: relation "..." already exists, skipping`
   and then `CREATE INDEX` — it **reports success**;
3. coverage is unchanged, and the chunk left uncovered is the live one, which is precisely the
   chunk the 49 s report was about. The fix appears to deploy and the slow plan quietly survives
   for the newest data.

`IF NOT EXISTS` matches on the parent, so it cannot see missing chunks, which means the statement's
own exit status is not evidence of anything — and on the retry it is actively misleading. Migration
1813 therefore ends each build with `assertFullCoverage`, which compares chunk-level copies against
`timescaledb_information.chunks` and throws naming the uncovered chunks. Recovery is `DROP INDEX
<name>` then re-run; **not** `REINDEX`, which has nothing to work on for a chunk with no copy. Any
future per-chunk build on this table needs the same assert — without it a half-built index is
indistinguishable from a good one.

`lock_timeout` must be session-scoped here, not `SET LOCAL` — `SET LOCAL` dies with the `COMMIT`
above it, leaving the build waiting indefinitely behind a long-running read. It must then be reset
in a `finally`, because the migration image runs `runMigrations()` with TypeORM's default
`transaction: "all"` (see 1796's docblock), so a session `SET` left behind leaks into every later
migration in the same deploy batch. It never reaches an application pool — `migrationsRun` is false
everywhere and `perfana-migration` exits when done — so the batch is the consumer to reason about.

**The DROP looks like the step most likely to fail, and measurement says otherwise.** `DROP INDEX`
needs ACCESS EXCLUSIVE on the table and every chunk index it cascades to — a mode that conflicts
with plain `SELECT` — and the worker's minutes-long aggregations would block it outright. But a
probe taking that exact lock **while a test was running** got it in **0.45 ms** (production,
2026-10-01): write transactions here are short (a JDBC `INSERT` observed `idle in transaction` at
28 ms), so the conflicting windows are brief. Treat a failure as unlikely rather than expected.
If it does happen it costs nothing: the performance fix is already live and
coverage-verified by the time the DROP runs, a retry skips straight to it, and a thrown error is
never recorded as applied (TypeORM's `insertExecutedMigration` is in the `.then()` of `up()`), so
the next deploy retries it for free. **Do not raise `lock_timeout` to "give it more room"** —
Postgres' lock queue is FIFO, so a *waiting* ACCESS EXCLUSIVE blocks every new reader behind it. A
30 s timeout buys a 30 s stall of the busiest table, not a 30 s grace period.

**A `COMMIT` inside a migration ends the whole batch's transaction, not just its own.** Under
`transaction: "all"` (what `Dockerfile.migrations` runs) the executor opens one transaction for the
entire batch, so the escape hatch 1791 and 1813 both use means every migration numbered above them
in the same batch runs outside any shared transaction — the batch quietly stops being
all-or-nothing from that point. TypeORM does not notice, because its `isTransactionActive` flag is
only moved by the driver's own commit/rollback and never by inspecting raw SQL, so its later bare
`COMMIT`/`ROLLBACK` are `WARNING: there is no transaction in progress` rather than errors.

**This is not a theoretical caveat — it took down greenfield installs, and the symptom was a migration
several numbers later.** Migration 1799 isolated each refresh policy behind a `SAVEPOINT`, which is a
hard error with no transaction (`25P01 SAVEPOINT can only be used in transaction blocks`), so a fresh
database stopped at 1799 with every later migration unapplied — fixed in v0.2.97.45 by moving that
isolation into a plpgsql `DO` block, whose `EXCEPTION` handler is an implicit subtransaction and is
legal either way. An **existing** deploy never reproduces it, because the migration that needs the
transaction ran in an earlier batch than the `COMMIT` that destroys it; only a batch spanning both
fails, which is a fresh install. So the rule for anything numbered **above 1791**: it may not use
`SAVEPOINT`, and it may not rely on the batch to roll back for it. Use a plpgsql block for
per-statement isolation. `ConsolidatedSchema` may keep its savepoints — it is the first migration and
runs before any `COMMIT`. `packages/shared/src/database/__tests__/cagg-refresh-windows.spec.ts` pins
the shape for 1799; nothing yet pins it for the next migration that gets this wrong, which is filed
in TODOS.md.

One honest caveat on cost: net index **count** on the ingest path is unchanged, but net **width**
is not. The new index's third column averages ~19 bytes, so its leaf entries run 35-40% larger than
those of the 2-column index dropped alongside it, and WAL per insert on that one index rises to
match.

The check for this is the plan, not a unit test: `EXPLAIN (ANALYZE, BUFFERS)` the query and
confirm `Index Cond` carries both `test_run_id` and `transaction_name`, with no
million-row `Rows Removed by Filter`. Building the index on the single current chunk inside
a rolled-back transaction is enough to prove it and takes seconds, where the hypertable-wide
build takes minutes — but check afterwards that the probe index is actually gone. `CREATE
INDEX` is transactional, so a `ROLLBACK` removes it; a client that autocommits each statement
does not, and the leftover then sits on one chunk where no migration tracks it.

### The analysis-window overview reads the 5s CAGGs, and its bounds must be bind parameters

`getSummaryTimeseries` (`modules/test-runs/services/test-runs-performance-query.service.ts`)
backs the ~100 bucket chart in the analysis time range dialog. It used to aggregate raw
`transactions` + `requests_raw` for the whole run to produce those buckets: 5,041,887 rows
for ~360 output points on a 3h07m production run, and second on the entire deployment by
blocks read in `pg_stat_statements` (525 calls, 686 GB, 7784 ms mean). Since v0.2.96.10 it
reads `transactions_5s` / `requests_raw_5s`, which already hold `n` and `avg_rt` per 5 s
bucket, and falls back to the raw scan when they answer with nothing.

Four things are load-bearing, and three of them were learned by measuring the wrong version
first:

1. **Resolve the run, then pass scalars. Never join a `run` CTE to the aggregate.** Written
   as `WITH run AS (SELECT … FROM test_runs …)` joined to the CAGG, the planner cannot see
   the bounds: the bucket range degrades from an `Index Cond` to a `Join Filter` and it
   sequentially scans the whole aggregate. Measured on the same run: **58.5 seconds**,
   32.2 M rows scanned with 14.0 M discarded by the filter — ten times worse than the raw
   query it was meant to replace. With the bounds as bind parameters it is one chunk per
   CAGG and single-digit milliseconds. `getThroughputStats`' `loadThroughputRunInfo` is the
   existing example of the same round-trip-first shape (issue #288).
2. **Union both families.** The comment this replaced claimed only one of `transactions` /
   `requests_raw` would hold rows ("JMeter/Gatling vs JTL-imported"). That is false — an
   ordinary JMeter run populates both (983 and 4559 on a local run), and reading either
   alone silently loses most of the samples. Verified equal: raw and CAGG both total 5542.
3. **The bucket size is rounded to a multiple of 5** so the 5 s aggregate composes exactly.
   A 730 s run picked 7 s before, which no whole number of 5 s buckets adds up to. This is
   visible in the response: `bucketSizeSeconds` can now differ by a second or two from what
   the old arithmetic produced, which is why the spec pins it.
4. **`time_bucket` takes the run's own 5 s-floored start as its origin.** On the default
   origin it aligns to the wall clock, so the first bucket can precede the run and
   `time_seconds` goes negative. Flooring to 5 s keeps the origin on a CAGG boundary, which
   is what makes the rollup exact; the price is that buckets can sit up to 4 s earlier in
   absolute time than the raw query put them, so per-bucket values differ by a few percent
   as samples move across a boundary. Invisible at ~100 buckets over a multi-hour run, but
   it is a real change and not a rounding detail.

The fallback fires on an **empty** CAGG read, which is the only signal available — the
aggregates are real-time, so a missing materialisation reads as "no rows" rather than as an
error. It covers SUT-imported runs, a system filtered by RLS (the metadata query joins
`systems_under_test` with a LEFT JOIN so that degrades to the raw scan instead of a 404),
and a deploy whose refresh policies are starved of worker slots — see the Postgres worker
budget note in the root [CLAUDE.md](../../CLAUDE.md).

`errors_per_second` counts failed samples since v0.2.97.200: `SUM(n_err)` from the CAGGs, `NOT success`
in the raw fallback. Both were a literal `0` before, so every chart on this endpoint (the analysis time
range dialog, the Add Event dialog, the Events card) drew a failing run as error-free. Like throughput it
spans both families, so a failed request and the transaction it fails each count.

### Two SLOs on one panel, and why `uq_benchmarks_unique` never stopped them

`uq_benchmarks_unique` is `(system_under_test_id, test_environment, workload,
application_dashboard_id, generic_check_id)`. `generic_check_id` is the golden-path
auto-config key from grafana-sync and is **NULL for every SLO the UI creates** — 31 of 48 rows
on the dev database. NULLs never collide in a btree unique, so for exactly the SLO type the
Add-SLO dialog and the Duplicate button produce, the constraint is inert.

The consequence was not a tidy extra row. Two benchmarks on one panel produce two
`check_results` that match in `application_dashboard_id`, `panel_id` and `metric_name` — the
three fields the run view keys its SLO rows on — so React saw two siblings with one key,
dropped the duplicate on the first re-render, and **neither row could be expanded**. Observed
on WERKNL / `Performance test metrics T_WG_Mijn_Vacatures` / Transaction Error Rate, and on
Bravo; the audit trail shows the Bravo pair came from Duplicate (a `create` writes
`description: ''`, `duplicate`'s `cloneColumns` preserves `null`).

**`uq_benchmarks_active_metric_target`** (migration 1812) states the invariant the checks
pipeline actually depends on: no two benchmarks that `BenchmarkMatcher` will evaluate may
target the same panel, series and aggregation. Four things about its shape:

1. **The predicate is `WHERE valid AND enabled`**, matching `BenchmarkMatcher`'s own filter
   (`apps/worker/src/pipelines/checks/BenchmarkMatcher.ts`), and scoped to
   `benchmark_type = 'metric'` with a non-NULL `application_dashboard_id`. Apdex and
   aggregated SLOs carry a NULL dashboard and the UI keys their rows on `benchmark_id`
   already, so they cannot collide.
2. **The match pattern is a COALESCE, and it must stay one.** `withColumnMatchPattern`
   prefers `configuration->>'matchPattern'` and falls back to the `match_pattern` column, so
   the index reads
   `COALESCE(NULLIF(configuration->>'matchPattern',''), NULLIF(match_pattern,''), '')`. Key
   it on either source alone and two rows that evaluate the same series read as different.
3. **`requirement_operator` / `requirement_value` and `exclude_ramp_up_time` are deliberately
   NOT in the key.** Two SLOs differing only in those still collapse to one check-result key,
   which is the bug — the stricter one just hides the other.
4. **`duplicate()` clones disabled**, which is what keeps the Duplicate button working: the
   clone is identical to its source in every key column until the user edits it, and
   `WHERE enabled` is the only thing that lets it exist. Switching it on unedited gets a 409
   from `update`. That made an **Enabled** checkbox in the edit dialog load-bearing — before
   v0.2.96.15 nothing in the UI could set the column, so a disabled clone would have been
   unrecoverable.

Both `create` and `update` translate 23505 on this index to a `ConflictException` rather than
a 500, and `copyToScope` counts it as `skipped`. Two things that are easy to get wrong there:

- **The controller must let the ConflictException through.** `create`'s catch block had no
  `if (error instanceof HttpException) throw error;` guard, so the 409 arrived as a 500
  reading "Failed to create benchmark" — the feature was dead end to end on the create path
  while the service-level spec passed. `update` and `copyBenchmarks` already guarded.
- **Swallowing 23505 inside the RLS transaction needs a SAVEPOINT.** `RlsTransactionInterceptor`
  wraps each authenticated request in one transaction and `POST /benchmarks/copy` has no
  `@SkipRls`, so the unique violation aborts that transaction (25P02) and every later
  `findOne`/`save` in the loop fails with "current transaction is aborted". Catching and
  continuing without rolling back to a savepoint does not salvage the copy — it guarantees a
  500 and loses the rows already written. `saveSkippingDuplicateTarget` guards both branches,
  gated on `getRequestEm() !== null` because a SAVEPOINT is only legal inside a transaction.

`copyToScope`'s own `conflictKey` probe is coarser than the index (it matches on config/panel
title), so the index is the only thing that catches a target row with a different title on
the same panel.

Migration 1812 **disables** the newer of each existing pair rather than deleting it, and keeps
the `check_results` it already produced. A user may have meant to edit one into a variant, and
the results are per-run history: `test_runs.consolidated_result` is a stored verdict derived
from them and nothing here recomputes it, so deleting them would leave a finished run whose
header says FAILED with every SLO row green and no evidence left to explain it. A duplicate
check-result row renders correctly now anyway. The disabled rows are marked by appending
`Disabled by migration 1812: duplicate of an identical SLO on the same panel` to `description`,
which is what `down()` keys on to switch them back on.

One deploy-time failure mode is worth knowing: `benchmarks` is `FORCE ROW LEVEL SECURITY` and
the migration runner sets none of the `app.current_user_*` GUCs `can_modify_resource` reads, so
a migration login that owns the table without superuser or `BYPASSRLS` would update zero rows
and then fail the index build on rows it could not see. `up()` re-counts the duplicate groups
after the dedupe and throws with that cause named rather than letting an opaque 23505 block the
deploy.

### Report text goes through `t()`, keyed by its English (v0.2.97.144)

Reports render in the language of `generated_reports.language`, else `organizations.report_language`
(migration 1851). `ReportGenerationService.generateHtml` / `previewSection` wrap the render in
`withReportLanguage` (`renderers/i18n/index.ts`), an AsyncLocalStorage scope, so renderers take no
language parameter: they call `t('English text', { vars })` and Dutch lives in `renderers/i18n/nl/*.ts`.
Four rules: (1) **a new visible string goes through `t()` and gets a Dutch entry** — a missing one
silently renders English; (2) `t()` at **module load** always returns English, so a label table
built in a top-level `const` must call `t()` where it is used; (3) **anchors stay English** —
`getSectionTitle` feeds `assignSectionAnchors`, `displaySectionTitle` is the translated one, and
using the latter for a slug breaks every prose link in a Dutch report; (4) dates use
`reportLocale()`, numbers stay `en-US` on purpose. Specs run outside the scope and see English;
`i18n/i18n.spec.ts` checks placeholders and that a key repeated across files keeps one translation.

### The report's charts follow the app's chart standard, from a copy of its tokens

A report is one self-contained HTML file read in an iframe with no `allow-scripts`, so there
is no Plotly: every chart in every section is server-rendered SVG. Three builders draw them —
`chart-svg.service.ts` (Graphs, Comparisons, Trends), the errors-over-time chart in
`error-analysis-renderer.ts`, and the response-times chart in
`transaction-response-times-renderer.ts` — and until v0.2.97.2 each answered "what colour, how
thick, which gridlines" differently, none of them the way the app does.

They now read `chart-tokens.ts`, a hand copy of `apps/web/lib/charts/tokens.ts`. Nine things
about that arrangement are easy to get wrong:

1. **The copy is guarded, not trusted.** `chart-tokens.spec.ts` reads the web file off disk
   and compares the palette, the inks, the line widths, the type scale and both font stacks.
   Change the app's palette and this fails here rather than producing a report whose teal is
   last quarter's teal. Its first case asserts the web file was *found* — a moved or renamed
   tokens file must fail loudly, not pass every later comparison against `undefined`.
2. **`CHART_SANS` is single-quoted where the app's `SANS` is not, and that is not cosmetic.**
   A report sets fonts through inline `style="…"` attributes, so `"Inter"` closes the
   attribute and the rest of the declaration lands in the markup as stray text. The drift
   spec compares the two stacks with quotes normalised, so they still cannot diverge.
3. **A `chartSeriesTable` legend is a CSS grid with table roles, never an HTML `<table>`.**
   The comparisons section draws a chart inside a detail row of its own data table, and
   `report-interactivity.ts` enhances every `.table-scroll table` on the page — a real
   `<table>` there would be given sortable headers and its own "Filter rows..." box inside
   the chart card, and would put `<td>`s inside a detail cell that `collectUnits` requires to
   be the row's only cell.

   **One builder has no `chartSeriesTable` at all, by design.** Response times over time
   (`transaction-response-times-renderer.ts`) uses its own transactions data table as the
   legend (v0.2.97.4): the swatch sits in the row, and `data-series` rides the `<tr>`. It had
   both, and they disagreed — the grid's Mean was the mean of the per-minute bucket means
   while the table's Avg was `AVG(response_time)` over every request, so one transaction
   carried two numbers two centimetres apart.

   The real `<table>` works HERE because it is top-level markup, not a chart nested in
   another table's detail row. **Sort is safe and filter is not**, and the difference is
   worth knowing: the pairing survives a sort because `data-series` rides the row it belongs
   to (verified against the real `REPORT_INTERACTIVITY_SCRIPT` in jsdom), but the injected
   "Filter rows..." box hides rows with `display:none` (`report-interactivity.ts`) while the
   chart keeps drawing their lines — so a filtered row takes its line's only colour key with
   it, and the iframe has no scripts with which to hide the line too. That is what
   `renderChartKey` is for: a name-only swatch row under the chart, outside the table and
   therefore outside the filter, so every line always has a name on the page. It carries no
   numbers on purpose — a second set of numbers is the bug this section started with.

   **The swatches follow what the chart GOT, not what the section asked for.** `includeChart`
   is the section's configuration; `drew` is `includeChart && timeSeries.length > 0`, and with
   no time buckets `renderResponseTimesChart` emits a "no time series data" card with no
   `<svg>` in it at all. Only `drew` may put swatches in the rows, `data-series` on the `<tr>`
   or a `.chart-hover` around the pair — otherwise a colour key keys nothing and the wrapper
   scopes a hover that can never fire. The table's second parameter is that answer, hoisted
   out of the chart builder so the table can see it; do not wire it back to `includeChart`.

   Do not copy the table-as-legend to the other two builders: they draw series that have no
   data table of their own.
4. **Two marks stay louder than the app's on purpose, because a report prints.** The
   analysis-window boundary keeps amber (`ANALYSIS_BOUNDARY_COLOR`) where the Graphs card
   draws a `theme.faint` hairline, and the excluded band uses `CHART_INK.excludedPrint` (10%)
   rather than the app's `excluded` (4%), which is invisible on paper.
5. **In `chart-svg.service.ts` only, tick labels keep their unit, so its left gutter stays
   wide.** That chart's `formatValue` rescales per value, so one axis can legitimately read
   `900 ms` and `1.2 s`; dropping the unit would make those two numbers incomparable, and
   `padding.left` is sized for `287.36 ms`, not for `287.36`. The other two builders carry a
   single fixed unit, name it in the axis caption and keep a narrow gutter (56-62px) with
   bare numeric ticks — do not "fix" those to match.
6. **The series table is one grid, and its rows are `display:contents`.** Re-declaring
   `grid-template-columns` per row makes every row its own grid sized to its own content,
   and then the number columns do not line up and `text-align:right` aligns nothing — which
   is the entire point of replacing a swatch legend with a table. The app's `SeriesTable`
   survives per-row grids only because its tracks are fixed pixel widths; a report's numbers
   are formatted per unit, so the tracks have to be content-sized. Type and colour are
   declared once on the container and inherited: repeating them per cell cost ~1.9 KB per
   series row in a document that is stored in Postgres, mailed and run through Puppeteer.
7. **`CHART_SIZE.legendFont` is 11px and is NOT mirrored from the app.** The compiler prints
   under `body { zoom: 0.8 }`, so the table's 10px would reach paper at 8px — smaller than
   the 9pt legend it replaced. The SVG needs no such allowance: its text scales with the
   viewBox, not the zoom.
8. **The legend sits BELOW its chart, and hover is CSS, not script.** `CHART_HOVER_CSS`
   (`chart-tokens.ts`) does two things the viewer's script-less iframe would otherwise rule
   out: hovering a series-table row dims every other line, and hovering the plot shows a
   crosshair with each series' value there. All three builders put their legend below the
   chart and emit `class="chart-hover"` + `data-series` groups — for response times that
   legend is the transactions table itself (item 3), wrapped with the chart in one
   `.chart-hover`; the **cursor readout exists
   only in `chart-svg.service.ts`** (so it covers Graphs, Comparisons and Trends), because
   the other two would each need their own copy of the band machinery. Six things:

   - **The pairing is `data-series="<row index>"` on both the table row and the SVG group**,
     and `:has()` is what lets a row *below* the chart reach back up into it. One rule per
     slot is generated because nothing selects "the element whose attribute equals the
     hovered one's" — so **the attribute itself is gated** on `HOVER_SERIES_SLOTS` through
     `hoverSlot()`. A series past the last slot must carry no attribute at all: with the
     attribute and no un-dim rule, hovering it fades the whole chart to 15% and highlights
     nothing, which is the inverse of the feature. A JMeter scenario with 300 transactions
     is one series each, so this is reachable, not theoretical.
   - **Both compiler entry points need the CSS.** `compileHtml` AND `compilePreviewHtml` —
     the section preview renders the same chart markup in a `sandbox=""` iframe, so its own
     `<style>` is all it gets, and without the block every band's readout is visible at
     once, ~40 boxes stacked across the plot. It shipped that way for about an hour.
   - **Everything constant about a readout is painted from the stylesheet**, which ships
     once per document: the crosshair's stroke, the box's fill and the 80-character mono
     font stack were 51% of the hover layer's bytes when they were per band (29.4 KB →
     19.2 KB on a 3-series chart). Only geometry and the per-series colour stay inline.
     Two attributes deliberately stay on the elements: `fill="transparent"` on the band
     rect (without the stylesheet a bare rect is BLACK, not invisible) and `opacity="0"` on
     the readout group (so a consumer missing the stylesheet degrades to "no hover").
   - **A reading has to lie inside its own band**, tested as the band's interval rather than
     a distance from its centre. The intervals tile exactly; a half-band *distance* test
     loses the common case, because a regularly sampled series puts every point exactly
     half a band from the nearest centre. This is what stops one readout printing a
     timestamp over values measured a full band apart.
   - **Non-finite times and values are filtered with the nulls.** `Math.abs(NaN - t) > span`
     is FALSE, so an Invalid Date fails the band guard OPEN and is read as that series'
     value in *every* band on the chart.
   - **The band pitch (~22px, 48 max) is a size budget, not a precision dial**, and the
     readout sheds rows into "+N more" to fit the plot's height. Print hides the whole
     band, not just the readout — `opacity: 0` still lays a group out and embeds it.
   - **A chart with more series than one readout names stacks each band into cells**
     (v0.2.97.118, up to `CURSOR.maxCells` = 4). The band's lines, sorted top to bottom as
     drawn, are dealt evenly over the cells, so pointing lower reads the lower lines and
     every line is in exactly one readout. One readout used to name the first ten in legend
     order in every band, so on a 40-series chart thirty lines had no value anywhere. Do
     not pick each cell's lines by distance from its middle instead: that leaves a line on
     the plot's edge in no cell at all (caught by the spec). The band count is
     capped so bands x cells stays at most 96, twice the old 48: a 40-series chart has 24
     bands of 4 cells.
9. **`npm run preflight` runs the drift spec** (`test:chart-tokens`, 0.3 s). Before that it
   was a spec nothing executed: preflight is lint + type-check + two check scripts + the RLS
   suite, and `.github/workflows/pr-quality-gate.yml` is `workflow_dispatch` only, so a
   palette edit in `apps/web` could merge with the guard never running.

Deliberately **not** mirrored: the dark palette (there is no dark report), and the y-axis
domain. The report has always kept a padded min..max, because re-framing the charts of a report
people have already read is a different change from restyling them. The app started fully
zero-pinned and has been converging on the report since:

| App chart | y domain | Since |
|---|---|---|
| Graphs, whole run | `[0, niceTop]` | — |
| Graphs, drag-zoom or analysis range only | follows the data (`zeroBase: false`) | v0.2.97.22 |
| Trends | follows the data, unconditionally | v0.2.97.23 |
| Compare | `[0, niceTop]` | — |

Trends was the sharpest divergence: the report's trend charts (`renderTrendPresetCharts` in
`graphs-renderer.ts` — NOT `trends-renderer.ts`, which emits only the run-history and delta
tables and imports no chart builder at all — drawn by the same `chart-svg.service` with
`markers: true` and `NO_WINDOW`) framed a run-over-run
series on its own range while the app flattened it against zero, so the two told different
stories about the same metric. A non-negative app axis that follows the data is clamped at zero
(`rangemode: 'nonnegative'`), which is what the report's padding does **as of v0.2.97.23**: its
`range()` used to floor `yMin` at zero unconditionally, with no `minVal >= 0` guard. That hid a
negative excursion the chart existed to show, and on an ALL-negative series it produced
`yMin = 0 > yMax < 0` — `scaleYOn` divides by that span, so the points left the plot rect and
the gridline labels counted the wrong way down. Both sides now floor at zero only when the data
never goes negative.

### The Comparisons groups and filters run with no script, so they live in markup and CSS

Since v0.2.97.40 each Comparisons group is a native `<details class="report-group">` and the
section carries two filters: **Show only** (radios over whole groups) and each group's
**Show rows** chips (checkboxes over its rows). All of it is markup plus `:has()` in
`REPORT_GROUP_FILTER_CSS` (`renderers/report-style.ts`), because the in-app viewer and the share
page render the report in an iframe with no `allow-scripts`. A control built by
`report-interactivity.ts` exists only in a downloaded file; the band chips were exactly that until
this version, and in the viewer they did nothing. Five things that are easy to undo:

1. **Nothing interactive goes in the `<summary>`.** A chip there is part of the toggle, so a
   click opened or closed the group, and a fast double-click on a closed group opened AND
   filtered it. The heading carries an `<h3>` (`groupTitle`) and plain `chip()` counts only —
   which is also all a `<summary>` may legally hold (phrasing content plus a heading, no `<div>`).
   The clickable chips sit in `.report-band-filter` at the top of the group's content.
2. **The two sides are a contract, and the spec checks it.** The CSS matches `data-has-<band>`,
   the radio values, `.report-band-filter input` and `tr[data-band]` followed by ONE unbanded
   row (the row's graph). `hiddenByFilterCss` in `comparisons-renderer.spec.ts` reads the hiding
   rules out of the shipped CSS and runs them against the rendered section in jsdom — a rename on
   either side alone fails it. Mutation-verified: renaming `data-has-*`, the chip bar's class or
   a radio value, or dropping the graph arm, each fails a case.
3. **jsdom's selector engine (nwsapi) decides which selector shapes are testable.** It misses
   `~ * tr` and `~ div tr` on this markup while browsers match them, which is why the row rules
   stay anchored on the whole group (`[data-band-scope]:has(…)`) rather than on the chip bar —
   cheaper per recalculation, but the spec could no longer check it. The adjacent graph-row arm
   is resolved by hand in the helper for the same reason. Check any new selector in jsdom first.
4. **Print opens every disclosure two ways.** The print CSS uses `details::details-content` —
   styling the CHILDREN printed an empty disclosure in Chromium, which is how the per-row graphs
   were missing from every PDF until this version — and the PDF service additionally sets `open`
   on every `<details>` before `page.pdf()`, so it does not depend on its unpinned Chromium.
   **Firefox before 143 has no `::details-content`**: printing from it (the share page's Print
   button, or a downloaded file) shows a closed group's heading and no rows. Accepted; the PDF is
   complete.
5. **Groups holding a regression start open.** A closed group is out of reach of the browser's
   find and of select-all, and the regression rows are what a reader came for.

The downloaded file's row counter reads the ticked chips too (`tickedBands`), so it never counts a
row the CSS hid. Deferred follow-ups from the review are in TODOS.md under Reports.

### The host metric list has ONE definition, and the disk metrics must fold explicitly

`HOST_METRICS` in `modules/dynatrace/dynatrace.service.ts` is the single list behind both
halves of the host-metrics feature: the stored `dynatrace_queries` rows
`createHostMetricQueries` writes when a HOST is mapped, and the live series
`fetchHostMetrics` draws in the Dynatrace card's host detail. They were separate inline
arrays until v0.2.96.22 and had quietly disagreed for a year.

Two things that are easy to get wrong here:

1. **Every `builtin:host.disk.*` metric carries a `dt.entity.disk` dimension.**
   `builtin:host.disk.X:filter(eq("dt.entity.host","HOST-…")):avg` therefore returns one
   series PER DISK, not one for the host. The worker stored all of them (per-disk rows are
   what anomaly detection showed), while the card read `response.data.result[0].data[0]` —
   the **first** series — and labelled it as the host's. Nobody aggregated anything; the
   card was plotting one arbitrary disk. Every disk entry now carries an explicit
   `splitBy()` in its `transform`, so each key of `HostMetricsResponse.metrics` holds
   exactly one folded series by construction and the card's `[0]` is safe.

2. **Latencies average across disks, counts sum.** `splitBy():avg` for `readTime` /
   `writeTime`, `splitBy():sum` for `readOps` / `writeOps` / `queueLength`. Averaging IOPS
   would report a host doing 4000 IOPS on one volume and nothing on three others as 1000.

**`builtin:host.disk.utilTime` was removed from the list in v0.2.96.22, deliberately.** It is
iostat's `%util` — the fraction of wall-clock time a device had at least one request in
flight — which saturates at 100% on any device that services requests in parallel (every SSD,
every SAN volume) and then cannot distinguish 2x over capacity from 20x. It was replaced by
`readTime`, `writeTime`, `readOps`, `writeOps` and `queueLength`, which do move with load.
Three residues:

- **Hosts mapped before that version keep their `Disk Utilization` query** and do not gain
  the new ones. Nothing migrates them — an SLO or compare config may target that panel.
  Re-adding the host, or copying it to the scope, writes the new set.
- **The report's `disk` column still means `utilTime`, and must keep meaning it.**
  `DYNATRACE_HOST_COLUMNS` in `packages/shared/src/types/reports.types.ts` is persisted
  inside saved report section configs, so removing the key or redefining what it measures
  silently rewrites every template that selected it — `pickColumns` drops anything outside
  the whitelist, and a template left with nothing falls all the way back to the cpu+memory
  default. `diskLatency` and `diskIops` were added **beside** it instead, each rendering a
  read and a write column, and are what new sections should use. The card's Hosts tab
  (`fetchHostsOverview`) has no disk column at all and never did.
  `dynatrace-hosts-renderer.spec.ts` pins both halves (mutation-verified: deleting `'disk'`
  from the list fails two cases).
- **`packages/shared/src/constants/dynatrace-metrics.ts` is gone** (deleted in v0.2.96.22,
  after the disk change). It was dead — zero importers — and documented panel ids 100-105, a
  USE classification table and metric-name templates for a host metric set Perfana no longer
  collects, with `DISK_UTILIZATION` carrying the very misconception this section exists to
  correct. `HOST_METRICS` is the registry; there is no second one. Note the `./constants`
  barrel survives, because `perf-test-profile` is exported through it and eight files use
  that.

**The two latency units are assumed, not verified.** `unit: 'ms'` on `readTime` / `writeTime`
is a guess: Dynatrace has shipped both ms and µs for these across versions, and the local
mock (`infra/dynatrace-mock`) stubs only `cpu.usage`, so there was nothing to check against.
`GET /api/v2/metrics/builtin:host.disk.readTime` on a real tenant returns the authoritative
unit. It only drives the axis suffix, and a user can override it per query in the edit
dialog.

`dynatrace.service.spec.ts` asserts the two selector sets are equal, that all five disk
selectors fold, and that no selector mentions `utilTime` (mutation-verified: removing one
`splitBy()` fails it). That test is the only thing stopping a private copy of the list from
reappearing.

### A golden-path template loses to any row already on the panel, and a Dynatrace host panel always has one

`applyGoldenPathClassifications` (`modules/test-runs/services/test-runs-metrics.service.ts`) runs at
run completion and refuses to overwrite a `ds_compare_config` row that already sits on the panel —
user edits must survive. Its one exception used to be `updated_by = 'worker-pipeline'`, the default
row `PerformanceTestMetricsPipeline` seeds during the run.

**"Already sits on the panel" means a PANEL-LEVEL row, as of v0.2.97.44.** The applier's `existingPanels` set counted
every row at any level, so one metric-level row — a per-series override — blocked the panel's
template for good. That is wrong on its own terms: resolution picks metric before panel, so
applying the panel default alongside an override changes nothing for the overridden series. It was
invisible while metric-level rows were vanishingly rare (one of 420 on the dev database), and
series grouping made them routine — `StatisticsPipeline` writes one per derived series
(`api (sum)`, `api (count)`) on every grouped analysis, so the first grouped analysis of a
workload disabled that panel's template permanently, logging only `0 compare configs created`.
The consequence was the inverse of what those rows exist for: with the template never applied, the
panel's series — the PRIMARY grouped series `api` included — fell back to `DEFAULT_COMPARE_CONFIG`,
whose `higherIsBetter` is null, so a real regression there could never flip the run.

**Key it on the row's level, never on who wrote it.** Excluding rows that carry
`SERIES_GROUPING_DERIVED_SOURCE` was tried first and is not durable: the anomaly card's save
rebuilds `config_data` from scratch (`source: scope === 'metric' ? 'metric' : 'panel'`) and
`updateDsCompareConfig` replaces the column wholesale, so one ordinary edit of a derived row erases
the marker and silently restores the defect. `metric_name IS NOT NULL` is a property of the row
that no save path can rewrite. The marker still exists, for provenance and for the orphan sweep
filed in TODOS.md — it is just not load-bearing. One behaviour change rides along: a panel whose
only row is metric-level now receives its panel-level template on the next completed run.

Machine-seeded rows are keyed on `dashboard|panel|metric` too, so a metric-level template naming a
derived series merges into the worker's row rather than being skipped — which is what the
`created_by`/`updated_by = 'worker-pipeline'` stamp on that INSERT buys. (Since v0.2.97.54 the
applier keys every row that way, `existingPanels` and `workerSeeded` are gone, and a template reaches
only rows of its own `metric_name`.)

**`createDsCompareConfigForMetric` (`modules/dynatrace/dynatrace.repository.ts`) writes a panel-level
row the moment a HOST is mapped, and its INSERT names no `created_by`/`updated_by` at all.** So the
row read as a user edit while being pure boilerplate — classification hardcoded `USE_utilization`,
`absoluteThreshold: null`, `percentageThreshold: 0.10`. Measured on the dev database: of the 56
(dashboard, panel) pairs a `dashboardUid: '^dynatrace-'` + `panelTitle: CPU Usage` / `Memory Usage`
template resolves, **56 were already occupied and 0 were mergeable**, so the template was a
guaranteed no-op on every run, forever. The provisioning side was fine — the rows were in
`provisioned_template_ds_compare_configs`, the uid matched (`dynatrace-dynatrace-host-metrics-…`),
`ds_panels` carried the titles. Nothing was logged; the panels simply kept `absoluteThreshold: null`.

The discriminator is `config_data.source`, not authorship:

- The Dynatrace insert stamps `source: 'dynatrace-host'`, and a UI save rewrites it to
  `'metric'`/`'panel'` **and** sets `updated_by` (`updateDsCompareConfig`; since v0.2.97.54 the
  insert in `createOrUpdateDsCompareConfig` stamps it too). So
  `!updated_by && source === 'dynatrace-host'` is the one shape nobody has touched. 591 of the dev
  database's 592 null-author rows match it; the one that does not reads `source: 'panel'`.
- **The merge is self-limiting.** It stamps `GOLDEN_PATH_ACTOR`, so the row stops matching after the
  first pass and is template-owned from then on — which is also why the null-author half of the test
  cannot be dropped.
- **It takes effect on the next completed run**, not at boot. Rows already written stay as they are
  until that run analyses.
- The direction comes from the template only when the template names one, so a template whose
  `panelTitle` reaches `Network Traffic` keeps the `higherIsBetter: null` the Dynatrace path sets
  deliberately for an informational metric — unless it says `higherIsBetter` itself.

**Since v0.2.97.54 a template-owned row follows its template** (migration 1822; design in
`docs/design/2026-11-08-compare-config-templates-design.md`, file format in
`docs/reference/Features/Compare Config Templates.md`). Before that, a row the golden path authored
was never revisited, so editing a template's `absThreshold` in YAML reached no panel it had already
seeded. Now every completion rebuilds each `system:golden-path` row from its `template_base` plus the
fields the current winning template names. Eight things that are easy to undo:

1. **Ownership is `updated_by`, never `template_id`.** `template_id` is display provenance with no
   foreign key; a hand edit sets `updated_by` to the user and the row is never touched again.
2. **`template_base` is the row's config before any template.** An inserted row gets `INSERT_BASE`; a
   machine-seeded row gets its seeded config on its first merge; a row written before 1822 takes its
   current config, but only when its winner would not change it (rule 7). A field the template stops
   naming reverts to the base, and a
   row nothing matches any more is rebuilt from the base alone, with `template_id` cleared, unless the
   applier inserted it itself (`created_by = 'system:golden-path'`, base equal to `INSERT_BASE`): that
   row is deleted, conditional on the author read, and its `ds_adapt_results` marked stale by hand,
   since a delete fires no `trigger_mark_stale_on_config_update`. Rebuilding it would leave a row the
   panel never had (`INSERT_BASE`: mean, `none`) where ADAPT otherwise applies `DEFAULT_COMPARE_CONFIG`
   (median, unclassified), so after one tagged run every untagged run of that workload would silently
   switch aggregation (v0.2.97.57). A merged machine seed is still rebuilt: its base IS the panel's.
3. **Only a difference is written.** `trigger_mark_stale_on_config_update` fires on any `config_data`
   change, so the applier compares first; `template_id` and `template_base` sit outside `config_data`
   and never fire it. The comparison deep-copies through JSON, not `structuredClone`: under Jest the
   latter returns objects from Node's outer realm and `isDeepStrictEqual` then calls every row changed.
4. **A template reaches only rows of its own `metric_name` (NULL to NULL)**, so a panel template never
   claims a series-grouping derived row such as `api (sum)`, and an organization template only
   dashboards of its own organization (read from the dashboard, not from the optional `TestRun` field).
   A profile template (v0.2.97.57) reaches a dashboard only when `profileMatchesRun`
   (`@perfana/shared/utils/profile-match`, the same rule grafana-sync uses) matches the profile against
   the completing run's tags and the DASHBOARD's organization, and it fails closed on a missing
   organization on either side. Profiles are read with one query, and only when a profile template
   exists. Because the run's tags choose the winner and owned rows are rebuilt on every completion, a
   workload whose runs carry different tags flips between template sets, and each flip that changes the
   config fires the stale trigger; that is the profile's contract (design Open Question 4), not a bug to
   guard against. What is NOT the contract: the result is stored per workload and ADAPT reads it when
   the run's analysis starts (`CompareConfigCache`, possibly Queued behind `HeavyStageMutex`), so a
   differently tagged completion in between, or a re-evaluate of an older run, judges that run on the
   other set; recording each run's matched profiles is filed in TODOS.md. A tie between two profiles is
   decided by profile name and reported apart from id ties (`decided by profile name:`), leaving the
   existing `decided by template id:` text untouched. A completion call that omits `tags` keeps the run's stored
   tags (v0.2.97.63): `UpdateTestRunHandler` used to write `data.tags || []`, which reverted every
   profile-owned row of the workload on a CI step that did not repeat its tags. Keep the omission an
   omission end to end; only an explicit `[]` clears them.
5. **`higherIsBetter` is named through `config_overrides` first.** A template that omits it leaves the
   row's own direction, where the merge used to write `null`. The `higher_is_better` column still
   counts when set and the key is missing, and that fallback is load-bearing, not a leftover: it is
   what 1822's backfill copies into the overrides, and it keeps a template's direction when an API
   older than 1822 runs after the migration (a rollback, a replica not yet replaced) and rewrites
   `config_overrides` without the key. Observed on the dev database: the old image stripped the key
   from 22 of 68 templates on one boot while leaving the column set.
6. **The collection-gap guard covers title-owned rows only.** A row whose `template_id` is a title
   template, and whose panel is missing from the recent `ds_panels` list, is left alone and named in the
   summary line, so a panel missing from one collection never makes its config flap. A row an id
   template owns is rebuilt regardless: perf-test dashboards never get `ds_panels` rows at all, and a
   guard keyed on "a title template reaches this dashboard" froze every owned row there for good. A row
   with no `template_id` yet (written before 1822) is decidable when a template wins it now, and
   otherwise waits while a title template of its own metric reaches the dashboard. The rows of a
   template skipped for a bad pattern are left alone as well, so a regex typo in the YAML does not
   revert everything that template owned. The applier runs `validateRegexPattern` on what is stored,
   not only the parser on what is read: a pattern is part of the template's key, so a refused file
   item never replaces the stored row, and patterns stored before this version were never checked.
7. **A row written before 1822 is not proof the template wrote its current config.** Until v0.2.95.42
   `updateDsCompareConfig` set only `config_data`, so a hand edit on a golden-path row kept
   `updated_by = 'system:golden-path'`. Rebuilding such a row from its current config would re-assert
   the template over the user's direction, `ignore` and thresholds on every completion. It is adopted
   only when `rebuildConfig(current, winner)` deep-equals it; otherwise it is left alone and counted
   (`pre-v0.2.97.54 row(s) left alone`). Do not "simplify" that into adopting every legacy row.
8. **Every write is conditional on the author the snapshot saw** (`updateRow`: `WHERE id AND
   updated_by = <as read>`, NULL via `IsNull()`), and `affected = 0` skips the row. The loop runs for
   seconds on a large SUT; keyed on id alone, a user save in that window was overwritten by a rebuild
   that also left the user's stamp on it, detaching the row with template values. An insert that hits
   a concurrent writer's row (23505: a live tick's seed, an overlapping completion) is counted and
   skipped rather than aborting the rest of the run; these writes are not on the request transaction,
   so the failed INSERT aborts nothing else.

**A compare-config save upserts the exact row, never the one `getDsCompareConfig` falls back to**
(v0.2.97.54). `getDsCompareConfig` answers a series lookup with the panel's row when the series has
none of its own, which is right for a read and wrong for a write: `createOrUpdateDsCompareConfig` used
it as "the existing row" and so rewrote the panel row with one series' settings, which then applied to
every series on the panel and, stamped as a hand edit, detached that row from its template for good.
The upsert now updates only a row whose `metric_name` equals the request's (NULL to NULL) and inserts a
series row otherwise. The insert stamps `created_by`/`updated_by` like an update does.

The applier runs inside the completion request, before ADAPT is queued, so the completing run is the
first one judged on the re-merged config. Its summary line carries `rewrote=<rows> in <ms>ms` and is
logged at warn past 5000 ms; each rewritten row fires the stale trigger, whose cost on a large install
has not been measured.

**`provisionProfiles` refuses a same-name profile in another organization than the file's** (v0.2.97.62),
and the refused name is threaded through the rest of the boot (`refusedProfiles`): dashboards and SLOs
skip it (both also compare the resolved profile's organization with their own file's), and the template
resolver reads it as unresolved. Do not drop the threading because the profile step "already refused":
a later file without `organizationId` would otherwise resolve the name straight to the other tenant's
profile. A file with no organization still takes a profile over by name and leaves its organization be.

On the provisioning side, three rules keep the prune from deleting templates the file still means:
the organization id is validated as a uuid and lowercased before it enters the key (Postgres returns
it lowercase, so an upper-case spelling never matched its own row and flapped between insert and
prune); no prune runs on a boot where any item failed to identify or to write; and each pass first
re-marks `created_by = 'system:provisioning'` rows as `read_only`, which an older API writing after
1822 leaves unset. The advisory lock is `pg_try_advisory_lock` with a 30 s bound, so a lock held by a
dead backend skips the step instead of hanging the API's boot.

`regex` support landed in v0.2.95.35 and `panelTitle` in v0.2.95.37; a deploy older than those
ignores both halves of such a template.

### The compare-templates API is the codec with a scope on it

`/compare-templates` (CRUD) and `GET /provisioning/compare-templates/export` (v0.2.97.55) live in
`modules/provisioning/compare-templates.{controller,service}.ts`, beside the codec they share with
provisioning, and `/profiles/:id/compare-templates` (v0.2.97.57, `ProfileCompareTemplatesController` in
the same file, the same service with a `profile` scope). Seven things to keep:

1. **A definition goes through `parseTemplateItem`, never a validator of its own.** The body is one file
   item; the service hands it to the codec with the scope's organization and stores `parsed.values`.
   That is the whole reason a UI row exported and committed is taken over with identical content: the
   provisioning side stores the same `TemplateColumns` for the same item. The DTO's class-validator
   decorators check types and widths only. A second set of rules here would let the API store something
   the file stores differently, and the takeover would then rewrite it silently — the takeover counter
   cannot see content, which is why the round-trip spec compares the stored columns, not the counts.
   **The body is typed `unknown` on purpose.** With the DTO as the parameter type, the global
   `ValidationPipe`'s `whitelist` strips an undeclared key before the service sees it, so a misspelt
   `absoluteThreshold` created a template that forced nothing, with a 201 (caught on the local stack, not
   by a unit test: the spec calls the service directly). The service runs class-validator itself
   (`validateSync`) and hands the raw object to the codec, whose unknown-field warning, near-miss hint
   included, becomes a 400.
2. **The scope is the collection's, and it never changes.** `?organizationId=` or `?scope=install`,
   exactly one (a missing one is a 400, never a default). A body that names `organizationId` is a 400
   rather than ignored, since a caller who sent it meant something by it. `PUT` replaces the definition
   wholesale, like re-provisioning an item, and keeps the row's organization.
3. **No RLS stands behind any of it.** The table is `rls: false`; `withRequestEm()` filters nothing. Every
   method takes `accessibleOrgIds` as a required parameter, a template or organization outside it answers
   404, and a global admin naming an organization that does not exist gets a 404 too (no FK on
   `organization_id`). Install-wide templates are readable by anyone signed in and writable only by a
   global admin; organization templates need `benchmark:manage`, checked after the 404 scoping.
4. **Every path is `system_under_test_id IS NULL`.** `classifyMetric` writes system-scoped rows into the
   same table; `findOne` by id includes the predicate, so those rows are a 404 here.
5. **`read_only` rows answer 409 on `PUT` and `DELETE`**, after the capability check, so a 409 only
   reaches someone who could otherwise write. The way out is a copy into another scope (the same scope
   would collide on the key) or the file.
6. **A key collision is a pre-check 409 that names the holder, and the index is the backstop.** The
   pre-check reads the scope's templates and compares `templateKey()`; a race that slips past it hits
   `uq_provisioned_template_ds_compare_configs_key` and is mapped to 409 by `isDuplicateTemplateKey`.
   Nothing runs after a refused write, so no SAVEPOINT is needed (CODING_RULES.md).

7. **A profile template's organization is its profile's, read at request time, never the row's copy.**
   `organization_id` on a profile template is written from the profile for the audit log and goes stale
   when the profile moves; `loadAuthorized`, the applier and the export all join the profile instead.
   The scope is a profile OR an organization, never both: an organization's list and key check must say
   `profile_id IS NULL`, or its profiles' templates show up as organization templates and collide with
   them (`scopeWhere`). A profile template is parsed as the file item `profile: <name>` would be, with a
   resolver that knows only the scope's profile, so takeover sees the same columns; the body may not name
   `profile` itself. A read-only (provisioned) profile still takes UI templates (design Open Question 2).

The export is `serializeTemplates` over every template row, so it is the whole file; committing a partial
one would prune what it leaves out. It is admin-only at the guard (`@AdminOnly()`) and again in the
service. Profile rows are handed to it with their profile's current organization and name: the
organization counts towards the file-level `organizationId` decision (a file-level one the profile is not
in would skip the item on the next boot), and the item is written as `profile: <name>`, plus its
profile's `organizationId` when the file spans several organizations. That second half is what stops a
profile name re-created in another organization from claiming the template: profile names are one
install-wide namespace, and without a stated organization the mismatch check never runs (v0.2.97.57,
/ship review). On the provisioning side, `profileId`, `profileName` and `profiles` are refused rather than
warned about, since ignoring a misspelt scope key widens the template, and such an item is unidentified
(no key), so it stops the whole prune that boot. Do not report it as an unresolved profile: that spares
only profiles no resolved item reaches, and a `profileName: jvm` beside correctly spelt `jvm` items would
prune its own template. An unresolved or mismatched profile item spares from the prune only the templates
of profiles that no resolved item reaches.

### An artificial Dynatrace dashboard is per-workload, but its unique constraint is not

`generateDynatraceDashboardUuid` hashes `(system, environment, workload, label)`, so every
workload gets its own `application_dashboards` row. `uq_application_dashboards_unique` is
`(system_under_test_id, test_environment, grafana_instance_id, dashboard_uid, dashboard_label)` —
**no workload**, and `generateDynatraceDashboardUid` builds the uid from the label alone. So for
a second workload in the same environment the two disagree: a new id, an identical natural key.

`ensureArtificialDashboardExists` filled `grafana_instance_id` with `SELECT id FROM
grafana_instances LIMIT 1` — an arbitrary instance these rows have no relationship to — which made
that collision real. Its `ON CONFLICT … DO NOTHING` then swallowed the insert, and the next
statement, the `ds_compare_config` insert that reads the dashboard's `organization_id`, failed on
the NOT NULL with `null value in column "organization_id" of relation "ds_compare_config"
violates not-null constraint`. Nothing named the dashboard. Fixed in v0.2.96.23 by leaving the
column NULL: NULLs never collide in a btree unique, so the per-workload row can be written.

**The part that is easy to get wrong next:** once the column is NULL,
`uq_application_dashboards_unique` cannot fire on these rows at all, and `ON CONFLICT (id) DO
NOTHING` becomes their only dedupe. That is sound *only* while every caller passes a
**deterministic** id from `generateDynatraceDashboardUuid`, which hashes the workload in.
`createQuerySmart` and `bulkImportQuery` both used `randomUUID()` and were changed in the same
version — with a random id the conflict target never matches, so each call inserted another
`application_dashboards` row with an identical natural key, silently. (On the old code those two
failed the other way: the natural key collided, the insert was swallowed, and the queries were
written against a `sharedUuid` with no row behind it. Neither was ever right.) A new caller that
reintroduces a random id gets the duplicate-row version with nothing to stop it.

The worker has a near-twin of this insert in
`apps/worker/src/pipelines/helpers/dynatrace-dashboard-manager.ts` that also omits the column.
**Do not cite it as precedent:** nothing outside its own tests calls it — `DynatracePipeline` uses
the stored `applicationDashboardId` instead — and its uuid formula (`…-${env}${workload ? '-' +
workload : ''}-dynatrace-…`) differs from this one (`…-${env}-${workload}-dynatrace-…`) whenever
the workload is empty, so the two do *not* always compute the same id.

Three things that go with it:

- **It was never only the copy path.** Mapping a host by hand into a second workload of the same
  environment hit it too; the copy feature is just what made it easy to reach.
- **The synthetic `grafana_dashboards` row stays**, and `application_dashboards.grafana_dashboard_id`
  still points at it. The SLO dialog looks these up by uid (`GET /grafana/dashboards?uid=…`) — see
  trap 1 of "`grafana_dashboards` is a mixed table" in the root [CLAUDE.md](../../CLAUDE.md) — so
  dropping it would break creating an SLO on a Dynatrace host metric. Only
  `application_dashboards.grafana_instance_id` is given up.
- **That column has more readers than it looks, and one of them had to change with it.**
  `grafana_dashboards.grafana_instance_id` is NOT NULL and FKs to `grafana_instances`, but the SUT
  export reaches the two tables by different joins: instances through `ad.grafana_instance_id`,
  dashboards through `ad.grafana_dashboard_id`. A Dynatrace-only SUT therefore exported the
  synthetic dashboard with no instance to hang it on, and the import FK-violated —
  `sut-resource-graph.ts` now unions in the instances reachable *through* `grafana_dashboards`.
  The other readers are fine as they are, and two of them improve: the grafana-sync restore sweep
  (`restore-dashboard.service.ts`) no longer counts an artificial row as a reference, and
  `IncrementalCollectionScheduler` no longer classifies one as a Grafana collection source for an
  instance it has no relationship to. `ApplicationDashboardsService` keeps an optional
  `grafanaInstanceId` filter and **emits** the column (plus the joined `grafana_instance` object,
  now `undefined`) in the application-dashboards response — both already optional, and the one UI
  that would follow the link filters artificial rows out first via `isArtificialDashboard`.
  `findByGrafanaInstance` / `deleteByGrafanaInstance` in `application-dashboard.repository.ts` are
  currently uncalled but key on it too. One reader **fails open** and is worth knowing about:
  `groupPanelsByGrafanaInstance` in `apps/worker/src/config/grafana-client-factory.ts` reads a NULL
  as "the default Grafana singleton" rather than as "not a Grafana source" — the opposite of
  `collectable-sources.ts`, which skips it. No production path feeds an artificial dashboard's
  panels into it today; one that did would ask a Grafana for a Dynatrace panel.
- **`ApplicationDashboardsService.copyToScope` had to change with it.** It rebuilt each row with
  `grafana_instance_id ?? ''`, and `''` is not a NULL to Postgres — it is `22P02 invalid input
  syntax for type uuid`, so the whole copy 500s the moment any source row has a NULL. `create()`
  is called service-to-service there, so the DTO's `@IsOptional() @IsUUID()` never runs (and
  `@IsOptional()` skips `null`/`undefined`, not `''`). It is `?? undefined` now. Its `makeKey`
  still collapses every workload's artificial row for one host to a single key, since the key is
  `instance|uid|label` and all three now match — see TODOS.md.
- **Old rows keep their arbitrary instance id.** Nothing backfills them, so a deployment upgraded
  into this version holds a mixed population indefinitely: dashboards written before it still match
  `?grafanaInstanceId=<whichever instance was first>`, ones written after match no value of that
  filter. Both are harmless; it is only confusing if you go looking.
- **`createDsCompareConfigForMetric` reads the org in its own statement now**, not as a subquery
  inside the INSERT. A missing or RLS-invisible dashboard says so by name instead of substituting
  NULL and surfacing as the not-null violation above. Its existence probe is also scoped by
  `(system, environment, workload)`, matching `uniq_ds_compare_config_panel`.

### `findDashboardByLabel` is scoped, and has to stay that way

`createQuerySmart` reuses an existing artificial dashboard before deriving one. That lookup was
`findOne({ where: { dashboardLabel } })` — `dynatrace_queries` has only a PK, no unique on the
label, and `copyQueries` deliberately writes the same label into other scopes, so it matched any
query anywhere and handed the new query another system's or workload's
`application_dashboard_id`. Its metrics, `ds_compare_config` rows and ADAPT verdicts then landed
on that scope's dashboard.

Worse, it sits on the left of `existingUuid ?? generateDynatraceDashboardUuid(...)`, so a hit
**short-circuited the deterministic id** — which is the only dedupe an artificial dashboard has
left since it stopped carrying `grafana_instance_id` (see the section above). v0.2.96.23 fixed the
fallback and left this arm; v0.2.96.25 scoped it to
`(dashboardLabel, systemUnderTestId, testEnvironment, workload)`.

Keep the reuse arm rather than always deriving: rows created before the deterministic scheme
carry a `randomUUID` id, and dropping the lookup would orphan them.

### Copying Dynatrace config to another scope

`POST /dynatrace/queries/copy` and `POST /dynatrace/entities/mappings/copy` (v0.2.96.22) take
the same body as the deep-links / SLO / dashboard copy endpoints, so the web app's one
`CopyToScopeDialog` drives all of them. Four things specific to the Dynatrace pair:

1. **`applicationDashboardId` is re-derived, never carried over.** A Dynatrace query hangs off
   an artificial dashboard keyed on `(system, environment, workload, label)`. Copying the id
   would point the target's metrics at the source's dashboard — see "`grafana_dashboards` is a
   mixed table" in the root [CLAUDE.md](../../CLAUDE.md). `copyQueries` calls
   `generateDynatraceDashboardUuid` against the target scope and `ensureArtificialDashboardExists`
   creates the row.

   That row only became insertable in v0.2.96.23 — see "An artificial Dynatrace dashboard is
   per-workload, but its unique constraint is not" above.
2. **A copied HOST mapping also gets its metric queries**, because the mapping alone collects
   nothing. Skipped when `countQueriesForDashboard` says the target dashboard already holds
   queries, so a repeated copy does not duplicate them.
3. **Each mapping keeps its own `level`.** A `sut`-level mapping stays system-level in the
   target (no environment, no workload), matching `idx_dynatrace_entity_mappings_unique`, which
   collapses NULLs to `''`. The conflict probe has to scope itself the same way or it compares
   the wrong rows.
4. **Cross-organization copies are refused with a 400.** Both paths call
   `requireCopyTargetOrg`, which compares the target system's organization against the one
   behind every source row's Dynatrace connection. RLS would not catch this: the copied rows
   carry the *config's* org, and `can_access_resource`'s `created_by` fallback admits any row
   the caller is inserting — see "RLS does not backstop a caller-named `organization_id` on
   create" above. `getSystemOrganizationId` reads through `withRequestQuery`, so a system the
   caller cannot see and one that does not exist are the same 404.

Conflict keys: `dashboardLabel` + `panelTitle` for queries (what the Queries tab shows), and
`entityId` within the target scope for mappings. `overwrite` updates a conflicting query in
place; for a mapping it is a no-op — the only mutable field is `labels` — so a mapping conflict
always counts as `skipped`.

### The SUT export is large by default, and only Chrome and Edge can stream it to disk

`SUT_TRANSFER_ENABLED` gates an admin-only export that streams a gzipped NDJSON bundle with no
`Content-Length`. Three things about it are not obvious, and all three present as the same
useless symptom: a bare **"Network error"** in the export dialog.

1. **`ds_metrics` is a `core` resource, so it ships on every export.** The "Include raw sample
   data" checkbox covers the `raw` group — `requests_raw`, `requests_error`, `transactions`,
   `virtual_users` — and nothing else. Unchecking it does **not** make a large run's export
   small; the measurement data is the bulk of it and leaves regardless. The groups are declared
   in `SUT_RESOURCES` (`apps/api/src/modules/sut-transfer/sut-resource-graph.ts`), which is the
   only place to check what a given export will actually contain.

2. **The browser is the size ceiling unless it can write to disk.** The dialog asks for a file
   via `showSaveFilePicker()` and streams each chunk straight through, retaining nothing. That
   API exists only in Chrome and Edge (and needs a secure context, so not in a cross-origin
   iframe). Everywhere else — Firefox, Safari — it falls back to buffering the whole bundle in
   the tab as a chunk array and then copying it into a `Blob`, roughly 2x the bundle in memory.
   A large run kills the tab, and `fetch` reports that as `network error`, indistinguishable
   from a real one. The dialog says which path it took while the export runs; believe it before
   blaming the network. `pickDiskSink` and `readWithProgress` in `ExportSystemDialog.tsx` are
   exported and unit-tested precisely because this branch is invisible from the UI.

3. **A proxy can hold the whole thing back.** The export service sync-flushes the gzip every 2 s
   (`GZIP_FLUSH_INTERVAL_MS`) so the socket is never idle, but nginx buffers a proxied response
   by default and swallows exactly that signal. The route sends `X-Accel-Buffering: no` to
   suppress it. A load balancer with a **total** request cap (as opposed to an idle timeout) is
   not covered by any of this — nothing client-side helps, so export fewer runs per bundle.

Two rules if you touch this path. **Aborting the sink is not enough — abort the fetch too.**
With no `read()` outstanding the response stream stops draining the socket instead of closing
it, so the server never sees `res.on('close')` and keeps its Postgres cursor and one of 50
pooled connections open until the tab dies. And **do not add `res.flushHeaders()`** to the
route; see "A streamed response cannot report its own failure once the body is in flight" in
[CONVENTIONS.md](../../CONVENTIONS.md) for why, and for the `res.destroy()` trap that made every
server-side export failure arrive as an unexplained connection error before v0.2.94.3.

Cancelling still leaves a 0-byte file at the chosen location: the picker creates the entry
before the first byte arrives, and `abort()` discards the swap file, not the entry.


### A series group is not a `ds_metrics` series, so every raw reader expands it

Series grouping (v0.2.97.43, migration 1819; design in
`docs/design/2026-11-01-series-grouping-design.md`) stores a group's statistics under the group
name — `api` for the pods `api-7d9f8c6b5-x2k4p` and `api-7d9f8c6b5-z9w2t` — in
`ds_metric_statistics`. `ds_metrics` is never rewritten and holds only the raw names. A reader that
receives a group name from a picker, a saved preset, a report section or a deep link and looks it
up in `ds_metrics` finds nothing and draws an **empty chart with nothing logged**, the same silent
symptom as root `CLAUDE.md` #18, #20 and #49.

`SeriesGroupResolver` (`modules/metrics/series-group-resolver.ts`) is the one place that maps a
group name back to its members. Five things about it:

1. **Membership beats the rule.** `ds_metric_series_groups` is what the run's statistics were
   computed with, so a chart drawn from it agrees with the numbers beside it even after the rule
   changed. Only a run with no membership for the panel (live, or not yet recalculated) falls back
   to the current enabled rule, applied in JavaScript with `applySeriesGrouping`. No regex ever
   reaches SQL, and no name is interpolated: groups, members and aggregations are bound arrays.
2. **A group's series are its DERIVED names, and the bare group name is not one of them.** A
   renamed group emits `api (avg)` / `(sum)` / `(max)` / `(count)` — one per entry in the
   membership row's `aggregations` — and `expandSeriesNames` answers each by combining the group's
   members with that aggregation. `api (count)` is `COUNT(*)` per timestamp; it exists only in
   `ds_metric_statistics`, never in `ds_metrics`. `mapNamesToGroups` lists exactly those names,
   which is what gets them into the pickers.

   Three things hold it together:

   - **A raw series of that literal name wins.** `expandSeriesNames` and `allSeriesOf` both skip a
     derived name that collides with a member name, so a panel that really does hold a series
     called `api (sum)` keeps it and the derived one is dropped rather than shadowing real data.
     That is the same guard the worker applies on write, which is why the two agree about which
     name belongs to which series.
   - **`SeriesGroup` and `ResolvedSeries` are different types, deliberately.** A group is a set of
     members; a resolved series is ONE of the series that group emits, with the aggregation to
     apply. The single type that carried both (an `aggregation` beside a `memberCountName` and a
     list of extras) could not tell a reader which it was describing. `groupsForPanel` and
     `groupsInRun` return groups; `expand` and `allSeriesOf` return resolved series.
   - **A group the rule did not rename has an EMPTY `aggregations`.** It passes through under its
     own name, so it contributes no derived series at all — which is why the whole-panel readers
     pair `allSeriesOf(groups)` with `excludeNames: groups.flatMap(g => g.members)`.

   The membership table carries `aggregations` for the same reason it carried the aggregation
   before: it records what the run's statistics were actually computed with, and the resolver
   prefers it over the live rule so a chart agrees with the numbers beside it.

   **There is no column probe, and that is deliberate.** `aggregations` is created WITH the tables
   by migration 1819, so a database that has one has the other. A column-level probe briefly
   existed here for a follow-up migration that no longer exists, and it was the source of a silent
   incoherence — the worker's membership DELETE was gated on it while `ds_metric_statistics` was
   rewritten regardless. If a future migration adds a column to these tables, probe it on BOTH
   tables and make every statement that NAMES it conditional, not just the SELECT.
3. **It probes for its tables with `to_regclass`, and a failed lookup degrades rather than
   throws.** The API can start before migration 1819 runs, and a statement on a missing table
   inside the request's RLS transaction aborts it (25P02) and takes every later query of the
   request with it. Only a positive probe is cached. Any other lookup failure reads as "nothing
   grouped" **and logs at ERROR** with the panel or run it was for (v0.2.97.76). It was a WARN with
   no context before, which is how a trailing comma in the lookup SQL (`syntax error at or near
   "FROM"`, from v0.2.97.44) made every series picker list raw pods for weeks unnoticed. Inside the
   request transaction (`DB_ENABLE_RLS_ROLE=true`) each lookup runs under its own SAVEPOINT, **one
   at a time per transaction**: the Comparisons section reads two runs in a `Promise.all`, and
   interleaved savepoints fail RELEASE with 3B001. The one case that throws is a failed
   `ROLLBACK TO`, because the transaction is dead then. The unit spec mocks its queryable and cannot
   parse SQL; `src/test/rls/series-group-resolver-sql.spec.ts` runs every lookup against the
   migrated schema, as `perfana_app`, in preflight's RLS step.
4. **The ungrouped path keeps its SQL.** Every reader's statements were snapshotted before the
   change (`metrics.service.ungrouped-sql.spec.ts`, `report-data-fetcher.ungrouped-sql.spec.ts`);
   an ungrouped panel costs one extra indexed lookup against two small tables and nothing in
   `ds_metrics`. Update those snapshots only on purpose.
5. **A new raw reader has to call it.** The covered set is `getAvailableDashboards`,
   `getDistinctMetricNames` (and `getDistinctMetricSeries`, its `/ds-metrics/distinct-series` twin
   that also returns `series_groups` for the picker's badge, v0.2.97.43), `getMetricTimeSeries`, `findDSMetricsForPanel` (and through it
   `ds-metrics-comparison`), and the report fetcher's `getMetricsTimeSeries`. MCP reads those routes over HTTP and needs nothing. Readers of
   `ds_metric_statistics` (`getMetricTrends`, `getBaselineRunComparisonFromStatistics`, the Compare
   table, ADAPT) already see group names and must **not** expand them. `?members=true`
   on the metric routes returns the raw per-pod series for drill-down. SLO checks are the
   exception since v0.2.97.78: on a grouped panel the worker's `DataAggregator` judges the raw
   series, computed from `ds_metrics`, and reads a group row only for a single-metric re-evaluate
   scoped to one — see item 8 of "Series grouping happens at the statistics layer" in
   [apps/worker/CLAUDE.md](../worker/CLAUDE.md).

### A control group as a comparison baseline: one resolver, and a sentinel that is not a run

`CONTROL_GROUP_BASELINE` (`'control-group'`, `@perfana/shared/types`, v0.2.97.51) lets the
Compare card and the report's Comparisons section compare a run against its control group instead
of one run. `modules/metrics/control-group-baseline.ts` is the one place that finds the group and
reads its pooled `ds_control_group_statistics`; `MetricsService` (two new routes) and
`ReportDataFetcherService.getControlGroupComparison` both go through it. Five things to keep:

1. **The group is the one the latest `ds_adapt_conclusion` names**, falling back to the group keyed
   on the run's own id — the same group the Regressions section and the anomaly card describe.
   Neither table has an RLS policy or an org column the caller can be checked against, so every
   reader authorizes the CURRENT run first and reads the group only after; the report path reads
   it only once the run's own org-filtered statistics have answered.
2. **Pair on dashboard id, panel, series AND metrics source** (v0.2.97.52), not on the labels the
   run-vs-run path pairs on. ADAPT joins the control rows on `metrics_source_id IS NOT DISTINCT FROM` +
   panel + series (`sql-builder.ts`), so a series whose source changed since the group's runs (a
   renamed JMeter scenario is the known case) is "incomparable" there; leaving the source out of
   the key made the report and the card show a delta and a band for it. The dashboard id keeps two
   dashboards that share one source apart, which is why `loadControlGroupStatistics` ANDs both
   ids rather than letting the source win, and the web client sends both (a non-uuid dashboard id
   is dropped, since it names no dashboard). A control group shares the run's environment, which
   is also why `dashboardMap` is ignored with it.
3. **Never invent a baseline for an unpooled series.** URL panels and the synthetic "All
   aggregated" series have no pooled rows; `getAggregatedSeriesRows` and `getUrlComparison` take
   a `null` baseline run for this and emit the current value with an empty baseline. That is only
   shown beside series that DO pair — see item 5.
4. **The sentinel is stored in `compare_filter_presets.baseline_test_run_id`.** `baselineRunOf`
   keeps it out of the run access checks, the org-inheritance parent lookup and the
   release/annotations enrichment. A new reader of that column that treats it as a run id
   reintroduces a 404 on save for every non-admin.
5. **`getControlGroupComparison` has two empty answers, one rule, and the renderer words them
   apart** (v0.2.97.52). `null` means there is nothing to show at all (the run has no statistics for the
   source; the group is never read then). An empty `rows` list means there are rows but not one
   has a baseline: the selection holds only unpooled series, the group's `control-group-statistics`
   stage timed out, or its rows are under another source. Every exit goes through the same
   `answer()` check. Returning baseline-less rows instead counts every one "within range" (the
   renderer's rank-0 branch), which a stored CI report keeps forever. A partly paired section keeps
   its unpaired rows, as run-vs-run does.

### Series grouping rules: who may write them, and what apply does

`modules/series-grouping/` (v0.2.97.43) holds the rules API: CRUD with copy-to-other-workloads
(`series-grouping.service.ts`), and preview, suggestions, apply and status
(`series-grouping-insights.service.ts`). Five decisions in it are easy to undo:

1. **Two capability checks, both after the 404 scoping.** Creating, editing or deleting a rule
   needs `benchmark:manage` in the rule's organization, because a rule changes ADAPT verdicts the
   way an SLO does (org admins and members; not viewers). `POST /series-grouping-rules/apply` needs
   `test-run:update` on the target run, exactly like the analysis-window apply:
   `partitionWritableCompletedRuns` skips every run outside the target's (organization, team) on
   the premise that the caller proved write permission on that pair, and this check IS that proof.
   An `api-key:` principal passes both, as in `TestRunsMutationService`.
2. **A rule's organization comes from its application dashboard**, which must belong to the named
   system AND environment and is authorized before it is inherited. Application dashboards are per
   system and environment, shared by its workloads, so a copy to another workload of the same
   environment keeps the dashboard id; a copy to another environment resolves it by `dashboard_uid`
   AND `grafana_instance_id` and refuses an ambiguous match (`take: 2`). A copy never overwrites an
   occupied slot, and one that loses a race rolls back to a SAVEPOINT inside the RLS transaction.
3. **Apply truncates; the analysis window refuses.** `scope: 'recent'` keeps the 100 most recent
   completed runs, where the analysis-window bulk apply refuses past 100. Partial application is
   safe here: an unrecalculated run contributes NO group row to a baseline rather than a wrong one.
   A still-running target is reported `running` and not enqueued — its own analysis applies the
   rule on completion — while its baseline runs are.
4. **Nothing in preview, suggestions or status reads `ds_metrics`.** Names come from
   `ds_metric_statistics`, the membership table and `ds_control_group_statistics`. Every statement
   is asserted against `\bds_metrics\b` in the specs.
5. **Baseline runs come from the latest ADAPT conclusion's `control_group_id`**, not
   `details.controlRuns` (written only for a failed baseline aggregation). A run with no conclusion
   falls back to the workload's five previous completed runs; a conclusion with an EMPTY control
   group answers `[]` rather than inventing a baseline ADAPT never used.
6. **`aggregations` is REQUIRED and non-empty, and the service canonicalises rather than
   re-validating.** The DTO carries `@ArrayNotEmpty`, `@ArrayUnique` and a per-element `@IsIn`
   against `SERIES_GROUPING_AGGREGATIONS`; `ck_series_grouping_rules_aggregations` repeats both
   halves in SQL. `ruleFields` then runs `normalizeAggregations` — known values only,
   de-duplicated, canonical order — and throws a 400 if nothing survives, because the rule hash is
   taken over this list and decides whether a run reads as stale, so the order the checkboxes
   happened to be ticked in must not change it. The same function runs on the web side, so the
   dialog and the API cannot disagree about what a rule will emit. An empty list is refused rather
   than defaulted: a rule that emits nothing would still exclude its panels from the main
   statistics statement, so the panel would lose every series instead of keeping its pods.
7. **All three of preview, suggestions and status probe `groupingTablesPresent` first.** The API can
   start before migration 1819 runs — nothing orders them, no service declares
   `depends_on: perfana-migration` — and a statement on a missing table inside the request's RLS
   transaction aborts it (25P02) and takes every later query of the request with it. `preview` went
   straight to `series_grouping_rules` and `ds_metric_series_groups` until v0.2.97.43, so an
   un-migrated deploy 500'd the grouping dialog's first request instead of previewing against a run
   that simply has no grouping yet. Only a positive probe is cached.
8. **`sg:alignment` has no threshold in SQL, so `loadAlignment` must filter like `loadMisaligned`.**
   Both return every group of two or more members with a non-null `avg_members`; the threshold is
   applied in JavaScript on the rounded value, because `avg_members` is a `REAL` and `1.2`
   round-trips as `1.2000000476837158`, so a SQL `< 1.2` would call the threshold itself misaligned.
   The dialog renders each `alignment` entry as a warning that the members report at different
   timestamps — so an unfiltered list accuses every healthy group, printing "3.0 per timestamp"
   inside a sentence claiming the values are mostly single pods. Fixed in v0.2.97.43; the preview
   spec's cases fed only 1.1 and 1, which is why it shipped.

Suggestions log one line per served suggestion (`series-grouping suggestion <run> <dash>/<panel>
preset=… matched <b>% -> <a>% incomparable=<n>`) and rules carry `origin`; together they are how
`SUGGEST_MAX_MATCHED_BEFORE` / `SUGGEST_MIN_MATCHED_AFTER` get tuned (design Decision 5). The test
helper for the insights specs lives in `src/test/`, which the build excludes — beside the module it
was compiled into `dist`.

### A profile series grouping rule is provisioned per workload and followed while unedited

`/profiles/:id/dashboards/:dashboardId/grouping-rules` (v0.2.97.77, `profile-series-grouping.*` in
`modules/profiles/`) stores rules on a profile dashboard in `profile_series_grouping_rules`
(migration 1826). grafana-sync's `GroupingRuleProcessorService` writes them into
`series_grouping_rules` per application dashboard built from the template (`template_dashboard_uid`,
the same lookup profile SLOs use) and per run workload. Seven things to keep:

1. **Ownership is `updated_by IS NULL`**, the profile-SLO rule. Provisioned rows are written with
   `created_by = 'system:profile'` and no `updated_by`; every save through `/series-grouping-rules`
   stamps the user, which detaches the row for good. Do not key ownership on `origin = 'profile'`:
   origin stays `profile` after a hand edit, which is how the system page labels it *edited*.
2. **`profile_rule_id` has no foreign key on purpose.** A SUT export carries the column; an FK would
   reject the import wherever that profile rule does not exist. The API therefore deletes owned rows
   itself — on a rule delete, a profile-dashboard delete and a profile delete (profile dashboards
   key on the profile's NAME with no FK and outlive it) — always BEFORE the profile rows go, because
   `deleteOwnedProvisionedRules` finds them through `profile_series_grouping_rules`.
3. **Both sides write.** The API carries an edit immediately (`propagateToProvisionedRules`), and
   every auto-config pass re-syncs owned rows from the profile rule with an `ON CONFLICT ... DO
   UPDATE WHERE profile_rule_id = EXCLUDED.profile_rule_id AND updated_by IS NULL`, so an edit the
   API's statement missed still lands. Both write only a difference.
4. **A slot is never taken over.** A hand-made rule, or another profile's rule, already on the slot
   wins; with two profile rules for one slot the first provisioned keeps it rather than the two
   taking turns on every pass.
5. **Both write paths pin the organization**, even though grafana-sync already only matches a
   profile inside its own organization: `profile_rule_id` is not trustworthy on its own once a SUT
   import has carried it across environments.
6. **grafana-sync writes the rule's fields from the table, never from its pass-start copy, and the API
   deletes rules before their copies.** The upsert is `INSERT ... SELECT ... FROM
   profile_series_grouping_rules r JOIN profile_grafana_dashboards d ... WHERE r.id = $5 AND r.enabled
   AND d.dashboard_uid = $9 FOR SHARE OF r, d`; every API delete path removes the profile rules first
   and then their copies `WHERE profile_rule_id = ANY(<ids collected beforehand>)`. Together that closes
   the race: a racing insert waits on the locked rule and then copies nothing, or committed first and
   is seen by the later DELETE (verified with two live sessions: the insert blocked ~4 s, wrote 0 rows,
   left 0 copies). Reverse either half and a pass can create a copy whose `profile_rule_id` no delete
   finds again (no FK), still applied by the worker. `d.dashboard_uid = $9` also drops a rule re-pointed
   after the pass looked its template up, and `r.enabled` keeps a disabled rule from taking slots.
7. **Roll the migration out before the API.** `SeriesGroupingRule` now declares `profile_rule_id`, so an
   API on this version against a database without 1826 fails every `/series-grouping-rules` read with
   `column "profile_rule_id" does not exist` (same shape as #63). grafana-sync tolerates the missing
   table (42P01 reads as "no rules"); the API does not.

A profile rule's panel is fixed after create, like a workload rule's slot. Re-pointing its profile
dashboard at another template (`updateDashboard` with a new `dashboardUid` **or `grafanaLabel`**, since
a uid is unique only within one Grafana) deletes its unedited
copies and **disables its panel-scoped rules**: their ids were picked from the old template, and
provisioning them blind would group an unrelated panel on the new one (as a retargeted profile SLO is
disabled). All-panels rules stay enabled. Changing a rule changes no
stored statistics: a run reads as stale in its anomaly card and is regrouped on its next
recalculation, exactly as after a hand edit.

### `hasData` probes one index per dashboard, and that inverted when the index landed

`filterToDashboardsWithData` narrows a page of application dashboards to the ones
`ds_metric_statistics` has rows for. It backs `?hasData=true`, which every metric picker sets.

It used to be `SELECT DISTINCT application_dashboard_id ... WHERE application_dashboard_id =
ANY($1::uuid[])`, deliberately avoiding a per-dashboard probe because no index led with that
column. Measured on production 2026-10-06 (1,231,739 rows / 1613 MB):

```
Parallel Index Only Scan using uniq_ds_metric_statistics
  rows=110263 loops=3   Rows Removed by Filter: 300317   Heap Fetches: 213726
  Buffers: shared hit=235391                          932 ms (warm)
```

and over that day, 220 calls at a 1932 ms mean and 628,633 blocks read. The API log for the same
day has the endpoint at 10,663 ms and 23,604 ms with two client aborts at 11,229 ms and 5,483 ms.

Migration 1814 adds `idx_ds_metric_statistics_app_dashboard (application_dashboard_id)`, which
inverts the choice: the DISTINCT form must read every matching entry before deduplicating, while a
probe stops at the first row per id. The query is now `unnest($1::uuid[])` + `EXISTS` — `unnest`
rather than `= ANY` because the ids have to be rows for the planner to drive a semi-join off them.

Four things worth keeping straight:

1. **The two halves may land apart, and that is survivable by design.** Without the index the
   planner takes one bounded pass, never 148 table scans — a hash semi-join over a sequential scan
   on PG15 (what `docker-compose.infra.yml` pins), a nested loop of btree skip-scans on PG18
   (25.6 ms measured, against the DISTINCT form's 287 ms on the same data). On PG15 that fallback
   reads the whole 1258 MB heap per picker open, which is the cache-eviction shape of issue #34 —
   permanent, not transitional, on a deploy that skips the migration runner.
2. **The lock discipline is 1809's, not 1807's, and this is the part to copy.** 1807's "plain
   CREATE INDEX, the table is small enough" does not transfer: `ds_metric_statistics` is held for up
   to `AGGREGATION_STATEMENT_TIMEOUT_MS` (540 s) by a running aggregation, `CREATE INDEX` needs
   SHARE against the pipelines' ROW EXCLUSIVE, and Postgres' lock queue is FIFO — so an unbounded
   wait parks a SHARE request in front of every writer behind it, for minutes, with the batch
   transaction open. Nothing stops the worker during a migration: no service declares
   `depends_on: perfana-migration`. 1814 uses 1809's plpgsql retry (3 s `lock_timeout`, 10
   attempts) on `up()` **and** `down()`; a DROP needs ACCESS EXCLUSIVE, which stalls readers too.
   None of 1813's per-chunk machinery applies — this table is not a hypertable.
3. **Not a covering index on purpose.** A first-row-only semi-join does ~148 heap visibility checks
   against the 213,726 heap fetches that made the old plan slow, so `INCLUDE` would buy nothing.
   It also closes a missing foreign-key index: `FK_30d5e9b699656dce6b211718780` had no leading one,
   so every `application_dashboards` delete scanned 1.2 M rows to verify the constraint.
4. **A `ds_metric_statistics` row proves an analysis MEASURED the dashboard, not that a picker
   reads that table.** The pickers read `ds_metrics`, Grafana JSON or Dynatrace. The docblock used
   to claim otherwise. One consequence of the proxy: during a running test only
   `upsertPerfTestStatistics` has written there, so `hasData=true` transiently hides Grafana and
   Dynatrace dashboards whose series `/ds-metrics/available` would happily return.

The client half of the same dialog — and why `metric_names` is now a contract field — is in
"The series cascade reads its series from the panel list" in [apps/web/CLAUDE.md](../web/CLAUDE.md).

### The errors endpoint's `sample_url` is a key the client sends back, so it must not be normalised

`GET /test-runs/:id/errors` groups `requests_error` rows and hands each group a `url`. That value
is not display text — the web client sends it straight back as the `url` query param of
`GET /test-runs/:id/error-analysis/details`, whose `WHERE` matches `url` **exactly**. Any
transform on the way out is a guaranteed zero-row lookup on the way back.

Until v0.2.96.17 the group query selected `LOWER(eg.sample_url) as sample_url`, so every error on
a mixed-case URL produced a drill-down click that returned `[]` — an empty dialog with nothing in
the log. It was also the worst query shape available: `ORDER BY time DESC LIMIT 10` cannot stop
early when nothing matches, so the miss costs a full scan of the run's errors for that sampler.

Three things to keep straight in that same `SELECT`
(`services/test-runs-performance-query.service.ts`, the error-groups CTE):

1. **`normalized_url` and `url_pattern` stay lowercased.** They are grouping keys the client only
   ever displays, and the lowering is what makes the grouping case-insensitive.
2. **`sample_url` stays raw.** It is the sample row's own URL, the one `/error-analysis/details`
   stored. `test-runs-performance-query.service.spec.ts` asserts the raw form (mutation-verified:
   re-adding `LOWER()` fails it), so the guard is the spec, not the comment.
3. **`sample_response_data` has had no web consumer since v0.2.96.17** — the drill-down fetches
   bodies from `/error-analysis/details` on demand instead. It is still selected because it is a
   documented response field of a public REST endpoint; dropping it and its Swagger schema is
   filed in TODOS.md.

The general rule this is an instance of: when one endpoint's response field is another endpoint's
exact-match lookup key, the two ends are a contract. Normalise for grouping in a separate column,
never in place.

### Graph presets are scoped by their series' dashboards, and `findAll` alone is half a fix

`graph_presets` rows are owned resources, but the module had two independent scoping holes
until v0.2.96.27. Both are worth reading before touching any list-and-by-id service pair.

**1. `isGlobal` means "all runs of this system and environment", not "all systems".**
`findAll`'s old SUT arm was `tr.system_under_test_id = … OR preset.testRunId IS NULL`, and the
save dialog defaulted to Global with no run id — so every global preset was every preset, and
they showed on every system. The owning system is now derived from the preset's **own first
series' `dashboardId`**, matched against `application_dashboards` for that SUT and
environment. Four details are load-bearing:

- **The subselect is uncorrelated on purpose.** As a correlated `EXISTS` it re-ran per preset
  row, and `application_dashboards` carries an RLS SELECT policy backed by a plpgsql function
  — so the function ran once per (preset x dashboard) pair. Uncorrelated, Postgres hashes it
  once.
- **Derived, not stored, so it survives the run being pruned.** `test_run_id` has no foreign
  key and a test-run delete leaves it dangling.
- **`ad.id` is compared as text** (`IN (SELECT ad.id::text …)`). A legacy row whose
  `dashboardId` is not a uuid would make a `::uuid` cast throw for the whole query instead of
  simply not matching.
- **A preset whose first series' dashboard was deleted drops off the list** while staying
  reachable by id. That is the accepted trade; the alternative is a stored column that
  nothing keeps in sync.

`workload` is deliberately **not** part of the scope any more, and the non-global arm is an
exact `preset.testRunId = :testRunId`. A "Test Run Specific" preset therefore appears on that
run only — it used to appear on every run of the same SUT, environment and workload, which is
not what the option said.

**2. Filtering `findAll` by organization does not close a tenant leak.** The bare
`GET /api/graph-presets` (no `testRunId`) returned every `is_global` preset in the database —
other tenants' preset names, descriptions, dashboard labels and metric names — because the
SUT block only runs when a run id is supplied. But the by-id routes were just as open:
`findOne` served any global preset to any tenant, and `update`/`remove` authorized on `userId`
alone. **There is no RLS backstop here**: `DB_ENABLE_RLS_ROLE` defaults to `'false'` and is
set in none of the shipped compose files.

The shape that fixes it, and the one to copy:

- Every route resolves `accessibleOrgIds` once via `withOrgFilter` (`null` = global admin) and
  passes it to the service. The controller's old `resolveIsAdmin` collapsed that to a boolean
  and threw the list away.
- `accessibleOrgIds` is a **required** parameter on `findAll`, not optional. As an optional
  one, a forgotten argument silently restores the cross-tenant behaviour with no type error
  and no log line.
- The by-id guard (`assertTenantAccess`) answers **404, not 403**, for a preset outside the
  caller's organizations. A 403 confirms the id exists, which is itself a cross-tenant
  disclosure.
- A non-admin with an empty org list returns `[]` early — `IN (:...orgs)` on an empty array is
  rendered `IN ()`, a syntax error rather than an empty result.
- **`create` authorizes the caller-supplied `testRunId` before inheriting its org.** Run ids
  are human-readable and routinely pasted into CI logs and chat; without the check, naming
  another tenant's run writes a preset into their organization, and `isGlobal: true` then puts
  attacker-chosen name, description and series into their list. It refuses with the same
  "Test run not found" message rather than confirming the run exists.

**`testRunId` is now required on create and absent from update.** `UpdateGraphPresetDto` is
`PartialType(OmitType(CreateGraphPresetDto, ['testRunId']))`, so a preset can never change
which system it belongs to and `organization_id`/`team_id` stay consistent with the run it was
created from. Re-scoping is a delete and a re-save. Two traps the new `PATCH /graph-presets/:id`
(v0.2.96.27) had to handle:

- **`PartialType` + class-validator's `@IsOptional()` skips `null` as well as `undefined`.**
  `{"name": null}` passes the pipe, and an apply block keyed on `!== undefined` writes NULL
  into a NOT NULL column — a 500 carrying raw Postgres text. `name`, `seriesConfig` and
  `isGlobal` reject an explicit null; `description` is nullable, so a null legitimately clears
  it.
- **`isGlobal: false` on a legacy preset with no `test_run_id` is refused.** `findAll`'s
  non-global arm is `preset.testRunId = :testRunId`, so narrowing such a preset matches no arm
  on any run: it vanishes from every list, and since `testRunId` is not updatable the user
  could never undo it through the API.

`trends-presets` follows the shape above since v0.2.97.201, which also added
`PATCH /trends-presets/:id`. Its time range is updated as a whole:
`time_range_unit` must accompany any other `time_range_*` field, and a null unit clears it.

Client side, see "A graph preset's scope is a flag, not a missing `test_run_id`" in
[apps/web/CLAUDE.md](../web/CLAUDE.md) — in particular the rule that an upsert must match on
owner, because `findAll` legitimately returns other people's global presets.

### A report's SLO ACTUAL column reads the targets, not `panel_average`

`check_results.panel_average` means two different things depending on a sibling column, and only
one of them is a statement about the check. `DataAggregator` (`apps/worker/src/pipelines/checks/`)
ends with:

```ts
if (benchmark.average_all) {
  panelAverage = values.length > 0 ? values.reduce((a, b) => a + b, 0) / values.length : null;
} else if (values.length > 0) {
  panelAverage = values[0];          // the FIRST target of an unordered query
}
```

`average_all: false` — the default for every UI-created SLO, and `false` on every
`check_results` row on the dev database — judges each transaction separately, so there is no
single actual value and the column holds an arbitrary one. A Transaction Error Rate SLO that
failed on two transactions at 4.92 % and 6.56 % printed its first transaction's `0` next to a
FAIL badge: a report contradicting itself in adjacent columns, permanently, because a generated
report is stored.

`SloRenderer.worstTargetValue` therefore derives the number from `targets`, and it is keyed on the
**verdict, not on `average_all`**:

- a **failed** check shows its worst failing target (`Math.max` for a lower-is-better operator,
  `Math.min` for higher-is-better);
- a failed check with **no** failing target is one where the panel average is what failed, so
  `panel_average` is the right number;
- a **passing** per-target check shows the target closest to the threshold, so the row stays
  informative, while a passing averaged check keeps its mean.

The verdict drives it because `RequirementChecker` fails the whole check when **any** target fails
and does not consult `average_all` to do so — its target loop has no `average_all` guard, and the
panel-average comparison at `RequirementChecker.ts:143` is only an *additional* failure source. So
an averaged check can carry a FAIL that its own comfortably-passing mean does not explain (`1.5`
beside `Average value should be less than 2`), which is the same contradiction in the other half
of the table. Gating the fix on `average_all` leaves that half broken; a spec case pins it.

Five things that have to stay true:

1. **The SELECT has to carry `cr.average_all`.** It only steers the *passing* side now, but
   without it the field is `undefined`, which reads as "averaged", and a passing per-target check
   silently goes back to showing an arbitrary target — no error, nothing logged.
   `report-data-fetcher.service.spec.ts` asserts the emitted SQL text contains `cr.average_all`
   for exactly that reason (the same guard shape as the `sample_url` assertion in
   `test-runs-performance-query.service.spec.ts`). A FAILED check does not consult the column at
   all, so the headline fix survives that regression.
2. **Only targets the checker judged may be scanned.** `targets` is wider than the set the verdict
   came from, in two ways that each carry a real number a max/min would happily pick:
   `RequirementChecker` reports a series excluded by the SLO's `match_pattern` with
   `meets_requirement` NULL, and gives a Trend series below the correlation floor
   `meets_requirement: true` with `weak_trend`, which `DataAggregator` deliberately leaves out of
   `values` ("an unjudged value must not tip an `average_all` verdict"). Print either and you get
   the same self-contradiction inverted — a PASS row showing a value far past its threshold.
   `wasJudged()` is the filter; `SloCheckTarget` declares the flags so the renderer can see them.
3. **`is_artificial` is deliberately NOT filtered.** It is `DataAggregator`'s `stat.is_constant`,
   which also matches a real series that simply never varied, and the aggregator averages those.
   Excluding it here would invent a divergence from `panel_average` rather than close one.
4. **`renderFailingTargets` sorts worst-first.** It caps the breakdown at 20 rows, so without
   a sort the value the ACTUAL column prints frequently lands in the `and N more` tail and a
   reader cannot tell a truncated list from a wrong number. An Apdex score is higher-is-better, so
   its worst failing target is its lowest.
5. **The operator is normalised before matching.** `benchmarks.requirement_operator` is
   `character varying` with no CHECK constraint and no DTO allowlist, and the authority on which
   spellings an SLO can carry — `evaluateRequirement` in
   `apps/worker/src/pipelines/checks/requirement-operator.ts` — does `.trim().toLowerCase()`
   first. Match it raw and a padded or upper-case spelling the worker judged fine falls to
   `default`, and this column silently reverts to `panel_average`.

That operator table is now a third copy in the tree (the worker helper, this file's
`operatorLabels`, and `operatorDirection`), and `apps/api` cannot import from `apps/worker`. If a
fourth appears, move the vocabulary to `packages/shared` or add a drift spec in the
`test:chart-tokens` mould rather than hand-syncing it again.

An operator with no ordering (`eq`/`ne`) has no "worst", but a *failing* target's value is still
honest where the arbitrary first one is not — an "≠ 26.25" check that failed did so at 26.25. It
picks the failing value **furthest from `requirement_value`** rather than the first one: `eq`'s
failing targets are every value that is not the threshold and differ arbitrarily, so `failed[0]`
would be the same arbitrary-first-element defect in a smaller pool. On the passing side it falls
back, because picking among equals would just reinvent `values[0]`.

Three boundary rules that are easy to undo, all of them because `targets` is **jsonb** and
TypeScript cannot enforce `SloCheckTarget` across that boundary:

- **Target values are coerced, not type-checked.** `Number.isFinite('4.92')` is false while the
  breakdown's sort coerces and `formatValueWithUnit` parseFloats — a strict check made the three
  layers disagree, and a row whose values are strings fell back to the arbitrary `panel_average`
  while the breakdown printed the real numbers directly underneath it.
- **`wasJudged` tests for an explicit boolean**, not `!== null`. A target missing the key would
  otherwise read as judged on the passing branch while the failing branch's `=== false` could
  never admit it: one object, two classifications in one method.
- **`escapeHtml` gets `String(t.target ?? '')`.** It calls `.replace`, so a numeric or object
  target name throws, and `report-html-compiler` catches per section at **warn** — the whole SLO
  section of a stored report becomes an error placeholder with no error-level log line.

Known residue, deliberate: the column now carries three different statistics across rows of one
table (worst failing target, closest-to-threshold target, panel average) with nothing marking
which, while the Requirement column still says "Average value should be less than …". For a FAIL
row on an averaged check the mean itself appears nowhere in the report, so "the mean passed, one
series failed" is not reconstructible from the artefact. Labelling it was considered and declined
for v0.2.97.24; see TODOS.md under Reports.

Unchanged by all of this: an Apdex check short-circuits before the column (its table has no
ACTUAL column at all), and a passing averaged check still shows `panel_average`, where it
genuinely is the actual value. **A report generated before v0.2.97.24 keeps its old number** — the HTML is
stored, so it has to be regenerated.

### A parent-side foreign-key check is a scan per child, and the SUT cascade pays it per row

`DeleteSystemUnderTestHandler` deletes a system in seven phases inside one transaction. On
2026-10-23 that timed out in production on a system with **no test runs at all** — phases 1-4
logged nothing, and all 300 s of a 300,966 ms request went into phase 5:

```
11:09:23  Starting cascade deletion for system under test "Polis"
11:09:24  Deleted 20 rows from ds_compare_config
          query failed: DELETE FROM application_dashboards WHERE system_under_test_id = $1
          error: Query read timeout
11:14:24  SlowRequest DELETE /api/systems-under-test/97e75ab9… 500 300966ms pool=20/20idle/0waiting jobs=none
```

The cost is not the rows deleted. For each deleted parent row Postgres runs
`SELECT 1 FROM <child> WHERE <fk_col> = $1 FOR KEY SHARE` against **every** referencing table,
and a child with no index leading on that column answers with a full scan. Three of the
cascade's parents had unindexed children (dev database, 2026-10-23):

| parent | deleted in | children with no leading index |
|---|---|---|
| `application_dashboards` | phase 5 | 10 of 13 |
| `benchmarks` | phase 6 | 2 |
| `metrics_sources` | phase 6, **last** | 17 of 17 |

So indexing only the `application_dashboards` side moves the identical timeout into phase 6.
Migration 1816 adds 18 indexes, covering every child whose size scales with runs x dashboards
x panels x metrics — plus one reached a level down, since `ds_compare_config` is itself CASCADE
from `application_dashboards` and so its own children are probed as well
(`pending_ds_compare_config_changes`, 250 calls for one 24-dashboard system). The 14 remaining
gaps in the schema are deliberately left alone: `benchmarks`, `application_dashboards`,
`dynatrace_queries`, `dynatrace_entity_mappings`, `provisioned_template_ds_compare_configs`,
`tracing_services`, `teams`, `systems_under_test` and both filter-preset tables are bounded by
human action — tens to hundreds of rows, microseconds to scan, and an index there is write
overhead bought for nothing.

Measured on the dev database (326,160 `ds_metrics` rows, 24 dashboards) as the per-trigger
timings of `EXPLAIN (ANALYZE) DELETE FROM application_dashboards WHERE system_under_test_id = …`:

| | total | ds_metrics FK | ds_adapt_results FK |
|---|---|---|---|
| before | **582.022 ms** | 543.7 ms across **three** trigger firings (root + one per chunk) | 12.675 ms |
| after | **15.324 ms** | gone (1817) | 2.573 ms |

93% of the old cost was one constraint, counted once per chunk. That is the number to scale:
production's `ds_metrics` is far larger and has far more chunks, each compressed one
ColumnarScanning every row.

Find the remaining gaps with:

```sql
SELECT c.confrelid::regclass, c.conrelid::regclass, a.attname
FROM pg_constraint c
JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1]
WHERE c.contype = 'f'
  AND NOT EXISTS (SELECT 1 FROM pg_index i
                  WHERE i.indrelid = c.conrelid AND i.indkey[0] = c.conkey[1]);
```

**`ds_metrics` cannot be fixed with an index, and its two FKs were dropped instead**
(migration 1817). Four things about that, each measured rather than reasoned:

1. **TimescaleDB clones each FK onto every chunk, and each clone installs its own pair of
   parent-side RI triggers on the referenced table.** Verified in `pg_trigger`: a two-chunk dev
   `ds_metrics` puts four extra triggers on `application_dashboards`. The probe count therefore
   grows with the chunk count, forever, and `ds_metrics` has no retention policy.
2. **An index on a column outside `compress_segmentby` is created on the compressed chunk and
   never used.** `compress_segmentby` is `test_run_id`, so `application_dashboard_id` lives
   inside the compressed payload. Reproduced on a throwaway hypertable of the same shape:

   ```
   Custom Scan (ColumnarScan) on _hyper_21_26_chunk x
     Vectorized Filter: (pid = '0000…'::uuid)
     Rows Removed by Filter: 1000          <- every row, index ignored
     ->  Seq Scan on _hyper_21_26_chunk_compressed
   indexes on chunk: …_time_idx, …_pid_idx  <- present and unusable
   ```

   On production everything older than two days is compressed, so that is nearly the whole
   table, scanned once per deleted parent row, per FK.
3. **The FK was genuinely enforced over that compressed data** — the parent DELETE is refused
   when the only referencing rows are compressed — so the probe really does read it. What is
   given up is the guarantee that no `ds_metrics` row points at a deleted dashboard or metrics
   source. Severity is low: every read filters by an id that came from a live row, so an orphan
   is invisible rather than wrong, and uuids are not reused.
4. **Nothing read the FKs for anything else.** Both are `NO ACTION` on delete and update. No
   code treats their 23503 as a signal — the 409 handlers in `grafana-dashboards.service.ts`
   are for `grafana_dashboards <- application_dashboards`, and
   `ApplicationDashboardsService.remove` pre-deletes `ds_metrics` to **avoid** the violation
   rather than to rely on it. `requests_raw`, `transactions`, `virtual_users` and
   `requests_error` carry no FKs at all; `ds_metrics` was the only hypertable with any, which is
   the strongest argument they were an artefact of the `@ManyToOne` on `DsMetrics` rather than a
   decision. Those two decorators are gone, with a comment in the entity, so nobody restores the
   FKs by writing a relation.

One planner consequence: Postgres uses foreign keys for join-selectivity estimation, so
estimates for `ds_metrics ⋈ application_dashboards` change. Nothing joins them in a hot path,
but a plan regression there would point here. `down()` re-adds both `NOT VALID` — a plain
`ADD CONSTRAINT` validates by reading the whole hypertable under ACCESS EXCLUSIVE.

**A dashboard delete leaves its `ds_metrics` rows behind, on purpose (v0.2.97.120).**
`ApplicationDashboardsService.delete` used to issue `DELETE FROM ds_metrics WHERE
application_dashboard_id = $1`, a predicate on neither the segmentby key nor the partitioning
column (root issue #23). Once the FK was gone it was optional, and in production it failed every
delete of a dashboard with collected data: `tuple decompression limit exceeded by operation`
(53400, 499,546 tuples against `timescaledb.max_tuples_decompressed_per_dml_transaction` 100,000).
The orphans are unreachable and cost only disk; reclaiming them is the sweep filed in TODOS.md
("ds_metrics orphans"). Do not restore the dashboard-keyed DELETE, and do not raise the limit to
make it pass.

### SUT deletion is queued, not awaited

`DELETE /api/systems-under-test/:id` answers **202** and carries the state on
`systems_under_test.deletion_status` (migration 1818), exactly as test runs and application
dashboards already do. `SystemUnderTestDeletionProcessor` runs the cascade at concurrency 1.

Three things that matter:

- **The old inline version was bounded only by the client.** `query_timeout` is 300000 ms
  (`packages/shared/src/config/typeorm.config.ts`), and when node-postgres gives up it
  **destroys the connection while Postgres keeps executing the statement** — hence a 500 with
  nothing deleted and a transaction nobody is waiting for. 1816 and 1817 make the cascade fast;
  they do not make it bounded. A system with hundreds of runs issues five hypertable DELETEs
  per run plus every other phase.
- **The synchronous fallback is development-only, by construction.** The processor throws at
  boot when Redis is unreachable and `NODE_ENV !== 'development'`, so production cannot
  silently take the path back to the 300 s hang.
- **`deletion_status` must be projected by hand into `/config/systems`.**
  `getSystemsSummary` builds its own object rather than returning the entity, so a new column
  does not reach the systems list on its own — which is how the badge would quietly stop
  rendering.

**Who may delete is `sut:delete`, org-admins only** (v0.2.97.137). Before that the route ran only
`findOne`'s visibility check, so every org-member and org-viewer who could see a system could wipe
its whole test-run history. `SystemsUnderTestService.findOneForDelete` gates both `DELETE :id` and
`GET :id/delete-preview`: visibility first (404, so a 403 never confirms an id), then the
capability in the system's organization (403), before anything is queued. API keys are exempt, as
in `TestRunsMutationService`. Note this is stricter than a single test-run delete, which is gated
on `test-run:update` and so open to org-members — `test-run:delete` exists but is not enforced.

`remove` is idempotent: a system already `queued` or `deleting` returns 202 without enqueuing
again, and a `failed` one is deliberately re-queueable. `DELETE /test-runs/:id` and
`/test-runs/bulk-delete` follow the same rule since v0.2.97.137 (`isDeletionInFlight`); before it
they treated `failed` as in flight and a failed run could never be retried. Both queues use
`removeOnFail: true` for that reason, and `TestRunDeletionProcessor.addJob` also removes a stale
failed job left by a deploy that still retained them. `systems-under-test.controller.spec.ts`
pins all three arms (mutation-verified: narrowing the in-flight guard to `'queued'` alone fails
the `deleting` case).

### A raw-hypertable read takes a lock per chunk, and the window has to be fetched first

A query on `requests_raw`, `transactions`, `requests_error` or `virtual_users` that filters on
`test_run_id` alone locks **every chunk** of the table, plus every compressed twin, plus the
indexes on both — ~11 relation locks per chunk, whatever the result set is. With the daily
chunks migration 1815 introduced and no retention policy on any of the four, that count grows
~365 per table per year, forever. Measured on the dev database against a 2.5 M-row run,
counting `pg_locks` inside the transaction:

| Form | Relation locks |
|---|---|
| `WHERE test_run_id = $1` | **136** |
| `+ time >= $2 AND time <= $3` (literals or bind params) | **21** |
| `+ time` bounds read via a **subquery** on `test_runs` | **150** |

**It is a trade, not a free win, and which way it goes depends on the query's shape.** A
bound costs TimescaleDB the `VectorAgg` push-down that answers a simple aggregate off the
compressed batch headers, and forces the `time` column off disk to apply the filter. Measured
on the same run, identical results:

| Shape | Unbounded | Bounded | |
|---|---|---|---|
| `count(*)` over the whole run | 8,562 buffers / 10.9 ms | 16,161 / 179.7 ms | **1.9x worse** |
| `SELECT DISTINCT transaction_name` | 16,174 buffers | 23,733 | **1.5x worse** |
| `ORDER BY time DESC LIMIT 10`, hit | 2,347 buffers / 2.8 ms | **5 / 0.016 ms** | 470x better |
| the same, miss | 9,404 buffers / 75 locks | **131 / 15 locks** | 72x better |

So a selective read gets whole-chunk exclusion and wins enormously; a whole-run aggregate pays
~1.5-1.9x the buffer reads. `shared_blks_read` is the exact axis issues #9 and #34 identify as
what collapses the buffer cache for everything else, so this is not nothing — it is accepted
because the lock growth is an unbounded hard failure and this is bounded degradation. **Shipped in v0.2.97.27 for the aggregate shapes only:** `snapBoundsToChunks` widens the window
outward to the boundaries of the chunks it already overlaps, which lets the planner drop the qual
on a fully covered chunk. Measured on the same `count(*)`: 8,513 buffers against 16,186 padded and
8,562 unbounded — better than before the bound existed — with the lock set unchanged at 21.

Three things about it that are not obvious, each of which cost a measurement to learn:

- **The interval cannot be computed, it must be read from the catalog.** `requests_raw` reports a
  1-day `chunk_time_interval` while its pre-1815 chunks are still 7 days wide. A bound snapped
  with the current interval covers none of those: measured 16,161 buffers, no better than not
  snapping. Any table whose interval was ever changed has mixed widths.
- **The snapped end must be half-open.** A chunk's range is `[start, end)`, so snapping to
  `range_end` and comparing `<=` reaches one instant into the next chunk and takes its locks:
  32 against 21. `AnalysisBounds.endExclusive` exists for this and `timeBoundsSql` honours it.
- **It belongs on aggregates only.** The catalog lookup is ~3 ms: 1.7 % of a 180 ms whole-run
  scan, and 200x the cost of the 0.016 ms selective reads elsewhere in these files, which are
  already 470x better from plain chunk exclusion. Four sites use it; the rest must not.

The end of that road is a hard `out of shared memory`, not degradation: the shared lock table
holds `max_locks_per_transaction × (max_connections + max_prepared_transactions)` entries, and
three concurrent year-old join queries exhaust the 25,600 a `max_connections = 100` deploy gets.
Migration 1815 warns about the sizing; a `time` bound is what removes the growth.

**The obvious refactor makes it worse — read the third row again.** Joining or subquerying
`test_runs` for `start_time` / `end_time` in the same statement excludes *no* chunks and adds
the `test_runs` relations on top. Chunk exclusion for locking purposes happens at **plan** time,
and a correlated subquery is not available then; runtime exclusion is too late, the locks are
already taken. So the window has to be fetched in its own round trip and passed as bind
parameters — which is what `@perfana/shared/database/run-window` (`TEST_RUN_TIMES_SQL` +
`analysisBoundsFromRow`) exists for. Anyone "fixing" a site by reaching into `test_runs` inline
has regressed it while appearing to do the right thing, and no behavioural test can see it: the
result set is identical. The guard is an assertion on the **emitted SQL text** — see
`test-runs-error-analysis.service.spec.ts`, "never reads the window from test_runs inside a
hypertable query".

Two things the helper settles that a hand-rolled bound gets wrong:

1. **The window is padded an hour each side**, because ingest lags the recorded timestamps —
   `requests_raw` rows have been observed arriving up to 36 s past `end_time`, and a load
   generator's clock can run ahead of `start_time`. An unpadded bound silently drops rows the
   unbounded query returned. An hour costs at most one extra daily chunk per side.
2. **The window is not the analysis timerange.** `excludeRampUp` narrows the same bounds to the
   Performance Analysis toggle's window; with the toggle *off* the padded run window still
   applies, because the lock bound is not optional. A run with no `end_time` keeps an unbounded
   upper end on purpose — there are no chunks past now() to exclude.

**A third thing to know, and the reason the triage count was wrong.** The old shape here was
`AND ($2::boolean = false OR time >= $3::timestamptz)` — bound only when the analysis-timerange
toggle was on. With the toggle *off*, which is the default, that folds to TRUE at plan time and
the read is as unbounded as one with no predicate at all. A `FROM <table>` + lookahead grep
reads those as "bounded", so the heuristic in issue #674 undercounted: 5 of
`report-data-fetcher.service.ts`'s 16 sites looked unbounded and 11 of them were. Any site
still carrying `= false OR` is one of these. Grep for it, do not grep for `time >=`.

**Converted: every raw-hypertable read in the repo** — 41 in `apps/api` across five services
beyond the three heavy ones, and 12 in `apps/worker`. The helper lives in
`packages/shared/src/database/run-window.ts` because both apps bind from it; it is exported as
`@perfana/shared/database/run-window`, a declared subpath (an undeclared one type-checks and
then fails at boot — see the workspace-exports check in the root CLAUDE.md). Five shapes came
up and are worth copying:

- **The caller already holds the entity** — `analysisBoundsFromEntity(testRun)`, no round trip.
  The entity spells the columns `startTime` / `endTime` / `analysisStartOffset` /
  `analysisEndOffset`.
- **Several runs in one `ANY(...)` read** — `spanBounds()` over each run's window. The span is
  wider than any one run, which costs a chunk or two of locks and nothing in correctness, since
  `test_run_id` still selects. Per-run bounds cannot be expressed against a single read.
- **A correlated `LATERAL`** — cannot be fixed with a predicate at all. `getTrendsData` had one
  aggregating `transactions` per outer `test_runs` row; the window is only known per row, so
  there is nothing a planner can exclude on. It is now two queries: fetch the runs, then one
  bounded `ANY(...)` aggregate over their ids. Same answer, one read instead of eleven. Since
  v0.2.97.127 that aggregate reads `test_run_transaction_stats` (full-run rows) and the raw
  read runs only for the runs the rollup has no rows for.
- **Two table aliases, one parameter set** — `timeBoundsSql(bounds, 't.time', 2)` and
  `timeBoundsSql(bounds, 'rr.time', 2)` built from the same `startIndex` give two clauses that
  bind to the same values. The throughput fallback, the errors modal, the summary-timeseries
  UNION and the perf-test pipeline's two-EXISTS probe all need this; pass `.params` from one of
  them, not both.
- **A query spanning every run of a SYSTEM** — the SUT-delete preview counts `requests_raw` and
  `transactions` for all of a system's runs, so there is no run window. Its own
  `MIN(start_time)`/`MAX(end_time)` still is one: a system that ran for two months in a
  two-year table locks ~60 chunks instead of ~730.

Three things that look like exceptions and are decisions:

1. **A CAGG read is not one of these.** `transactions_5s` / `requests_raw_5s` are already
   bucket-bounded by the run window, so they are handed the ramp cutoff **only when the toggle
   is on**. Passing the padded window start there is not a lock bound — it is a wrong first
   bucket. The 15 remaining `= false OR` predicates (8 in `test-runs-performance-query.service.ts`,
   6 in `report-data-fetcher.service.ts`, 1 in `test-runs-timeseries-query.service.ts`) are all
   CAGG reads and correct as they stand. **Grep for `IS NULL OR` as well as `= false OR`** —
   both spellings fold to TRUE when the bound is null, and the second is the one that hid four
   raw-hypertable reads from the first version of this note.
2. **The errors modal is bounded by the run window, never the analysis one.** It has always
   listed every error in the run; the toggle reaches its sampler arms only.
3. **`repairEmptySamplerRollup`'s probe is bounded now**, and its old comment arguing otherwise
   is resolved rather than overruled. Unbounded it was cheap to *execute* — a 1.9 ms index-only
   descent — but execution was never the cost: the locks are taken before the statement runs,
   and this is a read path. The hour of padding covers the 36 s-late rows the probe exists to
   detect. The window comes from the caller, which needed it anyway, so it costs no round trip.

One shape is specific to the worker, in `TransactionStatsRollupPipeline`: its three statements
compute the full-run AND the ramp-excluded aggregate in one pass, the second through `FILTER
(WHERE time >= $2 AND time < $3)`. **Those FILTERs are not a bound** — the WHERE carried none,
so each statement locked every chunk. They now take `$4`/`$5`, the padded run window, in the
WHERE. It is a superset of every row the run wrote, so the full-run aggregates are unchanged
and the FILTERs are untouched. Do not "simplify" by moving the ramp cutoffs into the WHERE:
that would silently narrow the full-run half to the analysis window.

Re-measure a converted site with
`BEGIN; <query>; SELECT count(*) FROM pg_locks WHERE pid = pg_backend_pid() AND locktype = 'relation'; ROLLBACK;`.

Five guards, all asserting on the emitted SQL because no behavioural test can see any of this:
`report-data-fetcher.time-bounds.spec.ts`, `test-runs-performance-query.time-bounds.spec.ts`,
`benchmark-calculator.time-bounds.spec.ts`, the worker's `raw-hypertable-time-bounds.test.ts`,
and the assertion inside `test-runs-error-analysis.service.spec.ts`. Each drives its methods in
**both** toggle positions and checks for a parameterised bound, the exact window by value, no
`= false OR` **or** `IS NULL OR`, and no `time >= tr.<column>`.

**They count bounds per statement, and that is the point.** A first-match
`expect(sql).toMatch(/time >= \$\d+/)` passes while a second read in the same statement has
lost its bound — the per-scenario throughput query has two CTEs, the errors modal reads
`requests_error` beside `requests_raw`, the summary-timeseries fallback is a UNION. A mutation
sweep found five bounds deletable that way with 8,000+ tests green. `assertBounded` now requires
one `time >=` per hypertable `FROM`/`JOIN` in the same SQL. Keep it that way. That last regex is deliberately about the comparison, not the column:
`tr.start_time IS NOT NULL` is a legitimate predicate and appears in the repair probe. The
helper itself has `packages/shared/src/database/__tests__/run-window.spec.ts`, which pins the
rules a reader is most likely to "tidy": the hour of padding, that a toggle with no ramp
configured still bounds, that `spanBounds` gives up entirely when a run has no start, and that
`timeBoundsSql` emits no predicate rather than a `<= NULL` that would match nothing.

## The realtime gateway earns its rooms, and its ownership comes from the run

`modules/test-runs/gateways/test-runs.gateway.ts` serves **every tenant on one
Socket.IO namespace** (`/test-runs`). There is no RLS backstop on a socket and
no per-connection database role, so the room set a connection holds *is* the
authorization boundary. Six rules, each of which something got wrong before
v0.2.97.37.

**1. Nothing may reach a server-wide emit.** The old code broadcast an event it
could not target, commented as *"This ensures non-admin users receive events
when org/team info is not available"* — which is true and is also the leak. An
event with no resolvable user, organization or team now goes to the `global`
admin room only and is logged at ERROR naming the caller to repair. There is no
`server.emit` in the file; keep it that way.

**2. The organization comes from the test run, not from the request.**
`UserCtx.organizationId` is filled only from an API key or
`request.user.organizations`, and `keycloak-enhanced-auth.guard.ts` never
populates the latter, so it is `undefined` for every ordinary Keycloak login.
Nine of the fourteen emit call sites pass `undefined` for the organization
unconditionally. Routing on the caller's organization alone is therefore not a
stricter version of rule 1 — it is a silent outage for same-organization
colleagues. `organizationId` and `teamId` travel on the event payload, from the
entity's own ownership columns, and `targetRoomsFor` falls back to them.

Two seams that make this easy to half-do:

- There are **two** `TestRun` interfaces in this module —
  `types/test-run.types.ts`, which the mappers return, and the one in
  `test-runs.service.ts`, which the event payload is typed against. A field has
  to be on both or the mappers do not compile. (Same trap as `apps/web`'s local
  `ReportSectionType` registry.)
- There are **four** entity-to-API mappers, not one: the shared
  `handlers/entity-mapper.ts` plus private copies in `create-test-run.handler`,
  `update-test-run.handler` and `services/test-runs-mapper.service`
  (`test-runs-mutation.service`'s delegates to the shared one). A copy that
  omits the fields compiles, passes, and silently loses the fallback for its own
  call sites.

**3. A fallback inside `emitTestRunEvent` alone is dead code.** All four
`emitTestRunCreated`/`Updated`/`Deleted`/`StatusChanged` helpers pre-resolve
rooms and hand the result over as an explicit, non-empty list, which skips that
method's own fallback. Every one of them — and `emitTestRunEvent` itself — goes
through `targetRoomsFor`. The first version of the fix put the fallback only in
`emitTestRunEvent`; a test caught it, nothing else would have.

**4. A JWT claim may narrow the room set, never widen it.** `handleConnection`
used to union the unverified `organization_id` claim into the rooms it joined,
and joined the `team_id` claim with no check at all. Membership is resolved
through `AuthorizationService.getAccessibleOrganizations` — the same authority
the HTTP side authorizes on, Redis-cached with explicit invalidation, and
carrying the `api-key:` carve-out that a raw `organization_members` query
misses, since a key's organization lives on `api_keys` and keys frequently have
no membership row. A claim outside that set is logged at WARN and dropped; a
`team_id` is honoured only when `teams.organization_id` is in the set. Do not
"optimise" this back into a union to save the `teams` lookup.

**5. `subscribe:test-run` fails closed on every uncertainty.** Unknown run, a run
whose system has a NULL `organization_id`, caller with no memberships, either
lookup throwing — all deny. Since v0.2.97.87 the room carries comment text
(`comment:created` / `updated` / `deleted`), so the check reads the **system's**
`organization_id` and `team_id` (inner join), never the run's own column, and a
team-owned system also needs `canViewTeamResources`: the same rule as
`TestRunsCrudQueryService.denialReason` and `CommentsService.resolveRun`. The run lookup branches on whether the id is a uuid rather
than using `WHERE id::text = $1 OR test_run_id = $1`: that cast makes the PK arm
non-indexable and sends the OR to a sequential scan with a per-row cast, on a
path that now decides access and must not be the thing that times out.

**6. No audience check, deliberately.** The browser authenticates against the
`perfana-web` client, so its token's `aud` never contains `KEYCLOAK_CLIENT_ID`
(`perfana-api`), and the shipped realm defines no audience mapper. Enforcing it
rejects every browser connection — and silently, because the throw lands in a
debug-level catch. Four verifiers hold this position (`KeycloakJwtService`, this
gateway, `WebSocketAuthGuard`, `job-progress.gateway`); tightening it needs a
realm mapper first and all four moved together. Filed in TODOS.md. A first pass
at v0.2.97.37 changed two of the four and would have shipped that outage.

One thing this section does **not** cover: `WebSocketAuthGuard` is dead code —
nothing references it in a `@UseGuards`, authentication lives in the gateway's
own `afterInit` middleware — but it is a near-copy of the gateway's verifier, so
an edit to one does not reach the other; it is kept consistent and filed for
deletion.

### The job-progress gateway is the same shape, and had none of it

`modules/data-science/gateways/job-progress.gateway.ts` had **no tenant
isolation at all** until v0.2.97.38 — not a weak check, the absence of one on
three paths. It now mirrors the rules above; what is worth knowing is which
parts differ.

- **The ownership lookup is the system under test, not the run.** A scope room is
  `job:scope:{systemUnderTestId}:{testEnvironment}:{workload}`, so
  `mayReadSystemUnderTest` reads `systems_under_test.organization_id`. It denies
  on a non-uuid id **before** issuing the statement: the id is bound as a uuid,
  so a non-uuid would make the query throw rather than return no rows, and
  `systems_under_test` has no non-uuid key a caller could legitimately be using
  here (the web client sends `test_runs.system_under_test_id`).
- **These rooms carry live traffic**, as the per-run test-run room of rule 5 now
  does too (comment text, since v0.2.97.87): `job:progress`, `job:completed`,
  `job:failed`, `job:stuck` and `job:blocked` are all emitted to them. Joining
  one IS the read.
- **The connect acknowledgment's job list was dropped, not scoped.** It carried
  `getAllActiveJobs()` — every tenant's — for every authenticated socket, and
  `JobProgress` names the test run, system, environment and workload, so that
  was run-identifying detail rather than metadata. Nothing in the repo ever read
  the field: the only client (`apps/web/hooks/useJobProgress.ts`) subscribes and
  reads `activeJob` off the `subscribe:scope` ack, which is authorized. Admins
  keep the whole picture through the `job:all` room they already join. **Do not
  re-add it "scoped"** — there is no caller to serve.
- **`query:job` answers on the job's own scope**, and a job in another
  organization answers identically to a job that does not exist (`progress:
  null` both ways), so it cannot be used to probe for job ids.
- **The same leak exists over REST.** `GET /api/data/jobs/active` returns every
  active job across all scopes and is `@AdminOnly()` as of the same version (an
  API key with an admin role still reaches it — `isAdmin` checks roles, not auth
  type). The per-scope route beside it is live for every user, so it needs the
  organization check rather than a role gate; it and `jobs/:jobId/progress` are
  filed in TODOS.md.

Rule 6 above applies here unchanged — this is the fourth of the four JWT
verifiers that do not check `aud`.

## The first-row class: a key that is only unique per organization

Six groups of org-blind lookups were closed in v0.2.97.39, before a second organization
existed in production. They shared one shape — a `findOne`, `[0]`, `take: 1` or
`LIMIT 1` on a key that is unique **per organization**, not globally — and the class is
closed in code rather than prevented, so this is the reference for the next one.

**The three keys that are not what they look like:**

| Key | Actually unique on | Consequence of resolving it bare |
|---|---|---|
| `grafana_instances.label` | **nothing** — no unique constraint at all | another org's `server_url` **and API key** |
| `systems_under_test.name` | `uq_system_under_test_name_org` → `(name, organization_id)` | writes and deletes against another tenant's system |
| `application_dashboards.metrics_source_id` | nothing — one source backs many dashboards | authorizing against a row the query does not read |

Duplicate Grafana labels across organizations are not an edge case, they are **required**:
one auto-config profile configures several tenants by naming the same label in each. So
"make the label unique" is not available without a per-org index.

**Five rules, each of which something got wrong:**

1. **`withOrgFilter` does NOT short-circuit on an empty `userId`.** It calls
   `isGlobalAdmin(roles)` and then `getAccessibleOrganizations('')`, which answers with
   an empty list — so a resolver that just forwards `userId ?? ''` resolves *nothing* for
   every system call. Ingest reaches `/api/config` with no user context; without an
   explicit `userId ? … : null` arm, every CI pipeline 404s. `resolveOrgFilter` in
   `report-data-fetcher.service.ts` has this arm built in and `withOrgFilter` does not —
   that asymmetry is the trap. Pin it with a test: it is the arm that breaks ingest rather
   than security, so nothing else will notice.
2. **Grep for `_userId` and `_roles` before concluding a service cannot see the caller.**
   Four delegations in `test-runs.service.ts` **took** the context and discarded it,
   underscore-prefixed so the unused-parameter lint was satisfied, while the controllers
   were already passing `ctx.userId` and `ctx.roles`. The lookups were cross-tenant with
   the fix's own plumbing already in place.
3. **Refuse on ambiguity; do not pick.** Every resolver added here asks for **two** rows
   (`take(2)`) rather than using `getOne()`, because `getOne()` hides the ambiguity behind
   the same arbitrary pick the resolver exists to remove — and then every "it refuses"
   test passes vacuously. A single match still resolves without an organization, which is
   what keeps single-org deploys working unchanged.
4. **Authorize the row the query READS, not one resolved beside it.**
   `getDistinctMetricNames` checked an arbitrary dashboard resolved from the metrics
   source while filtering on the caller's `applicationDashboardId`. Where a read spans
   several owned rows — filtering `ds_metrics` on `metrics_source_id` crosses dashboards —
   **all** of them have to be accessible (`validateSourceAccess`), not one.
5. **Assert on the emitted predicate, not just the returned row.** A version that fetched
   every match and filtered in JS satisfies a result-only assertion while still reading
   the other tenant's rows out of the database. `stubScopedLookup`
   (`src/test/org-scoped-lookup.ts`) captures the `where`/`andWhere` calls for exactly
   this; the grafana-sync twin is `stubGrafanaInstanceLookup` in `test/helpers.ts`.

**One failure mode is the inverse of a leak and is easy to misread.**
`systems-under-test.service.ts` `findByName` authorizes *after* resolving, so unscoped it
picked an arbitrary row and the membership check then rejected it — the caller's own
system read as **missing** while plainly existing. A bug report of "my system disappeared"
is a symptom of this class, not an argument against it. The membership and team checks
below the scoped query are kept as defence in depth, and because
`isOrganizationMember` carries the api-key carve-out that `getAccessibleOrganizations`
resolves differently.

**Two things outside this file.** `getDefaultTeam()` had no organization predicate and its
result is stamped on every auto-created system under test, so RLS then denied the owning
organization access to a system its own CI created — the fix takes the organization both
callers already hold. And the worker's `tryGetGrafanaConfig()` is the oldest row in the
**whole table** and throws on a bad one, so one misconfigured legacy instance failed
`PanelsPipeline` and `MetricsPipeline` for *every* run in the deployment; the gate is now
`hasUsableGrafanaForRun`, a count over the run's own dashboards' instances. That gate
returns **true** on a lookup error on purpose — a transient database fault must not read
as "this run has no Grafana", which would record the run as analysed with no panels.

What is **not** closed: nothing stops the seventh site. The lint rule that would close the
class, and the two unique indexes (`grafana_instances(organization_id, label)`,
`dynatrace_queries(application_dashboard_id, label)`) that would make most of it
unrepresentable, are filed in TODOS.md.

**A child id in the request body is the same class one level down** (v0.2.97.59). An SLO's
`applicationDashboardId` was resolved by id alone and its Grafana instance label, tags and metrics
source copied into the SLO, while only `systemUnderTestId` had been authorized.
`BenchmarkTagHelper.findInScope` now puts the authorized system **and** environment in the `where`,
and a foreign id gets the same 400 as a missing one. Two details carry over to any such lookup: guard
every scope value before the query, because TypeORM drops an undefined key and the lookup quietly
widens to every system; and an update that may move the parent (`systemUnderTestId` on
`PUT /benchmarks/:id`) has to authorize the new parent first, or the scope is the caller's choice.
`benchmark-dashboard-scope.spec.ts` covers both and fails if either guard is removed.

**An integration id in the body or query is the same class again** (Root Cause Analysis tab,
2026-12-07). Four routes resolved a caller-supplied id and then acted on it with no tenant check:
`POST /dynatrace/hosts/:hostId/store-properties` wrote `host.*` configs into any run by UUID
(now `TestRunsConfigService.addTestRunConfigsByUuidForCaller`: 404 outside the caller's orgs or
restricted team, 403 without `test-run:update`; the bare `addTestRunConfigsByUuid` stays for the
already-authorized JTL import); the Dynatrace host metrics/problems/properties reads loaded a
config by id (`findConfigForCaller`) and the entity-mapping list read every org's
(`getEntityMappings` now takes a **required** `accessibleOrgIds`); `POST /trace-analysis/compare`
and the `/tempo` routes queried any org's Tempo (`TempoService.assertTracingInstanceAccess`,
org predicate in the query); and AWR checked the current report but not `baselineReportId` on
`comparison-summary`, nor an explicit report id on `compare-test-runs`, and listed baseline
reports from every run. The AWR baseline list is now limited to the **same system** and the
caller's orgs, and every AWR denial is a 404 — they were 401s, which mean "not authenticated".
The remaining Dynatrace config reads followed the same day: `fetchEntities` and
`getRequestAttributesForConfig` use `findConfigForCaller`, and anything keyed on a config's **host**
goes through `findConfigByHostForCaller` — `dynatrace_configs.host` has **no unique constraint**
(two organizations can configure one tenant), so it scopes the query and refuses on ambiguity
(409) instead of taking the first row. The host overview and report refuse a config whose
organization differs from its mapping's (`findConfigForMappings`).
