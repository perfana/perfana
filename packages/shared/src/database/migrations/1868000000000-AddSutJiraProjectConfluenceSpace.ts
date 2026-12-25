import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Per-system Jira project and Confluence space, both a map of connection id to key on
 * `systems_under_test`, the shape of `confluence_parent_pages` (migration 1836). A missing key means
 * the connection's own default; a key naming a connection that is gone is ignored.
 *
 * **Numbered above 1791** (root CLAUDE.md #64): no SAVEPOINT, safe to repeat, and a bounded wait for
 * the ACCESS EXCLUSIVE lock. Constant defaults make it catalog-only.
 */
const withBoundedLockWait = (label: string, body: string): string => `
  DO $sut_targets$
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
  $sut_targets$;
`;

export class AddSutJiraProjectConfluenceSpace1868000000000 implements MigrationInterface {
  name = 'AddSutJiraProjectConfluenceSpace1868000000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(withBoundedLockWait('add jira_project_keys and confluence_space_keys',
      `ALTER TABLE public.systems_under_test
          ADD COLUMN IF NOT EXISTS jira_project_keys jsonb NOT NULL DEFAULT '{}'::jsonb,
          ADD COLUMN IF NOT EXISTS confluence_space_keys jsonb NOT NULL DEFAULT '{}'::jsonb;`));
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(withBoundedLockWait('drop jira_project_keys and confluence_space_keys',
      `ALTER TABLE public.systems_under_test
          DROP COLUMN IF EXISTS jira_project_keys,
          DROP COLUMN IF EXISTS confluence_space_keys;`));
  }
}
