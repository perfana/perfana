import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * `systems_under_test.splunk_level_field` / `splunk_service_field`: the Splunk field that carries the
 * log level and the one that names the application, per system. NULL means "use the connection's"
 * (`splunk_configs.level_field` / `service_field`), so every existing system keeps reading exactly
 * what it read before. One Splunk instance serves many systems with different log formats, so a
 * connection-wide field could not fit them all; a finer scope (per source) cannot work, because a
 * run's sources are combined into one search that names one field.
 *
 * Nullable with no default: catalog-only, and a SUT bundle exported before this migration imports
 * cleanly.
 *
 * **Numbered above 1791** (root CLAUDE.md #64): no SAVEPOINT, safe to repeat, and the ACCESS
 * EXCLUSIVE wait bounded with the previous `lock_timeout` restored on both exit paths (the 1853
 * helper).
 */
const withBoundedLockWait = (label: string, body: string): string => `
  DO $splunk_log_fields$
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
            'could not ${label}: systems_under_test stayed locked across % attempts. Find the long-running transaction (pg_stat_activity) and retry the deploy.', attempt;
        END IF;
        PERFORM pg_sleep(3);
      END;
    END LOOP;
  END
  $splunk_log_fields$;
`;

export class AddSplunkLogFieldsPerSystem1854000000000 implements MigrationInterface {
  name = 'AddSplunkLogFieldsPerSystem1854000000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(withBoundedLockWait('add the Splunk log fields',
      'ALTER TABLE public.systems_under_test ADD COLUMN IF NOT EXISTS splunk_level_field varchar(100), ADD COLUMN IF NOT EXISTS splunk_service_field varchar(100);'));
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(withBoundedLockWait('drop the Splunk log fields',
      'ALTER TABLE public.systems_under_test DROP COLUMN IF EXISTS splunk_level_field, DROP COLUMN IF EXISTS splunk_service_field;'));
  }
}
