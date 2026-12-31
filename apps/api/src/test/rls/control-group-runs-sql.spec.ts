/**
 * Runs `CONTROL_GROUP_RUNS_SQL` against the real, migrated schema. The unit spec mocks its query,
 * and `ds_control_groups.system_under_test_id` is a varchar where `test_runs` has a uuid, so a
 * join without a cast passes there and fails on every call in Postgres.
 */
import { randomUUID } from 'crypto';
import { DataSource } from 'typeorm';
import { AppDataSource } from '../../data-source';
import { loadControlGroupRuns } from '../../modules/metrics/control-group-baseline';

describe('loadControlGroupRuns against the real schema', () => {
  let ds: DataSource;

  beforeAll(async () => {
    ds = AppDataSource;
    if (!ds.isInitialized) await ds.initialize();
  });

  afterAll(async () => {
    if (ds?.isInitialized) await ds.destroy();
  });

  it('gives each run of the group its own outcome, newest first, and no run of another workload', async () => {
    const runner = ds.createQueryRunner();
    await runner.connect();
    await runner.startTransaction();
    try {
      // Rolled back below. Foreign keys are off so the fixture needs no system or organization row.
      await runner.query(`SET LOCAL session_replication_role = replica`);
      const [sut, org, p] = [randomUUID(), randomUUID(), `cg-runs-${randomUUID()}`];
      const run = (id: string, workload: string, start: string, result: object, adapt: object | null) =>
        runner.query(
          `INSERT INTO test_runs (test_run_id, system_under_test_id, organization_id, test_environment, workload,
                                  start_time, completed, abort, consolidated_result, adapt_config)
           VALUES ($1, $2, $3, 'acc', $4, $5, true, false, $6, $7)`,
          [`${p}-${id}`, sut, org, workload, start, JSON.stringify(result), adapt && JSON.stringify(adapt)],
        );
      await run('1', 'load', '2026-01-01T10:00:00Z', { meetsRequirement: true }, null);
      await run('2', 'load', '2026-01-02T10:00:00Z', {}, { differencesAccepted: 'ACCEPTED' });
      await run('3', 'other', '2026-01-03T10:00:00Z', {}, null);
      await runner.query(
        `INSERT INTO ds_adapt_conclusion (test_run_id, conclusion, details, regressions, organization_id)
         VALUES ($1, 'REGRESSION', '{}', ARRAY[gen_random_uuid(), gen_random_uuid()], $2)`,
        [`${p}-2`, org],
      );
      await runner.query(
        `INSERT INTO ds_control_groups (control_group_id, system_under_test_id, test_environment, workload,
                                        test_runs, n_test_runs, organization_id)
         VALUES ($1, $2, 'acc', 'load', $3, 3, $4)`,
        [`${p}-4`, sut, [`${p}-1`, `${p}-2`, `${p}-3`], org],
      );

      expect(await loadControlGroupRuns(runner, `${p}-4`)).toEqual([
        expect.objectContaining({
          test_run_id: `${p}-2`, slos_passed: null, anomaly_verdict: 'REGRESSION', regression_count: 2, differences_accepted: true,
        }),
        expect.objectContaining({
          test_run_id: `${p}-1`, start_time: '2026-01-01T10:00:00.000Z', slos_passed: true, anomaly_verdict: null, regression_count: 0, aborted: false,
        }),
      ]);
    } finally {
      await runner.rollbackTransaction();
      await runner.release();
    }
  });
});
