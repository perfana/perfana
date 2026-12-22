import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * `systems_under_test.alert_system_labels` / `alert_environment_labels`: labels of an incoming
 * alert that may name the system under test and the test environment, beside the defaults
 * (`DEFAULT_ALERT_LABELS`). Used for the system's own runs and for what they list under
 * `additionalSutMonitoring`. NULL means the defaults only, which is what every alert was matched on
 * before this migration.
 *
 * Nullable and catalog-only. **Numbered above 1791** (root CLAUDE.md #64): no SAVEPOINT,
 * idempotent, lock wait bounded.
 */

const UP_DDL = `
  ALTER TABLE public.systems_under_test ADD COLUMN IF NOT EXISTS alert_system_labels text[];
  ALTER TABLE public.systems_under_test ADD COLUMN IF NOT EXISTS alert_environment_labels text[];
`;

const DOWN_DDL = `
  ALTER TABLE public.systems_under_test DROP COLUMN IF EXISTS alert_environment_labels;
  ALTER TABLE public.systems_under_test DROP COLUMN IF EXISTS alert_system_labels;
`;

const withBoundedLockWait = (label: string, ddl: string): string => `
  DO $alert_labels$
  DECLARE
    attempt int := 0;
    prev_lock_timeout text := current_setting('lock_timeout');
  BEGIN
    PERFORM set_config('lock_timeout', '3s', true);
    LOOP
      attempt := attempt + 1;
      BEGIN
        ${ddl}
        PERFORM set_config('lock_timeout', prev_lock_timeout, true);
        RETURN;
      EXCEPTION WHEN lock_not_available THEN
        IF attempt >= 10 THEN
          PERFORM set_config('lock_timeout', prev_lock_timeout, true);
          RAISE EXCEPTION
            'could not ${label}: systems_under_test stayed locked across % attempts. Find the long-running transaction (pg_stat_activity) and retry the deploy.', attempt;
        END IF;
        PERFORM pg_sleep(3);
      END;
    END LOOP;
  END
  $alert_labels$;
`;

export class AddSystemAlertLabels1864000000000 implements MigrationInterface {
  name = 'AddSystemAlertLabels1864000000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(withBoundedLockWait('add alert label columns', UP_DDL));
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(withBoundedLockWait('drop alert label columns', DOWN_DDL));
  }
}
