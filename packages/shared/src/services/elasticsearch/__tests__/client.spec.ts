import {
  buildFilterQuery, buildMetricQuery, buildPanelLucene, esPanelPoints, framesToLogLines, framesToSeries, parseAggregation,
  patternFilter, validateEsQuery, validateMatchers,
} from '../client';

const be = { matchers: [{ field: 'service', op: '=' as const, value: 'afterburner-be' }] };

describe('elasticsearch client', () => {
  it('builds escaped Lucene filters, negations last', () => {
    expect(buildFilterQuery([
      { field: 'ns', op: '!~', value: 'kube/.*' },
      { field: '@service', op: '=', value: 'a "b"' },
    ])).toBe('\\@service:"a \\"b\\"" AND NOT ns:/kube\\/.*/');
  });

  it('refuses mappings that select everything', () => {
    expect(validateMatchers([{ field: 'a', op: '=~', value: '.*' }])).toMatch(/select something/);
    expect(validateMatchers([{ field: '1bad', op: '=', value: 'x' }])).toMatch(/field name/);
    expect(validateMatchers(be.matchers)).toBeNull();
  });

  it('keeps the panel query inside its parentheses', () => {
    expect(validateEsQuery('$entities level:ERROR')).toBeNull();
    expect(validateEsQuery('$entities status:[500 TO 599] AND path:/a\\/b/')).toBeNull();
    expect(validateEsQuery('$entities a) OR (b')).toMatch(/Unbalanced/);
    expect(validateEsQuery('$entities "unclosed')).toMatch(/quote/);
    expect(validateEsQuery('level:ERROR')).toMatch(/\$entities/);
    expect(validateEsQuery('$entities x:$foo')).toMatch(/placeholders/);
    expect(buildPanelLucene(be, '$entities testRunId:$testRunId', 'r1')).toBe('(service:"afterburner-be") AND (testRunId:"r1")');
    expect(buildPanelLucene(be, '$entities')).toBe('service:"afterburner-be"');
  });

  it('maps aggregations onto Grafana metrics', () => {
    expect(parseAggregation('p95(http.duration)')).toMatchObject({ kind: 'quantile', field: 'http.duration', percentile: 95 });
    expect(() => parseAggregation('bytes')).toThrow(/Unsupported/);
    const q = buildMetricQuery(be, { query: '$entities', aggregation: 'error_rate', splitBy: 'service', serviceField: 'service', levelField: 'level', bucketSeconds: 60 });
    expect(q.metrics).toEqual([{ id: '1', type: 'count' }]);
    expect(q.bucketAggs.map((a) => a.field)).toEqual(['service', 'level', '@timestamp']);
    expect(q.bucketAggs[2]!.settings).toMatchObject({ interval: '60s' });
  });

  it('reads terms values from the aliased frame name', () => {
    const frame = { schema: { name: 'ERROR\u001fbe', fields: [{ name: 'Time', type: 'time' }, { name: 'Value', type: 'number' }] }, data: { values: [[0, 60000], [1, null]] } };
    expect(framesToSeries([frame], ['level', 'service'])).toEqual([{ labels: { level: 'ERROR', service: 'be' }, points: [{ time: new Date(0), value: 1 }] }]);
  });

  it('pools error documents into a rate per application and zero-fills counts', async () => {
    const frames = (names: Array<[string, number[]]>) => names.map(([name, vals]) => ({
      schema: { name, fields: [{ name: 'Time', type: 'time' }, { name: 'Value', type: 'number' }] },
      data: { values: [[0, 60000], vals] },
    }));
    const fetchImpl = (async (_url: string, init: { body: string }) => {
      const body = JSON.parse(init.body);
      const fields = body.queries[0].bucketAggs.filter((a: { type: string }) => a.type === 'terms').map((a: { field: string }) => a.field);
      const result = fields.includes('level')
        ? frames([[`be\u001fERROR`, [1, 0]], [`be\u001fINFO`, [3, 0]]])
        : frames([[`be`, [4, 0]]]);
      return new Response(JSON.stringify({ results: { A: { frames: result } } }), { status: 200 });
    }) as unknown as typeof fetch;
    const conn = { baseUrl: 'http://g', apiKey: 'k', datasourceUid: 'es' };
    const rate = await esPanelPoints(conn, { query: '$entities', aggregation: 'error_rate', splitBy: 'service', panelTitle: 'P', levelField: 'level' },
      [be], new Date(0), new Date(120000), 60, undefined, { fetchImpl });
    expect(rate.points).toEqual([{ time: new Date(0), series: 'be', value: 25 }]);
    const count = await esPanelPoints(conn, { query: '$entities', aggregation: 'count', panelTitle: 'Lines' },
      [be], new Date(0), new Date(120000), 60, undefined, { fetchImpl });
    expect(count.points.map((p) => [p.series, p.value])).toEqual([['be', 4], ['be', 0]]);
  });

  it('reads log frames and narrows to pattern text', () => {
    const lines = framesToLogLines([{
      schema: { fields: [{ name: '@timestamp', type: 'time' }, { name: 'message', type: 'string' }, { name: 'level', type: 'string' }, { name: '_source', type: 'other' }] },
      data: { values: [[1000], ['boom'], ['ERROR'], [{}]] },
    }]);
    expect(lines).toEqual([{ time: new Date(1000), line: 'boom', labels: { level: 'ERROR' } }]);
    expect(patternFilter('Timeout after <_> calling <_> service', 'message')).toBe('message:"calling" AND message:"Timeout after" AND message:"service"'.split(' AND ').sort((a, b) => b.length - a.length).join(' AND '));
  });
});
