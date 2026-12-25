/**
 * The Home page's Management tab against a real Postgres: which version stands for a system, which
 * run it is compared with, what is counted per week, and who sees a system.
 */
import { randomUUID } from 'crypto';
import { DataSource } from 'typeorm';
import { AppDataSource } from '../../data-source';
import * as Entities from '../../entities';
import { TestRunsDashboardQueryService } from '../../modules/test-runs/services/test-runs-dashboard-query.service';
import { managementSummary, recentWeeks } from '../../modules/test-runs/services/management-summary.sql';
import { deleteSystemFixtures } from './delete-system-fixtures';

const entityClasses = Object.values(Entities).filter(
  (v): v is new () => unknown => typeof v === 'function',
);

/** A Wednesday. */
const NOW = new Date('2026-06-17T12:00:00Z');

it('counts weeks from Monday in UTC', () => {
  expect(recentWeeks(NOW, 2)).toEqual(['2026-06-08', '2026-06-15']);
  expect(recentWeeks(new Date('2026-06-14T23:59:00Z'), 1)).toEqual(['2026-06-08']);
});

describe('managementSummary against a real database', () => {
  const ds = new DataSource({
    ...(AppDataSource.options as Record<string, unknown>),
    entities: entityClasses,
    migrations: [],
  } as never);
  const suffix = randomUUID().slice(0, 8);
  const org = randomUUID();
  const team = randomUUID();
  const sut = randomUUID();
  const run = (name: string) => `mgmt-spec-${name}-${suffix}`;

  async function addRun(name: string, workload: string, day: string, version: string | null, overall: boolean | null, valid = true) {
    await ds.query(
      `INSERT INTO test_runs (test_run_id, system_under_test_id, test_environment, workload, organization_id, start_time, end_time, duration,
                              ramp_up, ramp_down, completed, valid, consolidated_result, application_release)
       VALUES ($1, $2, 'acc', $3, $4, $5::timestamptz, $5::timestamptz + interval '110 seconds', 110, 10, 0, true, $6, $7::jsonb, $8)`,
      [run(name), sut, workload, org, `${day}T10:00:00Z`, valid, JSON.stringify({ overall, meetsRequirement: overall }), version],
    );
  }

  const addStats = (name: string, transaction: string, analysisWindow: boolean, ms: number, failed: number) =>
    ds.query(
      `INSERT INTO test_run_transaction_stats (test_run_id, transaction_name, ramp_up_excluded, system_under_test_id, test_environment, workload,
                                               total_count, passed_count, failed_count, pct_agg)
       SELECT $1, $2, $3, $4, 'acc', 'load', 100, 100 - $6::int, $6::int, tdigest(100, $5::double precision) FROM generate_series(1, 100)`,
      [run(name), transaction, analysisWindow, sut, ms, failed],
    );

  beforeAll(async () => {
    await ds.initialize();
    await ds.query(`INSERT INTO organizations (id, name) VALUES ($1, $2)`, [org, `mgmt-spec-${suffix}`]);
    await ds.query(`INSERT INTO teams (id, organization_id, name, restrict_to_team_members) VALUES ($1, $2, $3, true)`, [team, org, `mgmt-spec-${suffix}`]);
    await ds.query(`INSERT INTO systems_under_test (id, organization_id, team_id, name, description) VALUES ($1, $2, $3, $4, 'spec')`, [sut, org, team, `mgmt-spec-${suffix}`]);
    await addRun('old', 'load', '2026-01-05', '1.0', true);
    await addRun('prev', 'load', '2026-06-08', '1.1', true);
    await addRun('new-1', 'load', '2026-06-09', '1.2', true);
    await addRun('new-2', 'load', '2026-06-15', '1.2', false);
    await addRun('new-invalid', 'load', '2026-06-16', '1.2', true, false);
    await addRun('stress', 'stress', '2026-06-14', '1.2', null);
    await addRun('soak', 'soak', '2026-06-10', '1.1', true);
    await addStats('prev', 'a', true, 100, 0);
    await addStats('new-2', 'a', true, 200, 10);
    await addStats('new-2', 'b', true, 200, 0);
    await addStats('new-2', 'a', false, 9000, 50);
    await ds.query(
      `INSERT INTO ds_adapt_conclusion (test_run_id, conclusion, details) VALUES ($1, 'REGRESSION', '{"regressionCount": 3, "trackedRegressionCount": 1}')`,
      [run('new-2')],
    );
  });

  afterAll(async () => {
    const names = ['old', 'prev', 'new-1', 'new-2', 'new-invalid', 'stress', 'soak'].map(run);
    for (const table of ['ds_adapt_conclusion', 'test_run_transaction_stats', 'ds_metric_collection_status', 'test_runs']) {
      await ds.query(`DELETE FROM ${table} WHERE test_run_id = ANY($1::text[])`, [names]);
    }
    await deleteSystemFixtures(ds, [sut]);
    await ds.query(`DELETE FROM teams WHERE id = $1`, [team]);
    await ds.query(`DELETE FROM organizations WHERE id = $1`, [org]);
    await ds.destroy();
  });

  it('compares the last valid run of the newest version with the last run of another version', async () => {
    const { releases } = await managementSummary(ds, [{ id: sut, name: 'Shop' }], NOW);
    expect(releases).toHaveLength(1);
    const [release] = releases;
    expect(release).toMatchObject({ systemName: 'Shop', version: '1.2', untested: [{ environment: 'acc', workload: 'soak' }] });
    const [load, stress] = release!.workloads;
    expect(load).toMatchObject({
      testRunId: run('new-2'), result: 'failed', slo: false, regressions: 3, openRegressions: 1,
      previous: { testRunId: run('prev'), version: '1.1' },
    });
    // The analysis window only: 200 transactions in 110 - 10 seconds, without the ramp-up's 9000 ms.
    expect(load!.figures!.p95).toBeCloseTo(200, 5);
    expect(load!.figures).toMatchObject({ throughput: 2, errorRate: 5 });
    expect(load!.previous!.figures).toMatchObject({ throughput: 1, errorRate: 0 });
    expect(stress).toMatchObject({ workload: 'stress', result: 'none', figures: null, previous: null });
  });

  it('counts valid runs per week, with a Sunday in the week before', async () => {
    const { weeks, systems } = await managementSummary(ds, [{ id: sut, name: 'Shop' }], NOW);
    expect(weeks).toHaveLength(12);
    expect(systems[0]!.weeks.slice(-2)).toEqual([{ passed: 3, failed: 0, runs: 4 }, { passed: 0, failed: 1, runs: 1 }]);
    expect(systems[0]!.weeks.slice(0, -2).every((w) => w.runs === 0)).toBe(true);
  });

  it('hides a system of a restricted team from others, and everything from someone without an organization', async () => {
    const service = Object.create(TestRunsDashboardQueryService.prototype) as TestRunsDashboardQueryService;
    Object.assign(service, { testRunRepo: ds.getRepository(Entities.TestRun), systemRepo: ds.getRepository(Entities.SystemUnderTest), logger: { error: jest.fn() } });
    const ids = async (...args: Parameters<TestRunsDashboardQueryService['getManagementSummary']>) => (await service.getManagementSummary(...args)).systems.map((s) => s.id);
    expect(await ids(false, [org], [team])).toEqual([sut]);
    expect(await ids(false, [org], [])).toEqual([]);
    expect(await ids(false, [randomUUID()], [team])).toEqual([]);
    expect(await ids(false, [], [])).toEqual([]);
  });
});
