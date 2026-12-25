import { EntityManager, Repository, ObjectLiteral } from 'typeorm';
import { ANALYSED_SECONDS_SQL } from '@perfana/shared/database/run-window';
import type { ManagementSummary, ReleaseFigures, ReleaseWorkload, SystemRunResult } from '../types/test-run.types';

/** How many weeks the heatmap shows, this week included, and how far back a release counts as recent. */
export const MANAGEMENT_WEEKS = 12;

type Queryable = Pick<EntityManager | Repository<ObjectLiteral>, 'query'>;

/** The Mondays (UTC) of the last weeks as `YYYY-MM-DD`, oldest first. */
export function recentWeeks(now: Date, count = MANAGEMENT_WEEKS): string[] {
  const monday = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - ((now.getUTCDay() + 6) % 7));
  return Array.from({ length: count }, (_, i) => new Date(monday - (count - 1 - i) * 7 * 86_400_000).toISOString().slice(0, 10));
}

interface WeekRow {
  system_id: string;
  test_environment: string;
  workload: string;
  week: string;
  passed: number;
  failed: number;
  runs: number;
}

interface ReleaseRow {
  system_id: string;
  version: string;
  test_run_id: string;
  test_environment: string;
  workload: string;
  start_time: Date;
  overall: string | null;
  slo: string | null;
  regressions: number | null;
  open_regressions: number | null;
  previous_run_id: string | null;
  previous_version: string | null;
}

interface FiguresRow {
  test_run_id: string;
  p95: number | null;
  total: string;
  failed: string;
  seconds: string | null;
}

const RUN_FILTER = `tr.system_under_test_id = ANY($1::uuid[]) AND tr.completed = true AND tr.valid IS DISTINCT FROM false`;

const verdict = (value: string | null): boolean | null => (value === 'true' ? true : value === 'false' ? false : null);

function toFigures(row: FiguresRow | undefined): ReleaseFigures | null {
  if (!row || row.p95 === null) return null;
  const total = Number(row.total);
  const seconds = Number(row.seconds);
  return {
    p95: Number(row.p95),
    throughput: seconds > 0 ? total / seconds : null,
    errorRate: total > 0 ? (Number(row.failed) / total) * 100 : 0,
  };
}

/**
 * The Home page's Management tab: how often each system passed per week, and how the newest version
 * of each system did against the version before it.
 *
 * `systems` must already be limited to what the caller may see. The statements run one after another
 * because under RLS they share the request's single connection.
 */
export async function managementSummary(
  db: Queryable,
  systems: Array<{ id: string; name: string }>,
  now: Date = new Date(),
): Promise<ManagementSummary> {
  const weeks = recentWeeks(now);
  if (systems.length === 0) return { weeks, systems: [], releases: [] };
  const systemIds = systems.map(s => s.id);

  const weekRows: WeekRow[] = await db.query(
    `SELECT tr.system_under_test_id AS system_id, tr.test_environment, tr.workload,
            to_char(date_trunc('week', tr.start_time AT TIME ZONE 'UTC'), 'YYYY-MM-DD') AS week,
            (count(*) FILTER (WHERE tr.consolidated_result->>'overall' = 'true'))::int AS passed,
            (count(*) FILTER (WHERE tr.consolidated_result->>'overall' = 'false'))::int AS failed,
            count(*)::int AS runs
       FROM test_runs tr
      WHERE ${RUN_FILTER}
        AND tr.start_time >= $2::date::timestamp AT TIME ZONE 'UTC'
      GROUP BY 1, 2, 3, 4`,
    [systemIds, weeks[0]],
  );

  // The newest version of a system, its last run per workload, and the last run before that of another
  // version of the same workload. Only the same workload in the same environment is comparable.
  const releaseRows: ReleaseRow[] = await db.query(
    `WITH runs AS (
       SELECT tr.system_under_test_id AS system_id, tr.application_release AS version, tr.test_run_id, tr.test_environment,
              tr.workload, tr.start_time, tr.consolidated_result->>'overall' AS overall,
              tr.consolidated_result->>'meetsRequirement' AS slo
         FROM test_runs tr
        WHERE ${RUN_FILTER} AND tr.application_release <> '' AND tr.start_time IS NOT NULL
     ), newest AS (
       SELECT DISTINCT ON (system_id) system_id, version
         FROM runs
        WHERE start_time >= $2::date::timestamp AT TIME ZONE 'UTC'
        ORDER BY system_id, start_time DESC
     ), latest AS (
       SELECT DISTINCT ON (r.system_id, r.test_environment, r.workload) r.*
         FROM runs r
         JOIN newest n ON n.system_id = r.system_id AND n.version = r.version
        ORDER BY r.system_id, r.test_environment, r.workload, r.start_time DESC
     )
     SELECT l.*, p.test_run_id AS previous_run_id, p.version AS previous_version,
            (c.details->>'regressionCount')::int AS regressions,
            (c.details->>'trackedRegressionCount')::int AS open_regressions
       FROM latest l
       LEFT JOIN ds_adapt_conclusion c ON c.test_run_id = l.test_run_id
       LEFT JOIN LATERAL (
         SELECT r.test_run_id, r.version
           FROM runs r
          WHERE r.system_id = l.system_id AND r.test_environment = l.test_environment AND r.workload = l.workload
            AND r.version <> l.version AND r.start_time < l.start_time
          ORDER BY r.start_time DESC
          LIMIT 1
       ) p ON true
      ORDER BY l.test_environment, l.workload`,
    [systemIds, weeks[0]],
  );

  // The analysis window, which is what the Performance Analysis card shows first.
  const runIds = releaseRows.flatMap(r => (r.previous_run_id ? [r.test_run_id, r.previous_run_id] : [r.test_run_id]));
  const figureRows: FiguresRow[] = runIds.length
    ? await db.query(
        `SELECT s.*, ${ANALYSED_SECONDS_SQL} AS seconds
           FROM (SELECT test_run_id, approx_percentile(0.95, rollup(pct_agg)) AS p95,
                        sum(total_count) AS total, sum(failed_count) AS failed
                   FROM test_run_transaction_stats
                  WHERE test_run_id = ANY($1::text[]) AND ramp_up_excluded = true
                  GROUP BY test_run_id) s
           JOIN test_runs tr ON tr.test_run_id = s.test_run_id`,
        [runIds],
      )
    : [];
  const figures = new Map(figureRows.map(r => [r.test_run_id, toFigures(r)]));

  const names = new Map(systems.map(s => [s.id, s.name]));
  const lane = (r: { system_id: string; test_environment: string; workload: string }) => JSON.stringify([r.system_id, r.test_environment, r.workload]);
  const releasedLanes = new Set(releaseRows.map(lane));
  const releases = new Map<string, ManagementSummary['releases'][number]>();
  for (const row of releaseRows) {
    const release = releases.get(row.system_id) ?? {
      systemId: row.system_id, systemName: names.get(row.system_id)!, version: row.version, workloads: [], untested: [],
    };
    releases.set(row.system_id, release);
    const overall = verdict(row.overall);
    const result: SystemRunResult = overall === null ? 'none' : overall ? 'passed' : 'failed';
    const workload: ReleaseWorkload = {
      testRunId: row.test_run_id,
      environment: row.test_environment,
      workload: row.workload,
      startTime: new Date(row.start_time).toISOString(),
      result,
      slo: verdict(row.slo),
      regressions: row.regressions,
      openRegressions: row.open_regressions,
      figures: figures.get(row.test_run_id) ?? null,
      previous: row.previous_run_id
        ? { testRunId: row.previous_run_id, version: row.previous_version!, figures: figures.get(row.previous_run_id) ?? null }
        : null,
    };
    release.workloads.push(workload);
  }
  // Workloads that ran recently, but not with the newest version: a green card would hide them.
  const seen = new Set<string>();
  for (const row of weekRows) {
    const key = lane(row);
    if (releasedLanes.has(key) || seen.has(key)) continue;
    seen.add(key);
    releases.get(row.system_id)?.untested.push({ environment: row.test_environment, workload: row.workload });
  }

  const cells = new Map<string, { passed: number; failed: number; runs: number }>();
  for (const row of weekRows) {
    const key = `${row.system_id}|${row.week}`;
    const cell = cells.get(key) ?? { passed: 0, failed: 0, runs: 0 };
    cells.set(key, { passed: cell.passed + row.passed, failed: cell.failed + row.failed, runs: cell.runs + row.runs });
  }
  const started = (r: ManagementSummary['releases'][number]) => r.workloads.map(w => w.startTime).sort().at(-1) ?? '';
  return {
    weeks,
    systems: systems.map(({ id, name }) => ({
      id, name, weeks: weeks.map(week => cells.get(`${id}|${week}`) ?? { passed: 0, failed: 0, runs: 0 }),
    })),
    releases: [...releases.values()].sort((a, b) => started(b).localeCompare(started(a))),
  };
}
