import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * AI agent settings per organization (the in-app "Ask Perfana" agent).
 *
 * - agent_provider: 'anthropic' | 'openai' | 'google' | 'openai-compatible' | 'claude-code'.
 *   NULL means "use the deployment default" (AGENT_* env vars, else a detected Claude login).
 * - agent_model: model id for that provider; NULL picks the provider's default.
 * - agent_base_url: endpoint for 'openai-compatible' (Ollama, LM Studio, vLLM); its host is
 *   checked against private addresses at connect time unless AGENT_MODEL_ALLOWED_HOSTS lists it.
 * - agent_api_key: the provider's key, or a `claude setup-token` OAuth token for 'claude-code',
 *   encrypted with ENCRYPTION_KEY. The entity never selects it by default.
 *
 * All four are nullable and catalog-only. **Numbered above 1791** (root CLAUDE.md #64): no
 * SAVEPOINT, idempotent, lock wait bounded.
 */

const UP_DDL = `
  ALTER TABLE public.organizations ADD COLUMN IF NOT EXISTS agent_provider character varying(32);
  ALTER TABLE public.organizations ADD COLUMN IF NOT EXISTS agent_model character varying(200);
  ALTER TABLE public.organizations ADD COLUMN IF NOT EXISTS agent_base_url character varying(500);
  ALTER TABLE public.organizations ADD COLUMN IF NOT EXISTS agent_api_key text;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_organizations_agent_provider') THEN
    ALTER TABLE public.organizations ADD CONSTRAINT chk_organizations_agent_provider
      CHECK (agent_provider IS NULL OR agent_provider IN ('anthropic', 'openai', 'google', 'openai-compatible', 'claude-code'));
  END IF;
`;

const DOWN_DDL = `
  ALTER TABLE public.organizations DROP CONSTRAINT IF EXISTS chk_organizations_agent_provider;
  ALTER TABLE public.organizations DROP COLUMN IF EXISTS agent_api_key;
  ALTER TABLE public.organizations DROP COLUMN IF EXISTS agent_base_url;
  ALTER TABLE public.organizations DROP COLUMN IF EXISTS agent_model;
  ALTER TABLE public.organizations DROP COLUMN IF EXISTS agent_provider;
`;

const withBoundedLockWait = (label: string, ddl: string): string => `
  DO $agent_settings$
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
  $agent_settings$;
`;

export class AddAgentSettings1856000000000 implements MigrationInterface {
  name = 'AddAgentSettings1856000000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(withBoundedLockWait('add agent settings columns', UP_DDL));
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(withBoundedLockWait('drop agent settings columns', DOWN_DDL));
  }
}
