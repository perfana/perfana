import { describe, it, expect, vi, beforeEach } from 'vitest';

const fetchMock = vi.fn();
vi.mock('../../../../../config/proxy-resolver.js', () => ({ resolveFetchProxyDispatcher: vi.fn(async () => undefined) }));

import { LokiCollector, LOKI_INGEST_LOOKBACK_MS, LOKI_ERROR_PANEL_CONFIG, seedLokiCompareConfigs } from '../../../../../pipelines/helpers/incremental/loki-collector.js';

const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } as never;

const QUERY = {
  id: 'q1', loki_config_id: 'cfg', dashboard_label: 'Loki logs', application_dashboard_id: 'ad1',
  metrics_source_id: 'ms1', dashboard_uid: 'perfana-loki-loki-logs', panel_title: 'Log lines by level', panel_id: 1,
  logql: '$entities', split_by: 'detected_level', aggregation: 'count', metric_unit: 'short', max_series: 20,
};
const CONFIG = {
  id: 'cfg', label: 'logs', datasource_uid: 'loki-uid', level_label: 'detected_level', level_parser: 'none', service_label: 'service_name', max_concurrent_queries: 2,
  organization_id: 'org', grafana_label: 'grafana', base_url: 'https://grafana.internal', grafana_org_id: '1',
  api_key: 'plain-key', username: null, password: null, use_proxy: false, grafana_organization_id: 'org',
};
const MAPPING = { loki_config_id: 'cfg', matchers: [{ label: 'namespace', op: '=', value: 'perf' }], labels: [] };

function makeCollector(overrides: { config?: unknown } = {}) {
  const db = {
    query: vi.fn(async (sql: string) => {
      if (sql.includes('FROM loki_queries')) return [QUERY];
      if (sql.includes('FROM loki_stream_mappings')) return [MAPPING];
      if (sql.includes('FROM loki_configs')) return overrides.config === null ? [] : [overrides.config ?? CONFIG];
      return [];
    }),
  };
  const batchProcessor = {
    processLokiDocuments: vi.fn(async (docs: Array<{ data: unknown[] }>) => ({
      totalRecords: docs.reduce((n, d) => n + d.data.length, 0), errors: [], maxDataTimestamp: undefined,
    })),
  };
  return { collector: new LokiCollector(logger, db as never, batchProcessor as never), batchProcessor };
}

const liveRun = {
  testRunId: 'run-1', systemUnderTestId: 's', workload: 'w', testEnvironment: 'e',
  startTime: new Date('2026-11-17T10:00:00Z'), completed: false, organizationId: 'org', plannedDuration: 1800,
};
const from = new Date('2026-11-17T10:30:00Z');
const to = new Date('2026-11-17T10:31:00Z');

/** A Grafana 11 dataplane answer: one frame per series. */
function frames(series: Array<{ level: string; points: Array<[number, number]> }>) {
  return {
    results: {
      A: {
        status: 200,
        frames: series.map((s) => ({
          schema: { fields: [{ name: 'Time', type: 'time' }, { name: 'Value', type: 'number', labels: { detected_level: s.level, service_name: 'api' } }] },
          data: { values: [s.points.map((p) => p[0]), s.points.map((p) => p[1])] },
        })),
      },
    },
  };
}

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
});

describe('LokiCollector', () => {
  it('queries through the Grafana instance with its credentials and writes one document per panel', async () => {
    const t = Date.parse('2026-11-17T10:30:00Z');
    fetchMock.mockResolvedValue(new Response(JSON.stringify(frames([{ level: 'error', points: [[t, 3]] }])), { status: 200 }));
    const { collector, batchProcessor } = makeCollector();
    const result = await collector.collect('run-1', liveRun, undefined, from, to);

    expect(result.success).toBe(true);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('https://grafana.internal/api/ds/query');
    expect(init.headers).toMatchObject({ Authorization: 'Bearer plain-key', 'X-Grafana-Org-Id': '1' });
    const body = JSON.parse(init.body);
    expect(body.queries[0].datasource).toEqual({ type: 'loki', uid: 'loki-uid' });
    expect(body.queries[0].expr).toMatch(/^sum by \(detected_level, service_name\) \(count_over_time\(\{namespace="perf"\} \[\d+s\]\)\)$/);
    // The live lookback widens the window behind the cursor.
    expect(Number(body.from)).toBeLessThanOrEqual(from.getTime() - LOKI_INGEST_LOOKBACK_MS + 60_000);
    const [docs] = batchProcessor.processLokiDocuments.mock.calls[0];
    expect(docs[0]).toMatchObject({ applicationDashboardId: 'ad1', dashboardUid: 'perfana-loki-loki-logs', panelId: 1 });
    expect(docs[0].data.some((d: { metricName: string; value: number }) => d.metricName === 'api / error' && d.value === 3)).toBe(true);
  });

  it('keeps the tick when one panel fails, but records the error', async () => {
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ results: { A: { status: 400, error: 'parse error at line 1' } } }), { status: 200 }));
    const { collector } = makeCollector();
    const result = await collector.collect('run-1', liveRun, undefined, from, to);
    expect(result.success).toBe(true);
    expect(result.errors.join()).toContain('parse error');
  });

  it('fails closed on a connection of another organization, or a Grafana instance of another one', async () => {
    const a = await makeCollector({ config: { ...CONFIG, organization_id: 'other' } }).collector.collect('run-1', liveRun, undefined, from, to);
    expect(a.success).toBe(false);
    const b = await makeCollector({ config: { ...CONFIG, grafana_organization_id: 'other' } }).collector.collect('run-1', liveRun, undefined, from, to);
    expect(b.success).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  // Value: protects=a Loki load refusal (429/"too many outstanding requests") is retried with backoff and the panel's data still lands; fails_when=withRetry stops retrying retryable LokiErrors; why_new=only a non-retryable panel error is covered; seam=none; no_claim=real backoff timing (fake timers, mocked fetch)
  it('retries a panel Loki refused under load, and keeps its data', async () => {
    vi.useFakeTimers();
    try {
      const t = Date.parse('2026-11-17T10:30:00Z');
      fetchMock
        .mockResolvedValueOnce(new Response(JSON.stringify({ results: { A: { status: 429, error: 'too many outstanding requests' } } }), { status: 200 }))
        .mockResolvedValue(new Response(JSON.stringify(frames([{ level: 'error', points: [[t, 3]] }])), { status: 200 }));
      const { collector, batchProcessor } = makeCollector();
      const pending = collector.collect('run-1', liveRun, undefined, from, to);
      await vi.advanceTimersByTimeAsync(2500);
      const result = await pending;
      expect(result).toMatchObject({ success: true, errors: [] });
      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(batchProcessor.processLokiDocuments.mock.calls[0][0][0].data.length).toBeGreaterThan(0);
    } finally {
      vi.useRealTimers();
    }
  });

  // Value: protects=a completed run is collected from exactly the requested window (no live lookback), and a panel with no dashboard is reported, not fatal; fails_when=the lookback applies to completed runs (rows outside the decompressed span) or a dashboard-less panel fails the tick; why_new=only live runs covered; seam=none; no_claim=decompression itself (mocked db)
  it('adds no lookback on a completed run, and reports a panel without a dashboard without failing the tick', async () => {
    fetchMock.mockResolvedValue(new Response(JSON.stringify(frames([])), { status: 200 }));
    const { collector } = makeCollector();
    const db = (collector as unknown as { db: { query: ReturnType<typeof vi.fn> } }).db;
    const base = db.query.getMockImplementation()!;
    db.query.mockImplementation(async (sql: string, params?: unknown[]) =>
      sql.includes('FROM loki_queries')
        ? [QUERY, { ...QUERY, id: 'q2', panel_id: 2, panel_title: 'Orphan', application_dashboard_id: null, dashboard_uid: null }]
        : base(sql, params));
    const result = await collector.collect('run-1', { ...liveRun, completed: true, endTime: new Date('2026-11-17T11:00:00Z') } as never, undefined, from, to);
    expect(result.success).toBe(true);
    expect(result.errors.join()).toContain('"Orphan" has no dashboard');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    // The first evaluation is one bucket after the bucket holding `from`: exactly, with no lookback behind it.
    const body = JSON.parse(fetchMock.mock.calls[0][1].body);
    const bucketMs = parseInt(body.queries[0].step, 10) * 1000;
    expect(Number(body.from)).toBe(Math.floor(from.getTime() / bucketMs) * bucketMs + bucketMs);
  });

  // Value: protects=a live tick collects an "Error rate by service" panel with the connection's own service label, level label and level parser, and writes each application's pooled error percentage; fails_when=runQueries stops passing level_label/level_parser (every error_rate panel throws and records an error each tick) or service_label (series fall back to service_name and lose their application); why_new=the collector tests cover a count panel only, and that path needs no level settings; seam=none; no_claim=the ds_metrics write (mocked batch processor)
  it('collects an error_rate panel with the connection\'s service label, level label and parser', async () => {
    const t = Date.parse('2026-11-17T10:30:00Z');
    const frame = (labels: Record<string, string>, v: number) => ({
      schema: { fields: [{ name: 'Time', type: 'time' }, { name: 'Value', type: 'number', labels }] },
      data: { values: [[t], [v]] },
    });
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ results: { A: { status: 200, frames: [
      frame({ app: 'checkout', lvl: 'error' }, 2), frame({ app: 'checkout', lvl: 'info' }, 38),
    ] } } }), { status: 200 }));
    const { collector, batchProcessor } = makeCollector({ config: { ...CONFIG, service_label: 'app', level_label: 'lvl', level_parser: 'logfmt' } });
    const db = (collector as unknown as { db: { query: ReturnType<typeof vi.fn> } }).db;
    const base = db.query.getMockImplementation()!;
    db.query.mockImplementation(async (sql: string, params?: unknown[]) =>
      sql.includes('FROM loki_queries')
        ? [{ ...QUERY, panel_title: 'Error rate by service', panel_id: 4, split_by: 'app', aggregation: 'error_rate', metric_unit: 'percent' }]
        : base(sql, params));
    const result = await collector.collect('run-1', liveRun, undefined, from, to);
    expect(result).toMatchObject({ success: true, errors: [] });
    const body = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(body.queries[0].expr).toMatch(/^sum by \(app, lvl\) \(count_over_time\(\{namespace="perf"\} \| logfmt \[\d+s\]\)\)$/);
    const [docs] = batchProcessor.processLokiDocuments.mock.calls[0];
    expect(docs[0].data).toEqual([expect.objectContaining({ metricName: 'checkout', value: 5 })]);
  });

  it('fails the tick when the connection is gone', async () => {
    const result = await makeCollector({ config: null }).collector.collect('run-1', liveRun, undefined, from, to);
    expect(result.success).toBe(false);
  });
});

describe('seedLokiCompareConfigs', () => {
  // Value: protects=both Loki error panels (lines and rate) are classified USE_errors lower-is-better, only the lines panel with a 0 default for an absent baseline, and nothing else is classified; fails_when=another starter panel gets classified, the rate panel is left out, the lines default is lost or reaches the rate panel, or a saved row is overwritten; why_new=the rate panel and the default are new; seam=none; no_claim=the INSERT against Postgres (mocked db)
  const run = { systemUnderTestId: 's', testEnvironment: 'e', workload: 'w' } as never;
  const q = (panel_title: string, panel_id: number, application_dashboard_id: string | null = 'ad1') => ({ panel_title, panel_id, application_dashboard_id });

  it('writes one panel-level USE_errors row per Loki error panel only, never overwriting', async () => {
    const db = { query: vi.fn(async () => []) };
    await seedLokiCompareConfigs(db as never, logger, run, [
      q('Log lines by level', 1), q('Error lines by service', 2), q('Log volume by service', 3), q('Error rate by service', 4),
    ]);
    expect(db.query).toHaveBeenCalledTimes(1);
    const [sql, params] = db.query.mock.calls[0] as unknown as [string, unknown[]];
    expect(sql).toContain('ON CONFLICT DO NOTHING');
    expect(sql).toMatch(/metric_name, config_data[\s\S]*\$3, t\.dashboard_id, t\.panel_id, NULL, t\.config::jsonb/);
    expect(params.slice(0, 5)).toEqual(['s', 'e', 'w', ['ad1', 'ad1'], [2, 4]]);
    const [lines, rate] = (params[5] as string[]).map((c) => JSON.parse(c));
    for (const config of [lines, rate]) {
      expect(config.metricClassification).toEqual({ classification: 'USE_errors', higherIsBetter: false });
      expect(config.thresholds.aggregation).toBe('mean');
      expect(config.source).toBe('loki-starter');
    }
    // Error lines: an application going from no errors to some reads as a regression, not incomparable.
    expect(lines.defaultValueIfControlGroupMissing).toBe(0);
    // Error rate: a new series no baseline holds yet reads incomparable, never a regression against 0.
    expect(rate).not.toHaveProperty('defaultValueIfControlGroupMissing');
    // Migration 1842 matches this literal when it backfills the default onto older seeds.
    expect(LOKI_ERROR_PANEL_CONFIG.source).toBe('loki-starter');
  });

  it('does nothing without that panel, and a failure never throws', async () => {
    const db = { query: vi.fn(async () => { throw new Error('boom'); }) };
    await seedLokiCompareConfigs(db as never, logger, run, [q('Log lines by level', 1), q('Error lines by service', 2, null)]);
    expect(db.query).not.toHaveBeenCalled();
    await expect(seedLokiCompareConfigs(db as never, logger, run, [q('Error lines by service', 2)])).resolves.toBeUndefined();
  });
});
