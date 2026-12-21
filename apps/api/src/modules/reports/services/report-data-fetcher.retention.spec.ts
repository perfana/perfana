import { TestRun } from '@perfana/shared';
import { ReportDataFetcherService } from './report-data-fetcher.service';

/**
 * A run past samples retention (migration 1844) has no rows in `transactions`, `requests_raw` or
 * `requests_error`. Every report read that used them has to answer from the transaction rollup
 * instead, and must not touch the raw tables at all: a raw read returns nothing and renders a
 * section that looks like a run with no traffic.
 */
const authz = { isGlobalAdmin: () => true } as any;
const RAW = /FROM (transactions|requests_raw|requests_error)\s+(t|txn|e|rr)?\b/;

const purgedRun = {
  id: 'uuid-1',
  testRunId: 'run-1',
  systemUnderTestId: 'sut-1',
  testEnvironment: 'acc',
  startTime: new Date('2026-08-01T10:00:00Z'),
  endTime: new Date('2026-08-01T11:00:00Z'),
  samplesPurgedAt: new Date('2026-11-20T05:00:00Z'),
} as unknown as TestRun;

/** A query mock answering by statement shape, recording every SQL text it saw. */
function repoAnswering(answer: (sql: string, params: unknown[]) => unknown) {
  return { query: jest.fn(async (sql: string, params: unknown[]) => answer(sql, params ?? [])) } as any;
}
const sqls = (repo: any): string[] => repo.query.mock.calls.map((c: unknown[]) => c[0] as string);

describe('ReportDataFetcherService on a run past samples retention', () => {
  it('reads a scenario table from the rollup and its chart from transactions_1m', async () => {
    const repo = repoAnswering((sql) => {
      if (sql.includes('test_run_transaction_stats')) {
        return [{ transaction_name: 'login', avg_ms: '110', p95_ms: '200', p99_ms: '300', pass: '95', fail: '5', total: '100' }];
      }
      if (sql.includes('transactions_1m')) {
        return [{ transaction_name: 'login', time_bucket: '2026-08-01T10:00:00Z', avg_response_time: 105 }];
      }
      return [];
    });
    const svc = new ReportDataFetcherService(repo, authz, {} as any);

    const data = await svc.getScenarioDataFromDatabase(purgedRun, 'checkout', '', []);

    expect(data!.transactions[0]).toMatchObject({ name: 'login', avgMs: 110, p95Ms: 200, pass: 95, fail: 5, errPct: 5 });
    expect(data!.timeSeries).toHaveLength(1);
    expect(sqls(repo).some((s) => RAW.test(s))).toBe(false);
    // The aggregate is keyed by system and environment, so its bounds must be bind parameters.
    const cagg = repo.query.mock.calls.find((c: unknown[]) => (c[0] as string).includes('transactions_1m'));
    expect(cagg[0]).toContain('c.bucket >= $4::timestamptz');
    expect(cagg[1].slice(0, 3)).toEqual(['sut-1', 'acc', 'checkout']);
    // The run's own window, not the hour-padded lock window: the aggregate holds every run of
    // the system, and a padded bound would pull a neighbouring run into this one's chart.
    expect(cagg[1].slice(3).map((d: Date) => d.toISOString()))
      .toEqual(['2026-08-01T10:00:00.000Z', '2026-08-01T11:00:00.000Z']);
  });

  it('draws the run-wide aggregated series from the 1-minute aggregate, inside the analysis window', async () => {
    const repo = repoAnswering((sql) => {
      if (sql.includes('samples_purged_at')) return [{ purged: true }];
      if (sql.includes('FROM test_runs tr')) {
        return [{ system_under_test_id: 'sut-1', test_environment: 'acc', start_time: '2026-08-01T10:00:30Z',
          end_time: '2026-08-01T11:00:00Z', ramp_up: 300, ramp_down: 600 }];
      }
      if (sql.includes('transactions_1m')) return [{ time: '2026-08-01T10:06:00Z', value: '120.5' }];
      return [];
    });
    const svc = new ReportDataFetcherService(repo, authz, {} as any);

    const series = await svc.getAggregatedSeries('run-1', 'transaction_response_time', 'avg', true, '', []);

    expect(series).toEqual([{ time: new Date('2026-08-01T10:06:00Z'), value: 120.5 }]);
    expect(sqls(repo).some((s) => RAW.test(s))).toBe(false);
    const cagg = repo.query.mock.calls.find((c: unknown[]) => (c[0] as string).includes('transactions_1m'));
    expect(cagg[1].slice(2).map((d: Date) => d.toISOString()))
      .toEqual(['2026-08-01T10:05:30.000Z', '2026-08-01T10:50:00.000Z']);
  });

  it('prints peak throughput as unknown, not zero, once the aggregates are gone too', async () => {
    const repo = repoAnswering((sql) => {
      if (sql.includes('GROUPING SETS')) return [{ scenario: null, is_overall: 1, p95_ms: '400', p99_ms: '500' }];
      if (sql.includes('workload_apdex_thresholds')) {
        return [{ transaction_name: 'a', scenario_name: 's', total: '100', pass: '100', fail: '0', avg_ms: '100',
          p95_ms: '200', p99_ms: '300', active_threshold: '500', satisfied: '100', tolerating: '0' }];
      }
      return [];
    });
    const svc = new ReportDataFetcherService(repo, authz, {} as any);

    const apdex = await svc.getApdexDataFromDatabase(purgedRun, 500, false, '', []);

    expect(apdex!.overall.peakTxnsPerSec).toBeNull();
    expect(apdex!.scenarios.s!.summary.peakReqsPerSec).toBeNull();
  });

  it('draws no chart when another run of the same system and environment overlapped this one', async () => {
    // The aggregate cannot tell the two apart, so a chart would average both runs together.
    const repo = repoAnswering((sql) => {
      if (sql.includes('test_run_transaction_stats')) {
        return [{ transaction_name: 'login', avg_ms: '110', p95_ms: '200', p99_ms: '300', pass: '95', fail: '5', total: '100' }];
      }
      if (sql.includes('FROM test_runs o')) return [{ '?column?': 1 }];
      return [];
    });
    const svc = new ReportDataFetcherService(repo, authz, {} as any);

    const data = await svc.getScenarioDataFromDatabase(purgedRun, 'checkout', '', []);

    expect(data!.transactions).toHaveLength(1);
    expect(data!.timeSeries).toEqual([]);
    expect(sqls(repo).some((x) => x.includes('transactions_1m'))).toBe(false);
    const probe = repo.query.mock.calls.find((c: unknown[]) => (c[0] as string).includes('FROM test_runs o'));
    expect(probe[1].slice(0, 3)).toEqual(['sut-1', 'acc', 'run-1']);
    // By system NAME: the aggregate cannot tell another organization's same-named system apart.
    expect(probe[0]).toContain('mine.name = os.name');
  });

  it('lists scenarios from the rollup', async () => {
    const repo = repoAnswering(() => [{ scenario_name: 'checkout' }]);
    const svc = new ReportDataFetcherService(repo, authz, {} as any);

    expect(await svc.listScenarioNames(purgedRun, '', [])).toEqual(['checkout']);
    expect(sqls(repo)[0]).toContain('test_run_transaction_stats');
  });

  it('rolls the run-wide scalars up from the stored digests', async () => {
    const repo = repoAnswering((sql) => (sql.includes('samples_purged_at')
      ? [{ purged: true }]
      : [{ avg: '110', p90: '180', p95: '220', p99: '300', pass: '980', fail: '20' }]));
    const svc = new ReportDataFetcherService(repo, authz, {} as any);

    const s = await svc.getAggregatedScalars('run-1', '', []);

    expect(s).toEqual({ avg: 110, p90: 180, p95: 220, p99: 300, pass: 980, fail: 20 });
    expect(sqls(repo)[1]).toContain('rollup(s.pct_agg)');
    expect(sqls(repo).some((x) => RAW.test(x))).toBe(false);
  });

  it('scores Apdex from the rollup, with the same weighting as the raw path', async () => {
    const repo = repoAnswering((sql) => {
      if (sql.includes('GROUPING SETS')) return [{ scenario: null, is_overall: 1, p95_ms: '400', p99_ms: '500' }];
      if (sql.includes('workload_apdex_thresholds')) {
        return [
          { transaction_name: 'a', scenario_name: 's', total: '100', pass: '100', fail: '0', avg_ms: '100', p95_ms: '200', p99_ms: '300', active_threshold: '500', satisfied: '100', tolerating: '0' },
          { transaction_name: 'b', scenario_name: 's', total: '100', pass: '90', fail: '10', avg_ms: '900', p95_ms: '1500', p99_ms: '1900', active_threshold: '500', satisfied: '0', tolerating: '100' },
        ];
      }
      if (sql.includes('FROM test_runs tr') && sql.includes('ramp_up')) {
        return [{ start_time: '2026-08-01T10:00:00Z', end_time: '2026-08-01T11:00:00Z', ramp_up: 0, ramp_down: 0 }];
      }
      return [];
    });
    const svc = new ReportDataFetcherService(repo, authz, {} as any);

    const apdex = await svc.getApdexDataFromDatabase(purgedRun, 500, true, '', []);

    expect(apdex!.overall.apdex).toBeCloseTo(0.75);
    expect(apdex!.overall.p95Ms).toBe(400);
    expect(apdex!.overall.failedCount).toBe(10);
    const rollupCall = repo.query.mock.calls.find((c: unknown[]) => (c[0] as string).includes('workload_apdex_thresholds'));
    expect(rollupCall[0]).toContain('approx_percentile_rank');
    expect(rollupCall[1][1]).toBe(true); // ramp_up_excluded follows the toggle
    expect(sqls(repo).some((s) => /FROM transactions t\b/.test(s))).toBe(false);
  });

  it('reads only the purged side of a baseline comparison from the rollup', async () => {
    const repo = repoAnswering((sql, params) => {
      if (sql.includes('samples_purged_at')) return [{ purged: params[0] === 'base' }];
      if (sql.includes('FROM test_runs tr')) {
        return [{ start_time: '2026-08-01T10:00:00Z', end_time: '2026-08-01T11:00:00Z', ramp_up: 0, ramp_down: 0 }];
      }
      if (sql.includes('test_run_transaction_stats')) {
        return [{ test_run_id: 'base', scenario_name: 'checkout', transaction_name: 'login', avg_ms: '100', p90_ms: null, p95_ms: '200', p99_ms: '250' }];
      }
      if (sql.includes('FROM transactions txn')) {
        return [{ test_run_id: 'cur', scenario_name: 'checkout', transaction_name: 'login', avg_ms: '110', p90_ms: null, p95_ms: '220', p99_ms: '300' }];
      }
      return [];
    });
    const svc = new ReportDataFetcherService(repo, authz, {} as any);

    const data = await svc.getBaselineRunComparison('cur', 'base', 'performance-metrics',
      { metrics: ['avg'], userId: '', roles: [] });

    expect(data!.rows[0]!.metrics[0]).toMatchObject({ current: 110, baseline: 100 });
    const raw = repo.query.mock.calls.find((c: unknown[]) => (c[0] as string).includes('FROM transactions txn'));
    expect(raw[1][0]).toEqual(['cur']);
    const rollup = repo.query.mock.calls.find((c: unknown[]) => (c[0] as string).includes('test_run_transaction_stats'));
    expect(rollup[1][0]).toEqual(['base']);
    // The raw read's window is the raw run's alone: the purged baseline's months-old window
    // would only add chunk locks.
    const windowReads = repo.query.mock.calls.filter((c: unknown[]) =>
      (c[0] as string).includes('FROM test_runs tr') && (c[0] as string).includes('ramp_up'));
    expect(windowReads.map((c: unknown[]) => (c[1] as unknown[])[0])).toEqual(['cur']);
  });

  it('skips the controller-chain scan, leaving the request tables flat', async () => {
    const repo = repoAnswering((sql) => (sql.includes('samples_purged_at') ? [{ purged: true }] : []));
    const svc = new ReportDataFetcherService(repo, authz, {} as any);

    expect((await svc.getSamplerControllerChains('run-1', ['login'], '', [])).size).toBe(0);
    expect(sqls(repo).some((s) => s.includes('requests_raw'))).toBe(false);
  });
});
