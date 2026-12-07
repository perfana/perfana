import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../../../../config/proxy-resolver.js', () => ({ resolveFetchProxyDispatcher: vi.fn(async () => undefined) }));

import { snapshotElasticsearchInsights } from '../../../../pipelines/helpers/elasticsearch-insights.js';

const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } as never;

const CONFIG = {
  id: 'cfg', label: 'logs', datasource_uid: 'es-uid', level_field: 'level', service_field: 'service', message_field: 'message',
  time_field: '@timestamp', max_concurrent_queries: 2, organization_id: 'org', grafana_label: 'grafana',
  base_url: 'https://grafana.internal', grafana_org_id: '1', api_key: 'k', username: null, password: null,
  use_proxy: false, grafana_organization_id: 'org',
};
const run = {
  testRunId: 'run-1', systemUnderTestId: 'sut', testEnvironment: 'acc', workload: 'load',
  startTime: new Date('2026-11-27T10:00:00Z'), endTime: new Date('2026-11-27T11:00:00Z'), organizationId: 'org', teamId: null,
};
const t = run.startTime.getTime();

function makeDb(opts: { stored?: boolean; configs?: string[] } = {}) {
  const tx = { query: vi.fn(async () => []) };
  const db = {
    query: vi.fn(async (sql: string) => {
      if (sql.includes('to_regclass')) return [{ ok: true }];
      if (sql.includes('FROM elasticsearch_mappings')) return [{ elasticsearch_config_id: 'cfg', matchers: [{ field: 'app', op: '=', value: 'shop' }], labels: [] }];
      if (sql.includes('FROM elasticsearch_configs')) return [CONFIG];
      if (sql.includes('AS present')) return [{ present: opts.stored ?? false }];
      return [];
    }),
    dataSource: { query: vi.fn(async (sql: string) => (sql.includes('to_regclass') ? [{ present: true }] : (opts.configs ?? ['cfg']).map((id) => ({ elasticsearch_config_id: id })))) },
    transaction: vi.fn(async (fn: (em: unknown) => Promise<unknown>) => fn(tx)),
  };
  return { db, tx };
}

const fetchMock = vi.fn();
beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
});

const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });
const empty = () => json({ results: { A: { frames: [] } } });
const logs = (rows: Array<{ ms: number; message: string; level: string; service?: string }>) => json({ results: { A: { frames: [{
  schema: { fields: [{ name: '@timestamp', type: 'time' }, { name: 'message', type: 'string' }, { name: 'level', type: 'string' }, { name: 'service', type: 'string' }] },
  data: { values: [rows.map((r) => r.ms), rows.map((r) => r.message), rows.map((r) => r.level), rows.map((r) => r.service ?? 'checkout')] },
}] } } });
const counts = (rows: Array<{ svc: string; level: string; n: number }>) => json({ results: { A: { frames: rows.map((r) => ({
  schema: { name: `${r.svc}\u001f${r.level}`, fields: [{ name: 'Time', type: 'time' }, { name: 'Value', type: 'number' }] },
  data: { values: [[t + 60_000], [r.n]] },
})) } } });
const bodyOf = (init: { body?: string }) => JSON.parse(init.body ?? '{}').queries?.[0] ?? {};
const isLogs = (q: { metrics?: Array<{ type: string }> }) => q.metrics?.[0]?.type === 'logs';

describe('snapshotElasticsearchInsights', () => {
  it('clusters sampled error lines into patterns, keeps the newest lines, and counts per application', async () => {
    fetchMock.mockImplementation(async (_url: string, init: { body?: string }) => {
      const q = bodyOf(init);
      if (!isLogs(q)) return counts([{ svc: 'checkout', level: 'ERROR', n: 4 }, { svc: 'checkout', level: 'INFO', n: 96 }]);
      if (String(q.query).includes('ERROR')) {
        return logs([{ ms: t + 2000, message: 'order 22 failed', level: 'ERROR' }, { ms: t + 1000, message: 'order 1 failed', level: 'ERROR' }]);
      }
      return empty();
    });
    const { db, tx } = makeDb();
    const result = await snapshotElasticsearchInsights(db as never, logger, run);
    expect(result).toMatchObject({ source: 'sampled', services: 1, errors: [] });
    const calls = tx.query.mock.calls.map((c) => [String(c[0]), c[1] as unknown as unknown[]] as const);
    expect(calls[0]![0]).toContain('DELETE FROM elasticsearch_run_patterns');
    const patterns = calls.filter(([s]) => s.includes('INSERT INTO elasticsearch_run_patterns')).map(([, v]) => v);
    // One pattern over all mapped documents, and the same one for the checkout application.
    expect(patterns.map((v) => [v[3], v[6], v.at(-1)])).toEqual([['order <_> failed', 2, null], ['order <_> failed', 2, 'checkout']]);
    const samples = calls.filter(([s]) => s.includes('INSERT INTO elasticsearch_run_samples')).map(([, v]) => v);
    expect(samples.map((v) => [v[5], v.at(-1)])).toEqual([
      ['order 22 failed', null], ['order 1 failed', null], ['order 22 failed', 'checkout'], ['order 1 failed', 'checkout'],
    ]);
    const svc = calls.find(([s]) => s.includes('INSERT INTO elasticsearch_run_services'))!;
    expect(svc[1]).toEqual(expect.arrayContaining(['checkout', 100, 4, 0]));
    expect(JSON.parse(svc[1].at(-1) as string)).toEqual({ info: 96, error: 4 });
  });

  it('falls back to the words in the message when the level field matches nothing', async () => {
    const queries: string[] = [];
    fetchMock.mockImplementation(async (_url: string, init: { body?: string }) => {
      const q = bodyOf(init);
      if (isLogs(q)) queries.push(String(q.query));
      return empty();
    });
    await snapshotElasticsearchInsights(makeDb().db as never, logger, run);
    expect(queries).toContain('(app:"shop") AND (message:(error OR exception OR fatal OR panic))');
  });

  it('leaves the stored snapshot alone when the index no longer holds the window', async () => {
    fetchMock.mockImplementation(async () => empty());
    const { db } = makeDb();
    const result = await snapshotElasticsearchInsights(db as never, logger, run);
    expect(result.patterns).toBe(0);
    expect(db.transaction).not.toHaveBeenCalled();
  });

  it('keeps the stored snapshot when part of a re-analysis fails', async () => {
    fetchMock.mockImplementation(async (_url: string, init: { body?: string }) => {
      const q = bodyOf(init);
      // Lines come back, the per-application counts fail: rows to store plus an error.
      if (isLogs(q)) return logs([{ ms: t + 1000, message: 'boom', level: 'ERROR' }]);
      return new Response('boom', { status: 500 });
    });
    const kept = makeDb({ stored: true });
    const partial = await snapshotElasticsearchInsights(kept.db as never, logger, run);
    expect(partial.errors.length).toBeGreaterThan(0);
    expect(kept.db.transaction).not.toHaveBeenCalled();
    // Without a stored snapshot the same partial result is written.
    const fresh = makeDb({ stored: false });
    await snapshotElasticsearchInsights(fresh.db as never, logger, run);
    expect(fresh.db.transaction).toHaveBeenCalled();
    // Per-application totals count as a stored snapshot too.
    expect(kept.db.query.mock.calls.some(([sql]) => String(sql).includes('AS present') && String(sql).includes('elasticsearch_run_services'))).toBe(true);
  });

  it('counts a connection that cannot be loaded as a failure, so the others do not replace a stored snapshot', async () => {
    fetchMock.mockImplementation(async (_url: string, init: { body?: string }) => {
      const q = bodyOf(init);
      if (isLogs(q) && String(q.query).includes('ERROR')) return logs([{ ms: t + 1000, message: 'boom', level: 'ERROR' }]);
      return empty();
    });
    const kept = makeDb({ stored: true, configs: ['cfg', 'gone'] });
    kept.db.query.mockImplementation(async (sql: string, params?: unknown[]) => {
      if (sql.includes('to_regclass')) return [{ ok: true }];
      if (sql.includes('FROM elasticsearch_mappings')) return [{ elasticsearch_config_id: 'cfg', matchers: [{ field: 'app', op: '=', value: 'shop' }], labels: [] }];
      if (sql.includes('FROM elasticsearch_configs')) return params?.[0] === 'gone' ? [] : [CONFIG];
      if (sql.includes('AS present')) return [{ present: true }];
      return [];
    });
    const result = await snapshotElasticsearchInsights(kept.db as never, logger, run);
    expect(result.errors.some((e) => e.includes('gone'))).toBe(true);
    expect(kept.db.transaction).not.toHaveBeenCalled();
  });
});
