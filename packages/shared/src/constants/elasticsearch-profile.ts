/**
 * A profile benchmark with this `source` targets the artificial Elasticsearch dashboards the API
 * writes for a workload's Elasticsearch panels: the Elasticsearch twin of `LOKI_PROFILE_SOURCE`.
 * `dashboard_uid` holds a regex over `application_dashboards.dashboard_uid`, `profile_dashboard_id`
 * is NULL, and the row is keyed on `panel_title`; grafana-sync reads each workload's panel id from
 * its `elasticsearch_queries` row with that title.
 *
 * The SLO grafana-sync provisions from it is stored with `benchmarks.source = 'elasticsearch'`.
 */
export const ELASTICSEARCH_PROFILE_SOURCE = 'elasticsearch-panels';

/** `benchmarks.source` of an SLO provisioned from an `elasticsearch-panels` profile benchmark. */
export const ELASTICSEARCH_BENCHMARK_SOURCE = 'elasticsearch';

/**
 * Every Elasticsearch dashboard: `perfana-elasticsearch-` + the slugged dashboard label. Runs in
 * Postgres (`~`, ARE dialect): keep it to constructs both engines share.
 */
export const ELASTICSEARCH_DASHBOARD_UID_PATTERN_DEFAULT = '^perfana-elasticsearch-';

/** The panels POST /elasticsearch/queries/starter creates, and what a profile SLO can target before any exist. */
export const ELASTICSEARCH_STARTER_PANEL_TITLES = ['Log lines by level', 'Error lines by service', 'Log volume by service', 'Error rate by service'] as const;
