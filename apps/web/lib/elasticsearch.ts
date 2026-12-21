// Elasticsearch integration API client. Spec: docs/reference/Features/Elasticsearch Log Metrics (spec).md
//
// Elasticsearch is reached through a Grafana instance Perfana already has: a connection is an
// Elasticsearch datasource on that instance, and every query goes through the instance's credentials.

import { authenticatedFetch } from './api';
import type { EsMatcher, EsMatcherOp } from '@perfana/shared/services/elasticsearch/client';

export type { EsMatcher, EsMatcherOp };
export { ES_MATCHER_OPS, validateMatchers, validateEsQuery, buildFilterQuery, esSeriesBase, ES_APP_SEPARATOR } from '@perfana/shared/services/elasticsearch/client';

export interface EsConfig {
  id: string;
  label: string;
  grafanaInstanceId: string;
  grafanaInstanceLabel: string | null;
  grafanaClientUrl: string | null;
  datasourceUid: string;
  datasourceName: string | null;
  levelField: string;
  /** The keyword field that names an application (default service), for the card's Applications view. */
  serviceField: string;
  /** The field holding the log line (default message). */
  messageField: string;
  /** The date field the histogram buckets on (default @timestamp). */
  timeField: string;
  maxConcurrentQueries: number;
  organizationId: string;
}

export interface EsConfigInput {
  label?: string;
  grafanaInstanceId?: string;
  datasourceUid?: string;
  datasourceName?: string | null;
  levelField?: string;
  serviceField?: string;
  messageField?: string;
  timeField?: string;
  maxConcurrentQueries?: number;
}

/** Which field the connection test found the documents' level in. */
export interface EsLevelSource {
  field: string;
  levels: string[];
  /** Share of the hour's documents (0..1) carrying one of those levels. */
  coverage: number;
}

export interface EsConnectionTest {
  success: boolean;
  message: string;
  fields?: string[];
  /** null when no level was found; absent when the test failed. */
  levelSource?: EsLevelSource | null;
}

export interface EsDatasource {
  uid: string;
  name: string;
  isDefault: boolean;
  /** The datasource's time field, when Grafana exposes it. */
  timeField?: string | null;
}

export type EsMappingLevel = 'sut' | 'environment' | 'workload';

export interface EsMapping {
  id: string;
  elasticsearchConfigId: string;
  systemUnderTestId: string;
  testEnvironment: string | null;
  workload: string | null;
  level: EsMappingLevel;
  matchers: EsMatcher[];
  filter: string;
  labels: string[];
}

export interface EsQuery {
  id: string;
  elasticsearchConfigId: string;
  systemUnderTestId: string;
  testEnvironment: string;
  workload: string;
  dashboardLabel: string;
  panelTitle: string;
  panelId: number;
  query: string;
  splitBy: string | null;
  aggregation: string;
  metricUnit: string;
  maxSeries: number;
  enabled: boolean;
}

export interface EsScope {
  systemUnderTestId: string;
  testEnvironment: string;
  workload: string;
}

export interface EsPreview {
  queries: string[];
  bucketSeconds?: number;
  series: Array<{ name: string; total: number }>;
  points?: number;
  seriesBeforeCap?: number;
  fields: string[];
  message?: string;
}

/** The API's own message (a 400/409 says what to fix), falling back to the status text. */
async function errorOf(res: Response, fallback: string): Promise<Error> {
  try {
    const body = (await res.json()) as { message?: string | string[] };
    const msg = Array.isArray(body.message) ? body.message.join('; ') : body.message;
    return new Error(msg || `${fallback}: ${res.statusText}`);
  } catch {
    return new Error(`${fallback}: ${res.statusText}`);
  }
}

async function call<T>(url: string, fallback: string, init: RequestInit = {}): Promise<T> {
  const res = await authenticatedFetch(url, {
    ...init,
    headers: { 'Content-Type': 'application/json', ...(init.headers ?? {}) },
  });
  if (!res.ok) throw await errorOf(res, fallback);
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

const json = (body: unknown): RequestInit => ({ body: JSON.stringify(body) });

// --- connections -------------------------------------------------------------

export const fetchEsConfigs = () => call<EsConfig[]>('/elasticsearch/configs', 'Failed to fetch Elasticsearch connections');

export const fetchEsDatasources = (grafanaInstanceId: string) =>
  call<EsDatasource[]>(`/elasticsearch/datasources?grafanaInstanceId=${encodeURIComponent(grafanaInstanceId)}`, 'Failed to list Elasticsearch datasources');

export const createEsConfig = (input: EsConfigInput) =>
  call<EsConfig>('/elasticsearch/configs', 'Failed to create the Elasticsearch connection', { method: 'POST', ...json(input) });

export const updateEsConfig = (id: string, input: Omit<EsConfigInput, 'grafanaInstanceId'>) =>
  call<EsConfig>(`/elasticsearch/configs/${id}`, 'Failed to update the Elasticsearch connection', { method: 'PATCH', ...json(input) });

export const deleteEsConfig = (id: string) =>
  call<void>(`/elasticsearch/configs/${id}`, 'Failed to delete the Elasticsearch connection', { method: 'DELETE' });

export const testEsConnection = (input: {
  grafanaInstanceId: string; datasourceUid: string; levelField?: string; serviceField?: string; messageField?: string; timeField?: string;
}) =>
  call<EsConnectionTest>('/elasticsearch/configs/test-connection', 'Connection test failed', { method: 'POST', ...json(input) });

export const testSavedEsConnection = (id: string) =>
  call<EsConnectionTest>(`/elasticsearch/configs/${id}/test-connection`, 'Connection test failed', { method: 'POST' });

export const fetchEsFields = (id: string, hours = 24, refresh = false) =>
  call<string[]>(`/elasticsearch/configs/${id}/fields?hours=${hours}${refresh ? '&refresh=true' : ''}`, 'Failed to list Elasticsearch fields');

export function fetchEsFieldValues(id: string, field: string, matchers: EsMatcher[] = [], hours = 24) {
  const p = new URLSearchParams({ hours: String(hours) });
  if (matchers.length > 0) p.set('matchers', JSON.stringify(matchers));
  return call<string[]>(`/elasticsearch/configs/${id}/fields/${encodeURIComponent(field)}/values?${p}`, 'Failed to list field values');
}

// --- mappings ----------------------------------------------------------------

export function fetchEsMappings(systemId: string, environment?: string, workload?: string) {
  const p = new URLSearchParams({ systemId });
  if (environment) p.set('environment', environment);
  if (workload) p.set('workload', workload);
  return call<EsMapping[]>(`/elasticsearch/streams/mappings?${p}`, 'Failed to fetch Elasticsearch mappings');
}

export const createEsMapping = (input: Omit<EsMapping, 'id' | 'filter'>) =>
  call<EsMapping>('/elasticsearch/streams/mappings', 'Failed to map the Elasticsearch documents', { method: 'POST', ...json(input) });

export const deleteEsMapping = (id: string) =>
  call<void>(`/elasticsearch/streams/mappings/${id}`, 'Failed to remove the Elasticsearch mapping', { method: 'DELETE' });

// --- panels ------------------------------------------------------------------

export function fetchEsQueries(scope: EsScope) {
  const p = new URLSearchParams({ systemId: scope.systemUnderTestId, environment: scope.testEnvironment, workload: scope.workload });
  return call<EsQuery[]>(`/elasticsearch/queries?${p}`, 'Failed to fetch Elasticsearch panels');
}

/** Distinct Elasticsearch panel titles in the caller's organizations plus the starter panels (profile SLO picker). */
export const fetchEsPanelTitles = () =>
  call<Array<{ panelTitle: string; metricUnit: string }>>('/elasticsearch/queries/panel-titles', 'Failed to fetch Elasticsearch panel titles');

export type EsQueryInput = EsScope & {
  elasticsearchConfigId: string;
  /** Create only; defaults to "Elasticsearch logs" on the API. */
  dashboardLabel?: string;
  panelTitle: string;
  query: string;
  splitBy?: string | null;
  aggregation?: string;
  metricUnit?: string;
  maxSeries?: number;
  enabled?: boolean;
};

export const createEsQuery = (input: EsQueryInput) =>
  call<EsQuery>('/elasticsearch/queries', 'Failed to create the Elasticsearch panel', { method: 'POST', ...json(input) });

export const createEsStarterQueries = (input: EsScope & { elasticsearchConfigId: string; serviceField?: string }) =>
  call<EsQuery[]>('/elasticsearch/queries/starter', 'Failed to create the starter panels', { method: 'POST', ...json(input) });

export const updateEsQuery = (id: string, input: Partial<Omit<EsQueryInput, keyof EsScope | 'elasticsearchConfigId' | 'dashboardLabel'>>) =>
  call<EsQuery>(`/elasticsearch/queries/${id}`, 'Failed to update the Elasticsearch panel', { method: 'PATCH', ...json(input) });

export const deleteEsQuery = (id: string) =>
  call<void>(`/elasticsearch/queries/${id}`, 'Failed to delete the Elasticsearch panel', { method: 'DELETE' });

export const previewEsQuery = (
  input: EsScope & { elasticsearchConfigId: string; query: string; splitBy?: string | null; aggregation?: string; maxSeries?: number; minutes?: number },
) => call<EsPreview>('/elasticsearch/queries/preview', 'Preview failed', { method: 'POST', ...json(input) });

/** Label for a mapping row: the Lucene filter it reads. */
export function describeEsMapping(m: Pick<EsMapping, 'filter'>): string {
  return m.filter;
}

// --- test run card -------------------------------------------------------------

export interface EsRunPanel {
  panelId: number;
  /** The artificial dashboard this panel's series are stored under in ds_metrics. */
  dashboardLabel: string;
  title: string;
  aggregation: string;
  splitBy: string | null;
  unit: string;
  /** Split by the connection's level field and counting documents: drives the error-rate KPI. */
  isLevelPanel: boolean;
  series: Array<{ name: string; mean: number | null; peak: number | null; total: number | null }>;
  /** This panel's query in Grafana Explore over the run, or null when it cannot be built. */
  link: string | null;
}

export interface EsRunPattern {
  pattern: string;
  level: string | null;
  count: number;
  firstSeen: string | null;
  lastSeen: string | null;
  source: 'sampled' | string;
  /** Absent from every baseline run's snapshot of the same scope; null when that cannot be judged. */
  isNew: boolean | null;
  exploreUrl: string | null;
  /** The application this pattern was taken for; null = over all mapped documents. */
  service: string | null;
}

export interface EsRunSample {
  time: string;
  level: string | null;
  line: string;
  labels: Record<string, string>;
  /** The application this line was sampled for; null = sampled over all mapped documents. */
  service: string | null;
}

/** One application (a value of the connection's service field) in the run. */
export interface EsRunService {
  /** `(none)` collects the documents that carry no service field. */
  service: string;
  totalLines: number;
  errorLines: number;
  warnLines: number;
  errorRatePct: number;
  baseline: { errorRatePct: number; runs: number } | null;
  /** Absent from every baseline run; null when the baseline has no per-application snapshot. */
  isNew: boolean | null;
  newPatterns: number | null;
  exploreUrl: string | null;
  /** Lines per level; null when the run's snapshot predates per-level counts. */
  levels?: Record<string, number> | null;
}

/** What the API calls the documents that carry no service field. */
export const NO_SERVICE = '(none)';

export interface EsErrorRate {
  totalLines: number;
  errorLines: number;
  errorRatePct: number;
  baseline: { errorRatePct: number; runs: number } | null;
}

export type EsRunSummary =
  | { configured: false }
  | {
      configured: true;
      connection: { id: string; label: string; levelField: string; serviceField?: string } | null;
      /** True when the level panel holds nothing but `(none)`: the level field is on none of the run's documents. */
      levelFieldMissing?: boolean;
      sources: Array<Pick<EsMapping, 'id' | 'level' | 'filter' | 'labels'> & { exploreUrl: string | null }>;
      /** Every mapping of the run's connection in one Explore query. */
      exploreUrl?: string | null;
      window: { from: string; to: string } | null;
      errorRate: EsErrorRate | null;
      panels: EsRunPanel[];
      patterns: EsRunPattern[];
      patternsSource: string | null;
      newPatterns: number | null;
      baselineRunCount?: number;
      /** What the "vs baseline" figures compared against. Absent from an API older than the baseline picker. */
      baseline?: EsRunBaseline;
      samples: EsRunSample[];
      /** Absent from an API older than the Applications view. */
      services?: EsRunService[];
    };

/**
 * `control-group`: the run's ADAPT control group (pooled for the error rate, its newest 5 runs for
 * patterns); `run`: one pinned run; `previous-runs`: the 5 previous completed runs, used only when
 * nothing was picked and the run has no control group; `none`: nothing to compare with.
 */
export interface EsRunBaseline {
  kind: 'control-group' | 'run' | 'previous-runs' | 'none';
  testRunIds: string[];
}

/** `baseline`: `CONTROL_GROUP_BASELINE` or a test run id of the same workload; omitted, the API's default. */
/** Each panel's Explore link narrowed to one application, for the card's application tab. */
export const fetchEsPanelLinks = (testRunId: string, service: string) =>
  call<Array<{ panelId: number; title: string; link: string | null }>>(
    `/elasticsearch/runs/${encodeURIComponent(testRunId)}/panel-links?service=${encodeURIComponent(service)}`,
    'Failed to load the Elasticsearch panel links',
  );

export const fetchEsRunSummary = (testRunId: string, baseline?: string | null) =>
  call<EsRunSummary>(
    `/elasticsearch/runs/${encodeURIComponent(testRunId)}/summary${baseline ? `?baseline=${encodeURIComponent(baseline)}` : ''}`,
    'Failed to load the Elasticsearch summary',
  );
