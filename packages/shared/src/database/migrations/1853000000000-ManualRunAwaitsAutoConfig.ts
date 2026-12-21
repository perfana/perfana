import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * `test_runs.auto_config_pending`: a manual run (`POST /test-runs/manual`) is held from stale
 * detection until grafana-sync's auto-config pass has processed it. Stale detection is what
 * completes a run and queues its analysis, so without this flag analysis could start before the
 * dashboards and SLOs for the run's tags exist. grafana-sync clears it after the run's pass; see
 * TestRunsStaleDetectionService for the fallback when it never does.
 *
 * NOT NULL DEFAULT false is catalog-only on Postgres 11+: existing runs read false, which is the
 * behaviour they already have.
 *
 * **Numbered above 1791** (root CLAUDE.md #64): no SAVEPOINT, safe to repeat, and the ACCESS
 * EXCLUSIVE wait on `test_runs` bounded with the previous `lock_timeout` restored on both exit
 * paths. The same helper as 1837.
 */
const withBoundedLockWait = (label: string, body: string): string => `
  DO $auto_config_pending$
  DECLARE
    attempt int := 0;
    prev_lock_timeout text := current_setting('lock_timeout');
  BEGIN
    PERFORM set_config('lock_timeout', '3s', true);
    LOOP
      attempt := attempt + 1;
      BEGIN
        ${body}
        PERFORM set_config('lock_timeout', prev_lock_timeout, true);
        RETURN;
      EXCEPTION WHEN lock_not_available THEN
        IF attempt >= 10 THEN
          PERFORM set_config('lock_timeout', prev_lock_timeout, true);
          RAISE EXCEPTION
            'could not ${label}: test_runs stayed locked across % attempts. Find the long-running transaction (pg_stat_activity) and retry the deploy.', attempt;
        END IF;
        PERFORM pg_sleep(3);
      END;
    END LOOP;
  END
  $auto_config_pending$;
`;

export class ManualRunAwaitsAutoConfig1853000000000 implements MigrationInterface {
  name = 'ManualRunAwaitsAutoConfig1853000000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(withBoundedLockWait('add auto_config_pending',
      'ALTER TABLE public.test_runs ADD COLUMN IF NOT EXISTS auto_config_pending boolean NOT NULL DEFAULT false;'));
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(withBoundedLockWait('drop auto_config_pending',
      'ALTER TABLE public.test_runs DROP COLUMN IF EXISTS auto_config_pending;'));
  }
}
