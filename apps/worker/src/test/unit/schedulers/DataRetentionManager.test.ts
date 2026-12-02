import { describe, it, expect, vi, afterEach } from 'vitest';
import {
  DataRetentionManager,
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
    if (sql.includes('perfana_drop_chunks')) {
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

describe('DataRetentionManager', () => {
  afterEach(() => {
    delete process.env.SAMPLES_RETENTION_DAYS;
    delete process.env.METRICS_RETENTION_DAYS;
  });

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

  it('does nothing at all when neither setting is on', async () => {
    const { ds } = fakeDataSource();
    await new DataRetentionManager(ds).cron();
    expect(ds.query).not.toHaveBeenCalled();
  });

  it('drops nothing for a family whose marking fails, and still runs the other family', async () => {
    process.env.SAMPLES_RETENTION_DAYS = '30';
    process.env.METRICS_RETENTION_DAYS = '180';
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

  it('runs only the family that is switched on', async () => {
    process.env.METRICS_RETENTION_DAYS = '180';
    const { ds, calls } = fakeDataSource();
    await new DataRetentionManager(ds).cron();
    const drops = calls.filter((c) => c.sql.includes('AS dropped')).map((c) => c.params?.[0]);
    expect(drops).toEqual(['public.ds_metrics']);
    expect(calls.find((c) => c.sql.includes('AS cutoff'))!.params).toEqual([180]);
  });
});
