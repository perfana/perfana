import { ReportDataFetcherService } from './report-data-fetcher.service';

const authzStub = {} as any;

const runRow = (id: string, start: string) => ({
  test_run_id: id,
  start_time: start,
  end_time: start,
  application_release: 'v1',
  duration: '600',
  consolidated_result: { meetsRequirement: true, adaptTestRunOK: true },
  annotations: ['note'],
});

/**
 * The per-run transaction stats are a second, time-bounded query now — they used to be
 * a LATERAL correlated to `tr.test_run_id`, which locked every chunk (#674).
 */
const statRow = (id: string) => ({
  test_run_id: id,
  avg_ms: '100',
  p95_ms: '200',
  p99_ms: '300',
  error_rate: '0',
  total_transactions: '10',
});

describe('ReportDataFetcherService trend window', () => {
  it('starts the window at ADAPT\'s most recent change point', async () => {
    const dataSource = {
      // change_point lookup for the run's control group
      query: jest.fn().mockResolvedValue([{ test_run_id: 'run-005' }]),
    };
    const repo = {
      query: jest.fn()
        .mockResolvedValueOnce([{ start_time: '2026-08-14T07:50:20.413Z' }]) // the change-point run
        .mockResolvedValueOnce([runRow('run-009', '2026-08-18T10:00:00Z'), runRow('run-008', '2026-08-17T10:00:00Z')])
        .mockResolvedValueOnce([statRow('run-009'), statRow('run-008')]),
    } as any;
    const svc = new ReportDataFetcherService(repo, authzStub, dataSource as any);

    const data = await svc.getTrendsData(
      { testRunId: 'run-009', systemUnderTestId: 's', testEnvironment: 'acc', workload: 'load', startTime: new Date() } as never,
      10, '', [], 'changepoint',
    );

    // The runs query is floored at the change-point run's start time — bound as a
    // parameter, never interpolated into the SQL text
    const [runsSql, runsParams] = repo.query.mock.calls[1]!;
    expect(runsSql).toContain('AND tr.start_time >= $5');
    expect(runsSql).not.toContain('2026-08-14');
    expect(runsParams[4]).toEqual(new Date('2026-08-14T07:50:20.413Z'));
    expect(data!.currentRun.testRunId).toBe('run-009');
    expect(data!.currentRun.annotations).toEqual(['note']);
    expect(data!.currentRun.avgMs).toBe(100);

    // Both runs have rollup rows, so the stats come from the rollup and raw is never read.
    const [statsSql, statsParams] = repo.query.mock.calls[2]!;
    expect(statsSql).toContain('FROM test_run_transaction_stats s');
    expect(statsSql).toContain('s.ramp_up_excluded = false');
    expect(statsSql).not.toMatch(/FROM\s+transactions\b/);
    expect(statsParams).toEqual([['run-009', 'run-008']]);
    expect(repo.query).toHaveBeenCalledTimes(3);
  });

  it('reads raw transactions, bounded, only for the runs the rollup has no rows for', async () => {
    const dataSource = { query: jest.fn().mockResolvedValue([]) };
    const repo = {
      query: jest.fn()
        .mockResolvedValueOnce([runRow('run-009', '2026-08-18T10:00:00Z'), runRow('run-008', '2026-08-17T10:00:00Z')])
        .mockResolvedValueOnce([statRow('run-009')]) // rollup: run-008 was never rolled up
        .mockResolvedValueOnce([{ ...statRow('run-008'), avg_ms: '150' }]),
    } as any;
    const svc = new ReportDataFetcherService(repo, authzStub, dataSource as any);

    const data = await svc.getTrendsData(
      { testRunId: 'run-009', systemUnderTestId: 's', testEnvironment: 'acc', workload: 'load', startTime: new Date() } as never,
      10, '', [],
    );

    const [rawSql, rawParams] = repo.query.mock.calls[2]!;
    expect(rawSql).toMatch(/FROM\s+transactions\s+t\b/);
    expect(rawSql).toContain('t.test_run_id = ANY($1)');
    expect(rawSql).toContain('t.time >= $2');
    expect(rawParams[0]).toEqual(['run-008']);
    expect(rawParams[1]).toBeInstanceOf(Date);
    expect(data!.currentRun.avgMs).toBe(100);
    expect(data!.previousRuns[0]!.avgMs).toBe(150);
  });

  it('falls back to the run count when no change point has been recorded', async () => {
    const dataSource = { query: jest.fn().mockResolvedValue([]) };  // no control group / no change point
    const repo = {
      query: jest.fn().mockResolvedValue([runRow('run-009', '2026-08-18T10:00:00Z'), runRow('run-008', '2026-08-17T10:00:00Z')]),
    } as any;
    const svc = new ReportDataFetcherService(repo, authzStub, dataSource as any);

    await svc.getTrendsData(
      { testRunId: 'run-009', systemUnderTestId: 's', testEnvironment: 'acc', workload: 'load', startTime: new Date() } as never,
      5, '', [], 'changepoint',
    );

    // No floor, and the run count still caps the window (5 + the anchor run)
    const runsSql = repo.query.mock.calls[0]![0] as string;
    expect(runsSql).not.toContain('AND tr.start_time >=');
    expect(runsSql).toContain('LIMIT 6');
  });

  it('pins the window to a chosen run', async () => {
    const dataSource = { query: jest.fn() };
    const repo = {
      query: jest.fn()
        .mockResolvedValueOnce([{ start_time: '2026-08-01T00:00:00Z' }])
        .mockResolvedValueOnce([runRow('run-009', '2026-08-18T10:00:00Z'), runRow('run-008', '2026-08-17T10:00:00Z')])
        .mockResolvedValueOnce([statRow('run-009'), statRow('run-008')]),
    } as any;
    const svc = new ReportDataFetcherService(repo, authzStub, dataSource as any);

    await svc.getTrendsData(
      { testRunId: 'run-009', systemUnderTestId: 's', testEnvironment: 'acc', workload: 'load', startTime: new Date() } as never,
      10, '', [], 'run-000',
    );

    // A pinned run needs no change-point lookup at all
    expect(dataSource.query).not.toHaveBeenCalled();
    const [pinnedSql, pinnedParams] = repo.query.mock.calls[1]!;
    expect(pinnedSql).toContain('AND tr.start_time >= $5');
    expect(pinnedParams[4]).toEqual(new Date('2026-08-01T00:00:00Z'));
  });
});

describe('ReportDataFetcherService.getMetricTrends', () => {
  it('answers URL panels from the sampler rollup and the aggregate from the run-wide rollup', async () => {
    const statsRows = [
      { test_run_id: 'r1', dashboard_label: 'Perf', panel_title: 'Transaction RT Avg', panel_id: 101, metric_name: 'T01', unit: 'ms', source_type: 'performance_test', mean: 100, q95: 200, q99: 300 },
      { test_run_id: 'r2', dashboard_label: 'Perf', panel_title: 'Transaction RT Avg', panel_id: 101, metric_name: 'T01', unit: 'ms', source_type: 'performance_test', mean: 110, q95: 210, q99: 310 },
    ];
    const dataSource = { query: jest.fn().mockResolvedValue(statsRows) };
    const repo = {
      query: jest.fn()
        // URL rollup for both runs
        .mockResolvedValueOnce([
          { test_run_id: 'r1', normalized_url: '/checkout', avg_response_time: '120', p95: '200', p99: '300', avg_latency: '10', avg_connect_time: '5', error_percentage: '1', throughput: '9' },
          { test_run_id: 'r2', normalized_url: '/checkout', avg_response_time: '150', p95: '250', p99: '350', avg_latency: '12', avg_connect_time: '6', error_percentage: '2', throughput: '8' },
        ])
        // run-wide transaction aggregate per run, from the rollup tables
        .mockResolvedValueOnce([
          { test_run_id: 'r1', value: '100' },
          { test_run_id: 'r2', value: '130' },
        ]),
    } as any;
    const svc = new ReportDataFetcherService(repo, authzStub, dataSource as any);

    const series = await svc.getMetricTrends(['r1', 'r2'], [
      { dashboardLabel: 'Perf', panelId: 101, metricNames: ['T01', 'All aggregated'] },
      { dashboardLabel: 'Perf', panelId: 210 },  // URL RT
    ]);

    const byName = Object.fromEntries(series.map((s) => [s.metricName, s]));
    // Stored per-series row, renamed to the spelled-out panel
    expect(byName['T01']!.panelTitle).toBe('Transaction Response Times');
    expect(byName['T01']!.valuesByRun).toEqual({ r1: 100, r2: 110 });
    // URL series comes from the sampler rollup, not the statistics
    expect(byName['/checkout']!.panelTitle).toBe('URL Response Times');
    expect(byName['/checkout']!.valuesByRun).toEqual({ r1: 120, r2: 150 });
    // The aggregate is the whole run rolled up, per run
    expect(byName['All aggregated']!.valuesByRun).toEqual({ r1: 100, r2: 130 });
  });

  it('keeps the RT percentile panels of one transaction apart — a trends preset draws them as separate lines', async () => {
    // The bug this guards: rows were keyed on the DISPLAY title, and perfPanelTitle folds
    // panels 101-104 into one, so RT Avg and RT P95 of the same transaction merged into one
    // series whose per-run value was whichever row came last.
    const dataSource = { query: jest.fn().mockResolvedValue([
      { test_run_id: 'r1', dashboard_label: 'Perf', panel_title: 'Transaction RT Avg', panel_id: 101, metric_name: 'T01', unit: 'ms', source_type: 'performance_test', mean: 100 },
      { test_run_id: 'r1', dashboard_label: 'Perf', panel_title: 'Transaction RT P95', panel_id: 103, metric_name: 'T01', unit: 'ms', source_type: 'performance_test', mean: 400 },
    ]) };
    const repo = { query: jest.fn().mockResolvedValue([]) } as any;
    const svc = new ReportDataFetcherService(repo, authzStub, dataSource as any);

    const series = await svc.getMetricTrends(['r1'], [
      { dashboardLabel: 'Perf', panelId: 101, metricNames: ['T01'] },
      { dashboardLabel: 'Perf', panelId: 103, metricNames: ['T01'] },
    ]);

    expect(series.map((s) => s.valuesByRun.r1).sort()).toEqual([100, 400]);
  });

  it('renames response-time panels for performance metrics only — panel ids collide across sources', async () => {
    const rows = [
      // Same panel id, different sources: only the perf-test one is renamed
      { test_run_id: 'r1', dashboard_label: 'Perf', panel_title: 'Transaction RT Avg', panel_id: 101, metric_name: 'T01', unit: 'ms', source_type: 'performance_test', mean: 1, q95: 1, q99: 1 },
      { test_run_id: 'r1', dashboard_label: 'JVM', panel_title: 'Heap used', panel_id: 101, metric_name: 'used', unit: 'bytes', source_type: 'grafana', mean: 2, q95: 2, q99: 2 },
    ];
    const dataSource = { query: jest.fn().mockResolvedValue(rows) };
    const svc = new ReportDataFetcherService({ query: jest.fn() } as any, authzStub, dataSource as any);

    const series = await svc.getMetricTrends(['r1'], [
      { dashboardLabel: 'Perf' }, { dashboardLabel: 'JVM' },
    ]);

    const titles = Object.fromEntries(series.map((s) => [s.dashboardLabel, s.panelTitle]));
    expect(titles['Perf']).toBe('Transaction Response Times');
    expect(titles['JVM']).toBe('Heap used');
  });

  it('plots the Trends card\'s other statistics from their own columns, and rolls the aggregate up as avg', async () => {
    // A trends preset can ask for max/min/last/q50/q90, which only ds_metric_statistics
    // holds. The run-wide aggregate path knows avg/p95/p99 only, so it falls back to avg
    // rather than answering a "max" preset with a p95.
    const rows = [
      { test_run_id: 'r1', dashboard_label: 'JVM', panel_title: 'Heap', panel_id: 7, metric_name: 'used', unit: 'bytes', source_type: 'grafana',
        mean: 1, q95: 2, q99: 3, max_value: 9, min_value: 0, last_value: 5, median: 4, q90: 6 },
      { test_run_id: 'r1', dashboard_label: 'Perf', panel_title: 'Transaction RT Avg', panel_id: 101, metric_name: 'T01', unit: 'ms', source_type: 'performance_test',
        mean: 100, q95: 200, q99: 300, max_value: 900, min_value: 10, last_value: 150, median: 120, q90: 180 },
    ];
    const dataSource = { query: jest.fn().mockResolvedValue(rows) };
    const repo = {
      query: jest.fn().mockResolvedValue([{ test_run_id: 'r1', value: '100' }]),
    } as any;
    const svc = new ReportDataFetcherService(repo, authzStub, dataSource as any);

    const selections = [
      { dashboardLabel: 'JVM', panelId: 7, metricNames: ['used'] },
      { dashboardLabel: 'Perf', panelId: 101, metricNames: ['All aggregated'] },
    ];
    const byName = async (stat: Parameters<typeof svc.getMetricTrends>[2]) =>
      Object.fromEntries((await svc.getMetricTrends(['r1'], selections, stat)).map((s) => [s.metricName, s.valuesByRun.r1]));

    expect((await byName('max')).used).toBe(9);
    expect((await byName('last')).used).toBe(5);
    expect((await byName('q50')).used).toBe(4);
    expect((await byName('q90')).used).toBe(6);
    expect((await byName('min')).used).toBe(0);
    // The aggregate rolled up as avg for every one of them: the rollup query asked for the mean
    expect((await byName('max'))['All aggregated']).toBe(100);
    expect(repo.query).toHaveBeenCalledTimes(6);
    for (const [sql] of repo.query.mock.calls) expect(sql).toContain('mean(pct_agg)');
    expect(dataSource.query).toHaveBeenCalledTimes(6);
    expect(String(dataSource.query.mock.calls[0]![0])).toContain('s.max_value, s.min_value, s.last_value, s.median, s.q90');
  });

  it('returns nothing when the section selected nothing', async () => {
    const dataSource = { query: jest.fn() };
    const repo = { query: jest.fn() } as any;
    const svc = new ReportDataFetcherService(repo, authzStub, dataSource as any);

    expect(await svc.getMetricTrends(['r1'], [])).toEqual([]);
    expect(dataSource.query).not.toHaveBeenCalled();
  });

  it('applies the run count as well as the change-point floor', async () => {
    // The floor used to replace the run count with a flat 51. That was survivable
    // while a floor required an explicit choice; once the change-point window
    // became the default it made every template's configured run count dead and
    // quietly pulled up to 50 runs through the percentile aggregate.
    const dataSource = { query: jest.fn().mockResolvedValue([{ test_run_id: 'run-005' }]) };
    const repo = {
      query: jest.fn()
        .mockResolvedValueOnce([{ start_time: '2026-08-14T07:50:20.413Z' }])
        .mockResolvedValueOnce([runRow('run-009', '2026-08-18T10:00:00Z')])
        .mockResolvedValueOnce([statRow('run-009')]),
    } as any;
    const svc = new ReportDataFetcherService(repo, authzStub, dataSource as any);

    await svc.getTrendsData(
      { testRunId: 'run-009', systemUnderTestId: 's', testEnvironment: 'e', workload: 'w', startTime: new Date('2026-08-18T10:00:00Z') } as any,
      10, '', [], 'changepoint',
    );

    // The windowed query is the second repo call; the first resolved the floor.
    const windowedSql = repo.query.mock.calls[1][0] as string;
    expect(windowedSql).toContain('LIMIT 11');
    expect(windowedSql).not.toContain('LIMIT 51');
    // ...and the floor is still applied.
    expect(windowedSql).toContain('tr.start_time >=');
  });
});
describe('ReportDataFetcherService.getTrendRunWindow', () => {
  it('returns the window oldest-first and puts the floor after the org ids', async () => {
    // The renderer draws x = run index, so the order IS the chart; and the floor placeholder
    // must land past the org filter's parameters or it binds to the wrong value.
    const repo = { query: jest.fn()
      // resolveTrendWindowStart's pinned-run lookup
      .mockResolvedValueOnce([{ start_time: '2026-09-01T00:00:00Z' }])
      // the window, newest first as the query orders it
      .mockResolvedValueOnce([
        { test_run_id: 'r3', start_time: '2026-09-14T05:00:00Z' },
        { test_run_id: 'r1', start_time: '2026-09-10T05:00:00Z' },
      ]) } as any;
    const authz = { isGlobalAdmin: () => false, getAccessibleOrganizations: jest.fn().mockResolvedValue(['org-1']) } as any;
    const svc = new ReportDataFetcherService(repo, authz, { query: jest.fn() } as any);

    const runs = await svc.getTrendRunWindow(
      { systemUnderTestId: 'sut', testEnvironment: 'acc', workload: 'load', startTime: new Date('2026-09-14T05:00:00Z') } as any,
      10, 'user-1', ['user'], 'r0',
    );

    expect(runs.map((r) => r.testRunId)).toEqual(['r1', 'r3']);
    const [sql, params] = repo.query.mock.calls[1];
    expect(sql).not.toContain('PERCENTILE_CONT');
    expect(params.slice(0, 4)).toEqual(['sut', 'acc', 'load', new Date('2026-09-14T05:00:00Z')]);
    // org ids at $5.., the floor last
    expect(params[params.length - 1]).toEqual(new Date('2026-09-01T00:00:00Z'));
    expect(sql).toContain(`$${params.length}`);
  });
});
