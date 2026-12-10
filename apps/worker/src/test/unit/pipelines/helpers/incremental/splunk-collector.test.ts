import { describe, it, expect, vi, beforeEach } from 'vitest';

const splunkPanelPoints = vi.fn();
vi.mock('@perfana/shared/services/splunk/client', async (orig) => ({
  ...(await orig<typeof import('@perfana/shared/services/splunk/client')>()),
  splunkPanelPoints: (...args: unknown[]) => splunkPanelPoints(...args),
}));
vi.mock('../../../../../config/proxy-resolver.js', () => ({ resolveFetchProxyDispatcher: vi.fn(async () => undefined) }));

import { SplunkError } from '@perfana/shared/services/splunk/client';
import {
  SplunkCollector,
  SPLUNK_INGEST_LOOKBACK_MS,
  splunkBucketSeconds,
} from '../../../../../pipelines/helpers/incremental/splunk-collector.js';

const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } as never;

const QUERY = {
  id: 'q1', splunk_config_id: 'cfg', dashboard_label: 'Splunk logs', application_dashboard_id: 'ad1',
  metrics_source_id: 'ms1', dashboard_uid: 'splunk-splunk-logs', panel_title: 'Log lines by level', panel_id: 1,
  spl: '$entities', split_by: 'log_level', aggregation: 'count', metric_unit: 'short', max_series: 20,
};
const CONFIG = {
  id: 'cfg', label: 'prod', host: 'https://s:8089', api_token: 'plain-token', username: null, password: null,
  splunk_app: 'search', use_proxy: false, organization_id: 'org', max_concurrent_searches: 2,
  service_field: 'service', level_field: 'log_level',
};
const MAPPING = { splunk_config_id: 'cfg', index_name: 'web', sourcetype: null, host_pattern: 'app-*', event_filter: null, labels: [] };

function makeCollector(overrides: { queries?: unknown[]; mappings?: unknown[]; config?: unknown } = {}) {
  const db = {
    query: vi.fn(async (sql: string) => {
      if (sql.includes('FROM splunk_queries')) return overrides.queries ?? [QUERY];
      if (sql.includes('FROM splunk_entity_mappings')) return overrides.mappings ?? [MAPPING];
      if (sql.includes('FROM splunk_configs')) return overrides.config === null ? [] : [overrides.config ?? CONFIG];
      // seedSplunkCompareConfigs and anything else: nothing to return.
      return [];
    }),
  };
  const batchProcessor = {
    processSplunkDocuments: vi.fn(async (docs: Array<{ data: unknown[] }>) => ({
      totalRecords: docs.reduce((n, d) => n + d.data.length, 0), errors: [], maxDataTimestamp: undefined,
    })),
  };
  return { collector: new SplunkCollector(logger, db as never, batchProcessor as never), batchProcessor, db };
}

const liveRun = {
  testRunId: 'run-1', systemUnderTestId: 's', workload: 'w', testEnvironment: 'e',
  startTime: new Date('2026-11-17T10:00:00Z'), completed: false, organizationId: 'org',
};
const from = new Date('2026-11-17T10:30:00Z');
const to = new Date('2026-11-17T10:31:00Z');

beforeEach(() => {
  (logger as unknown as { warn: ReturnType<typeof vi.fn> }).warn.mockClear();
  splunkPanelPoints.mockReset();
  splunkPanelPoints.mockResolvedValue({
    points: [
      { time: new Date('2026-11-17T10:30:00Z'), series: 'ERROR', value: 2 },
      { time: new Date('2026-11-17T10:30:00Z'), series: 'OTHER', value: 0 },
    ],
    searches: ['search ...'],
  });
});

describe('SplunkCollector', () => {
  it('reads each panel through splunkPanelPoints with the ingest lookback, and writes one document per panel', async () => {
    const { collector, batchProcessor } = makeCollector();
    const result = await collector.collect('run-1', liveRun, undefined, from, to);

    expect(result).toMatchObject({ success: true, dataPoints: 2 });
    const [conn, panel, mappings, start, end, bucket, testRunId] = splunkPanelPoints.mock.calls[0];
    expect(conn).toMatchObject({ host: 'https://s:8089', apiToken: 'plain-token' });
    expect(panel).toMatchObject({ spl: '$entities', splitBy: 'log_level', serviceField: 'service', levelField: 'log_level' });
    expect(mappings).toEqual([expect.objectContaining({ indexName: 'web', hostPattern: 'app-*' })]);
    expect((start as Date).getTime()).toBe(from.getTime() - SPLUNK_INGEST_LOOKBACK_MS);
    expect((end as Date).getTime()).toBe(to.getTime());
    expect(bucket).toBe(splunkBucketSeconds(liveRun));
    expect(testRunId).toBe('run-1');
    const [docs] = batchProcessor.processSplunkDocuments.mock.calls[0];
    expect(docs[0]).toMatchObject({ applicationDashboardId: 'ad1', dashboardUid: 'splunk-splunk-logs', panelId: 1 });
    expect(docs[0].data.map((d: { metricName: string; value: number }) => [d.metricName, d.value])).toEqual([['ERROR', 2], ['OTHER', 0]]);
  });

  // Value: protects=rows that came back with no value column are logged naming the split field, not as a silent empty;
  // fails_when=the collector stops passing onSearch's stats to explainEmptyTimechart; why_new=the 485-row case
  // read as "collected, 0 points" with nothing to say why; seam=splunkPanelPoints; no_claim=the real Splunk row shape
  it('warns, naming the split field, when rows come back with no value column', async () => {
    splunkPanelPoints.mockImplementation(async (_c: unknown, _p: unknown, _m: unknown, _f: unknown, _t: unknown, _b: unknown, _r: unknown, opts: { onSearch?: (s: string, st: unknown, ms: number) => void }) => {
      opts.onSearch?.('search x', { lines: 485, finalRows: 485, previewRows: 0, usedPreview: false, rows: 485, columns: ['_time', '_span'] }, 1);
      return { points: [], searches: ['search x'] };
    });
    const { collector } = makeCollector();
    await collector.collect('run-1', liveRun, undefined, from, to);
    const warned = (logger as unknown as { warn: ReturnType<typeof vi.fn> }).warn.mock.calls.map((c) => String(c[0]));
    expect(warned.some((m) => m.includes('485 rows with only the columns _time, _span') && m.includes('"log_level"'))).toBe(true);
  });

  it('does not look back on a completed run', async () => {
    const { collector } = makeCollector();
    await collector.collect('run-1', { ...liveRun, completed: true }, undefined, from, to);
    expect((splunkPanelPoints.mock.calls[0][3] as Date).getTime()).toBe(from.getTime());
  });

  it('keeps the tick when one panel fails and another collects, carrying the error', async () => {
    splunkPanelPoints
      .mockResolvedValueOnce({ points: [{ time: new Date('2026-11-17T10:30:00Z'), series: 'ERROR', value: 1 }], searches: ['s'] })
      .mockRejectedValueOnce(new SplunkError('Unknown search command'));
    const { collector, batchProcessor } = makeCollector({ queries: [QUERY, { ...QUERY, id: 'q2', panel_id: 2, panel_title: 'p2' }] });
    const result = await collector.collect('run-1', liveRun, undefined, from, to);
    // A per-panel error must not fail the range: that would re-search the whole run every tick.
    expect(result.success).toBe(true);
    expect(result.errors.join()).toContain('Unknown search command');
    expect(batchProcessor.processSplunkDocuments.mock.calls[0][0]).toHaveLength(1);
  });

  it('fails the tick when the connection row is gone', async () => {
    const { collector } = makeCollector({ config: null });
    const result = await collector.collect('run-1', liveRun, undefined, from, to);
    expect(result.success).toBe(false);
    expect(splunkPanelPoints).not.toHaveBeenCalled();
  });

  it('refuses every connection for a run with no organization (fail closed)', async () => {
    const { collector } = makeCollector();
    const result = await collector.collect('run-1', { ...liveRun, organizationId: null }, undefined, from, to);
    expect(result.success).toBe(false);
    expect(splunkPanelPoints).not.toHaveBeenCalled();
  });

  it('retries a concurrency refusal before giving up', async () => {
    vi.useFakeTimers();
    splunkPanelPoints
      .mockRejectedValueOnce(new SplunkError('maximum number of concurrent searches', 503, true))
      .mockResolvedValueOnce({ points: [], searches: [] });
    const { collector } = makeCollector();
    const pending = collector.collect('run-1', liveRun, undefined, from, to);
    await vi.runAllTimersAsync();
    expect((await pending).success).toBe(true);
    expect(splunkPanelPoints).toHaveBeenCalledTimes(2);
    vi.useRealTimers();
  });

  it('refuses a connection from another organization than the run', async () => {
    const { collector } = makeCollector({ config: { ...CONFIG, organization_id: 'other-org' } });
    const result = await collector.collect('run-1', liveRun, undefined, from, to);
    expect(result.success).toBe(false);
    expect(splunkPanelPoints).not.toHaveBeenCalled();
  });

  it('writes no document for a panel whose $entities has no mapped source in scope', async () => {
    splunkPanelPoints.mockResolvedValueOnce({ points: [], searches: [] });
    const { collector, batchProcessor } = makeCollector({ queries: [{ ...QUERY, spl: '$entities[db]' }] });
    const result = await collector.collect('run-1', liveRun, undefined, from, to);
    expect(result.success).toBe(true);
    expect(batchProcessor.processSplunkDocuments.mock.calls[0][0]).toEqual([]);
  });
});

describe('splunkBucketSeconds', () => {
  it('comes from planned_duration and does not move as a live run grows', () => {
    const start = new Date('2026-11-17T10:00:00Z');
    const planned = splunkBucketSeconds({ startTime: start, plannedDuration: 3 * 3600 });
    expect(planned).toBeGreaterThanOrEqual(5);
    // end_time is not an input: the keep-alive moves it on every post.
    expect(splunkBucketSeconds({ startTime: start, plannedDuration: 3 * 3600, endTime: new Date('2026-11-17T10:05:00Z') } as never)).toBe(planned);
    expect(splunkBucketSeconds({ startTime: start, plannedDuration: 3 * 3600, endTime: new Date('2026-11-17T13:00:00Z') } as never)).toBe(planned);
  });

  it('falls back to the tick fallback with no planned duration', () => {
    expect(splunkBucketSeconds({ startTime: new Date(), plannedDuration: null })).toBe(60);
  });
});

describe('loadSplunkConfig before migration 1852', () => {
  it('reads the row without the field columns when they do not exist yet', async () => {
    const { loadSplunkConfig } = await import('../../../../../pipelines/helpers/incremental/splunk-collector.js');
    const { service_field: _s, level_field: _l, ...legacy } = CONFIG;
    const query = vi.fn(async (sql: string) => {
      if (sql.includes('service_field')) {
        throw Object.assign(new Error('column "service_field" does not exist'), { code: '42703' });
      }
      return [legacy];
    });
    const row = await loadSplunkConfig({ query } as never, 'cfg');
    expect(query).toHaveBeenCalledTimes(2);
    expect(row?.id).toBe('cfg');
    expect(row?.service_field ?? null).toBeNull();
  });

  it('rethrows any other failure', async () => {
    const { loadSplunkConfig } = await import('../../../../../pipelines/helpers/incremental/splunk-collector.js');
    const query = vi.fn(async () => {
      throw Object.assign(new Error('connection refused'), { code: 'ECONNREFUSED' });
    });
    await expect(loadSplunkConfig({ query } as never, 'cfg')).rejects.toThrow('connection refused');
    expect(query).toHaveBeenCalledTimes(1);
  });
});

describe('loadSplunkConfig with the run\'s system', () => {
  // The fields come from the system when it sets them: one Splunk connection serves systems whose
  // logs name the level and the application differently.
  const run = (systemRow: unknown) => vi.fn(async (sql: string) => {
    if (sql.includes('FROM systems_under_test')) {
      if (systemRow instanceof Error) {throw systemRow;}
      return systemRow ? [systemRow] : [];
    }
    return [{ ...CONFIG, service_field: 'service', level_field: 'log_level' }];
  });

  it('takes the system\'s level and service fields over the connection\'s', async () => {
    const { loadSplunkConfig } = await import('../../../../../pipelines/helpers/incremental/splunk-collector.js');
    const row = await loadSplunkConfig({ query: run({ service_field: 'app_name', level_field: 'severity' }) } as never, 'cfg', 'sut-1');
    expect(row).toMatchObject({ service_field: 'app_name', level_field: 'severity' });
  });

  it('keeps the connection\'s field where the system sets none', async () => {
    const { loadSplunkConfig } = await import('../../../../../pipelines/helpers/incremental/splunk-collector.js');
    const row = await loadSplunkConfig({ query: run({ service_field: null, level_field: 'severity' }) } as never, 'cfg', 'sut-1');
    expect(row).toMatchObject({ service_field: 'service', level_field: 'severity' });
  });

  it('keeps the connection\'s fields before migration 1854', async () => {
    const { loadSplunkConfig } = await import('../../../../../pipelines/helpers/incremental/splunk-collector.js');
    const missing = Object.assign(new Error('column "splunk_service_field" does not exist'), { code: '42703' });
    const row = await loadSplunkConfig({ query: run(missing) } as never, 'cfg', 'sut-1');
    expect(row).toMatchObject({ service_field: 'service', level_field: 'log_level' });
  });
});
