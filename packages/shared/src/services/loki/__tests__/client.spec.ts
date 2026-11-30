import {
  buildMetricExpr,
  buildStreamSelector,
  labelFilter,
  serviceLevelExpr,
  detectLokiLevelSource,
  levelParserStage,
  withStreamMatcher,
  clusterLogLines,
  framesToLogLines,
  framesToSeries,
  levelOfLine,
  lineShape,
  lokiAuthHeader,
  lokiExploreUrl,
  lokiPanelPoints,
  lokiPatterns,
  lokiSeriesBase,
  LokiError,
  normalizeLevel,
  parseAggregation,
  selectMappings,
  validateLogqlPipeline,
  validateMatchers,
  type LokiConnection,
  mergeMappings,
  patternLineFilter,
} from '../client';
import { grafanaAuthHeader } from '../../grafana/auth';

const conn: LokiConnection = { baseUrl: 'https://grafana.example.com/', apiKey: 'k', datasourceUid: 'loki', grafanaOrgId: '2' };
const shop = { matchers: [{ label: 'app', op: '=' as const, value: 'shop' }], labels: ['backend'] };
const db = { matchers: [{ label: 'app', op: '=' as const, value: 'db' }], labels: ['db'] };

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status });
}

function seriesFrame(labels: Record<string, string>, points: Array<[number, number]>) {
  return {
    schema: { fields: [{ name: 'Time', type: 'time' }, { name: 'Value', type: 'number', labels }] },
    data: { values: [points.map((p) => p[0]), points.map((p) => p[1])] },
  };
}

describe('lokiAuthHeader', () => {
  it('agrees with grafanaAuthHeader, the one rule for Grafana credentials', () => {
    for (const creds of [{ apiKey: ' t \n' }, { username: 'u', password: ' p ' }, { username: 'u' }, {}, { apiKey: '', username: 'u', password: 'p' }]) {
      expect(lokiAuthHeader(creds)).toBe(grafanaAuthHeader(creds));
    }
  });
});

describe('validateMatchers / buildStreamSelector', () => {
  it('escapes values, so a value cannot close the selector', () => {
    expect(buildStreamSelector([{ label: 'app', op: '=', value: 'a"} or {x="y' }])).toBe('{app="a\\"} or {x=\\"y"}');
  });

  it('refuses a selector that selects every stream, as Loki does', () => {
    expect(validateMatchers([{ label: 'app', op: '=~', value: '.*' }])).toMatch(/at least one matcher/i);
    expect(validateMatchers([{ label: 'app', op: '!=', value: 'x' }])).toMatch(/at least one matcher/i);
    expect(validateMatchers([{ label: 'app', op: '=~', value: '.+' }])).toBeNull();
  });

  it('refuses invalid label names and regexes', () => {
    expect(validateMatchers([{ label: 'bad-name', op: '=', value: 'x' }])).toMatch(/label name/);
    expect(validateMatchers([{ label: 'app', op: '=~', value: '(' }])).toMatch(/regex/);
    expect(validateMatchers([])).toMatch(/at least one/);
  });
});

describe('validateLogqlPipeline', () => {
  it('accepts $entities with pipeline stages, quoted and raw strings', () => {
    for (const q of [
      '$entities',
      '$entities[backend] |= "ERROR"',
      '$entities | json | level=~"error|warn" | line_format "{{.msg}} [x] {y}"',
      '$entities |~ `(?i)exception` != "healthcheck"',
      '$entities | logfmt | (status >= 500 or level="error")',
      '$entities | perfana_test_run_id = $testRunId',
    ]) {
      expect(validateLogqlPipeline(q)).toBeNull();
    }
  });

  it('refuses anything that would read another stream or set its own range or aggregation', () => {
    expect(validateLogqlPipeline('{app="other"}')).toMatch(/must start with \$entities/);
    expect(validateLogqlPipeline('$entities or {app="other"}')).toMatch(/pipeline stages/);
    expect(validateLogqlPipeline('$entities | json {app="x"}')).toMatch(/Stream selectors/);
    expect(validateLogqlPipeline('$entities | json [5m]')).toMatch(/range/);
    expect(validateLogqlPipeline('$entities | unwrap latency')).toMatch(/unwrap/);
    expect(validateLogqlPipeline('$entities | json) or vector(1')).toMatch(/parenthes/);
    expect(validateLogqlPipeline('$entities |= "x" # comment')).toMatch(/Comments/);
    expect(validateLogqlPipeline('$entities |= "$entities"')).toMatch(/outside a quoted string/);
  });

  // Value: protects=pipeline cannot add grouping/aggregation/placeholders or break out via quotes; fails_when=keyword/function/quote/$ checks are dropped; why_new=only unwrap/parens covered; seam=none; no_claim=RE2 semantics
  it('refuses grouping, aggregation functions, stray placeholders, unbalanced quotes and oversize queries', () => {
    expect(validateLogqlPipeline('$entities | json) by (app')).toMatch(/parenthes/);
    expect(validateLogqlPipeline('$entities | json | x="a" without app')).toMatch(/"without" is not allowed/);
    expect(validateLogqlPipeline('$entities | json | offset 1h')).toMatch(/"offset" is not allowed/);
    expect(validateLogqlPipeline('$entities | label_format x=sum(y)')).toMatch(/Leave out "sum\(/);
    expect(validateLogqlPipeline('$entities |= "x" or vector(1)')).toMatch(/Leave out "vector\(/);
    expect(validateLogqlPipeline('$entities |= $other')).toMatch(/placeholders/);
    expect(validateLogqlPipeline('$entities |= "unclosed')).toMatch(/double quote/);
    expect(validateLogqlPipeline('$entities |~ `unclosed')).toMatch(/backtick/);
    expect(validateLogqlPipeline('$entities[a{b] |= "x"')).not.toBeNull();
    expect(validateLogqlPipeline('$entities |= "' + 'x'.repeat(4000) + '"')).toMatch(/4000/);
    // a "by" or "{" inside a string is literal, not a keyword
    expect(validateLogqlPipeline('$entities |= "group by {app}"')).toBeNull();
  });
});

describe('buildMetricExpr', () => {
  it('wraps the mapped selector and pipeline in Perfana\'s aggregation and range', () => {
    expect(buildMetricExpr(shop, { logql: '$entities |= "ERROR"', splitBy: 'level', bucketSeconds: 60 }))
      .toBe('sum by (level) (count_over_time({app="shop"} |= "ERROR" [60s]))');
    expect(buildMetricExpr(shop, { logql: '$entities', bucketSeconds: 30, aggregation: 'bytes' }))
      .toBe('sum(bytes_over_time({app="shop"} [30s]))');
    expect(buildMetricExpr(shop, { logql: '$entities | json', bucketSeconds: 60, aggregation: 'p95(duration_ms)', splitBy: 'route' }))
      .toBe('quantile_over_time(0.95, {app="shop"} | json | unwrap duration_ms | __error__="" [60s]) by (route)');
    expect(buildMetricExpr(shop, { logql: '$entities | json', bucketSeconds: 60, aggregation: 'avg(ms)' }))
      .toBe('avg_over_time({app="shop"} | json | unwrap ms | __error__="" [60s]) by ()');
  });

  it('substitutes $testRunId as an escaped string literal', () => {
    expect(buildMetricExpr(shop, { logql: '$entities | run = $testRunId', bucketSeconds: 60, testRunId: 'a"b' }))
      .toContain('| run = "a\\"b"');
  });

  it('refuses an unknown aggregation and an invalid split label', () => {
    expect(() => parseAggregation('stddev(x)')).toThrow(LokiError);
    expect(() => buildMetricExpr(shop, { logql: '$entities', bucketSeconds: 60, splitBy: 'a-b' })).toThrow(/split-by/);
    // Value: protects=the connection's service label is checked like splitBy before it reaches `sum by (...)`, so it cannot inject grouping/closing parens into LogQL; fails_when=the serviceLabel LABEL_NAME_RE check is dropped or loosened; why_new=the service label joined the grouping on this branch; seam=none; no_claim=how Loki itself parses the refused expression
    expect(() => buildMetricExpr(shop, { logql: '$entities', bucketSeconds: 60, serviceLabel: 'a-b' })).toThrow(LokiError);
    expect(() => buildMetricExpr(shop, { logql: '$entities', bucketSeconds: 60, serviceLabel: 'x) or (y' })).toThrow(/service label/);
  });

  it('adds the service label to the grouping once, so every series names its application', () => {
    expect(buildMetricExpr(shop, { logql: '$entities', splitBy: 'level', bucketSeconds: 60, serviceLabel: 'app' }))
      .toBe('sum by (level, app) (count_over_time({app="shop"} [60s]))');
    expect(buildMetricExpr(shop, { logql: '$entities', bucketSeconds: 60, serviceLabel: 'app' }))
      .toBe('sum by (app) (count_over_time({app="shop"} [60s]))');
    expect(buildMetricExpr(shop, { logql: '$entities', splitBy: 'app', bucketSeconds: 60, serviceLabel: 'app' }))
      .toBe('sum by (app) (count_over_time({app="shop"} [60s]))');
    expect(buildMetricExpr(shop, { logql: '$entities | json', bucketSeconds: 60, aggregation: 'avg(ms)', serviceLabel: 'app' }))
      .toBe('avg_over_time({app="shop"} | json | unwrap ms | __error__="" [60s]) by (app)');
  });

  it('counts lines per level for error_rate, with the level parser straight after the selector', () => {
    expect(buildMetricExpr(shop, { logql: '$entities |= "GET"', splitBy: 'app', bucketSeconds: 60, aggregation: 'error_rate', levelLabel: 'level', levelParser: 'json' }))
      .toBe('sum by (app, level) (count_over_time({app="shop"} | json |= "GET" [60s]))');
    expect(buildMetricExpr(shop, { logql: '$entities', splitBy: 'app', bucketSeconds: 60, aggregation: 'error_rate', levelLabel: 'detected_level', levelParser: 'none' }))
      .toBe('sum by (app, detected_level) (count_over_time({app="shop"} [60s]))');
    expect(parseAggregation('error_rate')).toEqual({ kind: 'error_rate', combine: null });
    expect(() => buildMetricExpr(shop, { logql: '$entities', bucketSeconds: 60, aggregation: 'error_rate' })).toThrow(/level label/);
  });
});

describe('selectMappings', () => {
  it('keeps only the mappings carrying the $entities tag', () => {
    expect(selectMappings('$entities[db] |= "x"', [shop, db])).toEqual([db]);
    expect(selectMappings('$entities', [shop, db])).toEqual([shop, db]);
  });
});

describe('framesToSeries / framesToLogLines', () => {
  it('reads one dataplane frame per series and skips null values', () => {
    const s = framesToSeries([seriesFrame({ level: 'error' }, [[1000, 2], [2000, null as unknown as number]])]);
    expect(s).toEqual([{ labels: { level: 'error' }, points: [{ time: new Date(1000), value: 2 }] }]);
  });

  it('reads log frames in the Grafana 10+ and older field spellings', () => {
    const lines = framesToLogLines([
      { schema: { fields: [{ name: 'labels', type: 'other' }, { name: 'Time', type: 'time' }, { name: 'Line', type: 'string' }] },
        data: { values: [[{ app: 'shop' }], [5000], ['boom']] } },
      { schema: { fields: [{ name: 'ts', type: 'time' }, { name: 'line', type: 'string' }, { name: '__labels', type: 'string' }] },
        data: { values: [[6000], ['bang'], ['{"app":"db"}']] } },
    ]);
    expect(lines.map((l) => [l.line, l.labels.app])).toEqual([['bang', 'db'], ['boom', 'shop']]);
  });
});

describe('lokiPanelPoints', () => {
  const from = new Date('2026-11-27T10:00:00Z');
  const to = new Date('2026-11-27T10:03:00Z');
  const t = (m: number) => Date.parse('2026-11-27T10:00:00Z') + m * 60_000;

  it('sums one application\'s series across mappings, moves samples to the bucket start, and zero-fills counts', async () => {
    const fetchImpl = jest.fn()
      .mockResolvedValueOnce(jsonResponse({ results: { A: { frames: [seriesFrame({ level: 'error', app: 'api' }, [[t(1), 2]])] } } }))
      .mockResolvedValueOnce(jsonResponse({ results: { A: { frames: [seriesFrame({ level: 'error', app: 'api' }, [[t(1), 3]])] } } }));
    const r = await lokiPanelPoints(conn, { logql: '$entities', splitBy: 'level', panelTitle: 'x', serviceLabel: 'app' }, [shop, db], from, to, 60, undefined, { fetchImpl });
    expect(r.exprs).toHaveLength(2);
    expect(new Set(r.points.map((p) => p.series))).toEqual(new Set(['api / error']));
    const byTime = Object.fromEntries(r.points.map((p) => [p.time.toISOString(), p.value]));
    expect(byTime).toEqual({
      '2026-11-27T10:00:00.000Z': 5,
      '2026-11-27T10:01:00.000Z': 0,
      '2026-11-27T10:02:00.000Z': 0,
    });
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe('https://grafana.example.com/api/ds/query');
    expect(init.headers).toMatchObject({ Authorization: 'Bearer k', 'X-Grafana-Org-Id': '2' });
    expect(JSON.parse(init.body).queries[0]).toMatchObject({ datasource: { type: 'loki', uid: 'loki' }, queryType: 'range', step: '60s' });
  });

  const totalsOf = (points: Array<{ series: string; value: number }>) => {
    const totals: Record<string, number> = {};
    for (const p of points) totals[p.series] = (totals[p.series] ?? 0) + p.value;
    return totals;
  };

  it('keeps each mapping\'s series apart as <application> / <split value>', async () => {
    const fetchImpl = jest.fn()
      .mockResolvedValueOnce(jsonResponse({ results: { A: { frames: [seriesFrame({ level: 'error' }, [[t(1), 2]]), seriesFrame({ level: 'info' }, [[t(1), 8]])] } } }))
      .mockResolvedValueOnce(jsonResponse({ results: { A: { frames: [seriesFrame({ level: 'error' }, [[t(1), 3]])] } } }));
    const r = await lokiPanelPoints(conn, { logql: '$entities', splitBy: 'level', panelTitle: 'x', serviceLabel: 'app' }, [shop, db], from, to, 60, undefined, { fetchImpl });
    // The series carry no app label here, so each mapping's own app="..." matcher names it.
    expect(totalsOf(r.points)).toEqual({ 'shop / error': 2, 'shop / info': 8, 'db / error': 3 });
    expect(r.exprs).toEqual([
      'sum by (level, app) (count_over_time({app="shop"} [60s]))',
      'sum by (level, app) (count_over_time({app="db"} [60s]))',
    ]);
  });

  it('names a series by its own service-label value, and a mapping with no service matcher by its matchers', async () => {
    const fetchImpl = jest.fn().mockResolvedValue(jsonResponse({ results: { A: { frames: [
      seriesFrame({ level: 'error', service_name: 'checkout' }, [[t(1), 4]]),
      seriesFrame({ level: 'error' }, [[t(1), 1]]),
    ] } } }));
    const r = await lokiPanelPoints(conn, { logql: '$entities', splitBy: 'level', panelTitle: 'x' }, [shop], from, to, 60, undefined, { fetchImpl });
    expect(totalsOf(r.points)).toEqual({ 'checkout / error': 4, 'app="shop" / error': 1 });
    expect(r.exprs[0]).toBe('sum by (level, service_name) (count_over_time({app="shop"} [60s]))');
  });

  it('keeps the plain split value for a panel split by the service label itself', async () => {
    const fetchImpl = jest.fn()
      .mockResolvedValueOnce(jsonResponse({ results: { A: { frames: [seriesFrame({ app: 'shop' }, [[t(1), 2]])] } } }))
      .mockResolvedValueOnce(jsonResponse({ results: { A: { frames: [seriesFrame({ app: 'db' }, [[t(1), 3]])] } } }));
    const r = await lokiPanelPoints(conn, { logql: '$entities', splitBy: 'app', panelTitle: 'x', serviceLabel: 'app' }, [shop, db], from, to, 60, undefined, { fetchImpl });
    expect(totalsOf(r.points)).toEqual({ shop: 2, db: 3 });
    expect(r.exprs[0]).toBe('sum by (app) (count_over_time({app="shop"} [60s]))');
  });

  it('keeps a split-by-service panel\'s names unchanged when lines lack the label: (none), summed, never the mapping', async () => {
    const fetchImpl = jest.fn()
      .mockResolvedValueOnce(jsonResponse({ results: { A: { frames: [seriesFrame({}, [[t(1), 2]])] } } }))
      .mockResolvedValueOnce(jsonResponse({ results: { A: { frames: [seriesFrame({}, [[t(1), 3]])] } } }));
    const r = await lokiPanelPoints(conn, { logql: '$entities', splitBy: 'service_name', panelTitle: 'x', serviceLabel: 'service_name' }, [shop, db], from, to, 60, undefined, { fetchImpl });
    expect(totalsOf(r.points)).toEqual({ '(none)': 5 });
  });

  it('names an unsplit panel\'s series by the application alone', async () => {
    const fetchImpl = jest.fn()
      .mockResolvedValueOnce(jsonResponse({ results: { A: { frames: [seriesFrame({}, [[t(1), 10]])] } } }))
      .mockResolvedValueOnce(jsonResponse({ results: { A: { frames: [seriesFrame({}, [[t(1), 20]])] } } }));
    const r = await lokiPanelPoints(conn, { logql: '$entities | json', aggregation: 'avg(ms)', panelTitle: 'Latency', serviceLabel: 'app' }, [shop, db], from, to, 60, undefined, { fetchImpl });
    expect(totalsOf(r.points)).toEqual({ shop: 10, db: 20 });
  });

  it('keeps an avg series of an application two mappings share apart, since averages do not add', async () => {
    const fetchImpl = jest.fn()
      .mockResolvedValueOnce(jsonResponse({ results: { A: { frames: [seriesFrame({ app: 'api' }, [[t(1), 10]])] } } }))
      .mockResolvedValueOnce(jsonResponse({ results: { A: { frames: [seriesFrame({ app: 'api' }, [[t(1), 20]])] } } }));
    const r = await lokiPanelPoints(conn, { logql: '$entities | json', aggregation: 'avg(ms)', splitBy: 'route', panelTitle: 'Latency', serviceLabel: 'app' }, [shop, db], from, to, 60, undefined, { fetchImpl });
    expect(totalsOf(r.points)).toEqual({ 'api / (none)': 10, 'api [app="db"] / (none)': 20 });
  });

  // Value: protects=an avg panel split BY the service label keeps a second mapping's same-named series apart as `<value> [<its matchers>]`, neither summed nor overwritten; fails_when=the app===null arm of the owner/tag rename is dropped (series merge into one sum) or names it `<value> / ...`; why_new=existing avg case covers only app!==null; seam=none; no_claim=whether Loki would ever return the same service value from two disjoint selectors in practice
  it('keeps a split-by-service avg series two mappings share apart as <value> [<matchers>]', async () => {
    const fetchImpl = jest.fn()
      .mockResolvedValueOnce(jsonResponse({ results: { A: { frames: [seriesFrame({ app: 'api' }, [[t(1), 10]])] } } }))
      .mockResolvedValueOnce(jsonResponse({ results: { A: { frames: [seriesFrame({ app: 'api' }, [[t(1), 20]])] } } }));
    const r = await lokiPanelPoints(conn, { logql: '$entities | json', aggregation: 'avg(ms)', splitBy: 'app', panelTitle: 'Latency', serviceLabel: 'app' }, [shop, db], from, to, 60, undefined, { fetchImpl });
    expect(totalsOf(r.points)).toEqual({ api: 10, 'api [app="db"]': 20 });
    expect(r.exprs[1]).toMatch(/ by \(app\)$/); // grouped by the split label once, no second service grouping
  });

  it('caps after the split, ranking every application\'s series together, and folds the rest into one OTHER', async () => {
    const frames = [
      seriesFrame({ app: 'api', level: 'info' }, [[t(1), 10]]),
      seriesFrame({ app: 'checkout', level: 'info' }, [[t(1), 9]]),
      seriesFrame({ app: 'api', level: 'error' }, [[t(1), 3]]),
      seriesFrame({ app: 'checkout', level: 'error' }, [[t(1), 5]]),
    ];
    const fetchImpl = jest.fn().mockResolvedValue(jsonResponse({ results: { A: { frames } } }));
    const r = await lokiPanelPoints(conn, { logql: '$entities', splitBy: 'level', panelTitle: 'x', maxSeries: 2, serviceLabel: 'app' }, [shop], from, to, 60, undefined, { fetchImpl });
    expect(totalsOf(r.points)).toEqual({ 'api / info': 10, 'checkout / info': 9, OTHER: 8 });
    expect(r.seriesBeforeCap).toBe(4);
  });

  // Value: protects=a level panel past its series cap keeps its overflow's error lines readable as errors (`OTHER / error`), so the card's error rate counts them; fails_when=the overflow folds into one OTHER again, whose lines count as lines but never as errors (the error rate reads low once applications x levels pass the cap); why_new=per-application series multiply a level panel's series by the application count; seam=none; no_claim=levelTotals itself (loki.service tests)
  it('folds a level panel\'s overflow per level, so capped applications\' errors stay errors', async () => {
    const frames = [
      seriesFrame({ app: 'api', level: 'info' }, [[t(1), 10]]),
      seriesFrame({ app: 'checkout', level: 'info' }, [[t(1), 9]]),
      seriesFrame({ app: 'api', level: 'error' }, [[t(1), 3]]),
      seriesFrame({ app: 'checkout', level: 'error' }, [[t(1), 5]]),
      seriesFrame({ app: 'billing', level: 'info' }, [[t(1), 1]]),
    ];
    const fetchImpl = jest.fn().mockResolvedValue(jsonResponse({ results: { A: { frames } } }));
    const r = await lokiPanelPoints(conn, { logql: '$entities', splitBy: 'level', panelTitle: 'x', maxSeries: 2, serviceLabel: 'app', levelLabel: 'level' }, [shop], from, to, 60, undefined, { fetchImpl });
    const totals = totalsOf(r.points);
    expect(totals).toEqual({ 'api / info': 10, 'checkout / info': 9, 'OTHER / error': 8, 'OTHER / info': 1 });
    expect(lokiSeriesBase('OTHER / error')).toBe('error');
  });

  it('pools error_rate line counts across mappings before dividing: 0 with lines and no errors, no point without lines', async () => {
    // Bucket 1: shop has 1 error in 10 lines (10%), db 3 in 90 (3.3%): pooled 4 / 100 = 4%, never the mean 6.7%.
    // Bucket 2: info lines only, so 0. Bucket 3: no lines at all, so no point.
    const fetchImpl = jest.fn()
      .mockResolvedValueOnce(jsonResponse({ results: { A: { frames: [
        seriesFrame({ app: 'api', level: 'ERROR' }, [[t(1), 1]]),
        seriesFrame({ app: 'api', level: 'info' }, [[t(1), 9], [t(2), 5]]),
      ] } } }))
      .mockResolvedValueOnce(jsonResponse({ results: { A: { frames: [
        seriesFrame({ app: 'api', level: 'fatal' }, [[t(1), 3]]),
        seriesFrame({ app: 'api', level: 'info' }, [[t(1), 87]]),
      ] } } }));
    const r = await lokiPanelPoints(conn, { logql: '$entities', aggregation: 'error_rate', splitBy: 'app', panelTitle: 'Error rate by service', serviceLabel: 'app', levelLabel: 'level', levelParser: 'logfmt' }, [shop, db], from, to, 60, undefined, { fetchImpl });
    expect(r.points).toEqual([
      { time: new Date('2026-11-27T10:00:00.000Z'), series: 'api', value: 4 },
      { time: new Date('2026-11-27T10:01:00.000Z'), series: 'api', value: 0 },
    ]);
    expect(r.exprs[0]).toBe('sum by (app, level) (count_over_time({app="shop"} | logfmt [60s]))');
  });

  it('caps error_rate by lines and folds nothing into OTHER', async () => {
    const frames = [
      seriesFrame({ app: 'api', level: 'error' }, [[t(1), 1]]),
      seriesFrame({ app: 'api', level: 'info' }, [[t(1), 99]]),
      seriesFrame({ app: 'checkout', level: 'error' }, [[t(1), 5]]),
    ];
    const fetchImpl = jest.fn().mockResolvedValue(jsonResponse({ results: { A: { frames } } }));
    const r = await lokiPanelPoints(conn, { logql: '$entities', aggregation: 'error_rate', splitBy: 'app', panelTitle: 'x', maxSeries: 1, serviceLabel: 'app', levelLabel: 'level' }, [shop], from, to, 60, undefined, { fetchImpl });
    expect(r.points).toEqual([{ time: new Date('2026-11-27T10:00:00.000Z'), series: 'api', value: 1 }]);
  });

  // Value: protects=max(f) panels combine one series across mappings by max, and never fold capped series into a summed OTHER; fails_when=combine falls through to addition, or OTHER is built for non-additive aggregations; why_new=only sum/count and avg are covered; seam=none; no_claim=Loki's own max_over_time (mocked fetch)
  it('takes the max across mappings for max(f), and drops capped series rather than summing them into OTHER', async () => {
    const fetchImpl = jest.fn()
      .mockResolvedValueOnce(jsonResponse({ results: { A: { frames: [seriesFrame({ route: 'a', app: 'api' }, [[t(1), 7]]), seriesFrame({ route: 'b', app: 'api' }, [[t(1), 1]])] } } }))
      .mockResolvedValueOnce(jsonResponse({ results: { A: { frames: [seriesFrame({ route: 'a', app: 'api' }, [[t(1), 12]])] } } }));
    const r = await lokiPanelPoints(conn, { logql: '$entities | json', aggregation: 'max(ms)', splitBy: 'route', panelTitle: 'x', maxSeries: 1, serviceLabel: 'app' }, [shop, db], from, to, 60, undefined, { fetchImpl });
    expect(r.points).toEqual([{ time: new Date('2026-11-27T10:00:00.000Z'), series: 'api / a', value: 12 }]);
    expect(r.seriesBeforeCap).toBe(2);
  });

  it('reads a series name\'s split value after its application, and an older plain name as it is', () => {
    expect(lokiSeriesBase('api / error')).toBe('error');
    expect(lokiSeriesBase('app="shop" / (none)')).toBe('(none)');
    expect(lokiSeriesBase('error')).toBe('error');
  });

  it('turns a query error inside a 200 into a LokiError, marking load refusals retryable', async () => {
    const fetchImpl = jest.fn().mockResolvedValue(jsonResponse({ results: { A: { status: 429, error: 'too many outstanding requests' } } }));
    await expect(lokiPanelPoints(conn, { logql: '$entities', panelTitle: 'x' }, [shop], from, to, 60, undefined, { fetchImpl }))
      .rejects.toMatchObject({ name: 'LokiError', retryable: true });
  });
});

describe('lokiPatterns', () => {
  it('sums samples inside the window and reads the level when Loki gives one', async () => {
    const start = new Date('2026-11-27T10:00:00Z');
    const end = new Date('2026-11-27T11:00:00Z');
    const s = start.getTime() / 1000;
    const fetchImpl = jest.fn().mockResolvedValue(jsonResponse({
      status: 'success',
      data: [
        { pattern: '<_> level=error msg="db timeout <_>"', level: 'error', samples: [[s + 60, 4], [s + 120, 1]] },
        { pattern: '<_> GET /health <_>', samples: [[s + 60, 0]] },
      ],
    }));
    const ps = await lokiPatterns(conn, '{app="shop"}', start, end, 60, { fetchImpl });
    expect(ps).toHaveLength(1);
    expect(ps[0]).toMatchObject({ level: 'error', count: 5 });
    expect(String(fetchImpl.mock.calls[0][0])).toContain('/api/datasources/uid/loki/resources/patterns?query=%7Bapp%3D%22shop%22%7D');
  });
});

describe('levels and the sampled-pattern fallback', () => {
  it('normalises level spellings', () => {
    expect(['ERROR', 'err', 'fatal', 'Critical'].map(normalizeLevel)).toEqual(['error', 'error', 'error', 'error']);
    expect(normalizeLevel('WARNING')).toBe('warn');
    expect(normalizeLevel('unknown')).toBeNull();
    expect(levelOfLine('2026-11-27 ERROR [main] boom')).toBe('error');
    expect(levelOfLine('level=warn msg=x')).toBe('warn');
  });

  it('groups lines that differ only in their variable parts', () => {
    expect(lineShape('Timeout after 3000ms for order 1234 at 10.0.0.1:8080'))
      .toBe(lineShape('Timeout after 1500ms for order 98 at 10.0.0.7:8080'));
    const clusters = clusterLogLines([
      { time: new Date(1), line: 'ERROR order 1 failed', labels: {} },
      { time: new Date(2), line: 'ERROR order 22 failed', labels: {} },
      { time: new Date(3), line: 'WARN cache miss', labels: {} },
    ]);
    expect(clusters[0]).toMatchObject({ count: 2, level: 'error' });
  });
});

describe('lokiExploreUrl', () => {
  it('opens Explore on the datasource with the expression and window', () => {
    const url = new URL(lokiExploreUrl('https://grafana.example.com/', '3', 'loki', '{app="shop"}', new Date(1000), new Date(2000)));
    expect(url.pathname).toBe('/explore');
    expect(url.searchParams.get('orgId')).toBe('3');
    const panes = JSON.parse(url.searchParams.get('panes')!);
    expect(panes.a).toMatchObject({ datasource: 'loki', range: { from: '1000', to: '2000' }, queries: [{ expr: '{app="shop"}' }] });
  });
});

describe('per-application helpers', () => {
  it('builds the lines-per-service-and-level expression', () => {
    expect(serviceLevelExpr(shop, 'service_name', 'detected_level', 60))
      .toBe('sum by (service_name, detected_level) (count_over_time({app="shop"} [60s]))');
    expect(() => serviceLevelExpr(shop, 'bad-label', 'detected_level', 60)).toThrow(LokiError);
  });

  it('escapes a service name in a label filter and a stream matcher', () => {
    expect(labelFilter('service_name', 'a"b')).toBe('| service_name="a\\"b"');
    expect(buildStreamSelector(withStreamMatcher(shop, 'service_name', 'checkout').matchers))
      .toBe('{app="shop", service_name="checkout"}');
    // Replaces an existing matcher on the same label instead of AND-ing a contradiction.
    expect(withStreamMatcher({ matchers: [{ label: 'service_name', op: '=~', value: '.+' }] }, 'service_name', 'x').matchers)
      .toEqual([{ label: 'service_name', op: '=', value: 'x' }]);
  });
});

describe('level parser', () => {
  it('maps a parser to the stage that extracts the level, and anything else to nothing', () => {
    expect(levelParserStage('json')).toBe(' | json');
    expect(levelParserStage('logfmt')).toBe(' | logfmt');
    expect(levelParserStage('none')).toBe('');
    expect(levelParserStage('regexp')).toBe('');
    expect(levelParserStage(undefined)).toBe('');
  });

  it('parses before grouping in the per-application expression', () => {
    expect(serviceLevelExpr({ matchers: [{ label: 'app', op: '=', value: 'shop' }] }, 'service_name', 'level', 60, 'json'))
      .toBe('sum by (service_name, level) (count_over_time({app="shop"} | json [60s]))');
  });

  it('accepts the starter panels\' parsed level filter as a panel query', () => {
    expect(validateLogqlPipeline('$entities | json | level=~"(?i)(error|err|fatal|critical|crit|panic|emerg|alert|severe)"')).toBeNull();
    expect(validateLogqlPipeline('$entities | logfmt')).toBeNull();
  });
});

describe('detectLokiLevelSource', () => {
  const t = Date.now();
  const frames = (...series: Array<Record<string, string>>) => jsonResponse({ results: { A: { frames: series.map((l) => seriesFrame(l, [[t, 5]])) } } });

  it('keeps the configured label when it carries levels', async () => {
    const fetchImpl = jest.fn().mockResolvedValue(frames({ detected_level: 'error' }, { detected_level: 'info' }));
    await expect(detectLokiLevelSource(conn, '{service_name=~".+"}', { label: 'detected_level' }, { fetchImpl }))
      .resolves.toEqual({ parser: 'none', label: 'detected_level', levels: ['error', 'info'], coverage: 1 });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('falls through to | json and the level field when the label is on no line', async () => {
    const fetchImpl = jest.fn()
      .mockResolvedValueOnce(frames({}))                                  // none / detected_level: one unlabelled series
      .mockResolvedValueOnce(frames({}))                                  // json / detected_level
      .mockResolvedValueOnce(frames({ level: 'ERROR' }, { level: 'INFO' }, { level: '' }));
    await expect(detectLokiLevelSource(conn, '{service_name=~".+"}', { label: 'detected_level' }, { fetchImpl }))
      .resolves.toEqual({ parser: 'json', label: 'level', levels: ['error', 'info'], coverage: 10 / 15 });
    const exprs = fetchImpl.mock.calls.map(([, init]) => JSON.parse(init.body).queries[0].expr);
    expect(exprs[2]).toBe('sum by (level) (count_over_time({service_name=~".+"} | json [3600s]))');
  });

  it('passes over a label that only the newest lines carry, for the parser that finds it on all of them', async () => {
    const counts = (series: Array<[Record<string, string>, number]>) =>
      jsonResponse({ results: { A: { frames: series.map(([l, n]) => seriesFrame(l, [[t, n]])) } } });
    const fetchImpl = jest.fn()
      .mockResolvedValueOnce(counts([[{}, 5639], [{ detected_level: 'info' }, 10]]))   // what the demo Loki answered
      .mockResolvedValueOnce(counts([[{}, 5649]]))
      .mockResolvedValueOnce(counts([[{ level: 'INFO' }, 5649]]));
    await expect(detectLokiLevelSource(conn, '{service_name=~".+"}', { label: 'detected_level' }, { fetchImpl }))
      .resolves.toMatchObject({ parser: 'json', label: 'level', coverage: 1 });
  });

  // Value: protects=below the 50% target the probe keeps the candidate covering the MOST lines, not the first or none; fails_when=the fallback returns null or keeps the first low-coverage hit; why_new=existing cases all end on a >=50% winner; seam=none; no_claim=Loki's real label discovery (mocked fetch)
  it('keeps the best-covered candidate when none reaches half the lines', async () => {
    const counts = (series: Array<[Record<string, string>, number]>) =>
      jsonResponse({ results: { A: { frames: series.map(([l, n]) => seriesFrame(l, [[t, n]])) } } });
    const fetchImpl = jest.fn()
      .mockResolvedValueOnce(counts([[{}, 90], [{ detected_level: 'info' }, 10]]))   // none/detected_level: 10%
      .mockResolvedValueOnce(counts([[{}, 100]]))                                     // json/detected_level: nothing
      .mockResolvedValueOnce(counts([[{}, 60], [{ level: 'error' }, 40]]))            // json/level: 40%
      .mockResolvedValue(counts([[{}, 100]]));                                        // logfmt: nothing
    await expect(detectLokiLevelSource(conn, '{a=~".+"}', { label: 'detected_level' }, { fetchImpl }))
      .resolves.toEqual({ parser: 'json', label: 'level', levels: ['error'], coverage: 0.4 });
  });

  it('answers null, not an error, when no candidate finds a level or every query fails', async () => {
    await expect(detectLokiLevelSource(conn, '{a=~".+"}', { label: 'detected_level' }, { fetchImpl: jest.fn().mockResolvedValue(frames({})) })).resolves.toBeNull();
    await expect(detectLokiLevelSource(conn, '{a=~".+"}', { label: 'detected_level' }, { fetchImpl: jest.fn().mockRejectedValue(new Error('down')) })).resolves.toBeNull();
  });
});


describe('Explore link helpers', () => {
  // Value: protects=Explore links query every stream (one selector) and a sampled pattern's filter finds its lines; fails_when=links fall back to the first stream or |> is used on a sampled pattern; why_new=new helpers; seam=none; no_claim=Explore itself
  const m = (...pairs: Array<[string, string]>) => ({ matchers: pairs.map(([label, value]) => ({ label, op: '=' as const, value })) });

  it('mergeMappings combines selectors that differ in one = label', () => {
    expect(mergeMappings([m(['service_name', 'afterburner-be']), m(['service_name', 'afterburner-fe'])])?.matchers)
      .toEqual([{ label: 'service_name', op: '=~', value: 'afterburner-be|afterburner-fe' }]);
    expect(mergeMappings([m(['ns', 'perf'], ['app', 'a.b']), m(['ns', 'perf'], ['app', 'c'])])?.matchers)
      .toEqual([{ label: 'ns', op: '=', value: 'perf' }, { label: 'app', op: '=~', value: 'a\\.b|c' }]);
    expect(mergeMappings([m(['ns', 'a'], ['app', 'x']), m(['ns', 'b'], ['app', 'y'])])).toBeNull();
    expect(mergeMappings([])).toBeNull();
  });

  it('patternLineFilter matches the line a sampled pattern was taken from', () => {
    const line = '{\n    "level":"ERROR",\n    "thread":"http-nio-8080-exec-5"\n}io.Ex: failed after 120 ms.\n\tat a.B.c(B.java:42)';
    const filter = patternLineFilter(lineShape(line), 'sampled');
    expect(filter.startsWith('|~ ')).toBe(true);
    const re = new RegExp(JSON.parse(filter.slice(3)).replace('(?s)', ''), 's');
    expect(re.test(line)).toBe(true);
    expect(patternLineFilter('a <_> b', 'loki')).toBe('|> "a <_> b"');
  });

  it('never alternates on a label held by =~ or !=, and a placeholders-only sampled pattern gets no filter', () => {
    // Value: protects=only '=' labels become an alternation (merging =~/!= would change what the selector matches), and '<_> <_>' yields no |~ "(?s)" match-all; fails_when=the op check or empty-parts guard is removed; why_new=edges untested; seam=none; no_claim=Loki's parser
    const mm = (...ms: Array<[string, '=' | '=~' | '!=', string]>) => ({ matchers: ms.map(([label, op, value]) => ({ label, op, value })) });
    expect(mergeMappings([mm(['app', '=', 'a']), mm(['app', '=~', 'b.*'])])).toBeNull();
    expect(mergeMappings([mm(['app', '=', 'a']), mm(['app', '!=', 'b'])])).toBeNull();
    expect(mergeMappings([mm(['ns', '=~', 'p.*'], ['app', '=', 'a']), mm(['ns', '=~', 'p.*'], ['app', '=', 'b'])])?.matchers)
      .toEqual([{ label: 'ns', op: '=~', value: 'p.*' }, { label: 'app', op: '=~', value: 'a|b' }]);
    expect(patternLineFilter('<_> <_>', 'sampled')).toBe('');
    expect(patternLineFilter('<_>', 'sampled')).toBe('');
  });
});
