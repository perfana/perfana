// Value: protects=a clicked trace point opens Grafana Explore on that trace, in the Tempo datasource the operator named,
// over the window the caller passes; fails_when=the panes JSON loses its datasource or query shape, a sub-path Grafana
// drops its prefix, the org is ignored, or a Jaeger/Elastic instance or one without a datasource UID gets a link;
// seam=none (pure); no_claim=that Grafana's Explore page renders the trace from this URL
import { generateElasticTraceUrl, generateTempoExploreUrl, type TracingInstanceInfo } from '@/lib/distributed-tracing';

const tempo = (overrides: Partial<TracingInstanceInfo> = {}): TracingInstanceInfo => ({
  id: 'ti',
  label: 'Tempo',
  tracingUrl: 'https://grafana.example/d/abc/tracing?orgId=1',
  tracingUi: 'tempo',
  tracingIframeAllowed: false,
  tempoDatasourceUid: 'bcm-tempo',
  ...overrides,
});

const traceId = '2528cded8fd99f5e4a37d7e8cab2a18e';
const range = { startMs: 1_764_064_800_000, endMs: 1_764_064_860_000 };

const panesOf = (url: string) => {
  const parsed = new URL(url);
  return JSON.parse(parsed.searchParams.get('panes') ?? 'null');
};

describe('generateTempoExploreUrl', () => {
  it('returns null without a datasource UID, so no link is offered', () => {
    expect(generateTempoExploreUrl({ tracingInstance: tempo({ tempoDatasourceUid: undefined }), traceId, ...range })).toBeNull();
    expect(generateTempoExploreUrl({ tracingInstance: tempo({ tempoDatasourceUid: '   ' }), traceId, ...range })).toBeNull();
  });

  it('reads the datasource UID from a Backend API URL that goes through the Grafana proxy, unless the field is set', () => {
    const tracingApiUrl = 'https://grafana.example/api/datasources/proxy/uid/proxy-tempo';
    const uidOf = (tempoDatasourceUid?: string) =>
      panesOf(generateTempoExploreUrl({ tracingInstance: tempo({ tracingApiUrl, tempoDatasourceUid }), traceId, ...range })!)['1x1'].datasource;
    expect(uidOf()).toBe('proxy-tempo');
    expect(uidOf('named')).toBe('named');
    expect(generateTempoExploreUrl({
      tracingInstance: tempo({ tracingApiUrl: 'http://tempo:3200', tempoDatasourceUid: undefined }), traceId, ...range,
    })).toBeNull();
  });

  it('returns null for a backend that is not Tempo', () => {
    expect(generateTempoExploreUrl({ tracingInstance: tempo({ tracingUi: 'jaeger' }), traceId, ...range })).toBeNull();
    expect(generateTempoExploreUrl({ tracingInstance: tempo({ tracingUi: 'elastic' }), traceId, ...range })).toBeNull();
  });

  it.each(['grafana.example/d/abc/tracing', 'localhost:3000/d/abc/tracing'])('returns null for a Tracing URL without a scheme: %s', (tracingUrl) => {
    expect(generateTempoExploreUrl({ tracingInstance: tempo({ tracingUrl }), traceId, ...range })).toBeNull();
  });

  it('returns null without a trace id', () => {
    expect(generateTempoExploreUrl({ tracingInstance: tempo(), traceId: '', ...range })).toBeNull();
  });

  it('opens Explore on the trace id, in the named datasource, over the given range', () => {
    const url = generateTempoExploreUrl({ tracingInstance: tempo(), traceId, ...range });
    expect(url).not.toBeNull();
    const parsed = new URL(url!);
    expect(parsed.origin + parsed.pathname).toBe('https://grafana.example/explore');
    expect(parsed.searchParams.get('schemaVersion')).toBe('1');
    expect(parsed.searchParams.get('orgId')).toBe('1');
    expect(panesOf(url!)).toEqual({
      '1x1': {
        datasource: 'bcm-tempo',
        queries: [
          {
            refId: 'A',
            datasource: { type: 'tempo', uid: 'bcm-tempo' },
            queryType: 'traceql',
            query: traceId,
          },
        ],
        range: { from: String(range.startMs), to: String(range.endMs) },
      },
    });
  });

  it('pads a trace id that Tempo search returned without its leading zeros to 32 hex characters', () => {
    const url = generateTempoExploreUrl({ tracingInstance: tempo(), traceId: 'aa31cad43fa52031', ...range });
    const query = panesOf(url!)['1x1'].queries[0].query;
    expect(query).toBe('0000000000000000aa31cad43fa52031');
  });

  it('keeps a Grafana served under a sub-path', () => {
    const url = generateTempoExploreUrl({
      tracingInstance: tempo({ tracingUrl: 'https://host.example/grafana/d/abc/tracing' }),
      traceId,
      ...range,
    });
    const parsed = new URL(url!);
    expect(parsed.origin + parsed.pathname).toBe('https://host.example/grafana/explore');
  });

  it('takes the org from the configured dashboard URL', () => {
    const url = generateTempoExploreUrl({
      tracingInstance: tempo({ tracingUrl: 'https://grafana.example/d/abc/tracing?orgId=7' }),
      traceId,
      ...range,
    });
    expect(new URL(url!).searchParams.get('orgId')).toBe('7');
  });
});

describe('generateElasticTraceUrl', () => {
  const elastic = (tracingUrl: string) => tempo({ tracingUi: 'elastic', tracingUrl });

  it("opens the trace in Kibana, keeping its base path and space", () => {
    expect(generateElasticTraceUrl({
      tracingInstance: elastic('https://host/kibana/s/perf/app/apm/traces/explorer/waterfall'), traceId, startMs: 0, endMs: 1000,
    })).toBe(`https://host/kibana/s/perf/app/apm/link-to/trace/${traceId}?rangeFrom=1970-01-01T00%3A00%3A00.000Z&rangeTo=1970-01-01T00%3A00%3A01.000Z`);
  });

  it('returns null when the URL is not a Kibana APM page, or the backend is not Elastic', () => {
    expect(generateElasticTraceUrl({ tracingInstance: elastic('https://host/kibana'), traceId, ...range })).toBeNull();
    expect(generateElasticTraceUrl({ tracingInstance: tempo(), traceId, ...range })).toBeNull();
  });
});
