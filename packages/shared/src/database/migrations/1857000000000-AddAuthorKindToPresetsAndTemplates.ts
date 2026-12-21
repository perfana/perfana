import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * `author_kind` on graph, compare and trends presets and on report templates: 'user', or
 * 'agent' when the in-app AI agent (X-Perfana-Agent) or an API key saved it, so the preset and
 * template lists can mark it AI. The same column and values as test_run_comments (1828) and
 * test_run_stories.
 *
 * Catalog-only (constant DEFAULT). **Numbered above 1791** (root CLAUDE.md #64): no SAVEPOINT,
 * idempotent, lock wait bounded.
 */

const TABLES = ['graph_presets', 'compare_filter_presets', 'trends_filter_presets', 'report_templates'];

const UP_DDL = TABLES.map((t) => `
  ALTER TABLE public.${t} ADD COLUMN IF NOT EXISTS author_kind character varying(16) NOT NULL DEFAULT 'user';
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_${t}_author_kind') THEN
    ALTER TABLE public.${t} ADD CONSTRAINT chk_${t}_author_kind CHECK (author_kind IN ('user', 'agent'));
  END IF;`).join('\n');

const DOWN_DDL = TABLES.map((t) => `
  ALTER TABLE public.${t} DROP CONSTRAINT IF EXISTS chk_${t}_author_kind;
  ALTER TABLE public.${t} DROP COLUMN IF EXISTS author_kind;`).join('\n');

const withBoundedLockWait = (label: string, ddl: string): string => `
  DO $author_kind$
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
            'could not ${label}: a preset or template table stayed locked across % attempts. Find the long-running transaction (pg_stat_activity) and retry the deploy.', attempt;
        END IF;
        PERFORM pg_sleep(3);
      END;
    END LOOP;
  END
  $author_kind$;
`;

export class AddAuthorKindToPresetsAndTemplates1857000000000 implements MigrationInterface {
  name = 'AddAuthorKindToPresetsAndTemplates1857000000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(withBoundedLockWait('add author_kind', UP_DDL));
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(withBoundedLockWait('drop author_kind', DOWN_DDL));
  }
}
