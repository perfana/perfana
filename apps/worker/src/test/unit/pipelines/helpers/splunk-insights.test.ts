import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../../../../config/proxy-resolver.js', () => ({ resolveFetchProxyDispatcher: vi.fn(async () => undefined) }));

// The two searches the snapshot runs, replaced at the module seam: the lines search (splunkLogLines)
// and the per-application totals (splunkExport). The SPL itself is built by the real builders.
const splunkLogLinesMock = vi.fn();
const splunkExportMock = vi.fn();
vi.mock('@perfana/shared/services/splunk/client', async (orig) => ({
  ...(await orig<typeof import('@perfana/shared/services/splunk/client')>()),
  splunkLogLines: (...args: unknown[]) => splunkLogLinesMock(...args),
  splunkExport: (...args: unknown[]) => splunkExportMock(...args),
}));

import { snapshotSplunkInsights } from '../../../../pipelines/helpers/splunk-insights.js';

const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } as never;

const CONFIG = {
  id: 'cfg', label: 'prod', host: 'https://s:8089', api_token: 'plain-token', username: null, password: null,
  splunk_app: 'search', use_proxy: false, organization_id: 'org', max_concurrent_searches: 2,
  service_field: 'service', level_field: 'log_level',
};
const MAPPING = { splunk_config_id: 'cfg', index_name: 'web', sourcetype: null, host_pattern: null, event_filter: null, labels: [] };
const run = {
  testRunId: 'run-1', systemUnderTestId: 'sut', testEnvironment: 'acc', workload: 'load',
  startTime: new Date('2026-11-27T10:00:00Z'), endTime: new Date('2026-11-27T11:00:00Z'), organizationId: 'org', teamId: null,
};
const t = run.startTime.getTime();

function makeDb(opts: { stored?: boolean; configs?: string[]; missingConfig?: string; mapping?: typeof MAPPING | Record<string, unknown> } = {}) {
  const tx = { query: vi.fn(async () => []) };
  const db = {
    query: vi.fn(async (sql: string, params?: unknown[]) => {
      if (sql.includes('to_regclass')) return [{ ok: true }];
      if (sql.includes('FROM splunk_entity_mappings')) return [opts.mapping ?? MAPPING];
      if (sql.includes('FROM splunk_configs')) return params?.[0] === opts.missingConfig ? [] : [CONFIG];
      if (sql.includes('AS present')) return [{ present: opts.stored ?? false }];
      return [];
    }),
    dataSource: {
      query: vi.fn(async (sql: string) => (sql.includes('to_regclass')
        ? [{ present: true }]
        : (opts.configs ?? ['cfg']).map((id) => ({ splunk_config_id: id })))),
    },
    transaction: vi.fn(async (fn: (em: unknown) => Promise<unknown>) => fn(tx)),
  };
  return { db, tx };
}

const line = (ms: number, message: string, level: string, service = 'checkout') => ({
  time: new Date(ms), line: message, labels: { log_level: level, service },
});

/** The lines the run holds: two error lines, all from checkout. */
const ERROR_LINES = [line(t + 1000, 'order 1 failed', 'ERROR'), line(t + 2000, 'order 22 failed', 'ERROR')].reverse();

beforeEach(() => {
  splunkLogLinesMock.mockReset();
  splunkExportMock.mockReset();
  // Lines: the warn search finds nothing; the error search finds the run's lines, and the
  // per-application error search (service="checkout") the same lines. Newest first, as the search sorts.
  splunkLogLinesMock.mockImplementation(async (_conn: unknown, search: string) => {
    if (search.includes('"warn"') || search.includes('search warn OR')) return [];
    if (search.includes('search service="checkout"') || !search.includes('search error OR')) return ERROR_LINES.slice();
    return [];
  });
  splunkExportMock.mockImplementation(async (_conn: unknown, search: string) => {
    if (search.includes('stats count by')) {
      return [
        { perfana_service: 'checkout', perfana_level: 'ERROR', count: '4' },
        { perfana_service: 'checkout', perfana_level: 'INFO', count: '96' },
      ];
    }
    return [];
  });
});

describe('snapshotSplunkInsights', () => {
  it('clusters sampled error lines into patterns, keeps the newest lines, and counts per application', async () => {
    const { db, tx } = makeDb();
    const result = await snapshotSplunkInsights(db as never, logger, run);
    expect(result).toMatchObject({ source: 'sampled', services: 1, errors: [] });
    const calls = tx.query.mock.calls.map((c) => [String(c[0]), c[1] as unknown as unknown[]] as const);
    expect(calls[0]![0]).toContain('DELETE FROM splunk_run_patterns');
    const patterns = calls.filter(([s]) => s.includes('INSERT INTO splunk_run_patterns')).map(([, v]) => v);
    // One pattern over every mapped event, and the same one for the checkout application.
    expect(patterns.map((v) => [v[3], v[6], v.at(-1)])).toEqual([['order <_> failed', 2, null], ['order <_> failed', 2, 'checkout']]);
    const samples = calls.filter(([s]) => s.includes('INSERT INTO splunk_run_samples')).map(([, v]) => v);
    expect(samples.map((v) => [v[5], v.at(-1)])).toEqual([
      ['order 22 failed', null], ['order 1 failed', null], ['order 22 failed', 'checkout'], ['order 1 failed', 'checkout'],
    ]);
    const svc = calls.find(([s]) => s.includes('INSERT INTO splunk_run_services'))!;
    expect(svc[1]).toEqual(expect.arrayContaining(['checkout', 100, 4, 0]));
    expect(JSON.parse(svc[1].at(-1) as string)).toEqual({ info: 96, error: 4 });
  });

  it('scopes every search to the mapped sources, and reads the window as earliest/latest', async () => {
    const { db } = makeDb();
    await snapshotSplunkInsights(db as never, logger, run);
    const lineSearches = splunkLogLinesMock.mock.calls.map((c) => c[1] as string);
    expect(lineSearches.every((s) => s.startsWith('search (index="web")'))).toBe(true);
    expect(splunkExportMock.mock.calls[0][1]).toContain('stats count by perfana_service, perfana_level');
    expect(splunkExportMock.mock.calls[0][2]).toMatchObject({ earliestTime: expect.any(String), latestTime: expect.any(String) });
  });

  it('narrows every snapshot search, lines and totals alike, by the source\'s event filter', async () => {
    const { db } = makeDb({ mapping: { ...MAPPING, event_filter: 'objStore IN ("PR_01", "PR_02")' } });
    await snapshotSplunkInsights(db as never, logger, run);
    const scope = 'search (index="web" (objStore IN ("PR_01", "PR_02")))';
    const searches = [...splunkLogLinesMock.mock.calls, ...splunkExportMock.mock.calls].map((c) => c[1] as string);
    expect(searches.length).toBeGreaterThan(2);
    expect(searches.every((s) => s.startsWith(scope))).toBe(true);
  });

  it('falls back to the words in the event when the level field matches nothing', async () => {
    const queries: string[] = [];
    splunkLogLinesMock.mockImplementation(async (_c: unknown, search: string) => {
      queries.push(search);
      return [];
    });
    await snapshotSplunkInsights(makeDb().db as never, logger, run);
    expect(queries.some((q) => q.includes('search error OR exception OR fatal OR panic'))).toBe(true);
  });

  it('leaves the stored snapshot alone when the index no longer holds the window', async () => {
    splunkLogLinesMock.mockResolvedValue([]);
    splunkExportMock.mockResolvedValue([]);
    const { db } = makeDb();
    const result = await snapshotSplunkInsights(db as never, logger, run);
    expect(result.patterns).toBe(0);
    expect(db.transaction).not.toHaveBeenCalled();
  });

  it('keeps the stored snapshot when part of a re-analysis fails', async () => {
    splunkExportMock.mockRejectedValue(new Error('Could not reach Splunk'));
    const kept = makeDb({ stored: true });
    const partial = await snapshotSplunkInsights(kept.db as never, logger, run);
    expect(partial.errors.length).toBeGreaterThan(0);
    expect(kept.db.transaction).not.toHaveBeenCalled();
    // Without a stored snapshot the same partial result is written.
    const fresh = makeDb({ stored: false });
    await snapshotSplunkInsights(fresh.db as never, logger, run);
    expect(fresh.db.transaction).toHaveBeenCalled();
    // The per-application totals count as a stored snapshot too.
    expect(kept.db.query.mock.calls.some(([sql]) => String(sql).includes('AS present') && String(sql).includes('splunk_run_services'))).toBe(true);
  });

  it('counts a connection that cannot be loaded as a failure, so the others do not replace a stored snapshot', async () => {
    const kept = makeDb({ stored: true, configs: ['cfg', 'gone'], missingConfig: 'gone' });
    const result = await snapshotSplunkInsights(kept.db as never, logger, run);
    expect(result.errors.some((e) => e.includes('gone'))).toBe(true);
    expect(kept.db.transaction).not.toHaveBeenCalled();
  });

  it('refuses a connection from another organization, and stores nothing from it', async () => {
    const { db } = makeDb();
    const result = await snapshotSplunkInsights(db as never, logger, { ...run, organizationId: 'other-org' });
    expect(result.errors.some((e) => e.includes('another organization'))).toBe(true);
    expect(splunkLogLinesMock).not.toHaveBeenCalled();
  });
});
