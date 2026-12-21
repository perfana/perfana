import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Splunk full parity with Elasticsearch (the Elasticsearch twin of the Loki tables, 1838-1841),
 * the database half:
 *
 * - splunk_configs.service_field / level_field: the fields that name an application and carry a
 *   document's log level. Constant defaults, so the ADD COLUMN touches only the catalog.
 *   service_field defaults to 'service', level_field to 'log_level' (the Splunk field names).
 * - splunk_run_patterns / splunk_run_samples / splunk_run_services: per-run snapshots of the top log
 *   patterns, the latest error / warning lines and the lines per application, taken at analysis,
 *   the same shape as 1850's elasticsearch_run_*. Keyed on the run's varchar test_run_id with no FK
 *   to test_runs; the test-run delete removes them, the SUT delete cascades. splunk_run_services
 *   carries level_lines jsonb (1841 added it to loki_run_services for the same reason).
 *
 * Owned resources with the four standard RLS policies. Every FK column has a child-side index
 * (root CLAUDE.md #57). splunk_config_id on the snapshots carries no FK, as on the Elasticsearch
 * snapshots. The REFERENCES on systems_under_test takes SHARE ROW EXCLUSIVE, so the wait is bounded
 * the same way as 1850.
 *
 * **Numbered above 1791** (root CLAUDE.md #64): no SAVEPOINT, no reliance on the batch transaction,
 * idempotent. Not added to schema-sql.ts: a greenfield install runs the consolidated schema and then
 * this migration, which creates them.
 */

const policies = (table: string): string => `
  ALTER TABLE public.${table} ENABLE ROW LEVEL SECURITY;
  ALTER TABLE public.${table} FORCE ROW LEVEL SECURITY;
  DROP POLICY IF EXISTS rls_${table}_select ON public.${table};
  CREATE POLICY rls_${table}_select ON public.${table} FOR SELECT
    USING (public.can_access_resource(organization_id, team_id, (created_by)::text));
  DROP POLICY IF EXISTS rls_${table}_insert ON public.${table};
  CREATE POLICY rls_${table}_insert ON public.${table} FOR INSERT
    WITH CHECK (public.is_global_admin() OR public.can_access_resource(organization_id, team_id, (created_by)::text));
  DROP POLICY IF EXISTS rls_${table}_update ON public.${table};
  CREATE POLICY rls_${table}_update ON public.${table} FOR UPDATE
    USING (public.can_modify_resource(organization_id, team_id, (created_by)::text));
  DROP POLICY IF EXISTS rls_${table}_delete ON public.${table};
  CREATE POLICY rls_${table}_delete ON public.${table} FOR DELETE
    USING (public.can_modify_resource(organization_id, team_id, (created_by)::text));
`;

const OWNERSHIP = `
    organization_id uuid NOT NULL,
    team_id uuid,
    created_by character varying(255),
    updated_by character varying(255),
    created_at timestamp without time zone NOT NULL DEFAULT now(),
    updated_at timestamp without time zone NOT NULL DEFAULT now()
`;

const UP_DDL = `
  ALTER TABLE public.splunk_configs ADD COLUMN IF NOT EXISTS service_field character varying(100) NOT NULL DEFAULT 'service';
  ALTER TABLE public.splunk_configs ADD COLUMN IF NOT EXISTS level_field character varying(100) NOT NULL DEFAULT 'log_level';

  CREATE TABLE IF NOT EXISTS public.splunk_run_patterns (
    id uuid NOT NULL DEFAULT uuid_generate_v4() PRIMARY KEY,
    test_run_id character varying(255) NOT NULL,
    system_under_test_id uuid NOT NULL REFERENCES public.systems_under_test(id) ON DELETE CASCADE,
    splunk_config_id uuid,
    pattern text NOT NULL,
    pattern_key text NOT NULL,
    level character varying(50),
    count bigint NOT NULL,
    first_seen timestamptz,
    last_seen timestamptz,
    source character varying(20) NOT NULL DEFAULT 'sampled',
    service character varying(255),
    ${OWNERSHIP}
  );
  CREATE INDEX IF NOT EXISTS idx_splunk_run_patterns_run ON public.splunk_run_patterns (test_run_id);
  CREATE INDEX IF NOT EXISTS idx_splunk_run_patterns_sut ON public.splunk_run_patterns (system_under_test_id);
  ${policies('splunk_run_patterns')}

  CREATE TABLE IF NOT EXISTS public.splunk_run_samples (
    id uuid NOT NULL DEFAULT uuid_generate_v4() PRIMARY KEY,
    test_run_id character varying(255) NOT NULL,
    system_under_test_id uuid NOT NULL REFERENCES public.systems_under_test(id) ON DELETE CASCADE,
    splunk_config_id uuid,
    "time" timestamptz NOT NULL,
    level character varying(50),
    line text NOT NULL,
    labels jsonb NOT NULL DEFAULT '{}',
    service character varying(255),
    ${OWNERSHIP}
  );
  CREATE INDEX IF NOT EXISTS idx_splunk_run_samples_run ON public.splunk_run_samples (test_run_id);
  CREATE INDEX IF NOT EXISTS idx_splunk_run_samples_sut ON public.splunk_run_samples (system_under_test_id);
  ${policies('splunk_run_samples')}

  CREATE TABLE IF NOT EXISTS public.splunk_run_services (
    id uuid NOT NULL DEFAULT uuid_generate_v4() PRIMARY KEY,
    test_run_id character varying(255) NOT NULL,
    system_under_test_id uuid NOT NULL REFERENCES public.systems_under_test(id) ON DELETE CASCADE,
    splunk_config_id uuid,
    service character varying(255) NOT NULL,
    total_lines bigint NOT NULL,
    error_lines bigint NOT NULL,
    warn_lines bigint NOT NULL,
    level_lines jsonb,
    ${OWNERSHIP}
  );
  CREATE INDEX IF NOT EXISTS idx_splunk_run_services_run ON public.splunk_run_services (test_run_id);
  CREATE INDEX IF NOT EXISTS idx_splunk_run_services_sut ON public.splunk_run_services (system_under_test_id);
  ${policies('splunk_run_services')}
`;

// Drops the three snapshot tables, then the two config columns that up() added first. Rows Splunk
// collection wrote elsewhere stay, as 1825's down() leaves them.
const DOWN_DDL = `
  DROP TABLE IF EXISTS public.splunk_run_services;
  DROP TABLE IF EXISTS public.splunk_run_samples;
  DROP TABLE IF EXISTS public.splunk_run_patterns;
  ALTER TABLE public.splunk_configs DROP COLUMN IF EXISTS level_field;
  ALTER TABLE public.splunk_configs DROP COLUMN IF EXISTS service_field;
`;

const withBoundedLockWait = (label: string, ddl: string): string => `
  DO $splunk_full_parity$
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
            'could not ${label}: systems_under_test or splunk_configs stayed locked across % attempts. Find the long-running transaction (pg_stat_activity, often a SUT deletion) and retry the deploy.', attempt;
        END IF;
        PERFORM pg_sleep(3);
      END;
    END LOOP;
  END
  $splunk_full_parity$;
`;

export class AddSplunkFullParity1852000000000 implements MigrationInterface {
  name = 'AddSplunkFullParity1852000000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(withBoundedLockWait('add the Splunk full-parity schema', UP_DDL));
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(withBoundedLockWait('drop the Splunk full-parity schema', DOWN_DDL));
  }
}
