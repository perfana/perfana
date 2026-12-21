import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Report language.
 *
 * - organizations.report_language: the organization's default language for generated reports
 *   ('en' or 'nl'). NOT NULL DEFAULT 'en', so every existing organization keeps English.
 * - generated_reports.language: a per-report override. NULL means "the organization's default at
 *   generation time", which is also what every report generated before this migration reads as.
 *
 * Both columns are catalog-only (a constant default needs no rewrite since PG 11). The CHECKs
 * are added as ordinary, validating constraints, which scan the table under its ACCESS EXCLUSIVE
 * lock: acceptable only because both tables are small and every existing value is the default or
 * NULL. On a large table use `ADD CONSTRAINT ... NOT VALID` and a separate `VALIDATE CONSTRAINT`.
 * **Numbered above 1791** (root CLAUDE.md #64): no SAVEPOINT, idempotent, lock wait bounded.
 */

const UP_DDL = `
  ALTER TABLE public.organizations ADD COLUMN IF NOT EXISTS report_language character varying(8) NOT NULL DEFAULT 'en';
  ALTER TABLE public.generated_reports ADD COLUMN IF NOT EXISTS language character varying(8);
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_organizations_report_language') THEN
    ALTER TABLE public.organizations ADD CONSTRAINT chk_organizations_report_language CHECK (report_language IN ('en', 'nl'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_generated_reports_language') THEN
    ALTER TABLE public.generated_reports ADD CONSTRAINT chk_generated_reports_language CHECK (language IS NULL OR language IN ('en', 'nl'));
  END IF;
`;

const DOWN_DDL = `
  ALTER TABLE public.generated_reports DROP CONSTRAINT IF EXISTS chk_generated_reports_language;
  ALTER TABLE public.organizations DROP CONSTRAINT IF EXISTS chk_organizations_report_language;
  ALTER TABLE public.generated_reports DROP COLUMN IF EXISTS language;
  ALTER TABLE public.organizations DROP COLUMN IF EXISTS report_language;
`;

const withBoundedLockWait = (label: string, ddl: string): string => `
  DO $report_language$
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
            'could not ${label}: organizations or generated_reports stayed locked across % attempts. Find the long-running transaction (pg_stat_activity) and retry the deploy.', attempt;
        END IF;
        PERFORM pg_sleep(3);
      END;
    END LOOP;
  END
  $report_language$;
`;

export class AddReportLanguage1851000000000 implements MigrationInterface {
  name = 'AddReportLanguage1851000000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(withBoundedLockWait('add report language columns', UP_DDL));
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(withBoundedLockWait('drop report language columns', DOWN_DDL));
  }
}
