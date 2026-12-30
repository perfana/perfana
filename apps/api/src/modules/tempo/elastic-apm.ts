import type { TracingInstance } from '@perfana/shared';
import type { OTelSpan, SearchTracesDto, TraceDurationRangeDto, TraceSearchResultDto } from './dto/tempo.dto';

/**
 * Elastic APM as a trace backend: Elasticsearch queries over the APM data streams, and the mapping
 * from APM documents to the trace shapes TempoService returns. Pure functions; TempoService sends
 * the request.
 *
 * The labels are what APM Server makes of the OpenTelemetry attribute
 * `http.request.header.<name>`, and what the Kibana link queries too (`generateElasticUrl` in
 * apps/web/lib/distributed-tracing.ts).
 */
const RUN_LABEL = 'http_request_header_perfana-test-run-id';
const REQUEST_LABEL = 'http_request_header_perfana-request-name';

/** The label APM Server makes of a span attribute: it replaces dots, asterisks and quotes. */
export const elasticLabelOf = (attribute: string): string => attribute.replace(/[.*"]/g, '_');

/** 8.x data streams and 7.x indices: Kibana's own default. An index that is absent is not an error. */
export const ELASTIC_SEARCH_PATH = '/traces-apm*,apm-*/_search?ignore_unavailable=true&allow_no_indices=true';

/** Elasticsearch's default `max_result_window`. */
const MAX_TRACE_DOCS = 10_000;

const LONGEST = 'longest';
const SEARCH_FIELDS = ['trace.id', 'timestamp.us', 'service.name', 'transaction.name', 'transaction.duration.us', 'transaction.span_count.started'];

export interface ElasticTraceFilter extends TraceDurationRangeDto {
  serviceName?: string;
  testRunId?: string;
  /** Exact request name when `sampler` is set, else every sampler of the transaction. */
  request?: Pick<SearchTracesDto, 'scenario' | 'transaction' | 'sampler'>;
  /** Only failed transactions. */
  failed?: boolean;
  startTime: string;
  endTime: string;
  limit: number;
  /** Slowest first instead of newest first. */
  slowestFirst?: boolean;
}

/** Elasticsearch takes `ApiKey <encoded>`, not the Bearer scheme Grafana and Tempo take. */
export function elasticAuthHeader(
  instance: Pick<TracingInstance, 'apiKey' | 'username' | 'password'>,
): string | null {
  const apiKey = instance.apiKey?.trim();
  if (apiKey) return `ApiKey ${apiKey}`;
  if (instance.username && instance.password) {
    return `Basic ${Buffer.from(`${instance.username}:${instance.password}`).toString('base64')}`;
  }
  return null;
}

export function buildElasticSearch(filter: ElasticTraceFilter): Record<string, unknown> {
  const must: Record<string, unknown>[] = [
    { term: { 'processor.event': 'transaction' } },
    { range: { '@timestamp': { gte: filter.startTime, lte: filter.endTime } } },
  ];
  if (filter.serviceName) must.push({ term: { 'service.name': filter.serviceName } });
  if (filter.testRunId) must.push({ term: { [`labels.${filter.testRunIdAttribute ? elasticLabelOf(filter.testRunIdAttribute) : RUN_LABEL}`]: filter.testRunId } });
  if (filter.request) {
    const { scenario, transaction, sampler } = filter.request;
    const label = `labels.${filter.requestNameAttribute ? elasticLabelOf(filter.requestNameAttribute) : REQUEST_LABEL}`;
    must.push(sampler
      ? { term: { [label]: `${scenario}|${transaction}|${sampler}` } }
      : { prefix: { [label]: `${scenario}|${transaction}|` } });
  }
  const { minDurationMs: min, maxDurationMs: max } = filter;
  if (min !== undefined || max !== undefined) {
    must.push({ range: { 'transaction.duration.us': {
      ...(min !== undefined ? { gte: min * 1000 } : {}),
      ...(max !== undefined ? { lte: max * 1000 } : {}),
    } } });
  }
  if (filter.failed) must.push({ term: { 'event.outcome': 'failure' } });

  return {
    size: filter.limit,
    query: { bool: { filter: must } },
    // One row per trace. A service can hold several transactions of one trace, and the sort below
    // would pick its newest; the trace is described by the longest one, read from the inner hit.
    collapse: {
      field: 'trace.id',
      inner_hits: { name: LONGEST, size: 1, sort: [{ 'transaction.duration.us': 'desc' }], _source: SEARCH_FIELDS },
    },
    sort: [filter.slowestFirst ? { 'transaction.duration.us': 'desc' } : { '@timestamp': 'desc' }],
    _source: false,
  };
}

export function buildElasticTraceQuery(traceId: string): Record<string, unknown> {
  return {
    size: MAX_TRACE_DOCS,
    query: {
      bool: {
        filter: [
          { term: { 'trace.id': traceId.toLowerCase() } },
          { terms: { 'processor.event': ['transaction', 'span'] } },
        ],
      },
    },
    sort: [{ '@timestamp': 'asc' }],
    // Stack traces are most of a document's bytes and nothing here reads them.
    _source: { excludes: ['span.stacktrace', 'code.stacktrace', 'labels.code_stacktrace', 'labels.process_*'] },
  };
}

type Json = Record<string, unknown>;

/** Reads `a.b.c` from a document. */
function at(doc: Json, path: string): unknown {
  return path.split('.').reduce<unknown>((o, k) => (o && typeof o === 'object' ? (o as Json)[k] : undefined), doc);
}

function sources(data: Json): Json[] {
  const hits = at(data, 'hits.hits');
  return Array.isArray(hits) ? hits.map((h) => (h as { _source: Json })._source) : [];
}

const usToNano = (us: unknown): string => (BigInt(Math.round(Number(us ?? 0))) * 1000n).toString();

export function parseElasticSearch(data: Json): TraceSearchResultDto[] {
  const rows = at(data, 'hits.hits');
  const longest = (Array.isArray(rows) ? (rows as Json[]) : []).flatMap((row) => sources(at(row, `inner_hits.${LONGEST}`) as Json));
  return longest.map((doc) => ({
    traceId: String(at(doc, 'trace.id')),
    durationMs: Number(at(doc, 'transaction.duration.us') ?? 0) / 1000,
    startTimeUnixNano: usToNano(at(doc, 'timestamp.us')),
    // Only Elastic's own agents report it; 0 is what Tempo's search answers too.
    spanCount: Number(at(doc, 'transaction.span_count.started') ?? 0),
    rootServiceName: String(at(doc, 'service.name') ?? ''),
    rootTraceName: String(at(doc, 'transaction.name') ?? ''),
  }));
}

/** APM documents as spans. An APM transaction is the OpenTelemetry server/entry span. */
export function parseElasticTrace(data: Json): OTelSpan[] {
  return sources(data).map((doc) => {
    const kind = at(doc, 'processor.event') === 'transaction' ? 'transaction' : 'span';
    const durationUs = Math.round(Number(at(doc, `${kind}.duration.us`) ?? 0));
    const startUs = Math.round(Number(at(doc, 'timestamp.us') ?? 0));
    const parentSpanId = at(doc, 'parent.id') as string | undefined;
    const failed = at(doc, 'event.outcome') === 'failure';

    return {
      traceId: String(at(doc, 'trace.id')),
      spanId: String(at(doc, `${kind}.id`)),
      ...(parentSpanId ? { parentSpanId } : {}),
      operationName: String(at(doc, `${kind}.name`) ?? ''),
      serviceName: String(at(doc, 'service.name') ?? 'unknown'),
      startTimeUnixNano: usToNano(startUs),
      endTimeUnixNano: usToNano(startUs + durationUs),
      durationNanos: durationUs * 1000,
      status: failed
        ? { code: 2, message: at(doc, 'transaction.result') as string | undefined }
        : { code: 0 },
      attributes: attributesOf(doc),
    };
  });
}

/** Labels under their own names, the Perfana headers under the names the analyzers read. */
function attributesOf(doc: Json): Record<string, string | number | boolean> {
  const out: Record<string, string | number | boolean> = {};
  const put = (key: string, value: unknown) => {
    const v = Array.isArray(value) ? value[0] : value;
    if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') out[key] = v;
  };
  const labels = { ...(at(doc, 'labels') as Json), ...(at(doc, 'numeric_labels') as Json) };
  for (const [key, value] of Object.entries(labels)) {
    if (key === RUN_LABEL) put('perfana-test-run-id', value);
    else if (key === REQUEST_LABEL) put('perfana-request-name', value);
    else put(key, value);
  }
  put('http.request.method', at(doc, 'http.request.method'));
  put('http.response.status_code', at(doc, 'http.response.status_code'));
  put('url.full', at(doc, 'url.full') ?? at(doc, 'url.original'));
  put('db.system', at(doc, 'span.db.type'));
  put('db.statement', at(doc, 'span.db.statement'));
  return out;
}
