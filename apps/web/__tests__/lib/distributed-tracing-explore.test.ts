// Value: protects=a clicked trace point opens Grafana Explore on that trace, in the Tempo datasource the operator named,
// over the window the caller passes; fails_when=the panes JSON loses its datasource or query shape, a sub-path Grafana
// drops its prefix, the org is ignored, or a Jaeger/Elastic instance or one without a datasource UID gets a link;
// seam=none (pure); no_claim=that Grafana's Explore page renders the trace from this URL
import { generateTempoExploreUrl, type TracingInstanceInfo } from '@/lib/distributed-tracing';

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

  it('returns null for a backend that is not Tempo', () => {
    expect(generateTempoExploreUrl({ tracingInstance: tempo({ tracingUi: 'jaeger' }), traceId, ...range })).toBeNull();
    expect(generateTempoExploreUrl({ tracingInstance: tempo({ tracingUi: 'elastic' }), traceId, ...range })).toBeNull();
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
