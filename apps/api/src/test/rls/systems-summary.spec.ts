/**
 * The systems summary behind the Systems Under Test page, against a real Postgres: which run
 * stands for a workload, what counts as unreviewed or unread for one user, and that a system
 * outside the caller's organizations or teams is not in it. Mocks see none of that.
 */
import { randomUUID } from 'crypto';
import { DataSource } from 'typeorm';
import { AppDataSource } from '../../data-source';
import * as Entities from '../../entities';
import { TestRunsDashboardQueryService } from '../../modules/test-runs/services/test-runs-dashboard-query.service';
import { TestRunsMapperService } from '../../modules/test-runs/services/test-runs-mapper.service';
import { deleteSystemFixtures } from './delete-system-fixtures';

const entityClasses = Object.values(Entities).filter(
  (v): v is new () => unknown => typeof v === 'function',
);

describe('getDashboardSystemsSummary against a real database', () => {
  const ds = new DataSource({
    ...(AppDataSource.options as Record<string, unknown>),
    entities: entityClasses,
    migrations: [],
  } as never);

  const suffix = randomUUID().slice(0, 8);
  const orgA = randomUUID();
  const orgB = randomUUID();
  const teamA = randomUUID();
  const shop = randomUUID();
  const idle = randomUUID();
  const restricted = randomUUID();
  const foreign = randomUUID();
  const me = `summary-spec-me-${suffix}`;
  const other = `summary-spec-other-${suffix}`;
  let service: TestRunsDashboardQueryService;

  /** `age` in days; returns the run's uuid. */
  async function addRun(
    sut: string, org: string, name: string, env: string, workload: string, age: number,
    { overall = null as boolean | null, valid = true, completed = true, version = null as string | null, annotations = null as string[] | null } = {},
  ): Promise<string> {
    const [row] = await ds.query(
      `INSERT INTO test_runs (test_run_id, system_under_test_id, test_environment, workload, organization_id,
                              start_time, end_time, completed, valid, consolidated_result, created_at,
                              application_release, annotations)
       VALUES ($1, $2, $3, $4, $5, now(), now(), $6, $7, $8::jsonb, now() - make_interval(days => $9), $10, $11) RETURNING id`,
      [`${name}-${suffix}`, sut, env, workload, org, completed, valid, JSON.stringify({ overall }), age, version, annotations],
    );
    return row.id;
  }

  const addComment = (run: string, author: string, card: string, deleted = false) =>
    ds.query(
      `INSERT INTO test_run_comments (test_run_id, card_key, body, author_id, author_name, organization_id, deleted_at)
       VALUES ($1, $2, $3, $4, 'Someone', $5, $6)`,
      [run, card, deleted ? '' : 'hello', author, orgA, deleted ? new Date() : null],
    );

  beforeAll(async () => {
    await ds.initialize();
    service = new TestRunsDashboardQueryService(
      ds.getRepository(Entities.TestRun),
      ds.getRepository(Entities.SystemUnderTest),
      ds.getRepository(Entities.TestRunView),
      new TestRunsMapperService(),
    );
    for (const org of [orgA, orgB]) {
      await ds.query(`INSERT INTO organizations (id, name) VALUES ($1, $2)`, [org, `summary-spec-${org.slice(0, 8)}`]);
    }
    await ds.query(
      `INSERT INTO teams (id, organization_id, name, restrict_to_team_members) VALUES ($1, $2, $3, true)`,
      [teamA, orgA, `summary-spec-team-${suffix}`],
    );
    for (const [id, org, team, name] of [
      [shop, orgA, null, 'shop'], [idle, orgA, null, 'idle'], [restricted, orgA, teamA, 'restricted'], [foreign, orgB, null, 'foreign'],
    ]) {
      await ds.query(
        `INSERT INTO systems_under_test (id, organization_id, team_id, name, description) VALUES ($1, $2, $3, $4, 'spec')`,
        [id, org, team, `${name}-${suffix}`],
      );
    }

    // acc/load: failed, then passed, and a new run is going.
    const opened = await addRun(shop, orgA, 'load-1', 'acc', 'load', 5, { overall: false, version: '1.0' });
    const passed = await addRun(shop, orgA, 'load-2', 'acc', 'load', 4, { overall: true, version: '1.1', annotations: ['Pool raised', ' '] });
    await addRun(shop, orgA, 'load-3', 'acc', 'load', 0, { completed: false, version: '1.1' });
    // acc/stress: two failures nobody opened, and one outside the 30-day window.
    await addRun(shop, orgA, 'stress-0', 'acc', 'stress', 40, { overall: false });
    await addRun(shop, orgA, 'stress-1', 'acc', 'stress', 3, { overall: false });
    await addRun(shop, orgA, 'stress-2', 'acc', 'stress', 2, { overall: false, version: '1.1' });
    // prod/load: its stored verdict is a pass, but the run is invalid.
    await addRun(shop, orgA, 'prod-1', 'prod', 'load', 1, { overall: true, valid: false, version: '1.1' });
    await addRun(foreign, orgB, 'foreign-1', 'acc', 'load', 1, { overall: false });

    await ds.query(`INSERT INTO test_run_views (user_id, test_run_id) VALUES ($1, $2)`, [me, opened]);

    await addComment(passed, other, 'graphs');
    await addComment(passed, other, 'trends');
    await addComment(passed, me, 'graphs');
    await addComment(passed, other, 'compare', true);
    await ds.query(
      `INSERT INTO test_run_comment_reads (user_id, test_run_id, card_key, last_seen_at, organization_id)
       VALUES ($1, $2, 'trends', now() + interval '1 minute', $3)`,
      [me, passed, orgA],
    );
  });

  afterAll(async () => {
    // A worker on the same database can register collection for these runs mid-test.
    const systems = [shop, idle, restricted, foreign];
    await ds.query(`DELETE FROM ds_metric_collection_status WHERE test_run_id IN (SELECT test_run_id FROM test_runs WHERE system_under_test_id = ANY($1))`, [systems]);
    await ds.query(`DELETE FROM test_runs WHERE system_under_test_id = ANY($1)`, [systems]); // cascades views, comments and reads
    await deleteSystemFixtures(ds, systems);
    await ds.query(`DELETE FROM teams WHERE id = $1`, [teamA]);
    await ds.query(`DELETE FROM organizations WHERE id = ANY($1)`, [[orgA, orgB]]);
    await ds.destroy();
  });

  const summary = async (userId?: string, teams: string[] = []) => {
    const systems = await service.getDashboardSystemsSummary(false, [orgA], teams, userId);
    return new Map(systems.map((s) => [s.id, s]));
  };

  it('returns only systems in the given organizations that the teams admit', async () => {
    expect([...(await summary(me)).keys()].sort()).toEqual([shop, idle].sort());
    expect((await summary(me, [teamA])).has(restricted)).toBe(true);
  });

  it('takes the latest completed run of each workload, and an invalid run is not a pass', async () => {
    const s = (await summary(me)).get(shop)!;
    expect(s.workloads.map((w) => [w.environment, w.workload, w.testRunId, w.result])).toEqual([
      ['acc', 'load', `load-2-${suffix}`, 'passed'],
      ['acc', 'stress', `stress-2-${suffix}`, 'failed'],
      ['prod', 'load', `prod-1-${suffix}`, 'invalid'],
    ]);
    expect(s).toMatchObject({ environmentCount: 2, runningCount: 1, testRunCount: 7, description: 'spec', deletionStatus: null });
  });

  it('lists the runs of each workload newest first, the running one included', async () => {
    const s = (await summary(me)).get(shop)!;
    const names = s.workloads.map((w) => w.runs.map((r) => r.testRunId.replace(`-${suffix}`, '')));
    expect(names).toEqual([['load-3', 'load-2', 'load-1'], ['stress-2', 'stress-1', 'stress-0'], ['prod-1']]);
    expect(s.workloads[0].runs[0]).toMatchObject({ result: 'running', version: '1.1', annotations: [] });
    expect(s.workloads[0].runs[1]).toMatchObject({ result: 'passed', version: '1.1', annotations: ['Pool raised'], aborted: false });
    expect(s.workloads[1].runs[2].version).toBeNull();
  });

  it('counts verdicts per version over all workloads, without running and invalid runs', async () => {
    expect((await summary(me)).get(shop)!.versions).toEqual({
      '1.0': { passed: 0, failed: 1 },
      '1.1': { passed: 1, failed: 1 },
    });
  });

  it('counts failures this user has not opened, within 30 days', async () => {
    const latest = { testRunId: `stress-2-${suffix}`, environment: 'acc', workload: 'stress' };
    expect((await summary(me)).get(shop)!.unreviewedFailures).toEqual({ count: 2, latest });
    expect((await summary(other)).get(shop)!.unreviewedFailures).toEqual({ count: 3, latest });
  });

  it('counts unread comments per user, without own, read or deleted ones', async () => {
    const latest = { testRunId: `load-2-${suffix}`, environment: 'acc', workload: 'load' };
    expect((await summary(me)).get(shop)!.unreadComments).toEqual({ count: 1, latest });
    expect((await summary(other)).get(shop)!.unreadComments).toEqual({ count: 1, latest });
  });

  it('marks the runs behind both counts', async () => {
    const marks = async (userId?: string) => {
      const runs = (await summary(userId)).get(shop)!.workloads.flatMap((w) => w.runs);
      const names = (list: typeof runs) => list.map((r) => r.testRunId.replace(`-${suffix}`, ''));
      return { unreviewed: names(runs.filter((r) => r.unreviewed)), commented: names(runs.filter((r) => r.unreadComments === 1)) };
    };
    expect(await marks(me)).toEqual({ unreviewed: ['stress-2', 'stress-1'], commented: ['load-2'] });
    expect(await marks(other)).toEqual({ unreviewed: ['load-1', 'stress-2', 'stress-1'], commented: ['load-2'] });
    expect(await marks(undefined)).toEqual({ unreviewed: [], commented: [] });
  });

  it('counts nothing per user without a user, and copes with a system without runs', async () => {
    const all = await summary(undefined);
    expect(all.get(shop)).toMatchObject({ unreviewedFailures: { count: 0, latest: null }, unreadComments: { count: 0, latest: null } });
    expect(all.get(idle)).toMatchObject({ testRunCount: 0, workloads: [], versions: {}, lastTestRun: null });
  });
});
