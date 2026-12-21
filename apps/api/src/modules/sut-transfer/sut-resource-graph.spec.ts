import { SUT_RESOURCES, selectResources, SutResource } from './sut-resource-graph';

const idx = (table: string): number => SUT_RESOURCES.findIndex((r) => r.table === table);

describe('SUT_RESOURCES', () => {
  it('lists every SUT-keyed table exactly once', () => {
    const tables = SUT_RESOURCES.map((r) => r.table);
    expect(new Set(tables).size).toBe(tables.length);
    // Drift guard: this is the full set the delete handler touches, plus shared refs.
    // If you add a table to the delete cascade, add it here too.
    const expected = [
      'pyroscope_instances', 'grafana_instances', 'grafana_dashboards', 'dynatrace_configs',
      'report_templates', 'tracing_instances',
      'systems_under_test', 'metrics_sources', 'test_runs', 'application_dashboards',
      'benchmarks', 'expected_config_changes', 'events', 'tracing_services',
      'deep_links', 'notification_channels', 'dynatrace_entity_mappings',
      'dynatrace_queries', 'workload_apdex_thresholds', 'workload_transaction_apdex_thresholds',
      'system_under_test_test_environments', 'system_under_test_workloads',
      'scaling_sessions', 'sparse_metric_exclusions', 'alert_tag_filters',
      'trends_filter_presets', 'compare_filter_presets',
      'ds_compare_config', 'provisioned_template_ds_compare_configs',
      'ds_control_groups', 'ds_control_group_statistics',
      'ds_metrics', 'test_run_configs', 'awr_reports', 'generated_reports',
      'test_run_alerts', 'test_run_events', 'test_run_comments', 'test_run_stories', 'test_run_story_steps', 'graph_presets',
      'requests_raw', 'requests_error', 'transactions', 'virtual_users',
      'ds_adapt_results', 'ds_adapt_conclusion', 'ds_adapt_tracked_results',
      'ds_change_points', 'check_results', 'ds_metric_statistics',
      'ds_metric_collection_status', 'ds_panels', 'ds_query_executions',
      'ds_tracked_differences', 'test_run_transaction_stats',
      'series_grouping_rules', 'ds_metric_series_groups',
      'splunk_configs', 'splunk_entity_mappings', 'splunk_queries',
      'loki_configs', 'loki_stream_mappings', 'loki_queries', 'loki_run_patterns', 'loki_run_samples', 'loki_run_services',
      'elasticsearch_configs', 'elasticsearch_mappings', 'elasticsearch_queries',
      'elasticsearch_run_patterns', 'elasticsearch_run_samples', 'elasticsearch_run_services',
      'splunk_run_patterns', 'splunk_run_samples', 'splunk_run_services',
    ].sort();
    expect([...tables].sort()).toEqual(expected);
  });

  it('orders parents before children (FK-safe insert order)', () => {
    expect(idx('pyroscope_instances')).toBeLessThan(idx('systems_under_test'));
    expect(idx('grafana_instances')).toBeLessThan(idx('application_dashboards'));
    expect(idx('grafana_dashboards')).toBeLessThan(idx('application_dashboards'));
    expect(idx('systems_under_test')).toBeLessThan(idx('metrics_sources'));
    expect(idx('metrics_sources')).toBeLessThan(idx('test_runs'));
    expect(idx('metrics_sources')).toBeLessThan(idx('application_dashboards'));
    expect(idx('metrics_sources')).toBeLessThan(idx('benchmarks'));
    expect(idx('application_dashboards')).toBeLessThan(idx('benchmarks'));
    expect(idx('application_dashboards')).toBeLessThan(idx('trends_filter_presets'));
    expect(idx('test_runs')).toBeLessThan(idx('ds_metrics'));
    expect(idx('test_runs')).toBeLessThan(idx('check_results'));
    expect(idx('ds_control_groups')).toBeLessThan(idx('ds_control_group_statistics'));
    expect(idx('system_under_test_test_environments')).toBeLessThan(idx('system_under_test_workloads'));
    expect(idx('test_runs')).toBeLessThan(idx('test_run_transaction_stats'));
    expect(idx('dynatrace_configs')).toBeLessThan(idx('dynatrace_entity_mappings'));
    expect(idx('dynatrace_configs')).toBeLessThan(idx('dynatrace_queries'));
    expect(idx('grafana_instances')).toBeLessThan(idx('loki_configs'));
    expect(idx('loki_configs')).toBeLessThan(idx('loki_stream_mappings'));
    expect(idx('loki_configs')).toBeLessThan(idx('loki_queries'));
    expect(idx('grafana_instances')).toBeLessThan(idx('elasticsearch_configs'));
    expect(idx('elasticsearch_configs')).toBeLessThan(idx('elasticsearch_mappings'));
    expect(idx('elasticsearch_configs')).toBeLessThan(idx('elasticsearch_queries'));
    expect(idx('application_dashboards')).toBeLessThan(idx('ds_control_group_statistics'));
    // tracing_instances is the NOT NULL FK parent of tracing_services.tracing_instance_id.
    expect(idx('tracing_instances')).toBeLessThan(idx('tracing_services'));
    // report_templates is the NOT NULL FK parent of generated_reports.template_id.
    expect(idx('report_templates')).toBeLessThan(idx('generated_reports'));
  });

  // Series grouping (migration 1819). Order is the insert order: the rules FK into both
  // systems_under_test and application_dashboards, and ds_metric_series_groups.rule_id FKs
  // into the rules (ON DELETE SET NULL, but the FK is still checked on insert), while its
  // application_dashboard_id FKs into application_dashboards. A membership row inserted
  // before its rule is a 23503 that aborts the whole import transaction.
  describe('series grouping tables', () => {
    const find = (table: string): SutResource | undefined =>
      SUT_RESOURCES.find((r) => r.table === table);

    it('series_grouping_rules follows its FK parents', () => {
      expect(idx('series_grouping_rules')).toBeGreaterThan(idx('systems_under_test'));
      expect(idx('series_grouping_rules')).toBeGreaterThan(idx('application_dashboards'));
    });

    it('ds_metric_series_groups follows the rules it points at and the statistics it is written beside', () => {
      expect(idx('ds_metric_series_groups')).toBeGreaterThan(idx('series_grouping_rules'));
      expect(idx('ds_metric_series_groups')).toBeGreaterThan(idx('ds_metric_statistics'));
      expect(idx('ds_metric_series_groups')).toBeGreaterThan(idx('application_dashboards'));
    });

    it('exports the rules by system, in the same group as ds_compare_config', () => {
      expect(find('series_grouping_rules')).toMatchObject({ filter: 'bySut' });
      expect(find('series_grouping_rules')!.group).toBe(find('ds_compare_config')!.group);
    });

    it('exports the membership rows by the varchar test_run_id, as core data', () => {
      // No test_run FK and not a uuid key: the worker writes the canonical test_run_id string.
      expect(find('ds_metric_series_groups')).toMatchObject({
        filter: 'byTestRunVarchar',
        group: 'core',
      });
    });

    it('both tables survive a core-only export (includeOptional and includeRaw off)', () => {
      const tables = selectResources({ includeOptional: false, includeRaw: false }).map((r) => r.table);
      expect(tables).toContain('series_grouping_rules');
      expect(tables).toContain('ds_metric_series_groups');
    });
  });

  // Test-run comments (design R9): they travel with every exported run, replies after their
  // roots, and the per-user read state stays behind.
  describe('test-run comments', () => {
    const comments = (): SutResource | undefined =>
      SUT_RESOURCES.find((r) => r.table === 'test_run_comments');

    it('exports comments by run uuid as core data, after test_runs', () => {
      expect(comments()).toMatchObject({ filter: 'byTestRunUuid', group: 'core' });
      expect(idx('test_run_comments')).toBeGreaterThan(idx('test_runs'));
      const tables = selectResources({ includeOptional: false, includeRaw: false }).map((r) => r.table);
      expect(tables).toContain('test_run_comments');
    });

    it('orders roots before replies, because parent_id is an FK within the table', () => {
      expect(comments()!.orderBy).toMatch(/^\(t\.parent_id IS NOT NULL\)/);
    });

    it('exports stories after comments and steps after both, as core data', () => {
      expect(idx('test_run_stories')).toBeGreaterThan(idx('test_run_comments'));
      expect(idx('test_run_story_steps')).toBeGreaterThan(idx('test_run_stories'));
      expect(SUT_RESOURCES.find((r) => r.table === 'test_run_stories')).toMatchObject({ filter: 'byTestRunUuid', group: 'core' });
      expect(SUT_RESOURCES.find((r) => r.table === 'test_run_story_steps')).toMatchObject({ filter: 'byStoryOfTestRun', group: 'core' });
      const tables = selectResources({ includeOptional: false, includeRaw: false }).map((r) => r.table);
      expect(tables).toEqual(expect.arrayContaining(['test_run_stories', 'test_run_story_steps']));
    });

    it('does not export test_run_comment_reads', () => {
      expect(SUT_RESOURCES.map((r) => r.table)).not.toContain('test_run_comment_reads');
    });

    it('does not export test_run_story_reads', () => {
      expect(SUT_RESOURCES.map((r) => r.table)).not.toContain('test_run_story_reads');
    });
  });

  it('raw tables are excluded unless includeRaw', () => {
    const withoutRaw = selectResources({ includeOptional: true, includeRaw: false }).map((r) => r.table);
    expect(withoutRaw).not.toContain('requests_raw');
    expect(withoutRaw).toContain('ds_metrics'); // core, always present
    const withRaw = selectResources({ includeOptional: true, includeRaw: true }).map((r) => r.table);
    expect(withRaw).toContain('requests_raw');
  });

  it('optional tables are excluded unless includeOptional, but core+shared always present', () => {
    const coreOnly = selectResources({ includeOptional: false, includeRaw: false });
    const tables = coreOnly.map((r) => r.table);
    expect(tables).not.toContain('events'); // optional
    expect(tables).toContain('systems_under_test'); // core
    expect(tables).toContain('grafana_instances'); // shared
    expect(coreOnly.every((r: SutResource) => r.group === 'core' || r.group === 'shared')).toBe(true);
  });

  // The bundle has to be self-consistent: grafana_dashboards.grafana_instance_id is
  // NOT NULL and FKs to grafana_instances, but an artificial Dynatrace
  // application_dashboard links a synthetic grafana_dashboards row while carrying
  // grafana_instance_id NULL itself. Reaching instances only through
  // ad.grafana_instance_id therefore ships a dashboard with no instance, and the
  // import FK-violates on a Dynatrace-only SUT.
  it('collects grafana_instances through grafana_dashboards as well as application_dashboards', () => {
    const sql = SUT_RESOURCES.find((r) => r.table === 'grafana_instances')?.customSql;
    expect(sql).toBeDefined();
    expect(sql).toContain('JOIN application_dashboards ad ON ad.grafana_dashboard_id = gd.id');
    expect(sql).toMatch(/\bUNION\b/);
    // Whole-row UNION on grafana_instances would need an equality operator per column
    expect(sql).not.toMatch(/UNION\s+SELECT\s+DISTINCT\s+gi\.\*/);
  });

  it('selectResources preserves SUT_RESOURCES order', () => {
    const selected = selectResources({ includeOptional: true, includeRaw: true }).map((r) => r.table);
    const full = SUT_RESOURCES.map((r) => r.table);
    // selected is full here (everything included); order must match
    expect(selected).toEqual(full);
  });
});
