type SutFilter = 'bySut' | 'byTestRunVarchar' | 'byTestRunUuid' | 'byStoryOfTestRun' | 'byAppDashboard' | 'byTestEnvironment' | 'byReference';
type SutGroup = 'core' | 'optional' | 'raw' | 'shared';

export interface SutResource {
  table: string;
  filter: SutFilter;
  group: SutGroup;
  /** Only for group: 'shared' (filter: 'byReference'). $1 = sutId. Must SELECT row_to_json(t) AS r. */
  customSql?: string;
  /**
   * ORDER BY for a filtered export query (not for byReference, whose customSql is used as is).
   * Only needed where rows of one table reference each other: the importer inserts in 1000-row
   * batches, so a child row that lands in an earlier batch than its parent FK-violates.
   */
  orderBy?: string;
}

// Insert (dependency) order. This is the REVERSE of the delete cascade in
// apps/api/src/modules/systems-under-test/handlers/delete-system-under-test.handler.ts.
// Keep the two in sync: adding a table to the delete cascade means adding it here.
export const SUT_RESOURCES: SutResource[] = [
  // --- shared reference rows (must exist before the SUT / dashboards) ---
  // Its basic-auth password (migration 1847) travels encrypted, as dynatrace_configs' token does:
  // readable only where the importing environment shares the exporting one's ENCRYPTION_KEY.
  { table: 'pyroscope_instances', filter: 'byReference', group: 'shared',
    customSql: `SELECT row_to_json(t) AS r FROM pyroscope_instances t
                WHERE t.id = (SELECT pyroscope_instance_id FROM systems_under_test WHERE id = $1)` },
  // Note: DISTINCT must apply to the real row (via a subquery), not to the
  // row_to_json() result — Postgres' plain `json` type has no equality
  // operator, so `SELECT DISTINCT row_to_json(t)` fails with error 42883.
  // Two paths reach an instance, and the second is not optional. An artificial
  // Dynatrace application_dashboard has grafana_instance_id NULL (see "An artificial
  // Dynatrace dashboard is per-workload" in apps/api/CLAUDE.md) but still links the
  // synthetic grafana_dashboards row below — whose own grafana_instance_id is NOT NULL
  // and FKs here. Export only via ad.grafana_instance_id and a Dynatrace-only SUT ships
  // that dashboard with no instance to hang it on, and the import FK-violates.
  // `t.id IN (... UNION ...)` rather than a UNION of `gi.*`: unioning whole rows needs an
  // equality operator on every column, the same 42883 trap the note above describes.
  { table: 'grafana_instances', filter: 'byReference', group: 'shared',
    customSql: `SELECT row_to_json(t) AS r FROM grafana_instances t
                WHERE t.id IN (
                  SELECT ad.grafana_instance_id FROM application_dashboards ad
                  WHERE ad.system_under_test_id = $1
                  UNION
                  SELECT gd.grafana_instance_id FROM grafana_dashboards gd
                  JOIN application_dashboards ad ON ad.grafana_dashboard_id = gd.id
                  WHERE ad.system_under_test_id = $1
                  UNION
                  -- A Loki connection queries through a Grafana instance (NOT NULL FK), and a
                  -- system can map Loki streams before it has a panel on that instance.
                  SELECT lc.grafana_instance_id FROM loki_configs lc
                  WHERE lc.id IN (
                    SELECT loki_config_id FROM loki_stream_mappings WHERE system_under_test_id = $1
                    UNION
                    SELECT loki_config_id FROM loki_queries WHERE system_under_test_id = $1
                  )
                  UNION
                  -- Same for an Elasticsearch connection.
                  SELECT ec.grafana_instance_id FROM elasticsearch_configs ec
                  WHERE ec.id IN (
                    SELECT elasticsearch_config_id FROM elasticsearch_mappings WHERE system_under_test_id = $1
                    UNION
                    SELECT elasticsearch_config_id FROM elasticsearch_queries WHERE system_under_test_id = $1
                  )
                )` },
  { table: 'grafana_dashboards', filter: 'byReference', group: 'shared',
    customSql: `SELECT row_to_json(t) AS r FROM (
                  SELECT DISTINCT gd.* FROM grafana_dashboards gd
                  JOIN application_dashboards ad ON ad.grafana_dashboard_id = gd.id
                  WHERE ad.system_under_test_id = $1
                ) t` },
  // dynatrace_entity_mappings and dynatrace_queries both FK into
  // dynatrace_configs (discovered via FK-discovery, see sut-resource-graph.spec.ts).
  // t.id is the PK, so IN(...) already dedupes without needing DISTINCT.
  { table: 'dynatrace_configs', filter: 'byReference', group: 'shared',
    customSql: `SELECT row_to_json(t) AS r FROM dynatrace_configs t
                WHERE t.id IN (
                  SELECT dynatrace_config_id FROM dynatrace_entity_mappings WHERE system_under_test_id = $1
                  UNION
                  SELECT dynatrace_config_id FROM dynatrace_queries WHERE system_under_test_id = $1
                )` },
  // Same shape for Splunk: both children FK into splunk_configs. Credentials stay encrypted,
  // exactly as dynatrace_configs' do.
  { table: 'splunk_configs', filter: 'byReference', group: 'shared',
    customSql: `SELECT row_to_json(t) AS r FROM splunk_configs t
                WHERE t.id IN (
                  SELECT splunk_config_id FROM splunk_entity_mappings WHERE system_under_test_id = $1
                  UNION
                  SELECT splunk_config_id FROM splunk_queries WHERE system_under_test_id = $1
                )` },
  // Loki: both children FK into loki_configs, which FKs into grafana_instances (exported above).
  // A loki config holds no credentials of its own.
  { table: 'loki_configs', filter: 'byReference', group: 'shared',
    customSql: `SELECT row_to_json(t) AS r FROM loki_configs t
                WHERE t.id IN (
                  SELECT loki_config_id FROM loki_stream_mappings WHERE system_under_test_id = $1
                  UNION
                  SELECT loki_config_id FROM loki_queries WHERE system_under_test_id = $1
                )` },
  // Elasticsearch: the same shape as Loki, no credentials of its own.
  { table: 'elasticsearch_configs', filter: 'byReference', group: 'shared',
    customSql: `SELECT row_to_json(t) AS r FROM elasticsearch_configs t
                WHERE t.id IN (
                  SELECT elasticsearch_config_id FROM elasticsearch_mappings WHERE system_under_test_id = $1
                  UNION
                  SELECT elasticsearch_config_id FROM elasticsearch_queries WHERE system_under_test_id = $1
                )` },
  // tracing_services.tracing_instance_id is a NOT NULL FK here (ON DELETE CASCADE). Without the
  // instance in the bundle a SUT with a tracing service FK-violates the whole import. Shared, like
  // grafana_instances: not removed by the SUT delete cascade. No credentials, only URLs and flags.
  // label is UNIQUE, so an instance already here under another id loses ON CONFLICT; the importer
  // then points the service at that local instance (see resolveTracingInstances).
  { table: 'tracing_instances', filter: 'byReference', group: 'shared',
    customSql: `SELECT row_to_json(t) AS r FROM tracing_instances t
                WHERE t.id IN (SELECT tracing_instance_id FROM tracing_services WHERE system_under_test_id = $1)` },
  // generated_reports.template_id → report_templates(id): a report that still has its
  // template needs it in the bundle or the import FK-violates (NULL once the template
  // is deleted, which IN simply never matches). Templates
  // are scoped by system_id (SUT name) but can also be '*' (global, shared across
  // SUTs), so we can't filter by name — export exactly the templates referenced
  // by this SUT's generated_reports (superset of the selected runs → full cover).
  // Shared (not SUT-owned): imported ON CONFLICT DO NOTHING and, like
  // grafana_dashboards, deliberately NOT removed by the SUT delete cascade.
  { table: 'report_templates', filter: 'byReference', group: 'shared',
    customSql: `SELECT row_to_json(t) AS r FROM report_templates t
                WHERE t.id IN (
                  SELECT DISTINCT gr.template_id FROM generated_reports gr
                  JOIN test_runs tr ON tr.id = gr.test_run_id
                  WHERE tr.system_under_test_id = $1
                )` },

  // --- the SUT itself ---
  { table: 'systems_under_test', filter: 'bySut', group: 'core' },

  // --- metrics_sources FIRST among SUT children (NO ACTION FK; dependents need it) ---
  { table: 'metrics_sources', filter: 'bySut', group: 'core' },

  // --- test runs (parents of all per-run data) ---
  { table: 'test_runs', filter: 'bySut', group: 'core' },

  // --- application dashboards (depend on grafana + metrics_sources) ---
  { table: 'application_dashboards', filter: 'bySut', group: 'core' },

  // --- remaining SUT children ---
  { table: 'benchmarks', filter: 'bySut', group: 'core' },
  { table: 'expected_config_changes', filter: 'bySut', group: 'optional' },
  { table: 'events', filter: 'bySut', group: 'optional' },
  { table: 'tracing_services', filter: 'bySut', group: 'optional' },
  { table: 'deep_links', filter: 'bySut', group: 'optional' },
  { table: 'notification_channels', filter: 'bySut', group: 'optional' },
  { table: 'dynatrace_entity_mappings', filter: 'bySut', group: 'optional' },
  { table: 'dynatrace_queries', filter: 'bySut', group: 'optional' },
  { table: 'splunk_entity_mappings', filter: 'bySut', group: 'optional' },
  { table: 'splunk_queries', filter: 'bySut', group: 'optional' },
  { table: 'loki_stream_mappings', filter: 'bySut', group: 'optional' },
  { table: 'loki_queries', filter: 'bySut', group: 'optional' },
  { table: 'elasticsearch_mappings', filter: 'bySut', group: 'optional' },
  { table: 'elasticsearch_queries', filter: 'bySut', group: 'optional' },
  { table: 'workload_apdex_thresholds', filter: 'bySut', group: 'optional' },
  { table: 'workload_transaction_apdex_thresholds', filter: 'bySut', group: 'optional' },
  { table: 'system_under_test_test_environments', filter: 'bySut', group: 'optional' },
  { table: 'system_under_test_workloads', filter: 'byTestEnvironment', group: 'optional' },
  { table: 'scaling_sessions', filter: 'bySut', group: 'optional' },
  { table: 'sparse_metric_exclusions', filter: 'bySut', group: 'optional' },
  { table: 'alert_tag_filters', filter: 'bySut', group: 'optional' },
  { table: 'trends_filter_presets', filter: 'byAppDashboard', group: 'optional' },
  { table: 'compare_filter_presets', filter: 'byAppDashboard', group: 'optional' },

  // --- DS SUT-scoped tables ---
  { table: 'ds_compare_config', filter: 'bySut', group: 'core' },
  // Series grouping rules (migration 1819). FK parents are systems_under_test and
  // application_dashboards, both earlier in this list. Neither id is remapped on import (every
  // row carries its source PK), and organization_id / team_id are rewritten by the importer's
  // generic ownership remap. Must precede ds_metric_series_groups, whose rule_id points here.
  { table: 'series_grouping_rules', filter: 'bySut', group: 'core' },
  { table: 'provisioned_template_ds_compare_configs', filter: 'bySut', group: 'core' },
  { table: 'ds_control_groups', filter: 'bySut', group: 'core' },
  // Note: this table has no system_under_test_id column of its own; it hangs
  // off application_dashboards (see \d ds_control_group_statistics).
  { table: 'ds_control_group_statistics', filter: 'byAppDashboard', group: 'core' },

  // --- per-test-run child data (uuid key) ---
  { table: 'ds_metrics', filter: 'byTestRunVarchar', group: 'core' },
  { table: 'test_run_configs', filter: 'byTestRunUuid', group: 'core' },
  { table: 'awr_reports', filter: 'byTestRunUuid', group: 'optional' },
  { table: 'generated_reports', filter: 'byTestRunUuid', group: 'optional' },
  { table: 'test_run_alerts', filter: 'byTestRunUuid', group: 'optional' },
  { table: 'test_run_events', filter: 'byTestRunUuid', group: 'optional' },
  // Test-run comments (migrations 1827/1828), core so they travel with every exported run.
  // parent_id points at another comment of the same run, so roots are written before replies.
  // Soft-deleted rows travel too (empty body), because a marker root keeps its number and its
  // replies hang off it. test_run_comment_reads is deliberately NOT exported: read state is
  // per user and per environment. The importer stamps notified_at so the target's
  // notification sweep never announces an imported comment (design R9).
  { table: 'test_run_comments', filter: 'byTestRunUuid', group: 'core',
    orderBy: '(t.parent_id IS NOT NULL), t.created_at, t.id' },
  // Analysis stories (migration 1830) travel with their run's comments, which their steps
  // reference: stories after test_run_comments, steps after both. Ids are not remapped (every row
  // carries its source PK, as comments do), and organization_id / team_id are rewritten by the
  // importer's generic ownership remap. Drafts travel too: the bundle is an admin-only copy of the
  // run, and a draft stays its author's in the target (author_id is kept). Steps have no run
  // column of their own, so they are selected through their story (byStoryOfTestRun), and the
  // importer drops a step whose comment or story did not land rather than abort the import.
  // test_run_story_reads (migration 1834) is deliberately NOT exported, like
  // test_run_comment_reads: read state is per user and per environment. A story's activity_at
  // travels with it; a bundle from before 1834 imports with the column DEFAULT (now()).
  { table: 'test_run_stories', filter: 'byTestRunUuid', group: 'core' },
  { table: 'test_run_story_steps', filter: 'byStoryOfTestRun', group: 'core',
    orderBy: 't.story_id, t.position' },
  { table: 'graph_presets', filter: 'byTestRunVarchar', group: 'optional' },

  // --- raw sample hypertables (off by default) ---
  { table: 'requests_raw', filter: 'byTestRunVarchar', group: 'raw' },
  { table: 'requests_error', filter: 'byTestRunVarchar', group: 'raw' },
  { table: 'transactions', filter: 'byTestRunVarchar', group: 'raw' },
  { table: 'virtual_users', filter: 'byTestRunVarchar', group: 'raw' },

  // --- DS per-test-run analysis tables ---
  { table: 'ds_adapt_results', filter: 'byTestRunVarchar', group: 'core' },
  { table: 'ds_adapt_conclusion', filter: 'byTestRunVarchar', group: 'core' },
  { table: 'ds_adapt_tracked_results', filter: 'byTestRunVarchar', group: 'core' },
  { table: 'ds_change_points', filter: 'byTestRunVarchar', group: 'core' },
  { table: 'check_results', filter: 'byTestRunVarchar', group: 'core' },
  // Loki snapshots taken at analysis (migration 1838): run history, kept with the run.
  { table: 'loki_run_patterns', filter: 'byTestRunVarchar', group: 'core' },
  { table: 'loki_run_samples', filter: 'byTestRunVarchar', group: 'core' },
  { table: 'loki_run_services', filter: 'byTestRunVarchar', group: 'core' },
  // Elasticsearch snapshots (migration 1850), same.
  { table: 'elasticsearch_run_patterns', filter: 'byTestRunVarchar', group: 'core' },
  { table: 'elasticsearch_run_samples', filter: 'byTestRunVarchar', group: 'core' },
  { table: 'elasticsearch_run_services', filter: 'byTestRunVarchar', group: 'core' },
  // Splunk snapshots (migration 1852), same shape as the ES ones.
  { table: 'splunk_run_patterns', filter: 'byTestRunVarchar', group: 'core' },
  { table: 'splunk_run_samples', filter: 'byTestRunVarchar', group: 'core' },
  { table: 'splunk_run_services', filter: 'byTestRunVarchar', group: 'core' },
  { table: 'ds_metric_statistics', filter: 'byTestRunVarchar', group: 'core' },
  // Derived raw -> group membership the statistics above were computed with (migration 1819).
  // Keyed on the varchar test_run_id with no FK to test_runs, so it travels with the selected
  // runs only. rule_id FKs into series_grouping_rules and application_dashboard_id into
  // application_dashboards: keep it after both. Composite PK, so ON CONFLICT DO NOTHING makes a
  // re-import idempotent without a purge.
  { table: 'ds_metric_series_groups', filter: 'byTestRunVarchar', group: 'core' },
  { table: 'test_run_transaction_stats', filter: 'byTestRunVarchar', group: 'core' },
  { table: 'ds_metric_collection_status', filter: 'byTestRunVarchar', group: 'core' },
  { table: 'ds_panels', filter: 'byTestRunVarchar', group: 'core' },
  { table: 'ds_query_executions', filter: 'byTestRunUuid', group: 'core' },
  { table: 'ds_tracked_differences', filter: 'byTestRunUuid', group: 'core' },
];

export function selectResources(opts: { includeOptional: boolean; includeRaw: boolean }): SutResource[] {
  return SUT_RESOURCES.filter((r) => {
    if (r.group === 'core' || r.group === 'shared') return true;
    if (r.group === 'optional') return opts.includeOptional;
    if (r.group === 'raw') return opts.includeRaw;
    return false;
  });
}
