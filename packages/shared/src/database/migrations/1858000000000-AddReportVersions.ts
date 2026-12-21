import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Report versions. A regenerate from the builder on an existing report writes a new
 * generated_reports row in the same lineage instead of an unrelated report.
 *
 * - version_group_id: the lineage's first report. NULL on that first report itself.
 * - version_number: 1 for the first report, then +1 per regenerate.
 * - configuration: the sections, styling and language the report was generated from, so a
 *   version can be diffed and reopened without depending on a template that may have moved on.
 *   NULL on reports made before this migration.
 *
 * Numbered above 1791 (root CLAUDE.md #64): no SAVEPOINT, no COMMIT, bounded lock wait.
 * generated_reports is a small table, so the index build is brief.
 */

const UP_DDL = `
  ALTER TABLE public.generated_reports ADD COLUMN IF NOT EXISTS version_group_id uuid NULL;
  ALTER TABLE public.generated_reports ADD COLUMN IF NOT EXISTS version_number integer NOT NULL DEFAULT 1;
  ALTER TABLE public.generated_reports ADD COLUMN IF NOT EXISTS configuration jsonb NULL;
  CREATE INDEX IF NOT EXISTS idx_generated_reports_version_group_id ON public.generated_reports (version_group_id);
`;

const DOWN_DDL = `
  DROP INDEX IF EXISTS public.idx_generated_reports_version_group_id;
  ALTER TABLE public.generated_reports DROP COLUMN IF EXISTS configuration;
  ALTER TABLE public.generated_reports DROP COLUMN IF EXISTS version_number;
  ALTER TABLE public.generated_reports DROP COLUMN IF EXISTS version_group_id;
`;

const withBoundedLockWait = (label: string, ddl: string): string => `
  DO $report_versions$
  DECLARE
    attempt int := 0;
    prev_lock_timeout text := current_setting('lock_timeout');
  BEGIN
    PERFORM set_config('lock_timeout', '3s', false);
    LOOP
      attempt := attempt + 1;
      BEGIN
        ${ddl}
        PERFORM set_config('lock_timeout', prev_lock_timeout, false);
        EXIT;
      EXCEPTION WHEN lock_not_available THEN
        IF attempt >= 10 THEN
          PERFORM set_config('lock_timeout', prev_lock_timeout, false);
          RAISE EXCEPTION
            'could not ${label}: generated_reports stayed locked across % attempts. Find the long-running transaction (pg_stat_activity) and retry the deploy.', attempt;
        END IF;
        PERFORM pg_sleep(3);
      END;
    END LOOP;
  END
  $report_versions$;
`;

export class AddReportVersions1858000000000 implements MigrationInterface {
  name = 'AddReportVersions1858000000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(withBoundedLockWait('add report versions', UP_DDL));
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(withBoundedLockWait('drop report versions', DOWN_DDL));
  }
}
