import { buildElasticSearch, elasticAuthHeader, parseElasticSearch, parseElasticTrace } from './elastic-apm';

// Trimmed from what apm-server 8.19 stored for the OpenTelemetry Java agent.
const root = {
  processor: { event: 'transaction' },
  trace: { id: '91420d01' },
  service: { name: 'afterburner-fe' },
  labels: {
    'http_request_header_perfana-test-run-id': ['run-1'],
    'http_request_header_perfana-request-name': ['Sc|T2|S1'],
    http_route: '/remote/call-many',
  },
  numeric_labels: { thread_id: 76 },
  http: { request: { method: 'GET' }, response: { status_code: 500 } },
  event: { outcome: 'failure' },
  transaction: { id: '7036', name: 'GET /remote/call-many', result: 'HTTP 5xx', duration: { us: 27452 } },
  span: { id: '7036' },
  timestamp: { us: 1797863123483759 },
};
const child = {
  processor: { event: 'span' },
  trace: { id: '91420d01' },
  parent: { id: '7036' },
  service: { name: 'afterburner-fe' },
  event: { outcome: 'success' },
  span: { id: 'c29d', name: 'GET', duration: { us: 24692 } },
  timestamp: { us: 1797863123485601 },
};
const answer = (...docs: unknown[]) => ({ hits: { hits: docs.map((_source) => ({ _source })) } });

describe('elastic-apm', () => {
  it('maps transactions and spans to one parented span list, in nanoseconds', () => {
    const [r, c] = parseElasticTrace(answer(root, child));

    expect(r).toMatchObject({
      traceId: '91420d01',
      spanId: '7036',
      operationName: 'GET /remote/call-many',
      startTimeUnixNano: '1797863123483759000',
      endTimeUnixNano: '1797863123511211000',
      durationNanos: 27452000,
      status: { code: 2, message: 'HTTP 5xx' },
      attributes: {
        'perfana-test-run-id': 'run-1',
        'perfana-request-name': 'Sc|T2|S1',
        http_route: '/remote/call-many',
        thread_id: 76,
        'http.response.status_code': 500,
      },
    });
    // The analyzers find the root by its missing parent.
    expect(r!.parentSpanId).toBeUndefined();
    expect(c).toMatchObject({ spanId: 'c29d', parentSpanId: '7036', operationName: 'GET', durationNanos: 24692000, status: { code: 0 } });
  });

  it('maps a search answer, and an empty one', () => {
    expect(parseElasticSearch({ hits: { hits: [{ inner_hits: { longest: answer(root) } }] } })).toEqual([{
      traceId: '91420d01',
      durationMs: 27.452,
      startTimeUnixNano: '1797863123483759000',
      spanCount: 0,
      rootServiceName: 'afterburner-fe',
      rootTraceName: 'GET /remote/call-many',
    }]);
    expect(parseElasticSearch({})).toEqual([]);
  });

  it('describes a trace by its longest matching transaction, not its newest', () => {
    expect(buildElasticSearch({ startTime: 'a', endTime: 'b', limit: 5 })).toMatchObject({
      sort: [{ '@timestamp': 'desc' }],
      collapse: { field: 'trace.id', inner_hits: { name: 'longest', size: 1, sort: [{ 'transaction.duration.us': 'desc' }] } },
    });
  });

  it('matches the exact request with a sampler, and the transaction prefix without', () => {
    const window = { startTime: 'a', endTime: 'b', limit: 5 };
    const label = 'labels.http_request_header_perfana-request-name';
    const filters = (request: { scenario: string; transaction: string; sampler?: string }) =>
      (buildElasticSearch({ ...window, request }).query as { bool: { filter: unknown[] } }).bool.filter;

    expect(filters({ scenario: 'Sc', transaction: 'T2', sampler: 'S1' })).toContainEqual({ term: { [label]: 'Sc|T2|S1' } });
    // The trailing pipe keeps T2 from matching T20.
    expect(filters({ scenario: 'Sc', transaction: 'T2' })).toContainEqual({ prefix: { [label]: 'Sc|T2|' } });
  });

  it('matches configured attributes under the label names APM Server gives them', () => {
    const must = JSON.stringify(buildElasticSearch({
      testRunId: 'run-1',
      request: { scenario: 'S', transaction: 'T' },
      testRunIdAttribute: 'messaging.header.perfana_test_run_id',
      requestNameAttribute: 'messaging.header.perfana_request_name',
      startTime: 'a',
      endTime: 'b',
      limit: 1,
    }));
    expect(must).toContain('{"term":{"labels.messaging_header_perfana_test_run_id":"run-1"}}');
    expect(must).toContain('{"prefix":{"labels.messaging_header_perfana_request_name":"S|T|"}}');
  });

  it('filters on duration in microseconds, one side at a time, and not at all when unset', () => {
    const filters = (d: { minDurationMs?: number; maxDurationMs?: number }) =>
      JSON.stringify(buildElasticSearch({ startTime: 'a', endTime: 'b', limit: 5, ...d }).query);

    expect(filters({ minDurationMs: 0.5, maxDurationMs: 20 })).toContain('{"transaction.duration.us":{"gte":500,"lte":20000}}');
    expect(filters({ minDurationMs: 100 })).toContain('{"transaction.duration.us":{"gte":100000}}');
    expect(filters({ maxDurationMs: 0 })).toContain('{"transaction.duration.us":{"lte":0}}');
    expect(filters({})).not.toContain('duration');
  });

  it('sends an API key in the Elasticsearch scheme, ahead of basic auth', () => {
    expect(elasticAuthHeader({ apiKey: ' abc= ', username: 'u', password: 'p' })).toBe('ApiKey abc=');
    expect(elasticAuthHeader({ username: 'u', password: 'p' })).toBe('Basic dTpw');
    expect(elasticAuthHeader({})).toBeNull();
  });
});
