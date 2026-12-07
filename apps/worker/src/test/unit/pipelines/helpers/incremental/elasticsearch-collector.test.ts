import { describe, it, expect, vi, beforeEach } from 'vitest';

const fetchMock = vi.fn();
vi.mock('../../../../../config/proxy-resolver.js', () => ({ resolveFetchProxyDispatcher: vi.fn(async () => undefined) }));

import {
  ElasticsearchCollector, ELASTICSEARCH_INGEST_LOOKBACK_MS, ELASTICSEARCH_ERROR_PANEL_CONFIG, seedElasticsearchCompareConfigs,
} from '../../../../../pipelines/helpers/incremental/elasticsearch-collector.js';

const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } as never;

const QUERY = {
  id: 'q1', elasticsearch_config_id: 'cfg', dashboard_label: 'Elasticsearch logs', application_dashboard_id: 'ad1',
  metrics_source_id: 'ms1', dashboard_uid: 'perfana-es-logs', panel_title: 'Log lines by level', panel_id: 1,
  query: '$entities', split_by: 'level', aggregation: 'count', metric_unit: 'short', max_series: 20,
};
const CONFIG = {
  id: 'cfg', label: 'logs', datasource_uid: 'es-uid', level_field: 'level', service_field: 'service', message_field: 'message',
  time_field: '@timestamp', max_concurrent_queries: 2, organization_id: 'org', grafana_label: 'grafana',
  base_url: 'https://grafana.internal', grafana_org_id: '1', api_key: 'plain-key', username: null, password: null,
  use_proxy: false, grafana_organization_id: 'org',
};
const MAPPING = { elasticsearch_config_id: 'cfg', matchers: [{ field: 'service', op: '=', value: 'afterburner-be' }], labels: [] };

function makeCollector(overrides: { config?: unknown; queries?: unknown[] } = {}) {
  const db = {
    query: vi.fn(async (sql: string) => {
      if (sql.includes('FROM elasticsearch_queries')) return overrides.queries ?? [QUERY];
      if (sql.includes('FROM elasticsearch_mappings')) return [MAPPING];
      if (sql.includes('FROM elasticsearch_configs')) return overrides.config === null ? [] : [overrides.config ?? CONFIG];
      return [];
    }),
  };
  const batchProcessor = {
    processElasticsearchDocuments: vi.fn(async (docs: Array<{ data: unknown[] }>) => ({
      totalRecords: docs.reduce((n, d) => n + d.data.length, 0), errors: [], maxDataTimestamp: undefined,
    })),
  };
  return { collector: new ElasticsearchCollector(logger, db as never, batchProcessor as never), batchProcessor };
}

const liveRun = {
  testRunId: 'run-1', systemUnderTestId: 's', workload: 'w', testEnvironment: 'e',
  startTime: new Date('2026-11-17T10:00:00Z'), completed: false, organizationId: 'org', plannedDuration: 1800,
};
const from = new Date('2026-11-17T10:30:00Z');
const to = new Date('2026-11-17T10:31:00Z');
const t = from.getTime();

/** Grafana's Elasticsearch backend: one frame per series, the terms values in the frame name. */
function frames(series: Array<{ name: string; points: Array<[number, number]> }>) {
  return {
    results: {
      A: {
        status: 200,
        frames: series.map((s) => ({
          schema: { name: s.name, fields: [{ name: 'Time', type: 'time' }, { name: 'Value', type: 'number' }] },
          data: { values: [s.points.map((p) => p[0]), s.points.map((p) => p[1])] },
        })),
      },
    },
  };
}
const ok = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
});

describe('ElasticsearchCollector', () => {
  it('queries through the Grafana instance with its credentials and writes one document per panel', async () => {
    fetchMock.mockResolvedValue(ok(frames([{ name: 'ERROR', points: [[t, 3]] }])));
    const { collector, batchProcessor } = makeCollector();
    const result = await collector.collect('run-1', liveRun, undefined, from, to);

    expect(result).toMatchObject({ success: true, errors: [] });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('https://grafana.internal/api/ds/query');
    expect(init.headers).toMatchObject({ Authorization: 'Bearer plain-key', 'X-Grafana-Org-Id': '1' });
    const body = JSON.parse(init.body);
    expect(body.queries[0].datasource).toEqual({ type: 'elasticsearch', uid: 'es-uid' });
    expect(body.queries[0].query).toBe('service:"afterburner-be"');
    // The live lookback widens the window behind the cursor.
    expect(Number(body.from)).toBeLessThanOrEqual(t - ELASTICSEARCH_INGEST_LOOKBACK_MS + 60_000);
    const [docs] = batchProcessor.processElasticsearchDocuments.mock.calls[0];
    expect(docs[0]).toMatchObject({ applicationDashboardId: 'ad1', dashboardUid: 'perfana-es-logs', panelId: 1 });
    expect(docs[0].data.some((d: { value: number }) => d.value === 3)).toBe(true);
  });

  it('keeps the tick when one panel fails, but records the error', async () => {
    fetchMock.mockResolvedValue(ok({ results: { A: { status: 400, error: 'Failed to parse query' } } }));
    const result = await makeCollector().collector.collect('run-1', liveRun, undefined, from, to);
    expect(result.success).toBe(true);
    expect(result.errors.join()).toContain('Failed to parse query');
  });

  it('fails closed on a connection of another organization, or a Grafana instance of another one', async () => {
    const a = await makeCollector({ config: { ...CONFIG, organization_id: 'other' } }).collector.collect('run-1', liveRun, undefined, from, to);
    expect(a.success).toBe(false);
    const b = await makeCollector({ config: { ...CONFIG, grafana_organization_id: 'other' } }).collector.collect('run-1', liveRun, undefined, from, to);
    expect(b.success).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('retries a panel Elasticsearch refused under load, and keeps its data', async () => {
    vi.useFakeTimers();
    try {
      fetchMock
        .mockResolvedValueOnce(ok({ results: { A: { status: 429, error: 'es_rejected_execution_exception' } } }))
        .mockResolvedValue(ok(frames([{ name: 'ERROR', points: [[t, 3]] }])));
      const { collector, batchProcessor } = makeCollector();
      const pending = collector.collect('run-1', liveRun, undefined, from, to);
      await vi.advanceTimersByTimeAsync(2500);
      const result = await pending;
      expect(result).toMatchObject({ success: true, errors: [] });
      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(batchProcessor.processElasticsearchDocuments.mock.calls[0][0][0].data.length).toBeGreaterThan(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('adds no lookback on a completed run, and reports a panel without a dashboard without failing the tick', async () => {
    fetchMock.mockResolvedValue(ok(frames([])));
    const { collector } = makeCollector({
      queries: [QUERY, { ...QUERY, id: 'q2', panel_id: 2, panel_title: 'Orphan', application_dashboard_id: null, dashboard_uid: null }],
    });
    const result = await collector.collect('run-1', { ...liveRun, completed: true, endTime: new Date('2026-11-17T11:00:00Z') } as never, undefined, from, to);
    expect(result.success).toBe(true);
    expect(result.errors.join()).toContain('"Orphan" has no dashboard');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(Number(JSON.parse(fetchMock.mock.calls[0][1].body).from)).toBe(t);
  });

  it('collects an error_rate panel with the connection\'s own service and level fields', async () => {
    fetchMock.mockResolvedValue(ok(frames([
      { name: 'checkout\u001fERROR', points: [[t, 2]] }, { name: 'checkout\u001fINFO', points: [[t, 38]] },
    ])));
    const { collector, batchProcessor } = makeCollector({
      config: { ...CONFIG, service_field: 'app', level_field: 'lvl' },
      queries: [{ ...QUERY, panel_title: 'Error rate by service', panel_id: 4, split_by: 'app', aggregation: 'error_rate', metric_unit: 'percent' }],
    });
    const result = await collector.collect('run-1', liveRun, undefined, from, to);
    expect(result).toMatchObject({ success: true, errors: [] });
    const terms = JSON.parse(fetchMock.mock.calls[0][1].body).queries[0].bucketAggs.filter((a: { type: string }) => a.type === 'terms').map((a: { field: string }) => a.field);
    expect(terms).toEqual(['app', 'lvl']);
    const [docs] = batchProcessor.processElasticsearchDocuments.mock.calls[0];
    expect(docs[0].data).toEqual([expect.objectContaining({ metricName: 'checkout', value: 5 })]);
  });

  it('fails the tick when the connection is gone', async () => {
    const result = await makeCollector({ config: null }).collector.collect('run-1', liveRun, undefined, from, to);
    expect(result.success).toBe(false);
  });
});

describe('seedElasticsearchCompareConfigs', () => {
  const run = { systemUnderTestId: 's', testEnvironment: 'e', workload: 'w' } as never;
  const q = (panel_title: string, panel_id: number, application_dashboard_id: string | null = 'ad1') => ({ panel_title, panel_id, application_dashboard_id });

  it('writes one panel-level USE_errors row per error panel only, never overwriting', async () => {
    const db = { query: vi.fn(async () => []) };
    await seedElasticsearchCompareConfigs(db as never, logger, run, [
      q('Log lines by level', 1), q('Error lines by service', 2), q('Log volume by service', 3), q('Error rate by service', 4),
    ]);
    expect(db.query).toHaveBeenCalledTimes(1);
    const [sql, params] = db.query.mock.calls[0] as unknown as [string, unknown[]];
    expect(sql).toContain('ON CONFLICT DO NOTHING');
    expect(params.slice(0, 5)).toEqual(['s', 'e', 'w', ['ad1', 'ad1'], [2, 4]]);
    const [lines, rate] = (params[5] as string[]).map((c) => JSON.parse(c));
    for (const config of [lines, rate]) {
      expect(config.metricClassification).toEqual({ classification: 'USE_errors', higherIsBetter: false });
      expect(config.source).toBe('elasticsearch-starter');
    }
    expect(lines.defaultValueIfControlGroupMissing).toBe(0);
    expect(rate).not.toHaveProperty('defaultValueIfControlGroupMissing');
    expect(ELASTICSEARCH_ERROR_PANEL_CONFIG.source).toBe('elasticsearch-starter');
  });

  it('does nothing without that panel, and a failure never throws', async () => {
    const db = { query: vi.fn(async () => { throw new Error('boom'); }) };
    await seedElasticsearchCompareConfigs(db as never, logger, run, [q('Log lines by level', 1), q('Error lines by service', 2, null)]);
    expect(db.query).not.toHaveBeenCalled();
    await expect(seedElasticsearchCompareConfigs(db as never, logger, run, [q('Error lines by service', 2)])).resolves.toBeUndefined();
  });
});
