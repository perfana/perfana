import { authenticatedFetch } from './api';

/**
 * Interface for nested tracing instance in TracingService (camelCase - from TracingInstanceInfo)
 */
export interface TracingInstanceInfo {
  id: string;
  label: string;
  tracingUrl: string;
  tracingApiUrl?: string;
  tracingUi: 'tempo' | 'jaeger' | 'elastic';
  tracingIframeAllowed: boolean;
  /** Grafana datasource UID of this Tempo. Unset, it is read from a Grafana-proxy tracingApiUrl; else a trace point is not a link. */
  tempoDatasourceUid?: string | null;
}

/**
 * Interface for tracing service configuration
 * Maps to backend TracingServiceResponseDto (uses camelCase)
 */
export interface TracingService {
  id: string;
  systemUnderTestId: string;
  testEnvironment?: string | null;
  workload?: string | null;
  tracingInstanceId: string;
  tracingInstance: TracingInstanceInfo;
  serviceNames: string[];
  /** Traces analysed per summary or comparison. null means the default (20). */
  sampleSize?: number | null;
  /** Trace bodies fetched from Tempo at once. null means the default (5). */
  fetchConcurrency?: number | null;
  /** Span attribute holding the test run id. null means the backend's default name. */
  testRunIdAttribute?: string | null;
  /** Span attribute holding scenario|transaction|sampler. null means the backend's default name. */
  requestNameAttribute?: string | null;
  createdAt: string;
  updatedAt: string;
}

/**
 * Legacy interface for backward compatibility with URL generation
 * TODO: Refactor URL generation to use new structure
 */
export interface LegacyTracingService {
  tracing_url: string;
  tracing_ui: 'tempo' | 'jaeger' | 'elastic';
  trace_request_name_panel_description?: string;
}

/**
 * Interface for tracing instance configuration (for integrations page)
 * Maps to backend TracingInstanceResponseDto (uses snake_case)
 */
export interface TracingInstance {
  id: string;
  label: string;
  tracing_url: string;
  tracing_api_url?: string;
  tracing_ui: 'tempo' | 'jaeger' | 'elastic';
  tracing_iframe_allowed: boolean;
  use_proxy?: boolean;
  /** Grafana datasource UID of this Tempo, if set. */
  tempo_datasource_uid?: string | null;
  /** '[MASKED]' when a key is stored. */
  api_key?: string;
  username?: string;
  /** '[MASKED]' when a password is stored. */
  password?: string;
  created_at?: string;
  updated_at?: string;
}

/**
 * The request filter picked in the card: a scenario, optionally narrowed to a transaction and a
 * sampler. The `perfana-request-name` value on a span is `scenario|transaction|sampler`, so only a
 * complete filter names one value; a partial one is a prefix, which each backend expresses
 * differently (see the generators).
 */
export interface TracingRequestFilter {
  scenario: string;
  transaction?: string | null;
  sampler?: string | null;
}

/**
 * Parameters for generating tracing URLs
 */
export interface TracingUrlParams {
  tracingService: TracingService;
  testRunId: string;
  startTime: string;
  endTime: string;
  serviceName?: string; // Service name for Jaeger
  requestFilter?: TracingRequestFilter | null;
  minDuration?: string;
  maxDuration?: string;
  themeMode?: 'light' | 'dark';
}

/**
 * The label APM Server makes of a span attribute: it replaces dots, asterisks and quotes. Mirrors
 * `elasticLabelOf` in apps/api/src/modules/tempo/elastic-apm.ts.
 */
function elasticLabel(attribute: string): string {
  return `labels.${attribute.replace(/[.*"]/g, '_')}`;
}

/** Whether the filter names one complete request (scenario, transaction and sampler). */
function isCompleteFilter(f: TracingRequestFilter | null | undefined): f is Required<TracingRequestFilter> {
  return !!f?.scenario && !!f.transaction && !!f.sampler;
}

/** The literal request name a complete filter names: `scenario|transaction|sampler`. */
export function requestNameOf(f: TracingRequestFilter): string {
  return [f.scenario, f.transaction, f.sampler].filter(Boolean).join('|');
}

/**
 * The Tempo dashboard's `perfanaRequestName` variable is a regex inside a TraceQL string literal,
 * so a literal pipe is `\\|` (backslash escaped for the string, then for the regex).
 */
export function tempoRequestNamePattern(f: TracingRequestFilter | null | undefined): string {
  if (!f?.scenario) return '.*';
  const parts = [f.scenario, f.transaction, f.sampler].filter((p): p is string => !!p);
  const sep = '\\\\|';
  return isCompleteFilter(f) ? parts.join(sep) : `${parts.join(sep)}${sep}.*`;
}

/**
 * KQL (Kibana Query Language) unquoted value, which is what a wildcard needs: a quoted value is an
 * exact phrase and its `*` is literal. Escapes KQL's special characters and its keywords.
 */
function kqlUnquoted(value: string): string {
  return value
    .replace(/[\\():<>"*{}]/g, '\\$&')
    .replace(/\b(or|and|not)\b/gi, '\\$1');
}

/** KQL quoted value: an exact match, with `\` and `"` escaped. */
function kqlQuoted(value: string): string {
  return `"${value.replace(/[\\"]/g, '\\$&')}"`;
}

/**
 * Fetch tracing services configured for a system/environment/workload combination
 *
 * @param systemId - System under test ID
 * @param environment - Optional test environment
 * @param workload - Optional workload
 * @returns Array of tracing service configurations
 */
export async function fetchTracingServices(
  systemId: string,
  environment?: string,
  workload?: string
): Promise<TracingService[]> {
  try {
    const params = new URLSearchParams();
    params.append('systemId', systemId);
    if (environment) params.append('environment', environment);
    if (workload) params.append('workload', workload);

    const response = await authenticatedFetch(`/tracing-services?${params.toString()}`);

    if (!response.ok) {
      throw new Error(`Failed to fetch tracing services: ${response.statusText}`);
    }

    return response.json();
  } catch (err) {
    console.error('Error fetching tracing services:', err);
    throw err;
  }
}

/**
 * Generate tracing URL based on UI type
 * Dispatches to appropriate UI-specific generator
 *
 * @param params - URL generation parameters
 * @returns Generated tracing URL
 */
export function generateTracingUrl(params: TracingUrlParams): string {
  const { tracingService } = params;

  // Access the UI type from the nested tracingInstance
  const tracingUi = tracingService.tracingInstance?.tracingUi;

  if (!tracingUi) {
    throw new Error('Tracing instance or UI type is not configured');
  }

  switch (tracingUi) {
    case 'tempo':
      return generateTempoUrl(params);
    case 'jaeger':
      return generateJaegerUrl(params);
    case 'elastic':
      return generateElasticUrl(params);
    default:
      throw new Error(`Unsupported tracing UI type: ${tracingUi}`);
  }
}

/**
 * Generate Tempo tracing URL
 * Based on legacy implementation: testRunTraces.js lines 497-519
 *
 * Legacy Tempo uses Grafana dashboard with variables, not direct Tempo datasource access
 *
 * @param params - URL generation parameters
 * @returns Tempo-formatted URL (Grafana dashboard with variables)
 */
export function generateTempoUrl(params: TracingUrlParams): string {
  const { tracingService, testRunId, startTime, endTime, serviceName, requestFilter, minDuration, maxDuration } = params;

  // Convert ISO timestamps to milliseconds
  const startMs = new Date(startTime).getTime();
  const endMs = new Date(endTime).getTime();

  // Build Grafana dashboard query parameters (legacy format)
  const queryParams = new URLSearchParams();

  // Grafana org ID: the one the configured Tempo dashboard URL names, else 1. A tracing
  // instance has no org column of its own, so its URL is where an operator states it
  // (`https://grafana/d/abc/traces?orgId=3`). It used to be overwritten with 1 unconditionally,
  // and any query the URL already carried was mangled by a second '?'.
  const [baseUrl, existingQuery = ''] = tracingService.tracingInstance.tracingUrl.split('?');
  const existing = new URLSearchParams(existingQuery);
  existing.forEach((value, key) => { if (key !== 'orgId') queryParams.append(key, value); });
  queryParams.append('orgId', existing.get('orgId')?.trim() || '1');

  // Time range
  queryParams.append('from', startMs.toString());
  queryParams.append('to', endMs.toString());

  // Service variable
  if (serviceName) {
    queryParams.append('var-service', serviceName);
  }

  // Test run ID variable
  queryParams.append('var-perfanaTestRunId', testRunId);

  // Request name variable (use ".*" regex to match all if not specified)
  queryParams.append('var-perfanaRequestName', tempoRequestNamePattern(requestFilter));

  // The attribute names, for a dashboard that takes them as variables. Unset, its own defaults apply.
  if (tracingService.testRunIdAttribute) {
    queryParams.append('var-perfanaTestRunIdAttribute', tracingService.testRunIdAttribute);
  }
  if (tracingService.requestNameAttribute) {
    queryParams.append('var-perfanaRequestNameAttribute', tracingService.requestNameAttribute);
  }

  // Duration filters
  const minDurationStr = minDuration ? `${minDuration}ms` : '1ms';
  const maxDurationStr = maxDuration ? `${maxDuration}ms` : '100s';
  queryParams.append('var-minDuration', minDurationStr);
  queryParams.append('var-maxDuration', maxDurationStr);

  // Limit (default 500)
  queryParams.append('var-limit', '500');

  // Theme (matches current UI theme)
  queryParams.append('theme', params.themeMode || 'light');

  // Kiosk mode for clean iframe display
  queryParams.append('kiosk', '');

  // Construct full URL (no /explore path - direct to Grafana dashboard)
  return `${baseUrl!.replace(/\/$/, '')}?${queryParams.toString()}`;
}

/**
 * The Grafana Explore link that opens one trace, from a point on the distributed-tracing graph.
 *
 * Built to Grafana's documented Explore URL (`/explore?panes=…&schemaVersion=1&orgId=…`): the pane
 * names the Tempo datasource at both levels, and its `range` is epoch milliseconds (Grafana also
 * accepts relative ranges, which a trace link does not want). The query is the 32-hex trace ID in
 * `traceql` mode: Grafana's Tempo editor turns a bare trace id into a trace lookup. The `traceId`
 * query type is not offered by that editor; Explore falls back to Search and shows no data.
 *
 * Returns null unless this is a Tempo instance whose datasource UID is known: the field, or else
 * the UID in a Backend API URL that goes through Grafana's datasource proxy.
 *
 * @param startMs - Start of the window Explore searches; the caller pads it around the trace.
 * @param endMs - End of that window.
 */
export function generateTempoExploreUrl(params: {
  tracingInstance: TracingInstanceInfo;
  traceId: string;
  startMs: number;
  endMs: number;
}): string | null {
  const { tracingInstance, traceId, startMs, endMs } = params;
  // A Tempo read through Grafana's datasource proxy already names the UID in its API URL.
  const datasourceUid = tracingInstance.tempoDatasourceUid?.trim()
    || tracingInstance.tracingApiUrl?.match(/\/api\/datasources\/proxy\/uid\/([^/?#]+)/)?.[1];
  if (tracingInstance.tracingUi !== 'tempo' || !datasourceUid || !traceId) return null;
  // The API accepts a Tracing URL without a scheme; `new URL` would throw on it while the card renders.
  if (!/^https?:\/\//i.test(tracingInstance.tracingUrl)) return null;
  // Tempo's search returns a trace id with its leading zeros stripped; the canonical id is 32 hex characters.
  const canonicalTraceId = /^[0-9a-f]{1,32}$/i.test(traceId) ? traceId.toLowerCase().padStart(32, '0') : traceId;

  const url = new URL(tracingInstance.tracingUrl);
  // Grafana may be served under a sub-path (https://host/grafana/d/abc/...): keep everything before /d/.
  const root = url.pathname.split('/d/')[0].replace(/\/$/, '');
  // The org is the one the configured dashboard URL names, as for generateTempoUrl.
  const orgId = url.searchParams.get('orgId')?.trim() || '1';

  const panes = {
    '1x1': {
      datasource: datasourceUid,
      queries: [
        {
          refId: 'A',
          datasource: { type: 'tempo', uid: datasourceUid },
          queryType: 'traceql',
          query: canonicalTraceId,
        },
      ],
      range: { from: String(startMs), to: String(endMs) },
    },
  };

  const query = new URLSearchParams({
    panes: JSON.stringify(panes),
    schemaVersion: '1',
    orgId,
  });
  return `${url.origin}${root}/explore?${query.toString()}`;
}

/**
 * The Kibana link that opens one trace, from a point on the distributed-tracing graph.
 *
 * Returns null unless the instance's Tracing URL is a Kibana APM page (`…/app/apm…`): what comes
 * before that is Kibana's own base, with its base path and space.
 */
export function generateElasticTraceUrl(params: {
  tracingInstance: TracingInstanceInfo;
  traceId: string;
  startMs: number;
  endMs: number;
}): string | null {
  const { tracingInstance, traceId, startMs, endMs } = params;
  const [base, rest] = tracingInstance.tracingUrl.split('/app/apm', 2);
  if (tracingInstance.tracingUi !== 'elastic' || rest === undefined || !traceId) return null;
  const query = new URLSearchParams({
    rangeFrom: new Date(startMs).toISOString(),
    rangeTo: new Date(endMs).toISOString(),
  });
  return `${base}/app/apm/link-to/trace/${encodeURIComponent(traceId)}?${query.toString()}`;
}

/**
 * Generate Jaeger tracing URL
 * Based on legacy implementation: testRunTraces.js lines 521-545
 *
 * @param params - URL generation parameters
 * @returns Jaeger-formatted URL
 */
export function generateJaegerUrl(params: TracingUrlParams): string {
  const { tracingService, testRunId, startTime, endTime, serviceName, requestFilter, minDuration, maxDuration } = params;

  // Convert ISO timestamps to microseconds (Jaeger uses microseconds)
  const startUs = new Date(startTime).getTime() * 1000;
  const endUs = new Date(endTime).getTime() * 1000;

  // Jaeger's `tags` is a JSON object of EXACT key/value matches: no regex, no prefix. So the
  // request name is sent only when the filter names one complete request; a scenario or a
  // transaction alone cannot be expressed and the link falls back to the whole test run.
  const tags: Record<string, string> = {
    [tracingService.testRunIdAttribute || 'perfana-test-run-id']: testRunId,
  };

  if (isCompleteFilter(requestFilter)) {
    tags[tracingService.requestNameAttribute || 'perfana-request-name'] = requestNameOf(requestFilter);
  }

  // Build Jaeger search parameters
  const queryParams = new URLSearchParams();

  // Service name (use provided service name or first service from the list)
  const service = serviceName || tracingService.serviceNames?.[0];
  if (service) {
    queryParams.append('service', service);
  }

  // Time range
  queryParams.append('start', startUs.toString());
  queryParams.append('end', endUs.toString());

  // Add lookback parameter
  queryParams.append('lookback', 'custom');

  // Limit results (default 500)
  queryParams.append('limit', '500');

  // Duration filters (in milliseconds with 'ms' suffix for Jaeger)
  if (minDuration) {
    queryParams.append('minDuration', `${minDuration}ms`);
  }
  if (maxDuration) {
    queryParams.append('maxDuration', `${maxDuration}ms`);
  }

  // Tags as a JSON string. URLSearchParams encodes it once; encoding it here too sent
  // `%257B...`, which Jaeger cannot parse.
  queryParams.append('tags', JSON.stringify(tags));

  // Construct full URL
  const baseUrl = tracingService.tracingInstance.tracingUrl.replace(/\/$/, '');
  return `${baseUrl}/search?${queryParams.toString()}`;
}

/**
 * Generate Elastic APM tracing URL
 * Based on legacy implementation: testRunTraces.js lines 547-560
 *
 * Legacy Elastic uses direct URL with query params, not /app/apm/traces path
 *
 * @param params - URL generation parameters
 * @returns Elastic APM-formatted URL
 */
export function generateElasticUrl(params: TracingUrlParams): string {
  const { tracingService, testRunId, startTime, endTime, serviceName, requestFilter, minDuration, maxDuration } = params;

  // Convert ISO timestamps to ISO strings (legacy format)
  const startIso = new Date(startTime).toISOString();
  const endIso = new Date(endTime).toISOString();

  // Build query string parts
  const queryParts: string[] = [
    `${elasticLabel(tracingService.testRunIdAttribute || 'http.request.header.perfana-test-run-id')}: ${kqlQuoted(testRunId)}`,
  ];

  // A complete filter is an exact match; a scenario or transaction alone is a prefix, which KQL
  // expresses as an unquoted value ending in `*` (a quoted `*` would be literal).
  if (requestFilter?.scenario) {
    const value = isCompleteFilter(requestFilter)
      ? kqlQuoted(requestNameOf(requestFilter))
      : `${kqlUnquoted(`${requestNameOf(requestFilter)}|`)}*`;
    queryParts.push(`${elasticLabel(tracingService.requestNameAttribute || 'http.request.header.perfana-request-name')}: ${value}`);
  }

  if (serviceName) {
    queryParts.push(`service.name : ${kqlQuoted(serviceName)}`);
  }

  // Elastic APM stores a transaction's duration in microseconds.
  const minMs = Number(minDuration);
  if (minDuration && Number.isFinite(minMs) && minMs >= 0) {
    queryParts.push(`transaction.duration.us >= ${Math.round(minMs * 1000)}`);
  }
  const maxMs = Number(maxDuration);
  if (maxDuration && Number.isFinite(maxMs) && maxMs >= 0) {
    queryParts.push(`transaction.duration.us <= ${Math.round(maxMs * 1000)}`);
  }

  // Build query parameters (legacy format)
  const queryParams = new URLSearchParams();
  queryParams.append('rangeFrom', startIso);
  queryParams.append('rangeTo', endIso);
  queryParams.append('query', queryParts.join(' and '));
  queryParams.append('type', 'kql');

  // Construct full URL (no /app/apm/traces path - direct to base URL)
  const baseUrl = tracingService.tracingInstance.tracingUrl.replace(/\/$/, '');
  return `${baseUrl}?${queryParams.toString()}`;
}

/**
 * Fetch all tracing instances configured in the system
 *
 * @returns Array of tracing instance configurations
 */
export async function fetchTracingInstances(organizationId?: string | null): Promise<TracingInstance[]> {
  const url = organizationId ? `/tracing-instances?organizationId=${organizationId}` : '/tracing-instances';
  const response = await authenticatedFetch(url);
  if (!response.ok) throw new Error('Failed to fetch tracing instances');
  return response.json();
}

/**
 * Create a new tracing instance
 *
 * @param data - Tracing instance configuration data
 * @returns Created tracing instance
 */
export async function createTracingInstance(data: {
  label: string;
  tracingUrl: string;
  tracingApiUrl?: string;
  tracingUi: 'tempo' | 'jaeger' | 'elastic';
  tracingIframeAllowed: boolean;
  useProxy?: boolean;
  /** Grafana datasource UID of this Tempo. Omit to leave it unset. */
  tempoDatasourceUid?: string;
  apiKey?: string;
  username?: string;
  password?: string;
  organizationId?: string;
}): Promise<TracingInstance> {
  const response = await authenticatedFetch('/tracing-instances', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  });
  if (!response.ok) throw new Error('Failed to create tracing instance');
  return response.json();
}

/**
 * Update an existing tracing instance
 *
 * @param id - Tracing instance ID
 * @param data - Updated tracing instance configuration data
 * @returns Updated tracing instance
 */
export async function updateTracingInstance(
  id: string,
  data: {
    label: string;
    tracingUrl: string;
    tracingApiUrl?: string;
    tracingUi: 'tempo' | 'jaeger' | 'elastic';
    tracingIframeAllowed: boolean;
    useProxy?: boolean;
    /** Omit to keep the stored value, '' to clear it. */
    tempoDatasourceUid?: string;
    /** Omit to keep the stored key, '' to remove it. */
    apiKey?: string;
    username?: string;
    /** Omit to keep the stored password. */
    password?: string;
  }
): Promise<TracingInstance> {
  const response = await authenticatedFetch(`/tracing-instances/${id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  });
  if (!response.ok) {
    // Surface the API's reason (e.g. secrets must be re-entered after a host change).
    const body = await response.json().catch(() => null) as { message?: unknown } | null;
    throw new Error(typeof body?.message === 'string' ? body.message : 'Failed to update tracing instance');
  }
  return response.json();
}

/**
 * Delete a tracing instance
 *
 * @param id - Tracing instance ID
 */
export async function deleteTracingInstance(id: string): Promise<void> {
  const response = await authenticatedFetch(`/tracing-instances/${id}`, {
    method: 'DELETE',
  });
  if (!response.ok) throw new Error('Failed to delete tracing instance');
}

/**
 * Test connection to a tracing instance with provided parameters
 *
 * @param params - Connection test parameters
 * @returns Test result message
 */
export async function testTracingConnectionWithParams(params: {
  tracingUrl: string;
  tracingUi: string;
}): Promise<{ success?: boolean; message: string }> {
  const response = await authenticatedFetch('/tracing-instances/test-connection', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
  if (!response.ok) {
    const error = await response.json();
    throw new Error(error.message || 'Connection test failed');
  }
  return response.json();
}
