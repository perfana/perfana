import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Which alert labels name the system under test and the test environment, per organization.
 *
 * Both are ordered lists: the first label an incoming alert carries is used. NULL means the
 * defaults, `system_under_test` / `systemUnderTest` and `test_environment` / `testEnvironment`,
 * which is what every alert was matched on before this migration.
 *
 * Nullable and catalog-only. **Numbered above 1791** (root CLAUDE.md #64): no SAVEPOINT,
 * idempotent, lock wait bounded.
 */

const UP_DDL = `
  ALTER TABLE public.organizations ADD COLUMN IF NOT EXISTS alert_system_labels text[];
  ALTER TABLE public.organizations ADD COLUMN IF NOT EXISTS alert_environment_labels text[];
`;

const DOWN_DDL = `
  ALTER TABLE public.organizations DROP COLUMN IF EXISTS alert_environment_labels;
  ALTER TABLE public.organizations DROP COLUMN IF EXISTS alert_system_labels;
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
            'could not ${label}: organizations stayed locked across % attempts. Find the long-running transaction (pg_stat_activity) and retry the deploy.', attempt;
        END IF;
        PERFORM pg_sleep(3);
      END;
    END LOOP;
  END
  $alert_labels$;
`;

export class AddOrganizationAlertLabels1864000000000 implements MigrationInterface {
  name = 'AddOrganizationAlertLabels1864000000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(withBoundedLockWait('add alert label columns', UP_DDL));
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(withBoundedLockWait('drop alert label columns', DOWN_DDL));
  }
}
