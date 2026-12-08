import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Elasticsearch integration (docs/reference/Features/Elasticsearch Log Metrics (spec).md), the
 * Elasticsearch twin of the Loki tables (1838-1841) in their final shape:
 *
 * - elasticsearch_configs: an Elasticsearch datasource on a Grafana instance Perfana already holds
 *   credentials for, plus the fields that carry a document's level, application, message and time.
 *   No credentials of its own; every query goes through that instance (`/api/ds/query`).
 * - elasticsearch_mappings: field matchers mapped to a system at sut / environment / workload level.
 * - elasticsearch_queries: one panel per row, collected into ds_metrics on an artificial dashboard.
 * - elasticsearch_run_patterns / _samples / _services: per-run snapshots of the top log patterns,
 *   the latest error / warning lines and the lines per application, taken at analysis. Keyed on the
 *   run's varchar test_run_id with no FK to test_runs; the test-run delete removes them, the SUT
 *   delete cascades.
 *
 * Owned resources with the four standard RLS policies. Every FK column has a child-side index
 * (root CLAUDE.md #57). metrics_source_id / application_dashboard_id carry no FK, as on
 * loki_queries. The REFERENCES on systems_under_test and grafana_instances take SHARE ROW
 * EXCLUSIVE, so the wait is bounded the same way as 1838.
 *
 * **Numbered above 1791** (root CLAUDE.md #64): no SAVEPOINT, no reliance on the batch transaction,
 * idempotent. Not added to schema-sql.ts: a greenfield install runs the consolidated schema and
 * then this migration, which creates them.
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
  CREATE TABLE IF NOT EXISTS public.elasticsearch_configs (
    id uuid NOT NULL DEFAULT uuid_generate_v4() PRIMARY KEY,
    label character varying(255) NOT NULL,
    grafana_instance_id uuid NOT NULL REFERENCES public.grafana_instances(id) ON DELETE CASCADE,
    datasource_uid character varying(255) NOT NULL,
    datasource_name character varying(255),
    level_field character varying(255) NOT NULL DEFAULT 'level',
    service_field character varying(255) NOT NULL DEFAULT 'service',
    message_field character varying(255) NOT NULL DEFAULT 'message',
    time_field character varying(255) NOT NULL DEFAULT '@timestamp',
    max_concurrent_queries integer NOT NULL DEFAULT 2
      CONSTRAINT ck_elasticsearch_configs_max_concurrent CHECK (max_concurrent_queries BETWEEN 1 AND 20),
    ${OWNERSHIP},
    CONSTRAINT uq_elasticsearch_configs_datasource UNIQUE (grafana_instance_id, datasource_uid)
  );
  CREATE INDEX IF NOT EXISTS idx_elasticsearch_configs_grafana_instance ON public.elasticsearch_configs (grafana_instance_id);
  ${policies('elasticsearch_configs')}

  CREATE TABLE IF NOT EXISTS public.elasticsearch_mappings (
    id uuid NOT NULL DEFAULT uuid_generate_v4() PRIMARY KEY,
    elasticsearch_config_id uuid NOT NULL REFERENCES public.elasticsearch_configs(id) ON DELETE CASCADE,
    system_under_test_id uuid NOT NULL REFERENCES public.systems_under_test(id) ON DELETE CASCADE,
    test_environment character varying(255),
    workload character varying(255),
    level character varying(50) NOT NULL
      CONSTRAINT ck_elasticsearch_mappings_level CHECK (
        (level = 'sut' AND test_environment IS NULL AND workload IS NULL)
        OR (level = 'environment' AND test_environment IS NOT NULL AND workload IS NULL)
        OR (level = 'workload' AND test_environment IS NOT NULL AND workload IS NOT NULL)),
    matchers jsonb NOT NULL,
    filter character varying(4000) NOT NULL,
    labels text[] NOT NULL DEFAULT '{}',
    ${OWNERSHIP},
    CONSTRAINT uq_elasticsearch_mappings_slot UNIQUE NULLS NOT DISTINCT
      (system_under_test_id, test_environment, workload, elasticsearch_config_id, filter)
  );
  CREATE INDEX IF NOT EXISTS idx_elasticsearch_mappings_config ON public.elasticsearch_mappings (elasticsearch_config_id);
  ${policies('elasticsearch_mappings')}

  CREATE TABLE IF NOT EXISTS public.elasticsearch_queries (
    id uuid NOT NULL DEFAULT uuid_generate_v4() PRIMARY KEY,
    elasticsearch_config_id uuid NOT NULL REFERENCES public.elasticsearch_configs(id) ON DELETE CASCADE,
    system_under_test_id uuid NOT NULL REFERENCES public.systems_under_test(id) ON DELETE CASCADE,
    test_environment character varying(255) NOT NULL,
    workload character varying(255) NOT NULL,
    dashboard_label character varying(255) NOT NULL DEFAULT 'Elasticsearch logs',
    application_dashboard_id uuid,
    metrics_source_id uuid,
    panel_title character varying(500) NOT NULL,
    panel_id integer NOT NULL,
    query text NOT NULL,
    split_by character varying(255),
    aggregation character varying(255) NOT NULL DEFAULT 'count',
    metric_unit character varying(50) NOT NULL DEFAULT 'short',
    max_series integer NOT NULL DEFAULT 20
      CONSTRAINT ck_elasticsearch_queries_max_series CHECK (max_series BETWEEN 1 AND 100),
    enabled boolean NOT NULL DEFAULT true,
    ${OWNERSHIP},
    CONSTRAINT uq_elasticsearch_queries_panel UNIQUE (system_under_test_id, test_environment, workload, dashboard_label, panel_id)
  );
  CREATE INDEX IF NOT EXISTS idx_elasticsearch_queries_config ON public.elasticsearch_queries (elasticsearch_config_id);
  ${policies('elasticsearch_queries')}

  CREATE TABLE IF NOT EXISTS public.elasticsearch_run_patterns (
    id uuid NOT NULL DEFAULT uuid_generate_v4() PRIMARY KEY,
    test_run_id character varying(255) NOT NULL,
    system_under_test_id uuid NOT NULL REFERENCES public.systems_under_test(id) ON DELETE CASCADE,
    elasticsearch_config_id uuid,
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
  CREATE INDEX IF NOT EXISTS idx_elasticsearch_run_patterns_run ON public.elasticsearch_run_patterns (test_run_id);
  CREATE INDEX IF NOT EXISTS idx_elasticsearch_run_patterns_sut ON public.elasticsearch_run_patterns (system_under_test_id);
  ${policies('elasticsearch_run_patterns')}

  CREATE TABLE IF NOT EXISTS public.elasticsearch_run_samples (
    id uuid NOT NULL DEFAULT uuid_generate_v4() PRIMARY KEY,
    test_run_id character varying(255) NOT NULL,
    system_under_test_id uuid NOT NULL REFERENCES public.systems_under_test(id) ON DELETE CASCADE,
    elasticsearch_config_id uuid,
    "time" timestamptz NOT NULL,
    level character varying(50),
    line text NOT NULL,
    labels jsonb NOT NULL DEFAULT '{}',
    service character varying(255),
    ${OWNERSHIP}
  );
  CREATE INDEX IF NOT EXISTS idx_elasticsearch_run_samples_run ON public.elasticsearch_run_samples (test_run_id);
  CREATE INDEX IF NOT EXISTS idx_elasticsearch_run_samples_sut ON public.elasticsearch_run_samples (system_under_test_id);
  ${policies('elasticsearch_run_samples')}

  CREATE TABLE IF NOT EXISTS public.elasticsearch_run_services (
    id uuid NOT NULL DEFAULT uuid_generate_v4() PRIMARY KEY,
    test_run_id character varying(255) NOT NULL,
    system_under_test_id uuid NOT NULL REFERENCES public.systems_under_test(id) ON DELETE CASCADE,
    elasticsearch_config_id uuid,
    service character varying(255) NOT NULL,
    total_lines bigint NOT NULL,
    error_lines bigint NOT NULL,
    warn_lines bigint NOT NULL,
    level_lines jsonb,
    ${OWNERSHIP}
  );
  CREATE INDEX IF NOT EXISTS idx_elasticsearch_run_services_run ON public.elasticsearch_run_services (test_run_id);
  CREATE INDEX IF NOT EXISTS idx_elasticsearch_run_services_sut ON public.elasticsearch_run_services (system_under_test_id);
  ${policies('elasticsearch_run_services')}
`;

// Drops the six tables only. Rows collection wrote elsewhere (metrics_sources with source_type
// 'elasticsearch', their artificial dashboards, ds_metrics and ds_compare_config) are run history
// and stay, as 1838's down() leaves Loki's.
const DOWN_DDL = `
  DROP TABLE IF EXISTS public.elasticsearch_run_services;
  DROP TABLE IF EXISTS public.elasticsearch_run_samples;
  DROP TABLE IF EXISTS public.elasticsearch_run_patterns;
  DROP TABLE IF EXISTS public.elasticsearch_queries;
  DROP TABLE IF EXISTS public.elasticsearch_mappings;
  DROP TABLE IF EXISTS public.elasticsearch_configs;
`;

const withBoundedLockWait = (label: string, ddl: string): string => `
  DO $es$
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
            'could not ${label}: systems_under_test or grafana_instances stayed locked across % attempts. Find the long-running transaction (pg_stat_activity, often a SUT deletion) and retry the deploy.', attempt;
        END IF;
        PERFORM pg_sleep(3);
      END;
    END LOOP;
  END
  $es$;
`;

export class AddElasticsearchIntegration1850000000000 implements MigrationInterface {
  name = 'AddElasticsearchIntegration1850000000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(withBoundedLockWait('create the Elasticsearch tables', UP_DDL));
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(withBoundedLockWait('drop the Elasticsearch tables', DOWN_DDL));
  }
}
