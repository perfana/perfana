import { describe, it, expect, vi, afterEach } from 'vitest';
import {
  AGGREGATE_VIEWS,
  DataRetentionManager,
  DEFAULT_AGGREGATE_RETENTION_DAYS,
  resolveAggregateRetentionDays,
  MIN_RETENTION_DAYS,
  RETENTION_FAMILIES,
  parseRetentionDays,
} from '../../../schedulers/DataRetentionManager.js';

const SAMPLES = RETENTION_FAMILIES.find((f) => f.env === 'SAMPLES_RETENTION_DAYS')!;
const METRICS = RETENTION_FAMILIES.find((f) => f.env === 'METRICS_RETENTION_DAYS')!;
const CUTOFF = new Date('2026-09-03T00:00:00Z');

/** Records every statement, top-level and in-transaction, in order. `failDrop` names tables whose drop throws. */
function fakeDataSource(failDrop: string[] = [], callable = true) {
  const calls: { sql: string; params?: unknown[] }[] = [];
  const query = vi.fn(async (sql: string, params?: unknown[]) => {
    calls.push({ sql, params });
    if (sql.includes('AS callable')) return [{ callable }];
    if (sql.includes('AS cutoff')) return [{ cutoff: CUTOFF }];
    if (sql.includes('UPDATE test_runs')) return [{ marked: 3 }];
    if (sql.includes('perfana_drop_chunks') || sql.includes('perfana_drop_aggregate_chunks')) {
      if (failDrop.some((t) => params?.[0] === `public.${t}`)) throw new Error('canceling statement due to lock timeout');
      return [{ dropped: 2 }];
    }
    return [];
  });
  const ds: any = { query, transaction: vi.fn(async (cb: any) => cb({ query })) };
  return { ds, calls };
}

describe('parseRetentionDays', () => {
  it.each([undefined, '', '  ', '0'])('reads %j as off', (raw) => {
    expect(parseRetentionDays('X', raw)).toBeNull();
  });

  // A typo must never widen what is dropped: every unreadable value is off, never a default.
  it.each(['13', '7', '-30', '30.5', '90d', 'forever', 'NaN'])('refuses %j and stays off', (raw) => {
    expect(parseRetentionDays('X', raw)).toBeNull();
  });

  it('accepts whole days from the floor up', () => {
    expect(parseRetentionDays('X', String(MIN_RETENTION_DAYS))).toBe(MIN_RETENTION_DAYS);
    expect(parseRetentionDays('X', ' 90 ')).toBe(90);
  });
});

describe('resolveAggregateRetentionDays', () => {
  it('defaults to 90 when unset, empty, unreadable or under the floor, never to off', () => {
    for (const raw of [undefined, '', '13', '90d', '-1']) {
      expect(resolveAggregateRetentionDays(raw, null)).toBe(DEFAULT_AGGREGATE_RETENTION_DAYS);
    }
  });

  it('reads 0 as keep forever, even with samples retention on', () => {
    expect(resolveAggregateRetentionDays('0', 180)).toBeNull();
  });

  it('accepts whole days from the floor up', () => {
    expect(resolveAggregateRetentionDays('365', null)).toBe(365);
    expect(resolveAggregateRetentionDays(String(MIN_RETENTION_DAYS), null)).toBe(MIN_RETENTION_DAYS);
  });

  it('never keeps the aggregates shorter than the samples they summarise', () => {
    expect(resolveAggregateRetentionDays(undefined, 180)).toBe(180);
    expect(resolveAggregateRetentionDays('120', 180)).toBe(180);
    expect(resolveAggregateRetentionDays('365', 180)).toBe(365);
  });
});

describe('DataRetentionManager', () => {
  afterEach(() => {
    delete process.env.SAMPLES_RETENTION_DAYS;
    delete process.env.METRICS_RETENTION_DAYS;
    delete process.env.AGGREGATE_RETENTION_DAYS;
  });

  const aggregateDrops = (calls: { sql: string; params?: unknown[] }[]) =>
    calls.filter((c) => c.sql.includes('perfana_drop_aggregate_chunks($1')).map((c) => c.params);

  it('marks the runs before it drops anything, and drops all three sample tables at the same cutoff', async () => {
    const { ds, calls } = fakeDataSource();
    await new DataRetentionManager(ds).runFamily(SAMPLES, 30);

    const markAt = calls.findIndex((c) => c.sql.includes('UPDATE test_runs'));
    const firstDropAt = calls.findIndex((c) => c.sql.includes('AS dropped'));
    expect(markAt).toBeGreaterThan(-1);
    expect(markAt).toBeLessThan(firstDropAt);

    expect(calls[markAt]!.sql).toContain('SET samples_purged_at = now()');
    expect(calls[markAt]!.sql).toContain('COALESCE(start_time, created_at) < $1');
    expect(calls[markAt]!.params).toEqual([CUTOFF]);

    const drops = calls.filter((c) => c.sql.includes('AS dropped'));
    expect(drops.map((c) => c.params)).toEqual([
      ['public.requests_raw', CUTOFF],
      ['public.transactions', CUTOFF],
      ['public.requests_error', CUTOFF],
    ]);
  });

  it('bounds each drop by a lock timeout in its own transaction', async () => {
    const { ds, calls } = fakeDataSource();
    await new DataRetentionManager(ds).runFamily(METRICS, 180);

    expect(ds.transaction).toHaveBeenCalledTimes(1);
    const lockAt = calls.findIndex((c) => c.sql.includes("set_config('lock_timeout'"));
    expect(calls[lockAt + 1]!.sql).toContain('perfana_drop_chunks');
    expect(calls[lockAt + 1]!.params).toEqual(['public.ds_metrics', CUTOFF]);
    expect(calls.find((c) => c.sql.includes('UPDATE test_runs'))!.sql).toContain('SET metrics_purged_at = now()');
  });

  it('carries on with the other tables when one drop fails', async () => {
    const { ds, calls } = fakeDataSource(['requests_raw']);
    const manager = new DataRetentionManager(ds);
    const warn = vi.spyOn((manager as any).logger, 'warn').mockImplementation(() => undefined);
    const log = vi.spyOn((manager as any).logger, 'log').mockImplementation(() => undefined);

    await manager.runFamily(SAMPLES, 30);

    expect(calls.filter((c) => c.sql.includes('AS dropped'))).toHaveLength(3);
    expect(String(warn.mock.calls[0]![0])).toContain('could not drop requests_raw');
    expect(String(log.mock.calls[0]![0])).toContain('marked 3 run(s), dropped 4 chunk(s)');
  });

  it('marks nothing when the wrapper is missing or not executable', async () => {
    const { ds, calls } = fakeDataSource([], false);
    const manager = new DataRetentionManager(ds);
    const error = vi.spyOn((manager as any).logger, 'error').mockImplementation(() => undefined);

    await manager.runFamily(SAMPLES, 30);

    expect(calls.map((c) => c.sql).filter((s) => s.includes('UPDATE test_runs') || s.includes('AS dropped'))).toEqual([]);
    expect(String(error.mock.calls[0]![0])).toContain('nothing marked or dropped');
  });

  it('drops only aggregate chunks, at 90 days, when no raw setting is on', async () => {
    const { ds, calls } = fakeDataSource();
    await new DataRetentionManager(ds).cron();
    expect(calls.some((c) => c.sql.includes('UPDATE test_runs') || c.sql.includes('perfana_drop_chunks('))).toBe(false);
    expect(calls.find((c) => c.sql.includes('AS cutoff'))!.params).toEqual([DEFAULT_AGGREGATE_RETENTION_DAYS]);
    expect(aggregateDrops(calls)).toEqual(AGGREGATE_VIEWS.map((v) => [`public.${v}`, CUTOFF]));
  });

  it('does nothing at all when aggregates are kept forever and no raw setting is on', async () => {
    process.env.AGGREGATE_RETENTION_DAYS = '0';
    const { ds } = fakeDataSource();
    await new DataRetentionManager(ds).cron();
    expect(ds.query).not.toHaveBeenCalled();
  });

  it('keeps the aggregates as long as the samples when samples retention is longer', async () => {
    process.env.SAMPLES_RETENTION_DAYS = '180';
    const { ds, calls } = fakeDataSource();
    await new DataRetentionManager(ds).cron();
    expect(calls.filter((c) => c.sql.includes('AS cutoff')).map((c) => c.params)).toEqual([[180], [180]]);
  });

  it('drops no aggregate chunk when the aggregate wrapper is not executable', async () => {
    const { ds, calls } = fakeDataSource([], false);
    const manager = new DataRetentionManager(ds);
    const error = vi.spyOn((manager as any).logger, 'error').mockImplementation(() => undefined);
    await manager.runAggregates(90);
    expect(aggregateDrops(calls)).toEqual([]);
    expect(String(error.mock.calls[0]![0])).toContain('perfana_drop_aggregate_chunks is missing');
  });

  it('drops nothing for a family whose marking fails, and still runs the other family', async () => {
    process.env.SAMPLES_RETENTION_DAYS = '30';
    process.env.METRICS_RETENTION_DAYS = '180';
    process.env.AGGREGATE_RETENTION_DAYS = '0';
    const { ds, calls } = fakeDataSource();
    const query = ds.query.getMockImplementation();
    ds.query.mockImplementation(async (sql: string, params?: unknown[]) => {
      if (sql.includes('SET samples_purged_at')) throw new Error('deadlock detected');
      return query(sql, params);
    });
    const manager = new DataRetentionManager(ds);
    const error = vi.spyOn((manager as any).logger, 'error').mockImplementation(() => undefined);

    await manager.cron();

    // Unmarked runs must keep their samples: a drop without the mark leaves readers unaware.
    const drops = calls.filter((c) => c.sql.includes('AS dropped')).map((c) => c.params?.[0]);
    expect(drops).toEqual(['public.ds_metrics']);
    expect(String(error.mock.calls[0]![0])).toContain('SAMPLES_RETENTION_DAYS retention run failed: deadlock detected');
  });

  it('pins the worker copy of the views to the 11 migration 1845 hands over', () => {
    // A missing name grows unbounded with no error, so the list is spelled out here, not looped over.
    expect([...AGGREGATE_VIEWS].sort()).toEqual([
      'requests_error_1m', 'requests_error_5m', 'requests_error_5s',
      'requests_raw_1m', 'requests_raw_5m', 'requests_raw_5s', 'requests_raw_passed_5s',
      'transactions_1m', 'transactions_5m', 'transactions_5s', 'transactions_passed_5s',
    ]);
  });

  it('logs and swallows an aggregate run that throws, so the cron never rejects', async () => {
    const { ds } = fakeDataSource();
    ds.query.mockImplementation(async () => { throw new Error('connection reset'); });
    const manager = new DataRetentionManager(ds);
    const error = vi.spyOn((manager as any).logger, 'error').mockImplementation(() => undefined);

    await expect(manager.cron()).resolves.toBeUndefined();
    expect(String(error.mock.calls[0]![0])).toContain('AGGREGATE_RETENTION_DAYS retention run failed: connection reset');
  });

  it('still runs aggregate retention when a raw family fails first', async () => {
    process.env.SAMPLES_RETENTION_DAYS = '30';
    const { ds, calls } = fakeDataSource();
    const query = ds.query.getMockImplementation();
    ds.query.mockImplementation(async (sql: string, params?: unknown[]) => {
      if (sql.includes('SET samples_purged_at')) throw new Error('deadlock detected');
      return query(sql, params);
    });
    const manager = new DataRetentionManager(ds);
    vi.spyOn((manager as any).logger, 'error').mockImplementation(() => undefined);

    await manager.cron();

    expect(aggregateDrops(calls)).toEqual(AGGREGATE_VIEWS.map((v) => [`public.${v}`, CUTOFF]));
  });

  it('runs only the family that is switched on', async () => {
    process.env.METRICS_RETENTION_DAYS = '180';
    process.env.AGGREGATE_RETENTION_DAYS = '0';
    const { ds, calls } = fakeDataSource();
    await new DataRetentionManager(ds).cron();
    const drops = calls.filter((c) => c.sql.includes('AS dropped')).map((c) => c.params?.[0]);
    expect(drops).toEqual(['public.ds_metrics']);
    expect(calls.find((c) => c.sql.includes('AS cutoff'))!.params).toEqual([180]);
  });
});
