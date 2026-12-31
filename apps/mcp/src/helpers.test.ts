import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  diffConfigs,
  buildComparison,
  buildPerformanceRanking,
  analysisWindowSeconds,
  buildErrorAnalysis,
  buildAvailableMetrics,
  AVAILABLE_METRICS_MAX_CHARS,
  pctChange,
  regression,
  buildAdaptSummary,
  buildBaselineSummary,
  buildTrendSummary,
  buildSloSummary,
  summarizeRecentRun,
  toText,
  buildTrackedRegressionsPage,
  trimTraceComparison,
} from './helpers.js';
import type { TransactionStats } from './helpers.js';
import type { AvailablePanel } from './perfana-client.js';

// ─── pctChange ───────────────────────────────────────────────────────────────

describe('pctChange', () => {
  it('returns 0 when base is 0', () => {
    assert.equal(pctChange(0, 100), 0);
  });

  it('calculates positive change', () => {
    assert.equal(pctChange(100, 120), 20);
  });

  it('calculates negative change', () => {
    assert.equal(pctChange(100, 80), -20);
  });

  it('returns 0 for no change', () => {
    assert.equal(pctChange(100, 100), 0);
  });

  it('rounds to one decimal', () => {
    assert.equal(pctChange(100, 133), 33);
    assert.equal(pctChange(3, 4), 33.3);
  });
});

// ─── regression ──────────────────────────────────────────────────────────────

describe('regression', () => {
  it('returns regression when p95 increase > 20%', () => {
    assert.equal(regression(25, 0), 'regression');
  });

  it('returns regression when apdex drops > 0.05', () => {
    assert.equal(regression(0, -0.1), 'regression');
  });

  it('returns improvement when p95 decrease > 10%', () => {
    assert.equal(regression(-15, 0), 'improvement');
  });

  it('returns improvement when apdex improves > 0.05', () => {
    assert.equal(regression(0, 0.1), 'improvement');
  });

  it('returns stable for small changes', () => {
    assert.equal(regression(5, -0.01), 'stable');
  });

  it('regression takes precedence over improvement thresholds', () => {
    assert.equal(regression(25, 0.1), 'regression');
  });
});

// ─── diffConfigs ─────────────────────────────────────────────────────────────

describe('diffConfigs', () => {
  it('detects added keys', () => {
    const current = [{ key: 'threads', value: '10' }];
    const baseline: typeof current = [];
    const diff = diffConfigs(current, baseline);

    assert.equal(diff.added.length, 1);
    assert.equal(diff.added[0].key, 'threads');
    assert.equal(diff.removed.length, 0);
    assert.equal(diff.changed.length, 0);
    assert.equal(diff.unchanged, 0);
  });

  it('detects removed keys', () => {
    const current: { key: string; value: string }[] = [];
    const baseline = [{ key: 'threads', value: '10' }];
    const diff = diffConfigs(current, baseline);

    assert.equal(diff.removed.length, 1);
    assert.equal(diff.removed[0].key, 'threads');
    assert.equal(diff.added.length, 0);
  });

  it('detects changed values', () => {
    const current = [{ key: 'threads', value: '20' }];
    const baseline = [{ key: 'threads', value: '10' }];
    const diff = diffConfigs(current, baseline);

    assert.equal(diff.changed.length, 1);
    assert.equal(diff.changed[0].baseline, '10');
    assert.equal(diff.changed[0].current, '20');
  });

  it('counts unchanged keys', () => {
    const current = [{ key: 'threads', value: '10' }];
    const baseline = [{ key: 'threads', value: '10' }];
    const diff = diffConfigs(current, baseline);

    assert.equal(diff.unchanged, 1);
    assert.equal(diff.added.length, 0);
    assert.equal(diff.removed.length, 0);
    assert.equal(diff.changed.length, 0);
  });

  it('handles a mix of added, removed, changed, and unchanged', () => {
    const baseline = [
      { key: 'threads', value: '10' },
      { key: 'pool_size', value: '5' },
      { key: 'timeout', value: '30' },
    ];
    const current = [
      { key: 'threads', value: '10' },
      { key: 'pool_size', value: '10' },
      { key: 'retries', value: '3' },
    ];
    const diff = diffConfigs(current, baseline);

    assert.equal(diff.unchanged, 1);
    assert.equal(diff.changed.length, 1);
    assert.equal(diff.added.length, 1);
    assert.equal(diff.removed.length, 1);
    assert.equal(diff.removed[0].key, 'timeout');
    assert.equal(diff.added[0].key, 'retries');
  });

  it('preserves category in output', () => {
    const current = [{ key: 'jvm.heap', value: '2g', category: 'jvm' }];
    const baseline: typeof current = [];
    const diff = diffConfigs(current, baseline);

    assert.equal(diff.added[0].category, 'jvm');
  });

  it('handles empty inputs', () => {
    const diff = diffConfigs([], []);
    assert.equal(diff.added.length, 0);
    assert.equal(diff.removed.length, 0);
    assert.equal(diff.changed.length, 0);
    assert.equal(diff.unchanged, 0);
  });
});

// ─── buildComparison ─────────────────────────────────────────────────────────

function makeTxnStats(overrides: Partial<TransactionStats> = {}): TransactionStats {
  return {
    transaction_name: '/api/checkout',
    scenario_name: 'default',
    avg_response_time: 100,
    p95_response_time: 200,
    p99_response_time: 300,
    passed_count: 990,
    failed_count: 10,
    total_count: 1000,
    ranking: 1,
    apdex_score: 0.9,
    active_threshold: 500,
    ...overrides,
  };
}

describe('buildComparison', () => {
  it('marks new transactions (in current but not baseline)', () => {
    const current = [makeTxnStats({ transaction_name: '/api/new' })];
    const baseline: TransactionStats[] = [];
    const result = buildComparison(current, baseline);

    assert.equal(result.length, 1);
    assert.equal(result[0].status, 'new');
    assert.deepEqual(result[0].current, current[0]);
  });

  it('detects regression when p95 increases > 20%', () => {
    const baseline = [makeTxnStats({ p95_response_time: 100 })];
    const current = [makeTxnStats({ p95_response_time: 130 })];
    const result = buildComparison(current, baseline);

    assert.equal(result[0].status, 'regression');
    assert.equal(result[0].p95!.changePct, 30);
  });

  it('detects regression when apdex drops significantly', () => {
    const baseline = [makeTxnStats({ apdex_score: 0.95 })];
    const current = [makeTxnStats({ apdex_score: 0.85 })];
    const result = buildComparison(current, baseline);

    assert.equal(result[0].status, 'regression');
  });

  it('detects improvement when p95 decreases > 10%', () => {
    const baseline = [makeTxnStats({ p95_response_time: 200 })];
    const current = [makeTxnStats({ p95_response_time: 170 })];
    const result = buildComparison(current, baseline);

    assert.equal(result[0].status, 'improvement');
  });

  it('returns stable for small changes', () => {
    const baseline = [makeTxnStats({ p95_response_time: 200, apdex_score: 0.9 })];
    const current = [makeTxnStats({ p95_response_time: 205, apdex_score: 0.89 })];
    const result = buildComparison(current, baseline);

    assert.equal(result[0].status, 'stable');
  });

  it('handles null apdex_score safely', () => {
    const baseline = [makeTxnStats({ apdex_score: null as unknown as number })];
    const current = [makeTxnStats({ apdex_score: null as unknown as number })];
    const result = buildComparison(current, baseline);

    assert.equal(result[0].apdex!.delta, 0);
  });

  it('compares multiple transactions', () => {
    const baseline = [
      makeTxnStats({ transaction_name: '/api/a', p95_response_time: 100 }),
      makeTxnStats({ transaction_name: '/api/b', p95_response_time: 200 }),
    ];
    const current = [
      makeTxnStats({ transaction_name: '/api/a', p95_response_time: 130 }),
      makeTxnStats({ transaction_name: '/api/b', p95_response_time: 170 }),
    ];
    const result = buildComparison(current, baseline);

    assert.equal(result.length, 2);
    assert.equal(result[0].status, 'regression');
    assert.equal(result[1].status, 'improvement');
  });

  it('includes error rate comparison', () => {
    const baseline = [makeTxnStats({ failed_count: 10, total_count: 1000 })];
    const current = [makeTxnStats({ failed_count: 20, total_count: 1000 })];
    const result = buildComparison(current, baseline);

    assert.equal(result[0].errors!.changePct, 100); // doubled
  });
});

// ─── analysisWindowSeconds ───────────────────────────────────────────────────

// Value: protects=get_performance_rankings divides analysis-window counts by the analysis window,
// not the whole run; fails_when=the tool goes back to run.duration or drops the ramp-down;
// why_new=no test covered the divisor; seam=none; no_claim=the API's own window is not exercised.
describe('analysisWindowSeconds', () => {
  // A 1000 s run with 100 s ramp-up and 300 s ramp-down.
  const run = {
    duration: 1000,
    start_time: '2026-01-01T10:00:00.000Z',
    end_time: '2026-01-01T10:16:40.000Z',
    analysis_start_offset: 100,
    analysis_end_offset: 300,
  };

  it('leaves both offsets out of a completed run', () => {
    assert.equal(analysisWindowSeconds(run), 600);
  });

  it('keeps the whole run when the offsets do not fit it', () => {
    assert.equal(analysisWindowSeconds({ ...run, analysis_end_offset: 950 }), 1000);
  });

  it('leaves the ramp-down in for a run with no end yet', () => {
    assert.equal(analysisWindowSeconds({ ...run, end_time: null }), 900);
  });

  it('reads the whole run when duration leaves nothing after the offsets', () => {
    assert.equal(analysisWindowSeconds({ ...run, duration: 350 }), 350);
  });

  it('falls back to duration_seconds and reads missing offsets as none', () => {
    assert.equal(analysisWindowSeconds({ duration: null, duration_seconds: 500, start_time: run.start_time, end_time: null }), 500);
  });
});

// ─── buildPerformanceRanking ─────────────────────────────────────────────────

describe('buildPerformanceRanking', () => {
  const transactions: TransactionStats[] = [
    makeTxnStats({ transaction_name: 'fast', avg_response_time: 50, total_count: 100, failed_count: 0 }),
    makeTxnStats({ transaction_name: 'slow', avg_response_time: 500, total_count: 50, failed_count: 5 }),
    makeTxnStats({ transaction_name: 'medium', avg_response_time: 200, total_count: 200, failed_count: 2 }),
  ];

  it('ranks by slowest', () => {
    const result = buildPerformanceRanking(transactions, 300, 'slowest', 10);
    assert.equal(result.items[0].transaction_name, 'slow');
    assert.equal(result.items[0].rank, 1);
    assert.equal(result.items.length, 3);
  });

  it('ranks by highest_impact', () => {
    const result = buildPerformanceRanking(transactions, 300, 'highest_impact', 10);
    // medium: 200*200=40000, slow: 500*50=25000, fast: 50*100=5000
    assert.equal(result.items[0].transaction_name, 'medium');
  });

  it('ranks by highest_error_rate', () => {
    const result = buildPerformanceRanking(transactions, 300, 'highest_error_rate', 10);
    // slow: 5/50=10%, medium: 2/200=1%, fast: 0%
    assert.equal(result.items[0].transaction_name, 'slow');
  });

  it('ranks by highest_throughput', () => {
    const result = buildPerformanceRanking(transactions, 300, 'highest_throughput', 10);
    // medium: 200/300=0.67, fast: 100/300=0.33, slow: 50/300=0.17
    assert.equal(result.items[0].transaction_name, 'medium');
  });

  it('respects limit', () => {
    const result = buildPerformanceRanking(transactions, 300, 'slowest', 2);
    assert.equal(result.items.length, 2);
  });

  it('reports totalTransactions', () => {
    const result = buildPerformanceRanking(transactions, 300, 'slowest', 10);
    assert.equal(result.totalTransactions, 3);
  });

  it('computes throughput from duration', () => {
    const result = buildPerformanceRanking(transactions, 100, 'highest_throughput', 1);
    // medium: 200/100 = 2.0
    assert.equal(result.items[0].throughput_per_sec, 2);
  });
});

// ─── buildErrorAnalysis ──────────────────────────────────────────────────────

describe('buildErrorAnalysis', () => {
  it('assembles error analysis result', () => {
    const summary = {
      totalErrors: 10,
      uniqueResponseCodes: 2,
      transactionsWithErrors: 3,
      uniqueErrorUrls: 4,
      totalRequests: 1000,
      errorRate: 1.0,
    };
    const byCode = [
      { responseCode: '500', errorCount: 7, avgResponseTime: 200 },
      { responseCode: '404', errorCount: 3, avgResponseTime: 50 },
    ];
    const byTransaction = [
      { transactionName: 'T01', samplerName: 's1', url: '/api/a', responseCode: '500', errorCount: 5, avgResponseTime: 200 },
    ];

    const result = buildErrorAnalysis('run-1', summary, byCode, byTransaction);

    assert.equal(result.testRunId, 'run-1');
    assert.equal(result.summary.totalErrors, 10);
    assert.equal(result.errorsByCode.length, 2);
    assert.equal(result.topErrorsByTransaction.length, 1);
  });

  it('truncates transactions to 20', () => {
    const summary = {
      totalErrors: 100,
      uniqueResponseCodes: 1,
      transactionsWithErrors: 25,
      uniqueErrorUrls: 25,
      totalRequests: 10000,
      errorRate: 1.0,
    };
    const byTransaction = Array.from({ length: 25 }, (_, i) => ({
      transactionName: `T${i}`,
      samplerName: 's',
      url: `/api/${i}`,
      responseCode: '500',
      errorCount: 1,
      avgResponseTime: 100,
    }));

    const result = buildErrorAnalysis('run-1', summary, [], byTransaction);
    assert.equal(result.topErrorsByTransaction.length, 20);
  });
});

// ─── buildAdaptSummary: the ids an `adapt` comment anchor needs ─────────────

describe('buildAdaptSummary', () => {
  it('keeps applicationDashboardId and panelId on each regression and on the top metrics per dashboard', () => {
    const r = {
      applicationDashboardId: 'ad-1', panelId: 7, metric_name: 'order_confirmation_pdf_gen', dashboard: 'JVM', panel: 'Heap',
      unit: 'ms', current: 2, baseline: 1, change_pct: 2313, absolute_change: 1, conclusion: 'regression',
    };
    const out = buildAdaptSummary(
      { test_run_id: 't', conclusion: 'REGRESSION', updated_at: 'now', regressions: [r], improvements: [], differences: [] },
      { unresolvedCount: 0, totalTracked: 0 },
    );
    assert.equal(out.classifiedRegressions[0]!.applicationDashboardId, 'ad-1');
    assert.equal(out.classifiedRegressions[0]!.panelId, 7);
    // Listed above already, so not repeated per dashboard.
    assert.deepEqual(out.byDashboard[0]!.topMetrics, []);
    const cut = buildAdaptSummary(
      { test_run_id: 't', conclusion: 'REGRESSION', updated_at: 'now', regressions: [{ ...r, metric_name: 'larger', change_pct: 9999 }, r], improvements: [], differences: [] },
      { unresolvedCount: 0, totalTracked: 0 },
      { limit: 1 },
    );
    assert.equal(cut.byDashboard[0]!.regressionCount, 2);
    assert.deepEqual(cut.byDashboard[0]!.topMetrics, [{
      metric_name: 'order_confirmation_pdf_gen', change_pct: 2313, panel: 'Heap', applicationDashboardId: 'ad-1', panelId: 7,
    }]);
    assert.equal(out.truncated, undefined);
  });

  it('lists increases and decreases as unclassified changes, largest first, and leaves partial ones out', () => {
    const d = (metric_name: string, change_pct: number, conclusion: string) => ({
      metric_name, dashboard: 'Spring', panel: 'Requests', unit: 'req/s', current: 2, baseline: 1, change_pct, absolute_change: 1, conclusion,
    });
    const out = buildAdaptSummary(
      {
        test_run_id: 't', conclusion: 'OK', updated_at: 'now', regressions: [], improvements: [],
        differences: [d('GET /delay', 111, 'increase'), d('GET /db', -60, 'decrease'), d('GET /x', 500, 'partial increase'), d('p95', 300, 'partial regression')],
      },
      { unresolvedCount: 0, totalTracked: 0 },
    );
    assert.deepEqual(out.unclassifiedChanges.map(m => m.metric_name), ['GET /delay', 'GET /db']);
    assert.equal(out.truncated, undefined);
  });

  it('lists only the largest changes, counts all of them, and narrows to one dashboard on request', () => {
    const metric = (i: number, dashboard: string) => ({
      metric_name: `pod-${i}`, dashboard, panel: 'CPU', unit: '%', current: 2, baseline: 1,
      change_pct: i, absolute_change: 1, conclusion: 'regression',
    });
    const regressions = [
      ...Array.from({ length: 300 }, (_, i) => metric(i + 1, 'Kubernetes')),
      ...Array.from({ length: 40 }, (_, i) => metric(i + 1, 'JVM')),
    ];
    const run = { test_run_id: 't', conclusion: 'REGRESSION', updated_at: 'now', regressions, improvements: [], differences: [] };
    const tracked = { unresolvedCount: 0, totalTracked: 0 };

    const out = buildAdaptSummary(run, tracked);
    assert.equal(out.totalRegressions, 340);
    assert.equal(out.classifiedRegressions.length, 25);
    assert.equal(out.classifiedRegressions[0]!.change_pct, 300);
    assert.deepEqual(out.byDashboard.map(d => d.regressionCount), [300, 40]);
    assert.match(out.truncated!, /25 of 340 regressions/);
    assert.ok(out.hypotheses.length <= 20);

    const jvm = buildAdaptSummary(run, tracked, { dashboard: 'jvm', limit: 1000 });
    assert.equal(jvm.classifiedRegressions.length, 40);
    assert.ok(jvm.classifiedRegressions.every(r => r.dashboard === 'JVM'));
    assert.equal(jvm.truncated, undefined);
  });

  it('carries tracked regression counts only; the items are listed by get_tracked_regressions', () => {
    const out = buildAdaptSummary(
      { test_run_id: 't', conclusion: 'OK', updated_at: 'now', regressions: [], improvements: [], differences: [] },
      { unresolvedCount: 2, totalTracked: 500 },
    );
    assert.deepEqual(out.trackedRegressions, { unresolved: 2, total: 500 });
  });
});

// ─── buildTrackedRegressionsPage ─────────────────────────────────────────────

describe('buildTrackedRegressionsPage', () => {
  const item = (i: number, status: 'UNRESOLVED' | 'RESOLVED' | 'ACCEPTED') => ({
    id: `tr-${i}`, metricName: `m-${i}`, status, severity: 'high', percentageChange: i, unit: 'ms',
  });
  const regressions = [
    ...Array.from({ length: 30 }, (_, i) => item(i, 'UNRESOLVED')),
    item(100, 'RESOLVED'),
    item(101, 'ACCEPTED'),
  ];
  const tracked = { regressions, unresolvedCount: 30, totalTracked: 32 };

  it('lists unresolved items by default, a page at a time, and names the next offset', () => {
    const first = buildTrackedRegressionsPage('t', tracked);
    assert.equal(first.status, 'UNRESOLVED');
    assert.equal(first.returned, 20);
    assert.equal(first.matching, 30);
    assert.equal(first.unresolved, 30);
    assert.equal(first.total, 32);
    assert.match(first.truncated!, /Listed 20 of 30 unresolved tracked regressions\. Call again with offset 20/);

    const second = buildTrackedRegressionsPage('t', tracked, { offset: 20 });
    assert.equal(second.returned, 10);
    assert.equal(second.truncated, undefined);
    assert.equal(second.items[0]!.id, 'tr-20');
  });

  it('filters by status, and ALL lists everything', () => {
    assert.deepEqual(buildTrackedRegressionsPage('t', tracked, { status: 'RESOLVED' }).items.map(i => i.id), ['tr-100']);
    assert.equal(buildTrackedRegressionsPage('t', tracked, { status: 'ALL', limit: 100 }).matching, 32);
  });

  it('caps the page size', () => {
    assert.equal(buildTrackedRegressionsPage('t', tracked, { status: 'ALL', limit: 5000 }).returned, 32);
    assert.equal(buildTrackedRegressionsPage('t', tracked, { limit: 0 }).returned, 1);
  });
});

describe('trimTraceComparison', () => {
  type Comparison = Parameters<typeof trimTraceComparison>[0];
  const root = (spanName: string, share: number) => ({
    spanName, serviceName: 'svc', durationIncrease: 1, percentIncrease: 1, selfDurationIncrease: 1,
    isLikelyRootCause: share >= 50, confidence: 'high' as const, explanation: '',
    contributionToTotalIncrease: share, depth: 1,
  });
  const span = (spanName: string, durationChange: number) => ({
    spanName, serviceName: 'svc', currentAvgDuration: 0, baselineAvgDuration: 0, durationChange,
    durationChangePercent: 0, isNewSpan: false, isMissingSpan: false, depth: 1,
  });

  it('keeps the largest root causes by share of the extra time, and cuts every list to the limit', () => {
    const result = {
      summary: {},
      rootCauses: [root('small', 5), root('big', 70), root('mid', 20)],
      spanComparison: [span('faster', -4), span('slow', 9), span('slower', 30)],
      spanComposition: { newSpans: ['a', 'b', 'c'], missingSpans: [], commonSpans: [] },
      contentionAnalysis: [],
      errorAnalysis: { current: {}, baseline: {}, comparison: [], newErrors: [], resolvedErrors: [] },
    } as unknown as Comparison;

    const out = trimTraceComparison(result, 2);

    assert.deepEqual(out.rootCauses.map((r) => r.spanName), ['big', 'mid']);
    assert.deepEqual(out.slowedSpans.map((s) => s.spanName), ['slower', 'slow']);
    assert.deepEqual(out.spanComposition.newSpans, ['a', 'b']);
  });

  it('survives an error response that carries no lists', () => {
    const out = trimTraceComparison({ error: 'Analysis failed' } as unknown as Comparison);

    assert.deepEqual(out.rootCauses, []);
    assert.deepEqual(out.errors.newErrors, []);
    assert.equal(out.error, 'Analysis failed');
  });
});

// ─── buildAvailableMetrics ───────────────────────────────────────────────────

describe('buildAvailableMetrics', () => {
  const panel = (dashboard: string, title: string, id: number, names: string[]): AvailablePanel => ({
    dashboard_label: dashboard, panel_title: title, panel_id: id, unit: 'ms', metric_count: String(names.length),
    metric_names: names, application_dashboard_id: `id-${dashboard}`, application_dashboard_ids: [`id-${dashboard}`],
    source: 'grafana', metrics_source_id: null,
  });
  const series = (n: number, prefix = 'GET /employees/department') => Array.from({ length: n }, (_, i) => `${prefix}/${i}`);
  /** `d` dashboards of `p` panels of `n` series. */
  const many = (d: number, p: number, n: number) =>
    Array.from({ length: d }, (_, i) => Array.from({ length: p }, (_, j) => panel(`Dashboard ${i}`, `Panel ${j}`, j, series(n)))).flat();
  const small = [panel('JVM', 'Heap', 1, ['used', 'max']), panel('JVM', 'Threads', 2, ['live']), panel('Hikari', 'Connections', 1, ['active', 'max'])];

  it('returns every name of a small run, with no note', () => {
    const out = JSON.parse(buildAvailableMetrics(small));
    assert.equal(out.note, undefined);
    assert.deepEqual(out.dashboards[0], {
      dashboard_label: 'JVM',
      application_dashboard_id: 'id-JVM',
      panels: [
        { panel_title: 'Heap', panel_id: 1, unit: 'ms', metric_count: 2, metric_names: ['used', 'max'] },
        { panel_title: 'Threads', panel_id: 2, unit: 'ms', metric_count: 1, metric_names: ['live'] },
      ],
    });
  });

  it('stays under the limit at every size, and says it was shortened', () => {
    for (const rows of [many(2, 5, 60), many(5, 10, 100), many(20, 20, 20), many(300, 20, 5), many(3000, 1, 1)]) {
      const text = buildAvailableMetrics(rows);
      assert.ok(text.length <= AVAILABLE_METRICS_MAX_CHARS, `${text.length} characters`);
      assert.match(JSON.parse(text).note, /Shortened/);
    }
  });

  it('keeps the full series count of a panel whose names are cut', () => {
    const p = JSON.parse(buildAvailableMetrics(many(2, 5, 60))).dashboards[0].panels[0];
    assert.equal(p.metric_count, 60);
    assert.ok(p.metric_names.length < 60);
  });

  it('gets exact names back for one dashboard of a run that is shortened', () => {
    const out = JSON.parse(buildAvailableMetrics([...many(20, 20, 20), ...small], { dashboard: 'jvm' }));
    assert.equal(out.note, undefined);
    assert.deepEqual(out.dashboards.map((d: { dashboard_label: string }) => d.dashboard_label), ['JVM']);
  });

  it('prefers an exact dashboard label over a partial one', () => {
    const out = JSON.parse(buildAvailableMetrics([panel('JVM', 'a', 1, ['x']), panel('JVM extra', 'b', 1, ['y'])], { dashboard: 'JVM' }));
    assert.equal(out.dashboards.length, 1);
  });

  it('search keeps every series of a matching panel, and only the matching series elsewhere', () => {
    const byPanel = JSON.parse(buildAvailableMetrics(small, { search: 'heap' }));
    assert.deepEqual(byPanel.dashboards[0].panels[0].metric_names, ['used', 'max']);
    const bySeries = JSON.parse(buildAvailableMetrics(small, { search: 'MAX' }));
    assert.deepEqual(bySeries.dashboards.map((d: { panels: { metric_names: string[] }[] }) => d.panels[0]!.metric_names), [['max'], ['max']]);
  });

  it('names the dashboards when nothing matches', () => {
    assert.throws(() => buildAvailableMetrics(small, { dashboard: 'Kafka' }), /No dashboard "Kafka".*JVM \| Hikari/);
    assert.throws(() => buildAvailableMetrics(small, { search: 'kafka' }), /Nothing matches "kafka".*JVM \| Hikari/);
  });

  it('lists every candidate id when a label is ambiguous', () => {
    const row = { ...panel('JVM', 'Heap', 1, ['used']), application_dashboard_id: null, application_dashboard_ids: ['a', 'b'] };
    assert.deepEqual(JSON.parse(buildAvailableMetrics([row])).dashboards[0].application_dashboard_ids, ['a', 'b']);
  });

  it('says so when the run has no metrics', () => {
    assert.match(JSON.parse(buildAvailableMetrics([])).note, /No metrics/);
  });
});

describe('buildBaselineSummary', () => {
  const run = (test_run_id: string, over = {}) => ({
    test_run_id, start_time: null, application_release: null, aborted: false, slos_passed: true,
    anomaly_verdict: 'PASSED', regression_count: 0, differences_accepted: false, ...over,
  });
  const group = (runs?: ReturnType<typeof run>[]) => ({ control_group_id: 'r9', test_runs: ['r8', 'r7'], ...(runs ? { runs } : {}) });

  it('skips a newer run with a regression of its own and says what was wrong with it', () => {
    const out = buildBaselineSummary(group([run('r8', { anomaly_verdict: 'REGRESSION', regression_count: 3 }), run('r7')]))!;
    assert.equal(out.suggestedBaselineRunId, 'r7');
    assert.deepEqual(out.runs[0]!.problems, ['anomaly detection found 3 regressions']);
    assert.equal(out.runs[1]!.problems, undefined);
    assert.match(out.note, /can show as an improvement/);
    assert.doesNotMatch(buildBaselineSummary(group([run('r7')]))!.note, /can show as an improvement/);
  });

  it('accepts a regression a person accepted, and a run no SLO judged', () => {
    const out = buildBaselineSummary(group([run('r8', { anomaly_verdict: 'REGRESSION', regression_count: 1, differences_accepted: true, slos_passed: null })]))!;
    assert.equal(out.suggestedBaselineRunId, 'r8');
  });

  it('suggests none when every run was aborted or failed its SLOs', () => {
    const out = buildBaselineSummary(group([run('r8', { aborted: true }), run('r7', { slos_passed: false })]))!;
    assert.equal(out.suggestedBaselineRunId, null);
    assert.match(out.note, /Every one has problems/);
  });

  it('suggests none for an older API that does not say how the runs went', () => {
    const out = buildBaselineSummary(group())!;
    assert.deepEqual(out.runs, [{ testRunId: 'r8' }, { testRunId: 'r7' }]);
    assert.equal(out.suggestedBaselineRunId, null);
    assert.match(out.note, /does not say/);
  });

  it('is absent without baseline runs', () => {
    assert.equal(buildBaselineSummary(null), undefined);
    assert.equal(buildBaselineSummary({ control_group_id: 'r1', test_runs: [] }), undefined);
  });
});

describe('buildTrendSummary', () => {
  const series = (metric_name: string, values: (number | null)[]) => values.map((value, i) => ({
    time: new Date(i * 60_000).toISOString(), metric_name, value, timestep: i * 60, ramp_up: false, unit: 'ms',
  }));

  it('shows a slowdown that starts during the run, largest change first', () => {
    const out = buildTrendSummary([
      ...series('steady', [100, 100, 100, 100, 100, 100, 100, 100, 100]),
      ...series('payment', [100, 100, 100, 100, 200, 300, 300, 300, 300]),
    ]);
    assert.deepEqual(out.series[0], { metric: 'payment', unit: 'ms', firstThird: 100, middleThird: 200, lastThird: 300, changePct: 200 });
    assert.equal(out.series[1]!.changePct, 0);
  });

  it('puts a rise from zero first, ignores empty points and says which series were too short', () => {
    const out = buildTrendSummary([
      ...series('big', [1, 1, 1, 1, 1, 1, 9, 9, 9]),
      ...series('errors', [0, 0, 0, 0, 0, 0, 5, 5, 5]),
      ...series('gaps', [null, null, null, null, null, null, null, 1, 1]),
    ]);
    assert.deepEqual(out.series.map(s => [s.metric, s.changePct]), [['errors', null], ['big', 800]]);
    assert.match(out.note, /1 series with too few points/);
  });

  it('answers no data with no series', () => {
    assert.deepEqual(buildTrendSummary([]).series, []);
  });
});

describe('buildSloSummary', () => {
  const slo = (over: object) => ({
    id: 'c1', dashboard_label: 'JVM', panel_title: 'Heap', metric_unit: 'MB', evaluate_type: 'avg', average_all: false,
    requirement: { operator: 'lt', value: 500 }, panel_average: 1, meets_requirement: true, targets: [], ...over,
  });

  it('gives a failed SLO its series furthest from the limit, not the arbitrary stored average', () => {
    const targets = [
      { target: 'ok', value: 0, meets_requirement: true },
      { target: 'near', value: 510, meets_requirement: false },
      { target: 'far', value: 900, meets_requirement: false },
      { target: 'excluded', value: 9999, meets_requirement: null },
    ];
    const out = buildSloSummary([slo({ meets_requirement: false, targets })]);
    assert.deepEqual(out.failedSlos[0]!.failedSeries, [{ series: 'far', value: 900 }, { series: 'near', value: 510 }]);
    assert.equal(out.failedSlos[0]!.id, 'c1');
    assert.equal(out.failedSlos[0]!.average, undefined);
    assert.equal(buildSloSummary([slo({ meets_requirement: false, average_all: true })]).failedSlos[0]!.average, 1);
  });

  it('counts all failed series when it lists ten', () => {
    const targets = Array.from({ length: 25 }, (_, i) => ({ target: `t${i}`, value: 600 + i, meets_requirement: false }));
    const d = buildSloSummary([slo({ meets_requirement: false, targets })]).failedSlos[0]!;
    assert.equal(d.failedSeriesCount, 25);
    assert.equal(d.failedSeries!.length, 10);
    assert.equal(d.failedSeries![0]!.series, 't24');
  });

  it('puts a passed SLO on one line, or in full on request, and never calls an unjudged one passed', () => {
    const rows = [slo({}), slo({ id: 'c2', meets_requirement: null, message: 'too few samples' })];
    const out = buildSloSummary(rows);
    assert.deepEqual(out.passedSlos, ['JVM / Heap: avg lt 500 MB']);
    assert.deepEqual([out.total, out.passed, out.failed, out.notJudged], [2, 1, 0, 1]);
    assert.equal(out.notJudgedSlos[0]!.message, 'too few samples');
    assert.equal((buildSloSummary(rows, true).passedSlos[0] as { id?: string }).id, 'c1');
  });

  it('survives a row without requirement or targets', () => {
    const out = buildSloSummary([{ id: 'x', meets_requirement: false, targets: null }]);
    assert.equal(out.failedSlos[0]!.slo, 'SLO');
    assert.equal(out.failedSlos[0]!.seriesCount, 0);
  });
});

describe('summarizeRecentRun', () => {
  const run = {
    test_run_id: 'r1', system_under_test_id: 's', test_environment: 'acc', workload: 'load', start_time: 'then', end_time: null,
    completed: true, duration: 360,
  };

  it('says whether the run passed and drops the rest', () => {
    const row = summarizeRecentRun({
      ...run, application_release: '1.2', annotations: ['cpu'], consolidated_result: { meetsRequirement: true, adaptTestRunOK: false, overall: false },
    });
    assert.deepEqual(row, {
      test_run_id: 'r1', start_time: 'then', duration_seconds: 360, version: '1.2', annotations: ['cpu'],
      slos_passed: true, anomaly_detection_passed: false, overall_passed: false,
    });
  });

  it('keeps an unjudged run apart from a passed one, and names an abort and an unfinished run', () => {
    const row = summarizeRecentRun({ ...run, completed: false, abort: true, abort_message: 'CPU alert' });
    assert.equal(row.slos_passed, null);
    assert.equal(row.aborted, 'CPU alert');
    assert.equal(row.completed, false);
  });
});

describe('toText', () => {
  it('shortens fractions and leaves whole and large numbers alone', () => {
    assert.equal(toText({ a: 41.283950617283, b: 0.000123456789, c: 1735671234567, d: 1735671234.567, e: '1.23456789' }),
      '{"a":41.284,"b":0.000123457,"c":1735671234567,"d":1735671234.567,"e":"1.23456789"}');
  });
});
