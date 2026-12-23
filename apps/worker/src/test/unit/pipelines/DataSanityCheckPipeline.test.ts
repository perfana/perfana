import { describe, it, expect, beforeEach, vi } from 'vitest';
import { DataSanityCheckPipeline } from '../../../pipelines/DataSanityCheckPipeline.js';

// Mock dependencies
const mockLogger = {
  info: vi.fn(),
  warn: vi.fn(),
  error: vi.fn(),
  debug: vi.fn(),
  trace: vi.fn(),
};

const mockDb = {
  transaction: vi.fn(),
  query: vi.fn(),
  getTestRunByTestRunId: vi.fn(),
  updateTestRunByTestRunId: vi.fn(),
  getAllCollectionStatuses: vi.fn().mockResolvedValue([]),
  removeCollectionStatus: vi.fn().mockResolvedValue(undefined),
  // getConfiguredSourceKeys resolves Grafana sources through this repo.
  applicationDashboardRepo: { find: vi.fn().mockResolvedValue([]) },
  dataSource: { query: vi.fn().mockResolvedValue([]) },
};

vi.mock('../../../common/database-accessor.js', () => ({
  getDatabaseService: vi.fn(() => mockDb),
}));

vi.mock('../../../lib/utils/logger.js', () => ({
  getLogger: vi.fn(() => mockLogger),
  logPerformance: vi.fn(),
  logError: vi.fn(),
}));

vi.mock('../../../lib/utils/timing.js', () => ({
  createPerformanceTimer: vi.fn(() => ({
    logSummary: vi.fn(),
  })),
}));

vi.mock('../../../services/MetricCollectionGapService.js', () => ({
  MetricCollectionGapService: vi.fn().mockImplementation(() => ({
    getCollectionSummary: vi.fn().mockResolvedValue({
      totalSources: 0,
      coverage: 100,
      failedRanges: 0,
    }),
  })),
}));

function createMockTestRun(overrides: Record<string, unknown> = {}) {
  return {
    testRunId: 'test-run-001',
    systemUnderTestId: 'sut-001',
    testEnvironment: 'production',
    workload: 'frontend',
    startTime: new Date('2026-04-04T07:00:00Z'),
    endTime: new Date('2026-04-04T07:06:00Z'),
    analysisStartOffset: 60,
    adaptConfig: { mode: 'DEFAULT', differencesAccepted: 'TBD' },
    status: { evaluatingAdapt: 'COMPLETED', evaluatingChecks: 'COMPLETED' },
    ...overrides,
  };
}

/**
 * Set up mock query responses for the pipeline's SQL queries.
 * The pipeline calls this.query() multiple times with different SQL.
 * We match based on key table names in the SQL to return the right mock data.
 */
function setupQueryMock(responses: {
  panels?: { panels: string; dashboards_with_panels: string };
  metrics?: { has_metrics: string };
  sparse?: any[];
  sparseExclusions?: any[];
  statistics?: { total: string; all_missing: string };
  steadyState?: boolean;
  adapt?: { adapt_count: string; baseline_count: string; is_changepoint: string };
  collectionSources?: { count: string };
  appDashboards?: any[];
  dtConfigs?: any[];
}) {
  mockDb.query.mockImplementation((sql: string) => {
    if (sql.includes('ds_panels') && sql.includes('application_dashboards')) {
      return Promise.resolve([responses.panels ?? { panels: '10', dashboards_with_panels: '2' }]);
    }
    // Steady-state probe (ramp_up = false) must be matched before the generic
    // ds_metrics EXISTS below, which it otherwise also satisfies.
    if (sql.includes('ramp_up IS DISTINCT FROM true')) {
      return Promise.resolve([{ has_steady_state: responses.steadyState ?? true }]);
    }
    if (sql.includes('ds_metrics') && sql.includes('EXISTS')) {
      return Promise.resolve([responses.metrics ?? { has_metrics: 'true' }]);
    }
    // Sparse-metric check: reads pre-aggregated counts from ds_metric_statistics, so it
    // must be matched before the statistics-completeness branch below.
    if (sql.includes('ds_metric_statistics') && sql.includes('GROUP BY')) {
      return Promise.resolve(responses.sparse ?? []);
    }
    if (sql.includes('sparse_metric_exclusions')) {
      return Promise.resolve(responses.sparseExclusions ?? []);
    }
    if (sql.includes('ds_metric_statistics')) {
      return Promise.resolve([responses.statistics ?? { total: '100', all_missing: '0' }]);
    }
    if (sql.includes('ds_adapt_results')) {
      return Promise.resolve([responses.adapt ?? { adapt_count: '50', baseline_count: '10', is_changepoint: '0' }]);
    }
    if (sql.includes('ds_metric_collection_status') && sql.includes('failed_ranges')) {
      return Promise.resolve([responses.collectionSources ?? { count: '0' }]);
    }
    if (sql.includes('application_dashboards') && sql.includes('grafana_instance_id')) {
      return Promise.resolve(responses.appDashboards ?? []);
    }
    if (sql.includes('dynatrace_queries')) {
      return Promise.resolve(responses.dtConfigs ?? []);
    }
    return Promise.resolve([]);
  });
}

describe('DataSanityCheckPipeline', () => {
  let pipeline: DataSanityCheckPipeline;

  beforeEach(() => {
    vi.clearAllMocks();
    pipeline = new DataSanityCheckPipeline(mockLogger as any);
  });

  describe('ADAPT results check (step 8)', () => {
    it('should flag invalid when ADAPT completed with baselines but no results', async () => {
      const testRun = createMockTestRun();
      mockDb.getTestRunByTestRunId.mockResolvedValue(testRun);
      setupQueryMock({
        adapt: { adapt_count: '0', baseline_count: '5', is_changepoint: '0' },
      });

      const result = await pipeline.execute({ testRunId: 'test-run-001' });

      expect(result.success).toBe(true);
      expect(result.data).toMatchObject({
        valid: false,
        reasons: expect.arrayContaining(['Anomaly detection completed but no results found']),
      });
    });

    it('should NOT flag changepoint runs even if baselines exist but no ADAPT results', async () => {
      const testRun = createMockTestRun();
      mockDb.getTestRunByTestRunId.mockResolvedValue(testRun);
      setupQueryMock({
        adapt: { adapt_count: '0', baseline_count: '5', is_changepoint: '1' },
      });

      const result = await pipeline.execute({ testRunId: 'test-run-001' });

      expect(result.success).toBe(true);
      expect(result.data).toMatchObject({
        valid: true,
        reasons: [],
      });
    });

    it('should NOT flag when ADAPT has both results and baselines', async () => {
      const testRun = createMockTestRun();
      mockDb.getTestRunByTestRunId.mockResolvedValue(testRun);
      setupQueryMock({
        adapt: { adapt_count: '10', baseline_count: '5', is_changepoint: '0' },
      });

      const result = await pipeline.execute({ testRunId: 'test-run-001' });

      expect(result.success).toBe(true);
      expect(result.data).toMatchObject({
        valid: true,
        reasons: [],
      });
    });

    it('should NOT flag when no baselines exist (first run or no control group)', async () => {
      const testRun = createMockTestRun();
      mockDb.getTestRunByTestRunId.mockResolvedValue(testRun);
      setupQueryMock({
        adapt: { adapt_count: '0', baseline_count: '0', is_changepoint: '0' },
      });

      const result = await pipeline.execute({ testRunId: 'test-run-001' });

      expect(result.success).toBe(true);
      expect(result.data).toMatchObject({
        valid: true,
        reasons: [],
      });
    });

    it('should skip ADAPT check when evaluatingAdapt is not COMPLETED', async () => {
      const testRun = createMockTestRun({
        status: { evaluatingAdapt: 'NO_BASELINES_FOUND', evaluatingChecks: 'COMPLETED' },
      });
      mockDb.getTestRunByTestRunId.mockResolvedValue(testRun);
      setupQueryMock({});

      const result = await pipeline.execute({ testRunId: 'test-run-001' });

      // The ADAPT query should not be called
      const adaptQueryCalled = mockDb.query.mock.calls.some(
        (call: any[]) => typeof call[0] === 'string' && call[0].includes('ds_adapt_results')
      );
      expect(adaptQueryCalled).toBe(false);
      expect(result.data).toMatchObject({ valid: true, reasons: [] });
    });

    it('should skip ADAPT check when no adaptConfig exists', async () => {
      const testRun = createMockTestRun({ adaptConfig: null });
      mockDb.getTestRunByTestRunId.mockResolvedValue(testRun);
      setupQueryMock({});

      const result = await pipeline.execute({ testRunId: 'test-run-001' });

      const adaptQueryCalled = mockDb.query.mock.calls.some(
        (call: any[]) => typeof call[0] === 'string' && call[0].includes('ds_adapt_results')
      );
      expect(adaptQueryCalled).toBe(false);
      expect(result.data).toMatchObject({ valid: true, reasons: [] });
    });
  });

  describe('basic validation', () => {
    it('should return valid=null when test run not found', async () => {
      mockDb.getTestRunByTestRunId.mockResolvedValue(null);

      const result = await pipeline.execute({ testRunId: 'nonexistent' });

      expect(result.success).toBe(true);
      expect(result.data).toMatchObject({ valid: null, error: 'Test run not found' });
    });

    it('should flag missing time window', async () => {
      const testRun = createMockTestRun({ startTime: null, endTime: null });
      mockDb.getTestRunByTestRunId.mockResolvedValue(testRun);
      setupQueryMock({});

      const result = await pipeline.execute({ testRunId: 'test-run-001' });

      expect(result.data).toMatchObject({
        valid: false,
        reasons: expect.arrayContaining(['Test run has no start/end time']),
      });
    });

    it('should flag no metrics data', async () => {
      const testRun = createMockTestRun();
      mockDb.getTestRunByTestRunId.mockResolvedValue(testRun);
      setupQueryMock({ metrics: { has_metrics: 'false' } });

      const result = await pipeline.execute({ testRunId: 'test-run-001' });

      expect(result.data).toMatchObject({
        valid: false,
        reasons: expect.arrayContaining(['No metrics data collected']),
      });
    });

    it('counts a run whose metrics retention dropped as having collected metrics', async () => {
      mockDb.getTestRunByTestRunId.mockResolvedValue(createMockTestRun());
      setupQueryMock({});

      await pipeline.execute({ testRunId: 'test-run-001' });

      const probe = mockDb.query.mock.calls.map((c: any[]) => String(c[0])).find((sql: string) => sql.includes('has_metrics'));
      expect(probe).toMatch(/OR EXISTS \(SELECT 1 FROM test_runs WHERE test_run_id = \$1 AND metrics_purged_at IS NOT NULL\)/);
    });

    it('should pass when all checks are clean', async () => {
      const testRun = createMockTestRun({
        adaptConfig: null,
        status: { evaluatingAdapt: null, evaluatingChecks: 'COMPLETED' },
      });
      mockDb.getTestRunByTestRunId.mockResolvedValue(testRun);
      setupQueryMock({});

      const result = await pipeline.execute({ testRunId: 'test-run-001' });

      expect(result.success).toBe(true);
      expect(result.data).toMatchObject({ valid: true, reasons: [] });
      expect(mockDb.updateTestRunByTestRunId).toHaveBeenCalledWith('test-run-001', {
        valid: true,
        reasonsNotValid: null,
        dataWarnings: null,
      });
    });
  });

  describe('orphaned collection sources (step 5)', () => {
    // Disabling every Dynatrace query for a SUT is, to a run already in flight, the same
    // as removing the config: the status row it left behind can never collect anything
    // again. calculateCoverage divides by the number of registered sources, so leaving it
    // in place pins the run at "Data collection coverage is 0%" forever — the state
    // SONAR-acceptatie-loadtest_perfana-00010 was found in.
    //
    // The mock stands in for the database: the UNFILTERED query still finds the config
    // (its rows exist, they are just disabled), the `AND enabled` one finds nothing. So a
    // pipeline that drops the predicate keeps the row and this test goes red.
    function mockWithDisabledDynatraceQueries() {
      mockDb.getAllCollectionStatuses.mockResolvedValue([
        { source_type: 'dynatrace', source_id: 'dt-config-1', is_complete: false, failed_ranges: [] },
      ]);
      mockDb.dataSource.query.mockImplementation((sql: string) =>
        Promise.resolve(sql.includes('enabled') ? [] : [{ dynatrace_config_id: 'dt-config-1' }])
      );
      mockDb.query.mockImplementation((sql: string) => {
        if (sql.includes('ds_metrics') && sql.includes('EXISTS')) {
          return Promise.resolve([{ has_metrics: 'true' }]);
        }
        if (sql.includes('ds_metric_statistics')) {
          return Promise.resolve(sql.includes('GROUP BY') ? [] : [{ total: '100', all_missing: '0' }]);
        }
        return Promise.resolve([]);
      });
    }

    it('removes a dynatrace source whose queries have all been disabled', async () => {
      mockDb.getTestRunByTestRunId.mockResolvedValue(createMockTestRun());
      mockWithDisabledDynatraceQueries();

      await pipeline.execute({ testRunId: 'test-run-001' });

      expect(mockDb.removeCollectionStatus).toHaveBeenCalledWith(
        'test-run-001',
        'dynatrace',
        'dt-config-1'
      );
    });

    // Must use the SAME predicate-aware mock as its sibling above, not the shared
    // setupQueryMock: that helper's dynatrace_queries branch returns dtConfigs
    // unconditionally, ignoring the predicate, so this test would pass with `AND enabled`
    // reverted and read as the negative case for a fix it does not exercise.
    it('keeps a dynatrace source that still has enabled queries', async () => {
      mockDb.getTestRunByTestRunId.mockResolvedValue(createMockTestRun());
      mockDb.getAllCollectionStatuses.mockResolvedValue([
        { source_type: 'dynatrace', source_id: 'dt-config-1', is_complete: true, failed_ranges: [] },
      ]);
      // Enabled queries exist, so BOTH the filtered and unfiltered forms find them.
      mockDb.dataSource.query.mockResolvedValue([{ dynatrace_config_id: 'dt-config-1' }]);
      mockDb.query.mockImplementation((sql: string) => {
        if (sql.includes('ds_metrics') && sql.includes('EXISTS')) {
          return Promise.resolve([{ has_metrics: 'true' }]);
        }
        if (sql.includes('ds_metric_statistics')) {
          return Promise.resolve(sql.includes('GROUP BY') ? [] : [{ total: '100', all_missing: '0' }]);
        }
        return Promise.resolve([]);
      });

      await pipeline.execute({ testRunId: 'test-run-001' });

      expect(mockDb.removeCollectionStatus).not.toHaveBeenCalled();
      // The sweep must ask the filtered question, or the row above was kept by accident.
      const dtQuery = mockDb.dataSource.query.mock.calls
        .map((c: unknown[]) => String(c[0]))
        .find((sql: string) => sql.includes('dynatrace_queries'));
      expect(dtQuery).toMatch(/AND\s+enabled/);
    });

    // The perf-test row carries '' (NOT NULL sentinel since #146), never null. With the
    // whitelist spelled 'performance_test::null' this sweep deleted it on every analyze.
    it('keeps the performance_test status row, whose source_id is the empty string', async () => {
      mockDb.getTestRunByTestRunId.mockResolvedValue(createMockTestRun());
      mockDb.getAllCollectionStatuses.mockResolvedValue([
        { source_type: 'performance_test', source_id: '', is_complete: true, failed_ranges: [] },
      ]);
      mockDb.dataSource.query.mockResolvedValue([]);
      mockDb.query.mockImplementation((sql: string) => {
        if (sql.includes('ds_metrics') && sql.includes('EXISTS')) {
          return Promise.resolve([{ has_metrics: 'true' }]);
        }
        if (sql.includes('ds_metric_statistics')) {
          return Promise.resolve(sql.includes('GROUP BY') ? [] : [{ total: '100', all_missing: '0' }]);
        }
        return Promise.resolve([]);
      });

      await pipeline.execute({ testRunId: 'test-run-001' });

      expect(mockDb.removeCollectionStatus).not.toHaveBeenCalled();
    });
  });

  describe('error handling', () => {
    it('should never throw — returns success with error message', async () => {
      mockDb.getTestRunByTestRunId.mockRejectedValue(new Error('DB connection lost'));

      const result = await pipeline.execute({ testRunId: 'test-run-001' });

      expect(result.success).toBe(true);
      expect(result.data).toMatchObject({
        valid: null,
        error: 'DB connection lost',
      });
    });
  });

  describe('zero/negative analysis window warning (step 3c)', () => {
    it('should add zero-window warning when start + end offset >= duration', async () => {
      // testRun: 6 min (360s) duration, 60s analysisStartOffset + 300s analysisEndOffset = 360s >= 360s
      const testRun = createMockTestRun({
        analysisStartOffset: 60,
        analysisEndOffset: 300,
      });
      mockDb.getTestRunByTestRunId.mockResolvedValue(testRun);
      setupQueryMock({ adaptConfig: null });

      const result = await pipeline.execute({ testRunId: 'test-run-001' });

      expect(result.success).toBe(true);
      expect(result.data.warnings).toEqual(
        expect.arrayContaining([
          expect.stringMatching(/Analysis offsets do not fit the run/),
        ]),
      );
    });

    it('should add zero-window warning when offsets exceed duration', async () => {
      // testRun: 6 min (360s) duration, 200s + 200s = 400s > 360s
      const testRun = createMockTestRun({
        analysisStartOffset: 200,
        analysisEndOffset: 200,
      });
      mockDb.getTestRunByTestRunId.mockResolvedValue(testRun);
      setupQueryMock({});

      const result = await pipeline.execute({ testRunId: 'test-run-001' });

      expect(result.success).toBe(true);
      const warnings: string[] = result.data.warnings ?? [];
      expect(warnings.some((w: string) => w.includes('Analysis offsets do not fit the run'))).toBe(true);
    });

    it('should warn on sparse metrics without ever scanning ds_metrics', async () => {
      const testRun = createMockTestRun();  // 360s run
      mockDb.getTestRunByTestRunId.mockResolvedValue(testRun);
      setupQueryMock({
        sparse: [
          { metric_name: 'cpu', dashboard_label: 'Host', panel_title: 'CPU', data_points: '3' },
        ],
      });

      const result = await pipeline.execute({ testRunId: 'test-run-001' });

      const warnings: string[] = result.data.warnings ?? [];
      expect(warnings.some(w => w.includes('Host / cpu: 3 points across a 360s run'))).toBe(true);

      // The whole point of the rewrite: this check reads pre-aggregated counts, it must
      // never group raw data points again. That query read ~103 GB across four runs.
      const groupedRawScans = mockDb.query.mock.calls.filter(
        (call: unknown[]) =>
          typeof call[0] === 'string' &&
          call[0].includes('ds_metrics') &&
          call[0].includes('GROUP BY')
      );
      expect(groupedRawScans).toHaveLength(0);

      // The replacement must be well formed, not merely absent: the old assertion above
      // passes just as happily if the sparse check stopped querying anything at all.
      const sparseQuery = mockDb.query.mock.calls
        .map((call: unknown[]) => call[0])
        .find((sql: unknown) => typeof sql === 'string' && sql.includes('SUM(count)')) as string;
      expect(sparseQuery).toContain('ds_metric_statistics');
      expect(sparseQuery).toContain('HAVING SUM(count) <');
    });

    it('does not report a per-response-code error series as sparse', async () => {
      // Error Count (301) holds one point per run by construction, and since v0.2.97.16
      // one per response code beside it. The metric-name filter matches only the bare
      // 'error_count', so the panel-TITLE exclusion is the whole of what covers these.
      const testRun = createMockTestRun();
      mockDb.getTestRunByTestRunId.mockResolvedValue(testRun);
      setupQueryMock({
        sparse: [
          { metric_name: 'error_count.500', dashboard_label: 'Performance test metrics loadtest', panel_title: 'Error Count', data_points: '1' },
          { metric_name: 'All aggregated.404', dashboard_label: 'Performance test metrics all aggregated', panel_title: 'Error Count', data_points: '1' },
          // Control: a genuinely sparse metric must still be reported, so this test
          // cannot pass by the sparse check having stopped working altogether.
          { metric_name: 'cpu', dashboard_label: 'Host', panel_title: 'CPU', data_points: '2' },
        ],
      });

      const result = await pipeline.execute({ testRunId: 'test-run-001' });

      const warnings: string[] = result.data.warnings ?? [];
      expect(warnings.some(w => w.includes('error_count.500'))).toBe(false);
      expect(warnings.some(w => w.includes('All aggregated.404'))).toBe(false);
      expect(warnings.some(w => w.includes('Host / cpu'))).toBe(true);
    });

    it('reports an all-ramp-up run from an EXISTS probe, never a COUNT(*) over ds_metrics', async () => {
      const testRun = createMockTestRun();
      mockDb.getTestRunByTestRunId.mockResolvedValue(testRun);
      setupQueryMock({ statistics: { total: '0', all_missing: '0' }, steadyState: false });

      const result = await pipeline.execute({ testRunId: 'test-run-001' });

      expect(result.data.valid).toBe(false);
      expect(result.data.reasons.some((r: string) => r.startsWith('No steady-state data'))).toBe(true);

      // CHK-P3: the old branch counted every data point of the run to answer a yes/no.
      const rawCounts = mockDb.query.mock.calls.filter(
        (call: unknown[]) =>
          typeof call[0] === 'string' && call[0].includes('ds_metrics') && call[0].includes('COUNT(*)')
      );
      expect(rawCounts).toHaveLength(0);
    });

    it('falls back to "statistics not calculated" when steady-state rows exist but no statistics do', async () => {
      const testRun = createMockTestRun();
      mockDb.getTestRunByTestRunId.mockResolvedValue(testRun);
      setupQueryMock({ statistics: { total: '0', all_missing: '0' }, steadyState: true });

      const result = await pipeline.execute({ testRunId: 'test-run-001' });

      expect(result.data.reasons).toContain('Statistics not calculated (metrics exist but no statistics)');
    });

    it('should NOT add zero-window warning when both offsets are 0', async () => {
      const testRun = createMockTestRun({
        analysisStartOffset: 0,
        analysisEndOffset: 0,
      });
      mockDb.getTestRunByTestRunId.mockResolvedValue(testRun);
      setupQueryMock({ adaptConfig: null });

      const result = await pipeline.execute({ testRunId: 'test-run-001' });

      expect(result.success).toBe(true);
      const warnings: string[] = result.data.warnings ?? [];
      expect(warnings.some((w: string) => w.includes('Analysis offsets do not fit the run'))).toBe(false);
    });

    it('should NOT add zero-window warning when offsets leave a positive window', async () => {
      // testRun: 6 min (360s) duration, 60s + 60s = 120s < 360s
      const testRun = createMockTestRun({
        analysisStartOffset: 60,
        analysisEndOffset: 60,
      });
      mockDb.getTestRunByTestRunId.mockResolvedValue(testRun);
      setupQueryMock({});

      const result = await pipeline.execute({ testRunId: 'test-run-001' });

      expect(result.success).toBe(true);
      const warnings: string[] = result.data.warnings ?? [];
      expect(warnings.some((w: string) => w.includes('Analysis offsets do not fit the run'))).toBe(false);
    });
  });
});
