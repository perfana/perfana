// Splunk integration API client. Spec: docs/reference/Features/Splunk Log Metrics (spec).md

import { authenticatedFetch } from './api';

export const SPLUNK_MASK = '[MASKED]';

export interface SplunkConfig {
  id: string;
  label: string;
  host: string;
  clientUrl: string | null;
  /** '[MASKED]' when set, null when not. Send the mask back unchanged to keep it. */
  apiToken: string | null;
  username: string | null;
  password: string | null;
  splunkApp: string;
  verifyTls: boolean;
  useProxy: boolean;
  maxConcurrentSearches: number;
  /** The field that names an application in these logs (default `service`). */
  serviceField: string;
  /** The field that carries the log level (default `log_level`); the error rate and per-application counts read it. */
  levelField: string;
  organizationId: string;
}

export type SplunkConfigInput = Partial<Omit<SplunkConfig, 'id' | 'organizationId'>> & {
  label?: string;
  host?: string;
  organizationId?: string;
};

export interface SplunkDiscoveredSource {
  index: string;
  sourcetype: string;
  host: string;
  count: number;
}

export type SplunkMappingLevel = 'sut' | 'environment' | 'workload';

export interface SplunkEntityMapping {
  id: string;
  splunkConfigId: string;
  systemUnderTestId: string;
  testEnvironment: string | null;
  workload: string | null;
  level: SplunkMappingLevel;
  indexName: string;
  sourcetype: string | null;
  hostPattern: string | null;
  /** Search terms that narrow the source to some of its events; null = every event. */
  eventFilter?: string | null;
  labels: string[];
}

export interface SplunkQuery {
  id: string;
  splunkConfigId: string;
  systemUnderTestId: string;
  testEnvironment: string;
  workload: string;
  dashboardLabel: string;
  panelTitle: string;
  panelId: number;
  spl: string;
  splitBy: string | null;
  aggregation: string;
  metricUnit: string;
  maxSeries: number;
  enabled: boolean;
}

export interface SplunkScope {
  systemUnderTestId: string;
  testEnvironment: string;
  workload: string;
}

export interface SplunkPreview {
  search: string | null;
  bucketSeconds?: number;
  series: Array<{ name: string; total: number }>;
  points?: number;
  fields: Array<{ field: string; distinctCount: number; values: string[] }>;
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

export const fetchSplunkConfigs = () => call<SplunkConfig[]>('/splunk/configs', 'Failed to fetch Splunk connections');

export const createSplunkConfig = (input: SplunkConfigInput) =>
  call<SplunkConfig>('/splunk/configs', 'Failed to create the Splunk connection', { method: 'POST', ...json(input) });

export const updateSplunkConfig = (id: string, input: SplunkConfigInput) =>
  call<SplunkConfig>(`/splunk/configs/${id}`, 'Failed to update the Splunk connection', { method: 'PATCH', ...json(input) });

export const deleteSplunkConfig = (id: string) =>
  call<void>(`/splunk/configs/${id}`, 'Failed to delete the Splunk connection', { method: 'DELETE' });

export const testSplunkConnection = (input: { host: string; apiToken?: string; username?: string; password?: string; useProxy?: boolean; organizationId?: string }) =>
  call<{ success: boolean; message: string }>('/splunk/configs/test-connection', 'Connection test failed', { method: 'POST', ...json(input) });

export const testSavedSplunkConnection = (id: string) =>
  call<{ success: boolean; message: string }>(`/splunk/configs/${id}/test-connection`, 'Connection test failed', { method: 'POST' });

export const discoverSplunkSources = (id: string, hours = 24, refresh = false) =>
  call<SplunkDiscoveredSource[]>(
    `/splunk/configs/${id}/sources?hours=${hours}${refresh ? '&refresh=true' : ''}`,
    'Failed to list Splunk sources',
  );

// --- a system's log fields -----------------------------------------------------

/** A system's own level and application fields; null means the connection's apply. */
export interface SplunkSystemLogFields {
  levelField: string | null;
  serviceField: string | null;
}

export const fetchSplunkSystemLogFields = (systemId: string) =>
  call<SplunkSystemLogFields>(`/splunk/systems/${systemId}/log-fields`, 'Failed to read the Splunk log fields');

export const saveSplunkSystemLogFields = (systemId: string, input: SplunkSystemLogFields) =>
  call<SplunkSystemLogFields>(`/splunk/systems/${systemId}/log-fields`, 'Failed to save the Splunk log fields', { method: 'PUT', ...json(input) });

// --- mappings ----------------------------------------------------------------

export function fetchSplunkMappings(systemId: string, environment?: string, workload?: string) {
  const p = new URLSearchParams({ systemId });
  if (environment) p.set('environment', environment);
  if (workload) p.set('workload', workload);
  return call<SplunkEntityMapping[]>(`/splunk/entities/mappings?${p}`, 'Failed to fetch Splunk mappings');
}

export const createSplunkMapping = (input: Omit<SplunkEntityMapping, 'id'>) =>
  call<SplunkEntityMapping>('/splunk/entities/mappings', 'Failed to map the Splunk source', { method: 'POST', ...json(input) });

/** Edit a source in place; the connection and the system stay. */
export const updateSplunkMapping = (
  id: string,
  input: Partial<Pick<SplunkEntityMapping, 'level' | 'testEnvironment' | 'workload' | 'indexName' | 'sourcetype' | 'hostPattern' | 'eventFilter' | 'labels'>>,
) => call<SplunkEntityMapping>(`/splunk/entities/mappings/${id}`, 'Failed to update the Splunk source', { method: 'PATCH', ...json(input) });

export const deleteSplunkMapping = (id: string) =>
  call<void>(`/splunk/entities/mappings/${id}`, 'Failed to remove the Splunk mapping', { method: 'DELETE' });

// --- queries -----------------------------------------------------------------

export function fetchSplunkQueries(scope: SplunkScope) {
  const p = new URLSearchParams({ systemId: scope.systemUnderTestId, environment: scope.testEnvironment, workload: scope.workload });
  return call<SplunkQuery[]>(`/splunk/queries?${p}`, 'Failed to fetch Splunk panels');
}

/** Distinct Splunk panel titles in the caller's organizations plus the starter panels (profile SLO picker). */
export const fetchSplunkPanelTitles = () =>
  call<Array<{ panelTitle: string; metricUnit: string }>>('/splunk/queries/panel-titles', 'Failed to fetch Splunk panel titles');

export type SplunkQueryInput = SplunkScope & {
  splunkConfigId: string;
  /** Create only; defaults to "Splunk logs" on the API. */
  dashboardLabel?: string;
  panelTitle: string;
  spl: string;
  splitBy?: string | null;
  aggregation?: string;
  metricUnit?: string;
  maxSeries?: number;
  enabled?: boolean;
};

export const createSplunkQuery = (input: SplunkQueryInput) =>
  call<SplunkQuery>('/splunk/queries', 'Failed to create the Splunk panel', { method: 'POST', ...json(input) });

export const createSplunkStarterQueries = (input: SplunkScope & { splunkConfigId: string; levelField?: string }) =>
  call<SplunkQuery[]>('/splunk/queries/starter', 'Failed to create the starter panels', { method: 'POST', ...json(input) });

export const updateSplunkQuery = (id: string, input: Partial<Omit<SplunkQueryInput, keyof SplunkScope | 'splunkConfigId' | 'dashboardLabel'>>) =>
  call<SplunkQuery>(`/splunk/queries/${id}`, 'Failed to update the Splunk panel', { method: 'PATCH', ...json(input) });

export const deleteSplunkQuery = (id: string) =>
  call<void>(`/splunk/queries/${id}`, 'Failed to delete the Splunk panel', { method: 'DELETE' });

export const previewSplunkQuery = (
  input: SplunkScope & { splunkConfigId: string; spl: string; splitBy?: string | null; aggregation?: string; maxSeries?: number; minutes?: number },
) => call<SplunkPreview>('/splunk/queries/preview', 'Preview failed', { method: 'POST', ...json(input) });

// --- tree --------------------------------------------------------------------

export interface SourceTreeIndex {
  index: string;
  count: number;
  sourcetypes: Array<{ sourcetype: string; count: number; hosts: Array<{ host: string; count: number }> }>;
}

/** index -> sourcetype -> host, each level ordered by event count. */
export function buildSourceTree(sources: SplunkDiscoveredSource[]): SourceTreeIndex[] {
  const byIndex = new Map<string, Map<string, Array<{ host: string; count: number }>>>();
  for (const s of sources) {
    const st = byIndex.get(s.index) ?? new Map<string, Array<{ host: string; count: number }>>();
    st.set(s.sourcetype, [...(st.get(s.sourcetype) ?? []), { host: s.host, count: s.count }]);
    byIndex.set(s.index, st);
  }
  const sum = (xs: Array<{ count: number }>) => xs.reduce((n, x) => n + x.count, 0);
  return [...byIndex.entries()]
    .map(([index, st]) => {
      const sourcetypes = [...st.entries()]
        .map(([sourcetype, hosts]) => ({ sourcetype, count: sum(hosts), hosts: [...hosts].sort((a, b) => b.count - a.count) }))
        .sort((a, b) => b.count - a.count);
      return { index, count: sum(sourcetypes), sourcetypes };
    })
    .sort((a, b) => b.count - a.count);
}

/** Label for a mapping row: what it reads, in Splunk's own terms. */
export function describeMapping(m: Pick<SplunkEntityMapping, 'indexName' | 'sourcetype' | 'hostPattern' | 'eventFilter'>): string {
  return [
    `index=${m.indexName}`,
    m.sourcetype && `sourcetype=${m.sourcetype}`,
    m.hostPattern && `host=${m.hostPattern}`,
    m.eventFilter?.trim() && `(${m.eventFilter.trim()})`,
  ]
    .filter(Boolean)
    .join(' ');
}

// --- test run card -------------------------------------------------------------

export interface SplunkRunPanel {
  panelId: number;
  /** The artificial dashboard this panel's series are stored under in ds_metrics. */
  dashboardLabel: string;
  title: string;
  aggregation: string;
  splitBy: string | null;
  unit: string;
  /** Split by the connection's level field and counting events: drives the error-rate KPI. */
  isLevelPanel: boolean;
  series: Array<{ name: string; mean: number | null; peak: number | null; total: number | null }>;
  /** This panel's search as a Splunk Web timechart over the run, or null when it cannot be built. */
  link: string | null;
}

/** Between the application and the rest of a per-application series name: `checkout / error`. */
export const SPLUNK_APP_SEPARATOR = ' / ';

/** The part of a series name after its application: `checkout / error` → `error`. */
export function splunkSeriesBase(name: string): string {
  const i = name.lastIndexOf(SPLUNK_APP_SEPARATOR);
  return i < 0 ? name : name.slice(i + SPLUNK_APP_SEPARATOR.length);
}

export interface SplunkRunPattern {
  pattern: string;
  level: string | null;
  count: number;
  firstSeen: string | null;
  lastSeen: string | null;
  /** Splunk has no pattern API, so every pattern is sampled from the run's events. */
  source: 'sampled' | string;
  /** Absent from every baseline run's snapshot of the same scope; null when that cannot be judged. */
  isNew: boolean | null;
  exploreUrl: string | null;
  /** The application this pattern was taken for; null = over all mapped events. */
  service: string | null;
}

export interface SplunkRunSample {
  time: string;
  level: string | null;
  line: string;
  labels: Record<string, string>;
  /** The application this line was sampled for; null = sampled over all mapped events. */
  service: string | null;
}

/** One application (a value of the connection's service label) in the run. */
export interface SplunkRunService {
  /** `(none)` collects the events that carry no service field. */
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

/** What the API calls the events that carry no service field. */
export const NO_SERVICE = '(none)';

export interface SplunkErrorRate {
  totalLines: number;
  errorLines: number;
  errorRatePct: number;
  baseline: { errorRatePct: number; runs: number } | null;
}

/**
 * `control-group`: the run's ADAPT control group (pooled for the error rate, its newest 5 runs for
 * patterns); `run`: one pinned run; `previous-runs`: the 5 previous completed runs, used only when
 * nothing was picked and the run has no control group; `none`: nothing to compare with.
 */
export interface SplunkRunBaseline {
  kind: 'control-group' | 'run' | 'previous-runs' | 'none';
  testRunIds: string[];
}

/** One source (a mapping of the run's connection) as the card shows it: its SPL selector text. */
export interface SplunkRunSource {
  id: string;
  level: SplunkMappingLevel;
  /** The mapping's SPL selector text, in describeMapping's format (`index=… sourcetype=… host=…`). */
  selector: string;
  labels: string[];
  exploreUrl: string | null;
}

export type SplunkRunSummary =
  | { configured: false }
  | {
      configured: true;
      connection: { id: string; label: string; levelLabel: string | null; serviceLabel: string | null } | null;
      /** True when the level panel holds nothing but `(none)`: the level field is on none of the run's events. */
      levelFieldMissing?: boolean;
      sources: SplunkRunSource[];
      /** Every mapping of the run's connection in one Splunk Web search. */
      exploreUrl?: string | null;
      /** The same link under its earlier name, read when `exploreUrl` is absent. */
      openInSplunk?: string | null;
      window: { from: string; to: string } | null;
      errorRate: SplunkErrorRate | null;
      panels: SplunkRunPanel[];
      patterns: SplunkRunPattern[];
      patternsSource: string | null;
      newPatterns: number | null;
      baselineRunCount?: number;
      /** What the "vs baseline" figures compared against. */
      baseline?: SplunkRunBaseline;
      samples: SplunkRunSample[];
      /** Per application; absent from an API that does not split by application. */
      services?: SplunkRunService[];
    };

/** Each panel's Splunk Web search narrowed to one application, for the card's application tab. */
export const fetchSplunkPanelLinks = (testRunId: string, service: string) =>
  call<Array<{ panelId: number; title: string; link: string | null }>>(
    `/splunk/runs/${encodeURIComponent(testRunId)}/panel-links?service=${encodeURIComponent(service)}`,
    'Failed to load the Splunk panel links',
  );

/** `baseline`: `control-group`, a test run id of the same workload; omitted, the API's default. */
export const fetchSplunkRunSummary = (testRunId: string, baseline?: string | null) =>
  call<SplunkRunSummary>(
    `/splunk/runs/${encodeURIComponent(testRunId)}/summary${baseline ? `?baseline=${encodeURIComponent(baseline)}` : ''}`,
    'Failed to load the Splunk summary',
  );
