// Value: protects=the Visualise links actually filter what the user picked on each backend; fails_when=Jaeger tags are
// encoded twice, a partial request filter is sent to Jaeger as an exact tag, Elastic loses the prefix wildcard or
// quotes it, Elastic ignores the duration filters, or the Tempo variable's regex shape changes; seam=none (pure);
// no_claim=a live Jaeger/Kibana accepting the URLs
import {
  generateTempoUrl,
  generateJaegerUrl,
  generateElasticUrl,
  tempoRequestNamePattern,
  type TracingService,
  type TracingUrlParams,
} from '@/lib/distributed-tracing';

const service = (tracingUi: 'tempo' | 'jaeger' | 'elastic', tracingUrl: string): TracingService => ({
  id: 's1',
  systemUnderTestId: 'sut',
  tracingInstanceId: 'ti',
  tracingInstance: { id: 'ti', label: 'T', tracingUrl, tracingUi, tracingIframeAllowed: false },
  serviceNames: ['orders'],
  createdAt: '',
  updatedAt: '',
});

const base = (ui: 'tempo' | 'jaeger' | 'elastic', url: string, extra: Partial<TracingUrlParams> = {}): TracingUrlParams => ({
  tracingService: service(ui, url),
  testRunId: 'Shop-acc-load-00009',
  startTime: '2026-11-25T10:00:00.000Z',
  endTime: '2026-11-25T10:30:00.000Z',
  serviceName: 'orders',
  ...extra,
});

const complete = { scenario: 'Checkout flow', transaction: 'Pay', sampler: 'POST /pay' };

describe('Jaeger links', () => {
  const tagsOf = (url: string) => JSON.parse(new URL(url).searchParams.get('tags')!);

  it('encodes the tags once, so Jaeger can parse them', () => {
    const url = generateJaegerUrl(base('jaeger', 'https://jaeger.example.com'));
    expect(url).not.toContain('%257B');
    expect(tagsOf(url)).toEqual({ 'perfana-test-run-id': 'Shop-acc-load-00009' });
  });

  it('sends the literal request name as an exact tag for a complete filter', () => {
    const url = generateJaegerUrl(base('jaeger', 'https://jaeger.example.com', { requestFilter: complete }));
    expect(tagsOf(url)['perfana-request-name']).toBe('Checkout flow|Pay|POST /pay');
  });

  it('leaves the request name out for a partial filter, which Jaeger cannot express', () => {
    const url = generateJaegerUrl(base('jaeger', 'https://jaeger.example.com', {
      requestFilter: { scenario: 'Checkout flow', transaction: 'Pay', sampler: null },
    }));
    expect(tagsOf(url)).toEqual({ 'perfana-test-run-id': 'Shop-acc-load-00009' });
  });

  it('keeps the duration filters', () => {
    const params = new URL(generateJaegerUrl(base('jaeger', 'https://j', { minDuration: '100', maxDuration: '2000' }))).searchParams;
    expect(params.get('minDuration')).toBe('100ms');
    expect(params.get('maxDuration')).toBe('2000ms');
  });
});

describe('Elastic APM links', () => {
  const kql = (url: string) => new URL(url).searchParams.get('query')!;

  it('matches a complete filter exactly, quoted', () => {
    const q = kql(generateElasticUrl(base('elastic', 'https://kibana.example.com/app/apm', { requestFilter: complete })));
    expect(q).toContain('labels.http_request_header_perfana-request-name: "Checkout flow|Pay|POST /pay"');
  });

  it('matches a partial filter as an unquoted prefix wildcard, escaping KQL specials', () => {
    const q = kql(generateElasticUrl(base('elastic', 'https://k', {
      requestFilter: { scenario: 'Search (v2) and browse', transaction: null, sampler: null },
    })));
    expect(q).toContain('labels.http_request_header_perfana-request-name: Search \\(v2\\) \\and browse|*');
  });

  it('adds the Min/Max Duration filters in microseconds', () => {
    const q = kql(generateElasticUrl(base('elastic', 'https://k', { minDuration: '150', maxDuration: '2500' })));
    expect(q).toContain('transaction.duration.us >= 150000');
    expect(q).toContain('transaction.duration.us <= 2500000');
  });

  it('ignores a duration that is not a number', () => {
    const q = kql(generateElasticUrl(base('elastic', 'https://k', { minDuration: 'abc' })));
    expect(q).not.toContain('transaction.duration.us');
  });
});

describe('Tempo links', () => {
  it('keeps the dashboard variable regex shape', () => {
    expect(tempoRequestNamePattern(null)).toBe('.*');
    expect(tempoRequestNamePattern({ scenario: 'S' })).toBe('S\\\\|.*');
    expect(tempoRequestNamePattern({ scenario: 'S', transaction: 'T' })).toBe('S\\\\|T\\\\|.*');
    expect(tempoRequestNamePattern({ scenario: 'S', transaction: 'T', sampler: 'X' })).toBe('S\\\\|T\\\\|X');
    const url = generateTempoUrl(base('tempo', 'https://grafana/d/abc', { requestFilter: { scenario: 'S', transaction: 'T', sampler: 'X' } }));
    expect(new URL(url).searchParams.get('var-perfanaRequestName')).toBe('S\\\\|T\\\\|X');
  });
});

describe('configured span attribute names', () => {
  const configured = (ui: 'tempo' | 'jaeger' | 'elastic') => {
    const params = base(ui, 'https://t', { requestFilter: complete });
    return { ...params, tracingService: { ...params.tracingService, testRunIdAttribute: 'messaging.header.run_id', requestNameAttribute: 'messaging.header.request' } };
  };

  it('replace the Jaeger tags', () => {
    expect(JSON.parse(new URL(generateJaegerUrl(configured('jaeger'))).searchParams.get('tags')!)).toEqual({
      'messaging.header.run_id': 'Shop-acc-load-00009',
      'messaging.header.request': 'Checkout flow|Pay|POST /pay',
    });
  });

  it('replace the Elastic labels, with the dots APM Server turns into underscores', () => {
    const query = new URL(generateElasticUrl(configured('elastic'))).searchParams.get('query')!;
    expect(query).toContain('labels.messaging_header_run_id: "Shop-acc-load-00009"');
    expect(query).toContain('labels.messaging_header_request: ');
  });

  it('reach the Tempo dashboard as variables, only when set', () => {
    const set = new URL(generateTempoUrl(configured('tempo'))).searchParams;
    expect(set.get('var-perfanaTestRunIdAttribute')).toBe('messaging.header.run_id');
    expect(set.get('var-perfanaRequestNameAttribute')).toBe('messaging.header.request');
    expect(generateTempoUrl(base('tempo', 'https://t'))).not.toContain('Attribute');
  });
});
