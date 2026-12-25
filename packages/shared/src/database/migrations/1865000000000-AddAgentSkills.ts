import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * `agent_skills`: an organization's own instructions for the in-app AI agent ("Ask Perfana").
 * A row with `builtin_key` replaces that built-in skill; the others are extra skills the agent
 * loads by description. Both unique indexes lead on organization_id, so the ON DELETE CASCADE from
 * organizations has its child-side index (root CLAUDE.md #57).
 *
 * An owned resource with the four standard RLS policies. The REFERENCES on organizations takes
 * SHARE ROW EXCLUSIVE, so the lock wait is bounded. **Numbered above 1791** (root CLAUDE.md #64):
 * no SAVEPOINT, idempotent. Not added to schema-sql.ts: a greenfield install runs this too.
 */

const UP_DDL = `
  CREATE TABLE IF NOT EXISTS public.agent_skills (
    id uuid NOT NULL DEFAULT uuid_generate_v4() PRIMARY KEY,
    name character varying(80) NOT NULL,
    description character varying(500) NOT NULL DEFAULT '',
    content text NOT NULL,
    enabled boolean NOT NULL DEFAULT true,
    builtin_key character varying(64),
    builtin_hash character varying(64),
    organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
    team_id uuid,
    created_by character varying(255),
    updated_by character varying(255),
    created_at timestamp without time zone NOT NULL DEFAULT now(),
    updated_at timestamp without time zone NOT NULL DEFAULT now()
  );
  CREATE UNIQUE INDEX IF NOT EXISTS uq_agent_skills_org_name ON public.agent_skills (organization_id, lower(name));
  CREATE UNIQUE INDEX IF NOT EXISTS uq_agent_skills_org_builtin ON public.agent_skills (organization_id, builtin_key);
  ALTER TABLE public.agent_skills ENABLE ROW LEVEL SECURITY;
  ALTER TABLE public.agent_skills FORCE ROW LEVEL SECURITY;
  DROP POLICY IF EXISTS rls_agent_skills_select ON public.agent_skills;
  CREATE POLICY rls_agent_skills_select ON public.agent_skills FOR SELECT
    USING (public.can_access_resource(organization_id, team_id, (created_by)::text));
  DROP POLICY IF EXISTS rls_agent_skills_insert ON public.agent_skills;
  CREATE POLICY rls_agent_skills_insert ON public.agent_skills FOR INSERT
    WITH CHECK (public.is_global_admin() OR public.can_access_resource(organization_id, team_id, (created_by)::text));
  DROP POLICY IF EXISTS rls_agent_skills_update ON public.agent_skills;
  CREATE POLICY rls_agent_skills_update ON public.agent_skills FOR UPDATE
    USING (public.can_modify_resource(organization_id, team_id, (created_by)::text));
  DROP POLICY IF EXISTS rls_agent_skills_delete ON public.agent_skills;
  CREATE POLICY rls_agent_skills_delete ON public.agent_skills FOR DELETE
    USING (public.can_modify_resource(organization_id, team_id, (created_by)::text));
`;

const DOWN_DDL = `
  DROP TABLE IF EXISTS public.agent_skills;
`;

const withBoundedLockWait = (label: string, ddl: string): string => `
  DO $agent_skills$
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
  $agent_skills$;
`;

export class AddAgentSkills1865000000000 implements MigrationInterface {
  name = 'AddAgentSkills1865000000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(withBoundedLockWait('create agent_skills', UP_DDL));
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(withBoundedLockWait('drop agent_skills', DOWN_DDL));
  }
}
