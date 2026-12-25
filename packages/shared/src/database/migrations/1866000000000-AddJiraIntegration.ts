import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Jira: `jira_configs` (an organization's connections, `api_token` encrypted by the entity) and
 * `test_run_issues` (the issues created from a run, shown on the run with their live status).
 *
 * An issue link goes with its run, and survives its investigation or connection being deleted. Every
 * foreign key has its child-side index (root CLAUDE.md #57). Both tables are owned resources with the
 * four standard RLS policies. The FKs take SHARE ROW EXCLUSIVE on their parents, so the lock wait is
 * bounded. **Numbered above 1791** (root CLAUDE.md #64): no SAVEPOINT, idempotent.
 */

const UP_DDL = `
  CREATE TABLE IF NOT EXISTS public.jira_configs (
    id uuid NOT NULL DEFAULT uuid_generate_v4() PRIMARY KEY,
    label character varying(255) NOT NULL,
    base_url character varying(500) NOT NULL,
    deployment character varying(20) NOT NULL DEFAULT 'cloud',
    cloud_id character varying(64),
    username character varying(255),
    api_token text NOT NULL,
    project_key character varying(255) NOT NULL,
    issue_type character varying(255) NOT NULL,
    use_proxy boolean NOT NULL DEFAULT false,
    organization_id uuid NOT NULL,
    team_id uuid,
    created_by character varying(255),
    updated_by character varying(255),
    created_at timestamp without time zone NOT NULL DEFAULT now(),
    updated_at timestamp without time zone NOT NULL DEFAULT now(),
    CONSTRAINT ck_jira_configs_deployment CHECK (deployment IN ('cloud', 'datacenter'))
  );
  CREATE INDEX IF NOT EXISTS idx_jira_configs_organization_id ON public.jira_configs (organization_id);

  CREATE TABLE IF NOT EXISTS public.test_run_issues (
    id uuid NOT NULL DEFAULT uuid_generate_v4() PRIMARY KEY,
    test_run_id uuid NOT NULL REFERENCES public.test_runs(id) ON DELETE CASCADE,
    story_id uuid REFERENCES public.test_run_stories(id) ON DELETE SET NULL,
    jira_config_id uuid REFERENCES public.jira_configs(id) ON DELETE SET NULL,
    issue_key character varying(255) NOT NULL,
    issue_url character varying(1000) NOT NULL,
    summary character varying(255) NOT NULL,
    organization_id uuid NOT NULL,
    team_id uuid,
    created_by character varying(255) NOT NULL,
    created_by_name character varying(255) NOT NULL,
    created_at timestamp with time zone NOT NULL DEFAULT now()
  );
  CREATE INDEX IF NOT EXISTS idx_test_run_issues_run ON public.test_run_issues (test_run_id, created_at);
  CREATE INDEX IF NOT EXISTS idx_test_run_issues_story ON public.test_run_issues (story_id);
  CREATE INDEX IF NOT EXISTS idx_test_run_issues_config ON public.test_run_issues (jira_config_id);

  ALTER TABLE public.jira_configs ENABLE ROW LEVEL SECURITY;
  ALTER TABLE public.jira_configs FORCE ROW LEVEL SECURITY;
  DROP POLICY IF EXISTS rls_jira_configs_select ON public.jira_configs;
  CREATE POLICY rls_jira_configs_select ON public.jira_configs FOR SELECT
    USING (public.can_access_resource(organization_id, team_id, (created_by)::text));
  DROP POLICY IF EXISTS rls_jira_configs_insert ON public.jira_configs;
  CREATE POLICY rls_jira_configs_insert ON public.jira_configs FOR INSERT
    WITH CHECK (public.is_global_admin() OR public.can_access_resource(organization_id, team_id, (created_by)::text));
  DROP POLICY IF EXISTS rls_jira_configs_update ON public.jira_configs;
  CREATE POLICY rls_jira_configs_update ON public.jira_configs FOR UPDATE
    USING (public.can_modify_resource(organization_id, team_id, (created_by)::text));
  DROP POLICY IF EXISTS rls_jira_configs_delete ON public.jira_configs;
  CREATE POLICY rls_jira_configs_delete ON public.jira_configs FOR DELETE
    USING (public.can_modify_resource(organization_id, team_id, (created_by)::text));

  ALTER TABLE public.test_run_issues ENABLE ROW LEVEL SECURITY;
  ALTER TABLE public.test_run_issues FORCE ROW LEVEL SECURITY;
  DROP POLICY IF EXISTS rls_test_run_issues_select ON public.test_run_issues;
  CREATE POLICY rls_test_run_issues_select ON public.test_run_issues FOR SELECT
    USING (public.can_access_resource(organization_id, team_id, (created_by)::text));
  DROP POLICY IF EXISTS rls_test_run_issues_insert ON public.test_run_issues;
  CREATE POLICY rls_test_run_issues_insert ON public.test_run_issues FOR INSERT
    WITH CHECK (public.is_global_admin() OR public.can_access_resource(organization_id, team_id, (created_by)::text));
  DROP POLICY IF EXISTS rls_test_run_issues_update ON public.test_run_issues;
  CREATE POLICY rls_test_run_issues_update ON public.test_run_issues FOR UPDATE
    USING (public.can_modify_resource(organization_id, team_id, (created_by)::text));
  DROP POLICY IF EXISTS rls_test_run_issues_delete ON public.test_run_issues;
  CREATE POLICY rls_test_run_issues_delete ON public.test_run_issues FOR DELETE
    USING (public.can_modify_resource(organization_id, team_id, (created_by)::text));
`;

const DOWN_DDL = `
  DROP TABLE IF EXISTS public.test_run_issues;
  DROP TABLE IF EXISTS public.jira_configs;
`;

const withBoundedLockWait = (label: string, ddl: string): string => `
  DO $jira$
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
            'could not ${label}: test_runs or test_run_stories stayed locked across % attempts. Find the long-running transaction (pg_stat_activity) and retry the deploy.', attempt;
        END IF;
        PERFORM pg_sleep(3);
      END;
    END LOOP;
  END
  $jira$;
`;

export class AddJiraIntegration1866000000000 implements MigrationInterface {
  name = 'AddJiraIntegration1866000000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(withBoundedLockWait('create the Jira tables', UP_DDL));
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(withBoundedLockWait('drop the Jira tables', DOWN_DDL));
  }
}
