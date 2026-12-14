import { Injectable, Logger, Optional } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, DataSource, SelectQueryBuilder } from 'typeorm';
import { TestRun } from '@perfana/shared';
import { SeriesConfig } from '@perfana/shared/entities';
import { CONTROL_GROUP_BASELINE } from '@perfana/shared/types';
import { ControllerRef } from '../renderers/controller-sections';
import { withRequestEm } from '../../../common/db/request-em';
import {
  SeriesGroupResolver,
  buildSeriesRelation,
  expandSeriesNames,
  mapNamesToGroups,
  seriesPanelKey,
  type ResolvedSeries,
  type SeriesGroup,
} from '../../metrics/series-group-resolver';
import {
  AnalysisBounds,
  analysisBoundsFromEntity,
  ANALYSED_SECONDS_SQL,
  analysisBoundsFromRow,
  rateSecondsFromEntity,
  spanBounds,
  timeBoundsSql,
} from '@perfana/shared/database/run-window';
import { resolveTestRunUuid } from './resolve-test-run';
import { AuthorizationService } from '../../../common/services/authorization.service';
import { withOrgFilter } from '../../../common/utils/with-org-filter';
import { percentDiff, percentDiffScaled } from '../renderers/comparison-bands';
import { ALL_AGGREGATED_SERIES, aggregatedKindFor, getUrlPanel, isRequestPanel, isSyntheticAllAggregated, isUrlPanel, perfPanelTitle, presetAggregateSpec } from './url-perf-panels';
import { CHANGE_POINT_WINDOW } from './trend-window';
import { hostDashboardLabel } from '../../dynatrace/dynatrace.repository';
import {
  loadControlGroupForRun,
  loadControlGroupStatistics,
  type ControlGroupInfo,
} from '../../metrics/control-group-baseline';

// The shapes these queries return. Re-exported so the ten renderers that import them from
// this module keep working unchanged.
import {
  AdaptResultRow,
  AnomalySummary,
  ApdexData,
  ApdexPercentileRow,
  ApdexScenarioData,
  ApdexTransactionRow,
  AwrData,
  AwrInsightSummary,
  AwrReportSummary,
  BaselineComparisonData,
  BaselineComparisonSelection,
  MetricTrendSeries,
  BaselineComparisonRow,
  MetricsPanelSelector,
  MetricsTimeSeriesPanel,
  MetricsTimeSeriesRow,
  RawTop10Row,
  RegressionsData,
  RegressionsMetric,
  GraphPresetPanels,
  ComparePresetSeries,
  ReportCommentRow,
  ReportStory,
  ReportErrorAnalysis,
  ReportTransaction,
  ScenarioData,
  SloCheckResult,
  SloSummary,
  ThroughputScenarioRow,
  ThroughputStats,
  Top10Row,
  TransactionRow,
  TrendRunSummary,
  TrendsData,
  TrendsPresetSeries,
  TrendsPresetAggregate,
  TrendRun,
  TrendStat,
  VirtualUserScenarioRow,
  VirtualUserStats,
} from './report-data.types';
export * from './report-data.types';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isUuid = (id: string) => UUID_RE.test(id);

/**
 * Transaction RT Avg — the perf-test panel a control-group comparison reads when the section
 * picked nothing (`METRIC_TYPE_PANEL_IDS.TXN_RT_AVG` in the worker). One row per transaction,
 * which is what the run-vs-run default shows too.
 */
const PERF_TXN_RT_AVG_PANEL_ID = 101;

/** The statistics either side of a statistics-based comparison row carries. */
interface StatisticsComparisonSide {
  unit: string | null;
  mean: number | null;
  q90: number | null;
  q95: number | null;
  q99: number | null;
}

/** Derive Top10Row metrics from raw stat rows (formulas match prepareTop10Data). */
export function mapRawToTop10Rows(raw: RawTop10Row[], testDuration: number): Top10Row[] {
  const duration = testDuration > 0 ? testDuration : 1;
  return raw.map((r) => {
    const avg = Number(r.avg_response_time) || 0;
    const total = Number(r.total_count) || 0;
    const failed = Number(r.failed_count) || 0;
    const scenario = r.scenario_name && r.scenario_name.length > 0 ? r.scenario_name : 'No Scenario';
    return {
      label: r.label,
      secondaryLabel: r.secondary_label ?? undefined,
      scenarioName: scenario,
      avgResponseTime: avg,
      callCount: total,
      errorCount: failed,
      errorRate: total > 0 ? (failed / total) * 100 : 0,
      throughput: total / duration,
      impact: avg * total,
    };
  });
}

/**
 * Service for fetching report data from database
 *
 * Handles all database queries for report generation including:
 * - Scenario data (transactions, time series)
 * - Apdex metrics (overall and per-scenario)
 * - Throughput statistics (transactions/sec, requests/sec)
 * - Virtual user statistics (peak and average)
 * - Mock data for previews
 *
 * All methods support organization-based multi-tenancy filtering:
 * - Admin users bypass organization filtering
 * - Non-admin users only see data for test runs belonging to their organizations
 * - Organizations are loaded from AuthorizationService (cached via Redis)
 */

/**
 * Rows read per transaction when resolving controller chains. Chain membership is fixed by the
 * test plan and repeats every iteration, so a bounded slice names every chain without scanning
 * the whole transaction. Same bound, same reason, as the Performance Analysis card's.
 */
const REQUEST_CHAIN_SCAN_ROWS = 5000;

/** Two chains are the same when they name the same controllers, in order, at the same slots. */
function sameControllerChain(a: ControllerRef[], b: ControllerRef[]): boolean {
  return a.length === b.length
    && a.every((c, i) => c.name === b[i]?.name
      && c.class === b[i]?.class
      && (c.occurrence ?? 0) === (b[i]?.occurrence ?? 0));
}

/**
 * A graph preset's stored series as panel selectors, deduped. Shared by the Custom Graphs
 * section (presets) and the Comments section (a Graphs marker's recorded view, which stores
 * the same series shape), so both resolve a series the same way.
 *
 * The panel id travels with the selector. A saved title is only a name: perf-test panels are
 * renamed for display (`Transaction RT Avg` is stored, `Transaction RT` is what a preset
 * saved), and a title match finds nothing. `getMetricsTimeSeries` filters on the id when it
 * is present, so the title is kept only so the series keeps the name it was saved under.
 */
export function selectorsFromPresetSeries(
  series: ReadonlyArray<{ dashboardLabel?: string; panelTitle?: string; metricName?: string; panelId?: number }>,
): MetricsPanelSelector[] {
  const seen = new Set<string>();
  const panels: MetricsPanelSelector[] = [];
  for (const s of series) {
    const selector: MetricsPanelSelector = {
      dashboardLabel: s.dashboardLabel,
      panelId: s.panelId,
      panelTitle: s.panelTitle,
      metricName: s.metricName,
      // The graphs card offers a run-wide aggregate that has no ds_metrics rows; the
      // preset stores it like any other series, so it has to be recognised here or the
      // report queries a metric name that was never written.
      aggregate: presetAggregateSpec(s) ?? undefined,
    };
    const key = `${selector.dashboardLabel}\u0000${selector.panelId ?? ''}\u0000${selector.panelTitle}\u0000${selector.metricName}`;
    if (seen.has(key)) continue;
    seen.add(key);
    panels.push(selector);
  }
  return panels;
}

/**
 * The bounds of a run in a 1-minute aggregate keyed by system and environment rather than by
 * run: the run's own start (floored to its minute bucket) to its end. Never the padded window the
 * raw reads use for chunk locks, which would pull in a neighbouring run of the same system.
 * null when the run has no end yet.
 */
function caggRunWindow(
  start: Date | string | null | undefined,
  end: Date | string | null | undefined,
): { from: Date; to: Date } | null {
  if (!start || !end) return null;
  const from = new Date(start);
  from.setUTCSeconds(0, 0);
  return { from, to: new Date(end) };
}

@Injectable()
export class ReportDataFetcherService {
  private readonly logger = new Logger(ReportDataFetcherService.name);

  constructor(
    @InjectRepository(TestRun)
    private readonly testRunRepo: Repository<TestRun>,
    private readonly authzService: AuthorizationService,
    private readonly dataSource: DataSource,
    /**
     * Expands a series GROUP name back into the raw series `ds_metrics` holds. Optional so a
     * fetcher built without one (most specs construct it by hand) simply reads ungrouped;
     * the module always provides it.
     */
    @Optional() private readonly seriesGroups?: SeriesGroupResolver,
  ) {}

  /**
   * The run's events (manual, CI and alert annotations), for the event lines on the report's
   * time-series charts. Same selection as `EventsService.findByTestRun` — system, environment,
   * the run's workload or none, the run's window padded 120 s each side, minus the automatic
   * start/end markers — scoped to the RUN's organization rather than the caller's: the run was
   * authorized before any renderer was handed it, and a report renders in a system context.
   * A failed read draws no lines rather than failing the section.
   */
  async getRunEvents(testRun: TestRun): Promise<Array<{ time: number; title: string }>> {
    if (!testRun.startTime) return [];
    const from = new Date(new Date(testRun.startTime).getTime() - 120_000);
    const to = testRun.endTime ? new Date(new Date(testRun.endTime).getTime() + 120_000) : new Date();
    try {
      const rows: Array<{ timestamp: Date | string; title: string }> = await withRequestEm(this.testRunRepo).query(
        `SELECT e.timestamp, e.title
           FROM events e
          WHERE e.system_under_test_id = $1
            AND e.test_environment = $2
            AND ($3::text IS NULL OR e.workload IS NULL OR e.workload = $3)
            AND e.organization_id = $4
            AND e.timestamp BETWEEN $5 AND $6
            AND e.title NOT IN ('Test start', 'Test end')
          ORDER BY e.timestamp`,
        [testRun.systemUnderTestId, testRun.testEnvironment, testRun.workload || null, testRun.organizationId, from, to],
      );
      return rows
        .map((r) => ({ time: new Date(r.timestamp).getTime(), title: r.title }))
        .filter((e) => Number.isFinite(e.time));
    } catch (err) {
      const msg = err && typeof err === 'object' && 'message' in err ? (err as Error).message : 'Unknown error';
      this.logger.warn(`Could not read events for ${testRun.testRunId}; charts drawn without them: ${msg}`);
      return [];
    }
  }

  /**
   * Build organization filter SQL clause for test_runs table queries.
   * Uses tr.organization_id directly (not via systems_under_test → teams join).
   * Includes backward compatibility: legacy data (NULL organization_id) is always accessible.
   *
   * @returns SQL clause and parameter array
   */
  private buildOrganizationFilterClause(
    paramStartIndex: number,
    organizationIds: string[],
    testRunAlias: string = 'tr',
  ): { clause: string; params: string[] } {
    // Callers reach here only for a real, non-admin user: `resolveOrgFilter` returns
    // an empty clause for system calls (no userId) and for global admins. So an empty
    // list means a user with zero memberships, who must see nothing.
    //
    // This used to read `organization_id IS NULL` on both branches, framed as a legacy
    // -data allowance. Phase 4 made the column NOT NULL, so that matched no real row —
    // only a LEFT JOIN miss, which is exactly the row another tenant must not see.
    if (organizationIds.length === 0) {
      return { clause: 'AND FALSE', params: [] };
    }

    const placeholders = organizationIds.map((_, i) => `$${paramStartIndex + i}`).join(', ');
    const clause = `AND ${testRunAlias}.organization_id IN (${placeholders})`;

    return { clause, params: organizationIds };
  }

  /**
   * Resolve an organization filter clause for a query, accounting for anonymous
   * (no userId — internal/system calls) and global-admin bypass paths.
   *
   * Returns an empty clause when filtering should be skipped (anonymous OR admin),
   * and the org-scoped clause + params otherwise.
   */
  private async resolveOrgFilter(
    userId: string,
    roles: string[],
    paramStartIndex: number,
    testRunAlias: string = 'tr',
  ): Promise<{ clause: string; params: string[] }> {
    if (!userId) return { clause: '', params: [] };
    const orgIds = await withOrgFilter(userId, roles, this.authzService);
    if (orgIds === null) return { clause: '', params: [] };
    return this.buildOrganizationFilterClause(paramStartIndex, orgIds, testRunAlias);
  }

  /**
   * BOTH ends of the window to read a raw hypertable over, mirroring
   * `getAnalysisBounds` in TestRunsPerformanceQueryService.
   *
   * Always bounded, whatever `excludeRampUp` says. With the toggle off these are the
   * run's own start and end, padded an hour either side; with it on they narrow to the
   * analysis timerange. The unbounded case is not a valid one: a read on these tables
   * with no `time` predicate locks every chunk — see `@perfana/shared/database/run-window`.
   *
   * The end cutoff is not optional padding either. `ds_metrics.ramp_up` is baked by the
   * worker to exclude the ramp-DOWN band as well, so a series read from that table is
   * already trimmed at both ends. An aggregate computed from the raw tables with only a
   * start cutoff runs past it, and the graphs section now draws the two on ONE chart —
   * two lines ending at different x positions.
   */
  private async getAnalysisWindowBounds(
    testRunId: string,
    excludeRampUp: boolean,
    userId: string = '',
    roles: string[] = [],
  ): Promise<AnalysisBounds> {
    // Internal/system calls (no userId) or admin users bypass org filtering
    const orgFilter = await this.resolveOrgFilter(userId, roles, 2, 'tr');

    const query = `
      SELECT tr.start_time, tr.ramp_up, tr.end_time, tr.ramp_down
      FROM test_runs tr
      WHERE tr.test_run_id = $1
      ${orgFilter.clause}
    `;
    const result = await withRequestEm(this.testRunRepo).query(query, [testRunId, ...orgFilter.params]);
    const row = result[0];

    // A run the caller cannot see (org filter) or that does not exist yields no row, and
    // every bound then collapses to "unbounded" — the 136-lock statement this file exists
    // to remove, reached silently. Say so; the read still runs, as it did before #674.
    if (!row) {
      this.logger.warn(
        `No visible test_runs row for ${testRunId}: raw-hypertable reads for it run unbounded (#674)`,
      );
      return { startCutoff: null, endCutoff: null };
    }

    return analysisBoundsFromRow(row, excludeRampUp);
  }

  /**
   * Get scenario data from database including transactions and time series
   * @param testRun - Test run entity
   * @param scenarioName - Scenario name to fetch
   * @param roles - User roles from JWT token (for admin bypass)
   * @param organizationIds - User's accessible organization IDs from JWT token
   * @returns Scenario data with transactions and time series, or null if not found
   */
  async getScenarioDataFromDatabase(
    testRun: TestRun,
    scenarioName: string,
    userId: string = '',
    roles: string[] = [],
    includeChildRequests: boolean = false,
  ): Promise<ScenarioData | null> {
    try {
      if (testRun.samplesPurgedAt) {
        return await this.getScenarioDataFromRollup(testRun, scenarioName, userId, roles, includeChildRequests);
      }
      // The run window, from the entity already in hand. Not optional: without it each
      // of these two reads locks every chunk of `transactions`. See @perfana/shared/database/run-window.
      const time = timeBoundsSql(analysisBoundsFromEntity(testRun), 'txn.time', 3);
      // Build organization filter for test_run validation
      const orgFilter = await this.resolveOrgFilter(userId, roles, time.nextIndex, 'tr');

      // Query transactions for this test run and scenario with organization filtering
      const query = `
        SELECT
          txn.transaction_name,
          ROUND(AVG(txn.response_time)::numeric, 2) as avg_ms,
          ROUND(PERCENTILE_CONT(0.95) WITHIN GROUP (ORDER BY txn.response_time)::numeric, 2) as p95_ms,
          ROUND(PERCENTILE_CONT(0.99) WITHIN GROUP (ORDER BY txn.response_time)::numeric, 2) as p99_ms,
          COUNT(CASE WHEN txn.success = true THEN 1 END) as pass,
          COUNT(CASE WHEN txn.success = false THEN 1 END) as fail,
          COUNT(*) as total
        FROM transactions txn
        JOIN test_runs tr ON tr.test_run_id = txn.test_run_id
        WHERE txn.test_run_id = $1
          AND txn.scenario_name = $2
          ${time.clause}
          ${orgFilter.clause}
        GROUP BY txn.transaction_name
        ORDER BY txn.transaction_name
      `;

      const transactions = await withRequestEm(this.testRunRepo).query(
        query, [testRun.testRunId, scenarioName, ...time.params, ...orgFilter.params]);

      if (!transactions || transactions.length === 0) {
        return null;
      }

      // Query time-series data for the chart with organization filtering
      const timeSeriesQuery = `
        SELECT
          txn.transaction_name,
          time_bucket('1 minute', txn.time) as time_bucket,
          AVG(txn.response_time) as avg_response_time
        FROM transactions txn
        JOIN test_runs tr ON tr.test_run_id = txn.test_run_id
        WHERE txn.test_run_id = $1
          AND txn.scenario_name = $2
          ${time.clause}
          ${orgFilter.clause}
        GROUP BY txn.transaction_name, time_bucket
        ORDER BY txn.transaction_name, time_bucket
      `;

      const timeSeriesData = await withRequestEm(this.testRunRepo).query(
        timeSeriesQuery, [testRun.testRunId, scenarioName, ...time.params, ...orgFilter.params]);

      const childrenByTransaction = includeChildRequests
        ? await this.getChildRequestsByTransaction(testRun, scenarioName, userId, roles)
        : new Map<string, ReportTransaction[]>();

      // Format data for chart rendering
      return {
        scenario: scenarioName,
        transactions: transactions.map((txn: TransactionRow) => ({
          name: txn.transaction_name,
          avgMs: parseFloat(txn.avg_ms) || 0,
          p95Ms: parseFloat(txn.p95_ms) || 0,
          p99Ms: parseFloat(txn.p99_ms) || 0,
          pass: parseInt(txn.pass) || 0,
          fail: parseInt(txn.fail) || 0,
          errPct: parseInt(txn.total) > 0 ? ((parseInt(txn.fail) / parseInt(txn.total)) * 100) : 0,
          ...(childrenByTransaction.has(txn.transaction_name)
            ? { children: childrenByTransaction.get(txn.transaction_name) }
            : {}),
        })),
        timeSeries: timeSeriesData,
      };
    } catch (error) {
      this.logger.error(`Failed to fetch scenario data for ${scenarioName}:`, error);
      return null;
    }
  }

  /**
   * getScenarioDataFromDatabase for a run whose raw samples data retention removed.
   *
   * The table reads the transaction rollup's full-run rows (`ramp_up_excluded = false`, the
   * same padded window the raw read covers), so p95/p99 are t-digest approximations rather
   * than exact. The chart reads `transactions_1m`, which outlives the samples until
   * AGGREGATE_RETENTION_DAYS; once that is gone too the series is empty and the renderer
   * draws no chart. The aggregate is keyed by system and environment, not by run, so its
   * bounds are the run's own window (`caggRunWindow`), passed as bind parameters, and it is not
   * read at all when another run of that system and environment overlaps it.
   */
  private async getScenarioDataFromRollup(
    testRun: TestRun,
    scenarioName: string,
    userId: string,
    roles: string[],
    includeChildRequests: boolean,
  ): Promise<ScenarioData | null> {
    const em = withRequestEm(this.testRunRepo);
    const orgFilter = await this.resolveOrgFilter(userId, roles, 3, 'tr');
    const transactions: TransactionRow[] = await em.query(
      `SELECT
         s.transaction_name,
         ROUND(s.avg_response_time::numeric, 2)                 AS avg_ms,
         ROUND(approx_percentile(0.95, s.pct_agg)::numeric, 2)  AS p95_ms,
         ROUND(approx_percentile(0.99, s.pct_agg)::numeric, 2)  AS p99_ms,
         s.passed_count                                         AS pass,
         s.failed_count                                         AS fail,
         s.total_count                                          AS total
       FROM test_run_transaction_stats s
       JOIN test_runs tr ON tr.test_run_id = s.test_run_id
       WHERE s.test_run_id = $1
         AND s.scenario_name = $2
         AND s.ramp_up_excluded = false
         AND s.total_count > 0
         ${orgFilter.clause}
       ORDER BY s.transaction_name`,
      [testRun.testRunId, scenarioName, ...orgFilter.params],
    );
    if (transactions.length === 0) return null;

    const window = caggRunWindow(testRun.startTime, testRun.endTime);
    const timeSeries = window && !(await this.overlappingRunExists(
      testRun.testRunId, testRun.systemUnderTestId, testRun.testEnvironment, window))
      ? await em.query(
        `SELECT c.transaction_name,
                c.bucket AS time_bucket,
                SUM(c.avg_rt * c.n) / NULLIF(SUM(c.n), 0) AS avg_response_time
           FROM transactions_1m c
           JOIN systems_under_test sut ON sut.name = c.system_under_test
          WHERE sut.id = $1
            AND c.test_environment = $2
            AND c.scenario_name = $3
            AND c.bucket >= $4::timestamptz
            AND c.bucket <  $5::timestamptz
          GROUP BY 1, 2
          ORDER BY 1, 2`,
        [testRun.systemUnderTestId, testRun.testEnvironment, scenarioName, window.from, window.to],
      )
      : [];

    const childrenByTransaction = includeChildRequests
      ? await this.getChildRequestsByTransaction(testRun, scenarioName, userId, roles)
      : new Map<string, ReportTransaction[]>();

    return {
      scenario: scenarioName,
      transactions: transactions.map((txn: TransactionRow) => {
        const total = Number(txn.total) || 0;
        const fail = Number(txn.fail) || 0;
        return {
          name: txn.transaction_name,
          avgMs: Number(txn.avg_ms) || 0,
          p95Ms: Number(txn.p95_ms) || 0,
          p99Ms: Number(txn.p99_ms) || 0,
          pass: Number(txn.pass) || 0,
          fail,
          errPct: total > 0 ? (fail / total) * 100 : 0,
          ...(childrenByTransaction.has(txn.transaction_name)
            ? { children: childrenByTransaction.get(txn.transaction_name) }
            : {}),
        };
      }),
      timeSeries,
    };
  }

  /**
   * Whether data retention removed this run's raw samples. Such a run is read from the
   * transaction rollup instead of `transactions` / `requests_raw`, which hold nothing for it.
   */
  private async samplesPurged(testRunId: string, userId: string, roles: string[]): Promise<boolean> {
    const orgFilter = await this.resolveOrgFilter(userId, roles, 2, 'tr');
    const rows: Array<{ purged: boolean }> = await withRequestEm(this.testRunRepo).query(
      `SELECT tr.samples_purged_at IS NOT NULL AS purged FROM test_runs tr
        WHERE tr.test_run_id = $1 ${orgFilter.clause}`,
      [testRunId, ...orgFilter.params],
    );
    return rows[0]?.purged === true;
  }

  /**
   * Whether another run of the same system and environment overlaps `window`. The 1-minute
   * aggregates are keyed by system NAME and environment, not by run, workload or organization,
   * so such a run's samples would be averaged into this one's chart: the caller draws no chart
   * instead. Matched by name across all organizations, because a system name is unique only
   * within one and another tenant's same-named system lands in the same aggregate rows.
   */
  private async overlappingRunExists(
    testRunId: string,
    systemUnderTestId: string,
    testEnvironment: string,
    window: { from: Date; to: Date },
  ): Promise<boolean> {
    // No org filter, on purpose: a run the filter hides is still inside the aggregate. Only a
    // boolean leaves this method, never anything about the other run.
    const rows: unknown[] = await withRequestEm(this.testRunRepo).query(
      `SELECT 1 FROM test_runs o
         JOIN systems_under_test os ON os.id = o.system_under_test_id
         JOIN systems_under_test mine ON mine.name = os.name
        WHERE mine.id = $1
          AND o.test_environment = $2
          AND o.test_run_id <> $3
          AND o.start_time < $5::timestamptz
          AND COALESCE(o.end_time, now()) > $4::timestamptz
        LIMIT 1`,
      [systemUnderTestId, testEnvironment, testRunId, window.from, window.to],
    );
    return rows.length > 0;
  }

  /**
   * Everything the Error Analysis section shows, in one pass.
   *
   * The queries mirror TestRunsErrorAnalysisService, which owns the same shapes for
   * the app's error views. They are re-issued here rather than delegated because that
   * service reads through the plain data source with no organization filter — fine
   * behind an authenticated controller that has already checked the run, wrong for a
   * fetcher that also serves unauthenticated share links. resolveOrgFilter applies the
   * report convention instead: empty userId = system call, real users get org-scoped
   * results.
   *
   * Aggregates only, by design — see ReportErrorAnalysis.
   */
  async getErrorAnalysis(
    testRun: TestRun,
    scenarios: string[],
    excludeRampUp: boolean,
    userId: string = '',
    roles: string[] = [],
  ): Promise<ReportErrorAnalysis> {
    const empty: ReportErrorAnalysis = {
      totalErrors: 0, errorRate: null, totalRequests: null, uniqueResponseCodes: 0,
      transactionsWithErrors: 0, byCode: [], byTransaction: [], overTime: [],
    };
    try {
      // Always bounded: with the toggle on this is the analysis window (start after
      // ramp-up, end before ramp-down, the Performance Analysis card's), with it off the
      // run's own padded window. The second is not cosmetic — an unbounded read locks
      // every chunk of `requests_error`. See @perfana/shared/database/run-window.
      const bounds: string[] = [];
      const params: unknown[] = [testRun.testRunId];
      const time = timeBoundsSql(analysisBoundsFromEntity(testRun, excludeRampUp), 'e.time', 2);
      bounds.push(time.clause);
      params.push(...time.params);
      if (scenarios.length > 0) {
        params.push(scenarios);
        bounds.push(`AND COALESCE(e.scenario_name, '') = ANY($${params.length})`);
      }
      const orgFilter = await this.resolveOrgFilter(userId, roles, params.length + 1, 'tr');
      params.push(...orgFilter.params);
      const where = `e.test_run_id = $1 ${bounds.join(' ')} ${orgFilter.clause}`;
      const from = `FROM requests_error e JOIN test_runs tr ON tr.test_run_id = e.test_run_id WHERE ${where}`;

      const [codeRows, txnRows, timeRows] = await Promise.all([
        withRequestEm(this.testRunRepo).query(
          `SELECT e.response_code, COUNT(*) AS error_count,
                  ROUND(AVG(e.response_time)) AS avg_rt,
                  MIN(e.response_time) AS min_rt, MAX(e.response_time) AS max_rt
           ${from}
           GROUP BY e.response_code
           ORDER BY error_count DESC`, params),
        withRequestEm(this.testRunRepo).query(
          `SELECT e.transaction_name, e.sampler_name, e.url, e.response_code,
                  COUNT(*) AS error_count, ROUND(AVG(e.response_time)) AS avg_rt
           ${from}
           GROUP BY e.transaction_name, e.sampler_name, e.url, e.response_code
           ORDER BY error_count DESC`, params),
        withRequestEm(this.testRunRepo).query(
          `SELECT time_bucket('1 minute', e.time) AS bucket, e.response_code, COUNT(*) AS error_count
           ${from}
           GROUP BY bucket, e.response_code
           ORDER BY bucket ASC`, params),
      ]);

      const num = (v: unknown) => (v == null ? null : Number(v));
      const int = (v: unknown) => parseInt(String(v ?? 0), 10) || 0;
      const totalErrors = (codeRows as Array<Record<string, unknown>>).reduce((n, r) => n + int(r.error_count), 0);
      if (totalErrors === 0) return empty;
      const share = (count: number) => (totalErrors > 0 ? (count / totalErrors) * 100 : 0);

      // The denominator for the error rate: every request the run made in the same
      // window. Counted from the sampler rollup rather than requests_raw, which is
      // sampled on large runs and would inflate the rate.
      const totalRows: Array<{ total: string | null }> = await withRequestEm(this.testRunRepo).query(
        `SELECT SUM(s.total_count) AS total
           FROM test_run_sampler_stats s
           JOIN test_runs tr ON tr.test_run_id = s.test_run_id
          WHERE s.test_run_id = $1
            AND s.ramp_up_excluded = $2
            ${scenarios.length > 0 ? `AND COALESCE(NULLIF(s.scenario_name, ''), '') = ANY($3)` : ''}`,
        scenarios.length > 0
          ? [testRun.testRunId, excludeRampUp, scenarios]
          : [testRun.testRunId, excludeRampUp],
      );
      const totalRequests = num(totalRows?.[0]?.total);

      const buckets = new Map<number, Record<string, number>>();
      for (const row of timeRows as Array<Record<string, unknown>>) {
        const t = new Date(row.bucket as string).getTime();
        const counts = buckets.get(t) ?? {};
        counts[String(row.response_code ?? 'unknown')] = int(row.error_count);
        buckets.set(t, counts);
      }

      return {
        totalErrors,
        totalRequests,
        errorRate: totalRequests && totalRequests > 0 ? (totalErrors / totalRequests) * 100 : null,
        uniqueResponseCodes: (codeRows as unknown[]).length,
        transactionsWithErrors: new Set(
          (txnRows as Array<Record<string, unknown>>).map((r) => String(r.transaction_name)),
        ).size,
        byCode: (codeRows as Array<Record<string, unknown>>).map((r) => ({
          responseCode: String(r.response_code ?? 'unknown'),
          errorCount: int(r.error_count),
          share: share(int(r.error_count)),
          avgResponseTime: num(r.avg_rt),
          minResponseTime: num(r.min_rt),
          maxResponseTime: num(r.max_rt),
        })),
        byTransaction: (txnRows as Array<Record<string, unknown>>).map((r) => ({
          transactionName: String(r.transaction_name ?? ''),
          samplerName: String(r.sampler_name ?? ''),
          url: (r.url as string) ?? null,
          responseCode: (r.response_code as string) ?? null,
          errorCount: int(r.error_count),
          share: share(int(r.error_count)),
          avgResponseTime: num(r.avg_rt),
        })),
        overTime: [...buckets.entries()]
          .sort(([a], [b]) => a - b)
          .map(([t, countsByCode]) => ({ time: new Date(t), countsByCode })),
      };
    } catch (error) {
      this.logger.error(`Failed to fetch error analysis for ${testRun.testRunId}:`, error);
      return empty;
    }
  }

  /**
   * The controller chain each sampler ran under, keyed `transaction\u0000scenario\u0000sampler`.
   *
   * A trimmed port of TestRunsPerformanceQueryService.attachParallelGroups — the report needs the
   * chain to band its request tables, not the parallel-group timings or the apdex machinery that
   * service also assembles, and that service is org-gated in a way report rendering (empty
   * userId) cannot satisfy.
   *
   * Bounded the same way and for the same reason: chain membership is fixed by the test plan and
   * repeats every iteration, so the first slice of a transaction's rows names every chain it has.
   * The LIMIT sits inside the lateral and the chain filter outside it, so the bound is on rows
   * *scanned* — a run recorded before the column existed must not scan a whole transaction
   * hunting for matches that do not exist.
   *
   * `source_element_path` ends AT THE SAMPLER, so its last entry is dropped: the table already
   * has a row for the sampler and would otherwise band every request under a copy of itself. Its
   * retired predecessor `parent_controllers` ends at the innermost controller and needs no trim.
   */
  async getSamplerControllerChains(
    testRunId: string,
    transactionNames: string[],
    userId: string = '',
    roles: string[] = [],
  ): Promise<Map<string, { chain: ControllerRef[]; firstSeen: number }>> {
    const chains = new Map<string, { chain: ControllerRef[]; firstSeen: number }>();
    if (transactionNames.length === 0) return chains;
    try {
      // The chains exist only in `requests_raw`; without them the tables are flat, as below.
      if (await this.samplesPurged(testRunId, userId, roles)) return chains;
      // The LIMIT inside the lateral bounds rows *returned*, not chunks locked, so the
      // run window is still needed — one extra PK read. See @perfana/shared/database/run-window.
      const time = timeBoundsSql(
        await this.getAnalysisWindowBounds(testRunId, false, userId, roles), 'time', 3);
      const orgFilter = await this.resolveOrgFilter(userId, roles, time.nextIndex, 'tr');
      const rows: Array<Record<string, unknown>> = await withRequestEm(this.testRunRepo).query(
        `SELECT txn.name AS transaction_name, r.scenario_name, r.sampler_name, r.chain,
                MIN(r.seq) AS first_seen
           FROM unnest($2::text[]) AS txn(name)
           CROSS JOIN LATERAL (
             SELECT rr.scenario_name, rr.sampler_name,
                    COALESCE(
                      (SELECT jsonb_agg(
                                jsonb_build_object(
                                  'name', e ->> 'name',
                                  'class', e ->> 'class',
                                  'occurrence', e -> 'occurrence')
                                ORDER BY ord)
                         FROM jsonb_array_elements(rr.source_element_path)
                              WITH ORDINALITY AS t(e, ord)
                        WHERE ord < jsonb_array_length(rr.source_element_path)),
                      (SELECT jsonb_agg(
                                jsonb_build_object('name', e ->> 'name', 'class', e ->> 'class')
                                ORDER BY ord)
                         FROM jsonb_array_elements(rr.parent_controllers)
                              WITH ORDINALITY AS t(e, ord))
                    ) AS chain,
                    ROW_NUMBER() OVER (ORDER BY rr.time) AS seq
               FROM (
                      SELECT sampler_name, scenario_name, parent_controllers,
                             source_element_path, time
                        FROM requests_raw
                       WHERE test_run_id = $1
                         AND transaction_name = txn.name
                         ${time.clause}
                       ORDER BY time
                       LIMIT ${REQUEST_CHAIN_SCAN_ROWS}
                    ) rr
           ) r
           JOIN test_runs tr ON tr.test_run_id = $1
          WHERE r.chain IS NOT NULL
            ${orgFilter.clause}
          GROUP BY 1, 2, 3, 4`,
        [testRunId, transactionNames, ...time.params, ...orgFilter.params],
      );

      // A sampler that ran at two different plan positions has no single answer here: the sampler
      // rollup holds one row per (sampler_name, scenario_name), so its numbers already cover both
      // positions. Banding it under one of them would misattribute them, so it is left unbanded.
      const CONFLICT = Symbol('conflict');
      const seen = new Map<string, ControllerRef[] | typeof CONFLICT>();
      const firstSeen = new Map<string, number>();

      for (const row of rows) {
        const key = `${row.transaction_name as string}\u0000${(row.scenario_name as string) ?? ''}\u0000${row.sampler_name as string}`;
        const chain = (row.chain as ControllerRef[]) ?? [];
        const seq = Number(row.first_seen) || 0;
        firstSeen.set(key, Math.min(firstSeen.get(key) ?? seq, seq));
        const previous = seen.get(key);
        if (previous === undefined) {
          seen.set(key, chain);
        } else if (previous !== CONFLICT && !sameControllerChain(previous, chain)) {
          seen.set(key, CONFLICT);
        }
      }

      for (const [key, chain] of seen) {
        if (chain === CONFLICT) continue;
        chains.set(key, { chain, firstSeen: firstSeen.get(key) ?? 0 });
      }
    } catch (error) {
      // No chains just means flat request tables, which is what they were before.
      this.logger.error(`Failed to fetch controller chains for ${testRunId}:`, error);
    }
    return chains;
  }

  /**
   * Every scenario that ran in this test run, in the order the transactions
   * table lists them. Used when the section selects no scenario at all, which
   * the config form presents as "all scenarios".
   */
  async listScenarioNames(
    testRun: TestRun,
    userId: string = '',
    roles: string[] = [],
  ): Promise<string[]> {
    try {
      if (testRun.samplesPurgedAt) {
        const orgFilter = await this.resolveOrgFilter(userId, roles, 2, 'tr');
        const rows: Array<{ scenario_name: string }> = await withRequestEm(this.testRunRepo).query(
          `SELECT DISTINCT s.scenario_name
           FROM test_run_transaction_stats s
           JOIN test_runs tr ON tr.test_run_id = s.test_run_id
           WHERE s.test_run_id = $1
             AND s.scenario_name <> ''
             ${orgFilter.clause}
           ORDER BY s.scenario_name`,
          [testRun.testRunId, ...orgFilter.params],
        );
        return rows.map((r) => r.scenario_name);
      }
      // Bounded from the entity in hand; see @perfana/shared/database/run-window.
      const time = timeBoundsSql(analysisBoundsFromEntity(testRun), 'txn.time', 2);
      const orgFilter = await this.resolveOrgFilter(userId, roles, time.nextIndex, 'tr');
      const rows: Array<{ scenario_name: string | null }> = await withRequestEm(this.testRunRepo).query(
        `SELECT DISTINCT txn.scenario_name
         FROM transactions txn
         JOIN test_runs tr ON tr.test_run_id = txn.test_run_id
         WHERE txn.test_run_id = $1
           AND txn.scenario_name IS NOT NULL
           ${time.clause}
           ${orgFilter.clause}
         ORDER BY txn.scenario_name`,
        [testRun.testRunId, ...time.params, ...orgFilter.params],
      );
      return rows.map((r) => r.scenario_name).filter((n): n is string => !!n);
    } catch (error) {
      this.logger.error(`Failed to list scenarios for ${testRun.testRunId}:`, error);
      return [];
    }
  }

  /**
   * The samplers that ran inside each transaction of a scenario, keyed by
   * transaction name.
   *
   * Percentiles come from the stored `pct_agg` tdigest rather than from raw
   * samples: `transactions` holds one row per transaction occurrence and has no
   * sampler column at all, so the request level only exists pre-aggregated in
   * `test_run_sampler_stats`. `ramp_up_excluded = false` is deliberate — the
   * parent numbers above come from an unfiltered scan of `transactions`, and a
   * child that silently covered a shorter window would not add up.
   */
  private async getChildRequestsByTransaction(
    testRun: TestRun,
    scenarioName: string,
    userId: string = '',
    roles: string[] = [],
  ): Promise<Map<string, ReportTransaction[]>> {
    const byTransaction = new Map<string, ReportTransaction[]>();
    try {
      const orgFilter = await this.resolveOrgFilter(userId, roles, 3, 'tr');
      const rows: Array<Record<string, string | null>> = await withRequestEm(this.testRunRepo).query(
        `SELECT
           trss.transaction_name,
           trss.sampler_name,
           ROUND(trss.avg_response_time::numeric, 2)              AS avg_ms,
           ROUND(approx_percentile(0.95, trss.pct_agg)::numeric, 2) AS p95_ms,
           ROUND(approx_percentile(0.99, trss.pct_agg)::numeric, 2) AS p99_ms,
           trss.passed_count                                      AS pass,
           trss.failed_count                                      AS fail,
           trss.total_count                                       AS total
         FROM test_run_sampler_stats trss
         JOIN test_runs tr ON tr.test_run_id = trss.test_run_id
         WHERE trss.test_run_id = $1
           AND trss.scenario_name = $2
           AND trss.ramp_up_excluded = false
           AND trss.total_count > 0
           ${orgFilter.clause}
         ORDER BY trss.transaction_name, trss.sampler_name`,
        [testRun.testRunId, scenarioName, ...orgFilter.params],
      );

      // The plan structure the requests ran under, so the report can band them the way the
      // Performance Analysis card does. Absent for engines that record no chain, which just
      // leaves the flat table.
      const chains = await this.getSamplerControllerChains(
        testRun.testRunId,
        [...new Set(rows.map((r) => r.transaction_name ?? ''))],
        userId,
        roles,
      );

      for (const row of rows) {
        const parent = row.transaction_name ?? '';
        const total = parseInt(row.total ?? '0') || 0;
        const fail = parseInt(row.fail ?? '0') || 0;
        const list = byTransaction.get(parent) ?? [];
        const chain = chains.get(`${parent}\u0000${scenarioName}\u0000${row.sampler_name ?? ''}`);
        list.push({
          name: row.sampler_name ?? '',
          avgMs: parseFloat(row.avg_ms ?? '0') || 0,
          p95Ms: parseFloat(row.p95_ms ?? '0') || 0,
          p99Ms: parseFloat(row.p99_ms ?? '0') || 0,
          pass: parseInt(row.pass ?? '0') || 0,
          fail,
          errPct: total > 0 ? (fail / total) * 100 : 0,
          ...(chain ? { parentControllers: chain.chain, firstSeen: chain.firstSeen } : {}),
        });
        byTransaction.set(parent, list);
      }
    } catch (error) {
      // A missing request level must not take the whole section down — the
      // parent table is still the answer to the section's question.
      this.logger.error(`Failed to fetch child requests for ${scenarioName}:`, error);
    }
    return byTransaction;
  }

  /**
   * Ranked transaction rows for the Top 10 Lists section (transactions scope).
   * Aggregated per (transaction, scenario) from test_run_transaction_stats.
   */
  async getTop10TransactionRows(
    testRun: TestRun,
    scenarios: string[],
    excludeRampUp: boolean,
    userId: string = '',
    roles: string[] = [],
  ): Promise<Top10Row[]> {
    const params: unknown[] = [testRun.testRunId, excludeRampUp];
    let scenarioClause = '';
    if (scenarios.length > 0) {
      params.push(scenarios);
      scenarioClause = `AND COALESCE(NULLIF(trs.scenario_name, ''), 'No Scenario') = ANY($${params.length})`;
    }
    const orgFilter = await this.resolveOrgFilter(userId, roles, params.length + 1, 'tr');
    params.push(...orgFilter.params);

    const query = `
      SELECT
        trs.transaction_name        AS label,
        NULL::text                  AS secondary_label,
        trs.scenario_name,
        trs.avg_response_time,
        trs.total_count,
        trs.failed_count
      FROM test_run_transaction_stats trs
      JOIN test_runs tr ON tr.test_run_id = trs.test_run_id
      WHERE trs.test_run_id = $1
        AND trs.ramp_up_excluded = $2
        AND trs.total_count > 0
        ${scenarioClause}
        ${orgFilter.clause}
    `;
    const rows: RawTop10Row[] = await withRequestEm(this.testRunRepo).query(query, params);
    // The rows are the analysis window's when excludeRampUp, so the rate is per second of it.
    return mapRawToTop10Rows(rows, rateSecondsFromEntity(testRun, excludeRampUp));
  }

  /**
   * Ranked sampler rows for the Top 10 Lists section (requests / urls scope).
   * requests: one row per sampler, url pattern as secondary_label.
   * urls (groupByUrl): aggregated per (url pattern, scenario), weighted avg RT.
   */
  async getTop10SamplerRows(
    testRun: TestRun,
    scenarios: string[],
    excludeRampUp: boolean,
    groupByUrl: boolean,
    userId: string = '',
    roles: string[] = [],
  ): Promise<Top10Row[]> {
    const params: unknown[] = [testRun.testRunId, excludeRampUp];
    let scenarioClause = '';
    if (scenarios.length > 0) {
      params.push(scenarios);
      scenarioClause = `AND COALESCE(NULLIF(trss.scenario_name, ''), 'No Scenario') = ANY($${params.length})`;
    }
    const orgFilter = await this.resolveOrgFilter(userId, roles, params.length + 1, 'tr');
    params.push(...orgFilter.params);

    const urlExpr = `COALESCE(LOWER(up.normalized_url), trss.sampler_name)`;
    const query = groupByUrl
      ? `
        SELECT
          ${urlExpr}                 AS label,
          NULL::text                 AS secondary_label,
          trss.scenario_name,
          ROUND((SUM(trss.avg_response_time * trss.total_count) / NULLIF(SUM(trss.total_count), 0))::numeric, 2) AS avg_response_time,
          SUM(trss.total_count)      AS total_count,
          SUM(trss.failed_count)     AS failed_count
        FROM test_run_sampler_stats trss
        JOIN test_runs tr ON tr.test_run_id = trss.test_run_id
        LEFT JOIN url_patterns up
          ON  up.url_hash          = trss.url_hash
          AND up.system_under_test = trss.system_under_test
          AND up.test_environment  = trss.test_environment
        WHERE trss.test_run_id = $1
          AND trss.ramp_up_excluded = $2
          AND trss.total_count > 0
          ${scenarioClause}
          ${orgFilter.clause}
        GROUP BY label, trss.scenario_name
      `
      : `
        SELECT
          trss.sampler_name          AS label,
          LOWER(up.normalized_url)   AS secondary_label,
          trss.scenario_name,
          trss.avg_response_time,
          trss.total_count,
          trss.failed_count
        FROM test_run_sampler_stats trss
        JOIN test_runs tr ON tr.test_run_id = trss.test_run_id
        LEFT JOIN url_patterns up
          ON  up.url_hash          = trss.url_hash
          AND up.system_under_test = trss.system_under_test
          AND up.test_environment  = trss.test_environment
        WHERE trss.test_run_id = $1
          AND trss.ramp_up_excluded = $2
          AND trss.total_count > 0
          ${scenarioClause}
          ${orgFilter.clause}
      `;
    const rows: RawTop10Row[] = await withRequestEm(this.testRunRepo).query(query, params);
    // The rows are the analysis window's when excludeRampUp, so the rate is per second of it.
    return mapRawToTop10Rows(rows, rateSecondsFromEntity(testRun, excludeRampUp));
  }

  /**
   * Run-wide aggregate time-series across ALL transactions (no GROUP BY
   * transaction_name) — the same aggregate the /aggregated-metric-timeseries
   * endpoint produces, for report rendering.
   * Re-derived (not a literal copy) from TestRunsPerformanceQueryService.getAggregatedMetricTimeseries,
   * and it must stay value-identical to it: the graphs section draws a saved graph preset's
   * "All aggregated" series from HERE while the Graphs card draws the same series from THERE, and a
   * reader comparing the two is entitled to one line, not two.
   *
   * That is why the percentiles are TimescaleDB `approx_percentile(percentile_agg(...))` rather than
   * core-Postgres `PERCENTILE_CONT` — exact would be the better number in isolation, but it is a
   * different number: measured against the endpoint on a real run, up to 21% apart on a spiky bucket
   * (580 ms on a p95). The t-digest is also the cheaper of the two, since it needs no sort.
   * `avg` and `max` are the same expression either way.
   */
  async getAggregatedSeries(
    testRunId: string,
    metric: 'transaction_response_time' | 'request_response_time' | 'error_percentage',
    stat: 'avg' | 'p50' | 'p90' | 'p95' | 'p99' | 'max',
    excludeRampUp: boolean = true,
    userId: string = '',
    roles: string[] = [],
  ): Promise<{ time: Date; value: number }[]> {
    if (await this.samplesPurged(testRunId, userId, roles)) {
      return this.getAggregatedSeriesFromCagg(testRunId, metric, stat, excludeRampUp, userId, roles);
    }
    // Built by the shared helper rather than `($n IS NULL OR …)`: that spelling folds to
    // TRUE at plan time when the bound is null, which is the shape #674 exists to remove,
    // and it is invisible to the `= false OR` grep the docs tell the next reader to run.
    const time = timeBoundsSql(
      await this.getAnalysisWindowBounds(testRunId, excludeRampUp, userId, roles), 't.time', 2);
    const orgFilter = await this.resolveOrgFilter(userId, roles, time.nextIndex, 'tr');

    const statExprMap: Record<typeof stat, string> = {
      avg: 'ROUND(AVG(t.response_time)::numeric, 2)',
      p50: 'ROUND(approx_percentile(0.50, percentile_agg(t.response_time::double precision))::numeric, 2)',
      p90: 'ROUND(approx_percentile(0.90, percentile_agg(t.response_time::double precision))::numeric, 2)',
      p95: 'ROUND(approx_percentile(0.95, percentile_agg(t.response_time::double precision))::numeric, 2)',
      p99: 'ROUND(approx_percentile(0.99, percentile_agg(t.response_time::double precision))::numeric, 2)',
      max: 'MAX(t.response_time)::numeric',
    };

    let query: string;
    if (metric === 'error_percentage') {
      query = `
        SELECT date_trunc('minute', t.time) AS time,
          ROUND(COUNT(*) FILTER (WHERE NOT t.success)::numeric / NULLIF(COUNT(*), 0) * 100, 2) AS value
        FROM requests_raw t
        JOIN test_runs tr ON tr.test_run_id = t.test_run_id
        WHERE t.test_run_id = $1
          ${time.clause}
          ${orgFilter.clause}
        GROUP BY 1
        ORDER BY 1
      `;
    } else {
      const table = metric === 'transaction_response_time' ? 'transactions' : 'requests_raw';
      query = `
        SELECT date_trunc('minute', t.time) AS time, ${statExprMap[stat]} AS value
        FROM ${table} t
        JOIN test_runs tr ON tr.test_run_id = t.test_run_id
        WHERE t.test_run_id = $1
          ${time.clause}
          ${orgFilter.clause}
        GROUP BY 1
        ORDER BY 1
      `;
    }

    const rows: Array<{ time: string; value: string | null }> =
      await withRequestEm(this.testRunRepo).query(query, [testRunId, ...time.params, ...orgFilter.params]);
    return rows.map((r) => ({ time: new Date(r.time), value: r.value == null ? 0 : Number(r.value) }));
  }

  /**
   * getAggregatedSeries for a run past samples retention, from the 1-minute aggregates, which
   * outlive the samples until AGGREGATE_RETENTION_DAYS. Same 1-minute buckets as the raw read;
   * percentiles come from the aggregate's sketch, so they are approximate. Empty once the
   * aggregates are gone too. Keyed by system and environment, so bounded by the run's own
   * window, never the padded lock window.
   */
  private async getAggregatedSeriesFromCagg(
    testRunId: string,
    metric: 'transaction_response_time' | 'request_response_time' | 'error_percentage',
    stat: 'avg' | 'p50' | 'p90' | 'p95' | 'p99' | 'max',
    excludeRampUp: boolean,
    userId: string,
    roles: string[],
  ): Promise<{ time: Date; value: number }[]> {
    const em = withRequestEm(this.testRunRepo);
    const orgFilter = await this.resolveOrgFilter(userId, roles, 2, 'tr');
    const run = (await em.query(
      `SELECT tr.system_under_test_id, tr.test_environment, tr.start_time, tr.end_time, tr.ramp_up, tr.ramp_down
         FROM test_runs tr WHERE tr.test_run_id = $1 ${orgFilter.clause}`,
      [testRunId, ...orgFilter.params],
    ))[0];
    if (!run) return [];
    let window = caggRunWindow(run.start_time, run.end_time);
    if (window && excludeRampUp) {
      const b = analysisBoundsFromRow(run, true);
      // Unpadded only when the offsets apply; otherwise the run window above stands.
      window = {
        from: b.startCutoff && b.startCutoff > window.from ? b.startCutoff : window.from,
        to: b.endCutoff && b.endCutoff < window.to ? b.endCutoff : window.to,
      };
    }
    if (!window) return [];
    if (await this.overlappingRunExists(testRunId, run.system_under_test_id, run.test_environment, window)) {
      return [];
    }

    const pct = (p: number) => `approx_percentile(${p}, rollup(c.pct_agg))`;
    const valueExpr = metric === 'error_percentage'
      ? 'SUM(c.n_err)::numeric / NULLIF(SUM(c.n), 0) * 100'
      : ({
        avg: 'SUM(c.avg_rt * c.n) / NULLIF(SUM(c.n), 0)',
        p50: pct(0.5), p90: pct(0.9), p95: pct(0.95), p99: pct(0.99),
        max: 'MAX(c.max_rt)',
      } as const)[stat];
    const table = metric === 'transaction_response_time' ? 'transactions_1m' : 'requests_raw_1m';
    const rows: Array<{ time: string; value: string | null }> = await em.query(
      `SELECT c.bucket AS time, ROUND((${valueExpr})::numeric, 2) AS value
         FROM ${table} c
         JOIN systems_under_test sut ON sut.name = c.system_under_test
        WHERE sut.id = $1
          AND c.test_environment = $2
          AND c.bucket >= $3::timestamptz
          AND c.bucket <  $4::timestamptz
        GROUP BY 1
        ORDER BY 1`,
      [run.system_under_test_id, run.test_environment, window.from, window.to],
    );
    return rows.map((r) => ({ time: new Date(r.time), value: r.value == null ? 0 : Number(r.value) }));
  }

  /**
   * Run-wide scalar aggregate across ALL transactions for the comparison table
   * (single row, no GROUP BY).
   */
  async getAggregatedScalars(
    testRunId: string,
    userId: string = '',
    roles: string[] = [],
  ): Promise<{ avg: number | null; p90: number | null; p95: number | null; p99: number | null; pass: number; fail: number }> {
    // A run past samples retention rolls up its stored digests instead: the full-run rows,
    // the same padded window the raw read covers, with approximate rather than exact percentiles.
    if (await this.samplesPurged(testRunId, userId, roles)) {
      const orgFilter = await this.resolveOrgFilter(userId, roles, 2, 'tr');
      const rows: Array<Record<string, string | null>> = await withRequestEm(this.testRunRepo).query(
        `WITH agg AS (
           SELECT rollup(s.pct_agg) AS pct_agg,
                  SUM(s.avg_response_time * s.total_count) / NULLIF(SUM(s.total_count), 0) AS avg,
                  SUM(s.passed_count) AS pass,
                  SUM(s.failed_count) AS fail
           FROM test_run_transaction_stats s
           JOIN test_runs tr ON tr.test_run_id = s.test_run_id
           WHERE s.test_run_id = $1
             AND s.ramp_up_excluded = false
             AND s.total_count > 0
             ${orgFilter.clause}
         )
         SELECT ROUND(a.avg::numeric, 2) AS avg,
                ROUND(approx_percentile(0.90, a.pct_agg)::numeric, 2) AS p90,
                ROUND(approx_percentile(0.95, a.pct_agg)::numeric, 2) AS p95,
                ROUND(approx_percentile(0.99, a.pct_agg)::numeric, 2) AS p99,
                a.pass, a.fail
         FROM agg a`,
        [testRunId, ...orgFilter.params],
      );
      const r = rows[0] ?? {};
      const num = (v: string | null | undefined) => (v == null ? null : Number(v));
      return {
        avg: num(r.avg), p90: num(r.p90), p95: num(r.p95), p99: num(r.p99),
        pass: Number(r.pass ?? 0), fail: Number(r.fail ?? 0),
      };
    }
    // Bounded; see @perfana/shared/database/run-window.
    const time = timeBoundsSql(
      await this.getAnalysisWindowBounds(testRunId, false, userId, roles), 't.time', 2);
    const orgFilter = await this.resolveOrgFilter(userId, roles, time.nextIndex, 'tr');
    const query = `
      SELECT
        ROUND(AVG(t.response_time)::numeric, 2) AS avg,
        ROUND(PERCENTILE_CONT(0.90) WITHIN GROUP (ORDER BY t.response_time)::numeric, 2) AS p90,
        ROUND(PERCENTILE_CONT(0.95) WITHIN GROUP (ORDER BY t.response_time)::numeric, 2) AS p95,
        ROUND(PERCENTILE_CONT(0.99) WITHIN GROUP (ORDER BY t.response_time)::numeric, 2) AS p99,
        COUNT(*) FILTER (WHERE t.success) AS pass,
        COUNT(*) FILTER (WHERE NOT t.success) AS fail
      FROM transactions t
      JOIN test_runs tr ON tr.test_run_id = t.test_run_id
      WHERE t.test_run_id = $1
        ${time.clause}
        ${orgFilter.clause}
    `;
    const rows: Array<Record<string, string | null>> =
      await withRequestEm(this.testRunRepo).query(query, [testRunId, ...time.params, ...orgFilter.params]);
    const r = rows[0] ?? {};
    const num = (v: string | null | undefined) => (v == null ? null : Number(v));
    return {
      avg: num(r.avg),
      p90: num(r.p90),
      p95: num(r.p95),
      p99: num(r.p99),
      pass: Number(r.pass ?? 0),
      fail: Number(r.fail ?? 0),
    };
  }

  /**
   * The start of a trend window.
   *
   * `CHANGE_POINT_WINDOW` follows ADAPT: its control group records the run at which the
   * system last changed behaviour, which is the point past which older runs are comparing
   * against a different system. Any other value is a run id the reader pinned. Null means
   * "no floor" — the caller's run count decides.
   */
  private async resolveTrendWindowStart(
    testRun: TestRun,
    oldestTestRunId?: string,
  ): Promise<Date | null> {
    if (!oldestTestRunId) return null;

    let runId = oldestTestRunId;
    if (oldestTestRunId === CHANGE_POINT_WINDOW) {
      const rows: Array<{ test_run_id: string | null }> = await this.dataSource.query(
        `SELECT g.change_point->>'test_run_id' AS test_run_id
         FROM ds_adapt_conclusion c
         JOIN ds_control_groups g ON g.control_group_id = c.control_group_id
         WHERE c.test_run_id = $1
         LIMIT 1`,
        [testRun.testRunId],
      );
      const found = rows[0]?.test_run_id;
      // No change point recorded yet — fall back to the run count rather than the whole history.
      if (!found) return null;
      runId = found;
    }

    const rows: Array<{ start_time: string | null }> = await withRequestEm(this.testRunRepo).query(
      `SELECT start_time FROM test_runs WHERE test_run_id = $1 LIMIT 1`,
      [runId],
    );
    const startTime = rows[0]?.start_time;
    return startTime ? new Date(startTime) : null;
  }

  /**
   * Run-wide request response times, the request-side twin of getAggregatedScalars.
   *
   * Reads the sampler rollup rather than raw rows: `pct_agg` is the stored percentile sketch,
   * so rolling it up over every sampler gives the run's distribution without re-reading
   * millions of requests.
   */
  async getAggregatedRequestScalars(
    testRunId: string,
    userId: string = '',
    roles: string[] = [],
  ): Promise<{ avg: number | null; p90: number | null; p95: number | null; p99: number | null }> {
    const orgFilter = await this.resolveOrgFilter(userId, roles, 2, 'tr');
    const rows: Array<Record<string, string | null>> = await withRequestEm(this.testRunRepo).query(
      `WITH agg AS (
         SELECT rollup(s.pct_agg) AS pct_agg,
                SUM(s.avg_response_time * s.total_count) / NULLIF(SUM(s.total_count), 0) AS avg
         FROM test_run_sampler_stats s
         JOIN test_runs tr ON tr.test_run_id = s.test_run_id
         WHERE s.test_run_id = $1
           AND s.ramp_up_excluded = true
           AND s.total_count > 0
           ${orgFilter.clause}
       )
       SELECT ROUND(a.avg::numeric, 2) AS avg,
              ROUND(approx_percentile(0.90, a.pct_agg)::numeric, 2) AS p90,
              ROUND(approx_percentile(0.95, a.pct_agg)::numeric, 2) AS p95,
              ROUND(approx_percentile(0.99, a.pct_agg)::numeric, 2) AS p99
       FROM agg a`,
      [testRunId, ...orgFilter.params],
    );
    const r = rows[0] ?? {};
    const num = (v: string | null | undefined) => (v == null ? null : Number(v));
    return { avg: num(r.avg), p90: num(r.p90), p95: num(r.p95), p99: num(r.p99) };
  }

  /**
   * The "All aggregated" rows a selection asked for: one per panel whose series list carries
   * the sentinel, holding the run-wide aggregate instead of a single series.
   */
  private async getAggregatedSeriesRows(
    currentRunId: string,
    // null: no baseline run (a control-group comparison). The run-wide aggregate is not a
    // series ADAPT pools, so there is no control-group value for it and the baseline stays empty.
    baselineRunId: string | null,
    selections: BaselineComparisonSelection[],
    opts: { metrics: ('avg' | 'p90' | 'p95' | 'p99')[]; userId: string; roles: string[] },
  ): Promise<BaselineComparisonRow[]> {
    const wanted = selections.filter(isSyntheticAllAggregated);
    if (wanted.length === 0) return [];

    const kinds = new Set(wanted.map((s) => aggregatedKindFor(s.panelId)!));
    const scalars = new Map<string, { avg: number | null; p90: number | null; p95: number | null; p99: number | null }>();
    const none = { avg: null, p90: null, p95: null, p99: null };
    for (const kind of kinds) {
      const [cur, base] = await Promise.all(
        [currentRunId, baselineRunId].map((run) => (run == null
          ? Promise.resolve(none)
          : kind === 'transaction'
            ? this.getAggregatedScalars(run, opts.userId, opts.roles)
            : this.getAggregatedRequestScalars(run, opts.userId, opts.roles))),
      );
      scalars.set(`${kind}:current`, cur!);
      scalars.set(`${kind}:baseline`, base!);
    }

    return wanted.map((sel) => {
      const kind = aggregatedKindFor(sel.panelId)!;
      const cur = scalars.get(`${kind}:current`)!;
      const base = scalars.get(`${kind}:baseline`)!;
      return {
        group: `${sel.dashboardLabel} / ${perfPanelTitle(sel.panelId ?? null, '')}`,
        dashboardLabel: sel.dashboardLabel,
        panelTitle: perfPanelTitle(sel.panelId ?? null, ''),
        label: ALL_AGGREGATED_SERIES,
        // Both aggregate kinds are response times. No `baselineUnit`: the unit is fixed by
        // construction here, so both sides of the comparison are milliseconds by definition —
        // unlike the ds_metric_statistics path, where each side carries its panel's own code.
        unit: 'ms',
        metrics: opts.metrics.map((k) => ({
          key: k, current: cur[k], baseline: base[k], diffPercent: percentDiff(cur[k], base[k]),
        })),
      };
    });
  }

  /**
   * Get Apdex data from database for all scenarios
   *
   * The overall and per-scenario P95/P99 are percentiles of the executions in that scope, read
   * by their own statement. They used to be count-weighted averages of the per-transaction
   * percentiles, printed as "95th percentile", which understates exactly when it matters: a slow
   * minority barely moves the average of everyone's P95, while it IS the tail. 1000 executions
   * at 50 ms and 100 at 500 ms have a P95 of 500 ms and a weighted average of 91 ms. On
   * PerfanaWebshop-acc-loadTest-00004 that was 383 ms against a real 850 ms.
   *
   * The average and the Apdex score stay weighted, because for those the weighting IS exact.
   * The Performance Analysis card has the same problem and asks
   * `GET /test-runs/:id/transactions/percentiles`, which merges digests rather than sorting.
   *
   * @param testRun - Test run to fetch data for
   * @param apdexThreshold - Apdex threshold T in milliseconds
   * @param excludeRampUp - Whether to restrict to the analysis window, after ramp-up and before ramp-down
   * @param roles - User roles from JWT token (for admin bypass)
   * @param organizationIds - User's accessible organization IDs from JWT token
   * @returns Apdex data structure with overall and per-scenario metrics
   */
  async getApdexDataFromDatabase(
    testRun: TestRun,
    _apdexThreshold: number,
    excludeRampUp: boolean = false,
    userId: string = '',
    roles: string[] = [],
  ): Promise<ApdexData | null> {
    try {
      const testRunId = testRun.testRunId;

      // Always bounded, toggle or not — see @perfana/shared/database/run-window. The same bounds
      // go to the throughput and virtual-user reads below, so this is one lookup.
      const bounds = await this.getAnalysisWindowBounds(testRunId, excludeRampUp, userId, roles);
      const time = timeBoundsSql(bounds, 't.time', 2);

      // Build organization filter for queries
      const orgFilter = await this.resolveOrgFilter(userId, roles, time.nextIndex, 'tr');

      // Note: apdexThreshold parameter no longer used in query - we fetch per-transaction thresholds from DB
      const queryParams = [testRunId, ...time.params, ...orgFilter.params];

      // Per-transaction statistics. IMPORTANT: use per-transaction Apdex thresholds from the
      // database (not a global threshold).
      const allTransactionsQuery = `
        SELECT
          t.transaction_name,
          t.scenario_name,
          COUNT(*) as total,
          COUNT(CASE WHEN t.success = true THEN 1 END) as pass,
          COUNT(CASE WHEN t.success = false THEN 1 END) as fail,
          ROUND(AVG(t.response_time)::numeric, 2) as avg_ms,
          ROUND(PERCENTILE_CONT(0.95) WITHIN GROUP (ORDER BY t.response_time)::numeric, 2) as p95_ms,
          ROUND(PERCENTILE_CONT(0.99) WITHIN GROUP (ORDER BY t.response_time)::numeric, 2) as p99_ms,
          COALESCE(wtat.apdex_threshold, wat.apdex_threshold, 500) as active_threshold,
          COUNT(CASE WHEN t.response_time <= COALESCE(wtat.apdex_threshold, wat.apdex_threshold, 500) THEN 1 END) as satisfied,
          COUNT(CASE WHEN t.response_time > COALESCE(wtat.apdex_threshold, wat.apdex_threshold, 500) AND t.response_time <= (COALESCE(wtat.apdex_threshold, wat.apdex_threshold, 500) * 4) THEN 1 END) as tolerating
        FROM transactions t
        LEFT JOIN test_runs tr ON tr.test_run_id = t.test_run_id
        LEFT JOIN systems_under_test sut ON sut.id = tr.system_under_test_id
        LEFT JOIN workload_apdex_thresholds wat
          ON wat.system_under_test_id = sut.id
          AND wat.test_environment = tr.test_environment
          AND wat.workload = tr.workload
        LEFT JOIN workload_transaction_apdex_thresholds wtat
          ON wtat.system_under_test_id = sut.id
          AND wtat.test_environment = tr.test_environment
          AND wtat.workload = tr.workload
          AND wtat.transaction_name = t.transaction_name
        WHERE t.test_run_id = $1
          ${time.clause}
          ${orgFilter.clause}
        GROUP BY t.transaction_name, t.scenario_name, wtat.apdex_threshold, wat.apdex_threshold
        ORDER BY t.scenario_name, t.transaction_name
      `;

      // A run past samples retention has no raw rows: both statements read the transaction
      // rollup instead, which holds the same window (`ramp_up_excluded` is the toggle).
      const purged = Boolean(testRun.samplesPurgedAt);
      const rollup = purged
        ? await this.getApdexRowsFromRollup(testRunId, excludeRampUp, userId, roles)
        : null;

      const allTransactions: ApdexTransactionRow[] = rollup
        ? rollup.transactions
        : await withRequestEm(this.testRunRepo).query(allTransactionsQuery, queryParams);

      if (!allTransactions || allTransactions.length === 0) {
        return null;
      }

      // A percentile of a whole scope cannot be derived from its parts, so this reads the rows
      // again. Same window and filters as above, so the two statements describe the same
      // executions. The scenario key matches the `|| 'Unknown'` grouping further down.
      const percentileRows: ApdexPercentileRow[] = rollup ? rollup.percentiles : await withRequestEm(this.testRunRepo).query(
        `
        SELECT
          COALESCE(NULLIF(t.scenario_name, ''), 'Unknown') AS scenario,
          GROUPING(COALESCE(NULLIF(t.scenario_name, ''), 'Unknown')) AS is_overall,
          ROUND(PERCENTILE_CONT(0.95) WITHIN GROUP (ORDER BY t.response_time)::numeric, 2) AS p95_ms,
          ROUND(PERCENTILE_CONT(0.99) WITHIN GROUP (ORDER BY t.response_time)::numeric, 2) AS p99_ms
        FROM transactions t
        LEFT JOIN test_runs tr ON tr.test_run_id = t.test_run_id
        WHERE t.test_run_id = $1
          ${time.clause}
          ${orgFilter.clause}
        GROUP BY GROUPING SETS ((COALESCE(NULLIF(t.scenario_name, ''), 'Unknown')), ())
        `,
        queryParams,
      );
      const overallPercentiles = percentileRows.find((r) => Number(r.is_overall) === 1);
      const percentilesOf = (scenario: string) =>
        percentileRows.find((r) => Number(r.is_overall) === 0 && r.scenario === scenario);

      // The average and the Apdex score are exact when weighted by execution count.
      let totalCount = 0;
      let _totalSatisfied = 0;
      let _totalTolerating = 0;
      let totalFailed = 0;
      let weightedAvg = 0;
      let weightedApdex = 0;
      const thresholdSet = new Set<number>();

      for (const txn of allTransactions) {
        const count = parseInt(txn.total);
        const txnSatisfied = parseInt(txn.satisfied);
        const txnTolerating = parseInt(txn.tolerating);
        const txnApdex = (txnSatisfied + 0.5 * txnTolerating) / count;

        totalCount += count;
        _totalSatisfied += txnSatisfied;
        _totalTolerating += txnTolerating;
        totalFailed += parseInt(txn.fail);
        weightedAvg += parseFloat(txn.avg_ms) * count;
        weightedApdex += txnApdex * count;
        thresholdSet.add(parseInt(txn.active_threshold) || 500);
      }

      const overallApdex = totalCount > 0 ? weightedApdex / totalCount : 0;
      const overallAvg = totalCount > 0 ? Math.round((weightedAvg / totalCount) * 100) / 100 : 0;
      const overallP95 = parseFloat(overallPercentiles?.p95_ms ?? '0') || 0;
      const overallP99 = parseFloat(overallPercentiles?.p99_ms ?? '0') || 0;
      const overallErrorRate = totalCount > 0 ? (totalFailed / totalCount) * 100 : 0;

      // Fetch peak throughput metrics (transactions/sec and requests/sec) with organization filtering
      const throughputStats = await this.getThroughputStatsForReport(testRunId, excludeRampUp, bounds, userId, roles);
      // A purged run's throughput comes only from the aggregates; once they are gone too a
      // zero is "unknown", and printing 0 beside thousands of executions would be wrong.
      const peak = (v: number | undefined) => (testRun.samplesPurgedAt && !v ? null : v || 0);

      // Fetch virtual user stats (peak active users) with organization filtering
      const virtualUserStats = await this.getVirtualUserStatsForReport(testRunId, excludeRampUp, bounds, userId, roles);

      // Group transactions by scenario and calculate weighted averages
      const scenarioMap: Record<string, ApdexTransactionRow[]> = {};
      for (const txn of allTransactions) {
        const scenarioName = txn.scenario_name || 'Unknown';
        if (!scenarioMap[scenarioName]) {
          scenarioMap[scenarioName] = [];
        }
        scenarioMap[scenarioName].push(txn);
      }

      const scenarios: Record<string, ApdexScenarioData> = {};

      for (const [scenarioName, scenarioTransactions] of Object.entries(scenarioMap)) {
        let scenarioTotal = 0;
        let _scenarioSatisfied = 0;
        let _scenarioTolerating = 0;
        let scenarioFailed = 0;
        let scenarioWeightedAvg = 0;
        let scenarioWeightedApdex = 0;

        const transactions = scenarioTransactions.map((txn: ApdexTransactionRow) => {
          const txnTotal = parseInt(txn.total);
          const txnSatisfied = parseInt(txn.satisfied);
          const txnTolerating = parseInt(txn.tolerating);
          const txnApdex = (txnSatisfied + 0.5 * txnTolerating) / txnTotal;
          const txnErrorPct = txnTotal > 0 ? (parseInt(txn.fail) / txnTotal) * 100 : 0;

          // Accumulate for scenario summary
          scenarioTotal += txnTotal;
          _scenarioSatisfied += txnSatisfied;
          _scenarioTolerating += txnTolerating;
          scenarioFailed += parseInt(txn.fail);
          scenarioWeightedAvg += parseFloat(txn.avg_ms) * txnTotal;
          scenarioWeightedApdex += txnApdex * txnTotal;

          return {
            name: txn.transaction_name,
            avgMs: parseFloat(txn.avg_ms) || 0,
            p95Ms: parseFloat(txn.p95_ms) || 0,
            p99Ms: parseFloat(txn.p99_ms) || 0,
            pass: parseInt(txn.pass) || 0,
            fail: parseInt(txn.fail) || 0,
            errPct: txnErrorPct,
            apdex: txnApdex,
            threshold: parseInt(txn.active_threshold) || 500,
          };
        });

        const scenarioApdex = scenarioTotal > 0 ? scenarioWeightedApdex / scenarioTotal : 0;
        const scenarioAvg = scenarioTotal > 0 ? Math.round((scenarioWeightedAvg / scenarioTotal) * 100) / 100 : 0;
        const scenarioPercentiles = percentilesOf(scenarioName);
        const scenarioP95 = parseFloat(scenarioPercentiles?.p95_ms ?? '0') || 0;
        const scenarioP99 = parseFloat(scenarioPercentiles?.p99_ms ?? '0') || 0;
        const errorRate = scenarioTotal > 0 ? (scenarioFailed / scenarioTotal) * 100 : 0;

        // Get peak metrics for this scenario
        const scenarioThroughput = throughputStats.by_scenario.find((s) => s.scenario_name === scenarioName);
        const scenarioVirtualUsers = virtualUserStats.by_scenario.find((s) => s.scenario_name === scenarioName);

        scenarios[scenarioName] = {
          scenario: scenarioName,
          summary: {
            peakTxnsPerSec: peak(scenarioThroughput?.peak_transactions_per_second),
            peakReqsPerSec: peak(scenarioThroughput?.peak_requests_per_second),
            peakVu: scenarioVirtualUsers?.peak_active_threads || 0,
            avgVu: scenarioVirtualUsers?.avg_active_threads || 0,
            errors: errorRate,
            avgMs: scenarioAvg,
            p95Ms: scenarioP95,
            p99Ms: scenarioP99,
            apdex: scenarioApdex,
          },
          transactions,
        };
      }

      return {
        overall: {
          peakTxnsPerSec: peak(throughputStats.overall.peak_transactions_per_second),
          peakReqsPerSec: peak(throughputStats.overall.peak_requests_per_second),
          peakActiveUsers: virtualUserStats.overall.peak_active_threads,
          avgActiveUsers: virtualUserStats.overall.avg_active_threads,
          errorRate: overallErrorRate,
          failedCount: totalFailed,
          avgMs: overallAvg,
          p95Ms: overallP95,
          p99Ms: overallP99,
          apdex: overallApdex,
          threshold: thresholdSet.size === 1 ? ([...thresholdSet][0] ?? null) : null,
          thresholdVaries: thresholdSet.size > 1,
        },
        scenarios,
      };
    } catch (error) {
      this.logger.error(`Failed to fetch Apdex data from database:`, error);
      return null;
    }
  }

  /**
   * getApdexDataFromDatabase's two raw statements, answered from the transaction rollup for a
   * run whose samples data retention removed. Same row shapes, so the scoring below is shared.
   *
   * Satisfied and tolerating counts come from the stored digest's percentile rank at T and 4T,
   * the way the Performance Analysis card scores Apdex (`apdexScoreSql`), so they are
   * approximate where the raw path counts exactly. Scope percentiles merge the digests.
   */
  private async getApdexRowsFromRollup(
    testRunId: string,
    excludeRampUp: boolean,
    userId: string,
    roles: string[],
  ): Promise<{ transactions: ApdexTransactionRow[]; percentiles: ApdexPercentileRow[] }> {
    const em = withRequestEm(this.testRunRepo);
    const orgFilter = await this.resolveOrgFilter(userId, roles, 3, 'tr');
    const params = [testRunId, excludeRampUp, ...orgFilter.params];
    // NaN (an empty digest) reads as "everything at or under", the card's convention.
    const rank = (v: string) =>
      `LEAST(1.0, COALESCE(NULLIF(approx_percentile_rank(${v}, s.pct_agg), 'NaN'), 1.0))`;
    const threshold = 'COALESCE(wtat.apdex_threshold, wat.apdex_threshold, 500)';

    const transactions: ApdexTransactionRow[] = await em.query(
      `SELECT
         s.transaction_name,
         NULLIF(s.scenario_name, '') AS scenario_name,
         s.total_count  AS total,
         s.passed_count AS pass,
         s.failed_count AS fail,
         ROUND(s.avg_response_time::numeric, 2) AS avg_ms,
         ROUND(approx_percentile(0.95, s.pct_agg)::numeric, 2) AS p95_ms,
         ROUND(approx_percentile(0.99, s.pct_agg)::numeric, 2) AS p99_ms,
         ${threshold} AS active_threshold,
         ROUND(s.total_count * ${rank(`(${threshold})::double precision`)})::bigint AS satisfied,
         ROUND(s.total_count * (${rank(`(${threshold} * 4)::double precision`)}
                               - ${rank(`(${threshold})::double precision`)}))::bigint AS tolerating
       FROM test_run_transaction_stats s
       JOIN test_runs tr ON tr.test_run_id = s.test_run_id
       LEFT JOIN workload_apdex_thresholds wat
         ON wat.system_under_test_id = s.system_under_test_id
         AND wat.test_environment = s.test_environment
         AND wat.workload = s.workload
       LEFT JOIN workload_transaction_apdex_thresholds wtat
         ON wtat.system_under_test_id = s.system_under_test_id
         AND wtat.test_environment = s.test_environment
         AND wtat.workload = s.workload
         AND wtat.transaction_name = s.transaction_name
       WHERE s.test_run_id = $1
         AND s.ramp_up_excluded = $2
         AND s.total_count > 0
         ${orgFilter.clause}
       ORDER BY s.scenario_name, s.transaction_name`,
      params,
    );

    const percentiles: ApdexPercentileRow[] = await em.query(
      `SELECT
         COALESCE(NULLIF(s.scenario_name, ''), 'Unknown') AS scenario,
         GROUPING(COALESCE(NULLIF(s.scenario_name, ''), 'Unknown')) AS is_overall,
         ROUND(approx_percentile(0.95, rollup(s.pct_agg))::numeric, 2) AS p95_ms,
         ROUND(approx_percentile(0.99, rollup(s.pct_agg))::numeric, 2) AS p99_ms
       FROM test_run_transaction_stats s
       JOIN test_runs tr ON tr.test_run_id = s.test_run_id
       WHERE s.test_run_id = $1
         AND s.ramp_up_excluded = $2
         AND s.total_count > 0
         ${orgFilter.clause}
       GROUP BY GROUPING SETS ((COALESCE(NULLIF(s.scenario_name, ''), 'Unknown')), ())`,
      params,
    );

    return { transactions, percentiles };
  }

  /**
   * Single round-trip lookup that fetches the (sut, env, start_time, end_time)
   * needed to read the 5 s CAGGs and probes whether either CAGG already covers
   * this run's window. Org-filtered when `orgIds` is non-null.
   *
   * Returns null when the run doesn't exist or the user lacks access — callers
   * fall back to the raw-scan path (which itself returns zeros under those
   * conditions, matching pre-#288 behavior).
   */
  private async loadThroughputRunInfoForReport(
    testRunId: string,
    orgIds: string[] | null,
  ): Promise<{
    sut: string;
    env: string;
    startTime: Date;
    endTime: Date;
    hasCagg: boolean;
  } | null> {
    // Empty list = a user with no accessible orgs, who sees nothing. Matches
    // buildOrganizationFilterClause.
    const orgClause =
      orgIds === null
        ? ''
        : orgIds.length > 0
          ? `AND tr.organization_id IN (${orgIds.map((_, i) => `$${2 + i}`).join(', ')})`
          : 'AND FALSE';

    const query = `
      SELECT
        sut.name           AS sut,
        tr.test_environment AS env,
        tr.start_time      AS start_time,
        tr.end_time        AS end_time,
        (
          EXISTS (
            SELECT 1 FROM transactions_5s c
            WHERE c.system_under_test = sut.name
              AND c.test_environment  = tr.test_environment
              AND c.bucket >= tr.start_time
              AND c.bucket <  COALESCE(tr.end_time, NOW()) + interval '5 seconds'
          )
          OR EXISTS (
            SELECT 1 FROM requests_raw_5s c
            WHERE c.system_under_test = sut.name
              AND c.test_environment  = tr.test_environment
              AND c.bucket >= tr.start_time
              AND c.bucket <  COALESCE(tr.end_time, NOW()) + interval '5 seconds'
          )
        ) AS has_cagg
      FROM test_runs tr
      JOIN systems_under_test sut ON sut.id = tr.system_under_test_id
      WHERE tr.test_run_id = $1
        ${orgClause}
      LIMIT 1
    `;

    const params: unknown[] = orgIds === null ? [testRunId] : [testRunId, ...orgIds];

    const rows = await withRequestEm(this.testRunRepo).query(query, params);
    if (!rows || rows.length === 0) return null;
    const row = rows[0] as {
      sut: string;
      env: string;
      start_time: string | Date | null;
      end_time: string | Date | null;
      has_cagg: boolean;
    };
    if (!row.start_time || !row.end_time) return null;
    return {
      sut: row.sut,
      env: row.env,
      startTime: new Date(row.start_time),
      endTime: new Date(row.end_time),
      hasCagg: row.has_cagg === true,
    };
  }

  /**
   * CAGG-backed throughput for report generation. Reads from the 5 s continuous
   * aggregates (`transactions_5s`, `requests_raw_5s`) keyed by (sut, env,
   * bucket). Same `CEIL(MAX(SUM(n))/5)` semantics the report has been emitting.
   *
   * Issue #288.
   */
  private async getThroughputStatsFromCaggForReport(
    runInfo: { sut: string; env: string; startTime: Date; endTime: Date },
    excludeRampUp: boolean,
    cutoffTime: Date | null,
  ): Promise<ThroughputStats> {
    const params: unknown[] = [
      runInfo.sut,
      runInfo.env,
      runInfo.startTime,
      runInfo.endTime,
      excludeRampUp,
      cutoffTime,
    ];

    const transactionsQuery = `
      WITH per_bucket AS (
        SELECT c.bucket, SUM(c.n)::bigint AS total
        FROM transactions_5s c
        WHERE c.system_under_test = $1
          AND c.test_environment  = $2
          AND c.bucket >= $3::timestamptz
          AND c.bucket <  $4::timestamptz + interval '5 seconds'
          AND ($5::boolean = false OR $6::timestamptz IS NULL
               OR c.bucket >= time_bucket('5 seconds'::interval, $6::timestamptz))
        GROUP BY c.bucket
      )
      SELECT CEIL(COALESCE(MAX(total), 0)::numeric / 5) AS peak_transactions_per_second
      FROM per_bucket
    `;

    const requestsQuery = `
      WITH per_bucket AS (
        SELECT c.bucket, SUM(c.n)::bigint AS total
        FROM requests_raw_5s c
        WHERE c.system_under_test = $1
          AND c.test_environment  = $2
          AND c.bucket >= $3::timestamptz
          AND c.bucket <  $4::timestamptz + interval '5 seconds'
          AND ($5::boolean = false OR $6::timestamptz IS NULL
               OR c.bucket >= time_bucket('5 seconds'::interval, $6::timestamptz))
        GROUP BY c.bucket
      )
      SELECT CEIL(COALESCE(MAX(total), 0)::numeric / 5) AS peak_requests_per_second
      FROM per_bucket
    `;

    const scenarioQuery = `
      WITH tx_per AS (
        SELECT c.scenario_name, c.bucket, SUM(c.n)::bigint AS total
        FROM transactions_5s c
        WHERE c.system_under_test = $1
          AND c.test_environment  = $2
          AND c.bucket >= $3::timestamptz
          AND c.bucket <  $4::timestamptz + interval '5 seconds'
          AND ($5::boolean = false OR $6::timestamptz IS NULL
               OR c.bucket >= time_bucket('5 seconds'::interval, $6::timestamptz))
          AND c.scenario_name IS NOT NULL
        GROUP BY c.scenario_name, c.bucket
      ),
      req_per AS (
        SELECT c.scenario_name, c.bucket, SUM(c.n)::bigint AS total
        FROM requests_raw_5s c
        WHERE c.system_under_test = $1
          AND c.test_environment  = $2
          AND c.bucket >= $3::timestamptz
          AND c.bucket <  $4::timestamptz + interval '5 seconds'
          AND ($5::boolean = false OR $6::timestamptz IS NULL
               OR c.bucket >= time_bucket('5 seconds'::interval, $6::timestamptz))
          AND c.scenario_name IS NOT NULL
        GROUP BY c.scenario_name, c.bucket
      ),
      tx_peaks AS (
        SELECT scenario_name, CEIL(MAX(total)::numeric / 5) AS peak_transactions_per_second
        FROM tx_per GROUP BY scenario_name
      ),
      req_peaks AS (
        SELECT scenario_name, CEIL(MAX(total)::numeric / 5) AS peak_requests_per_second
        FROM req_per GROUP BY scenario_name
      )
      SELECT
        COALESCE(t.scenario_name, r.scenario_name) AS scenario_name,
        COALESCE(t.peak_transactions_per_second, 0) AS peak_transactions_per_second,
        COALESCE(r.peak_requests_per_second, 0)     AS peak_requests_per_second
      FROM tx_peaks t
      FULL OUTER JOIN req_peaks r ON t.scenario_name = r.scenario_name
      ORDER BY scenario_name ASC
    `;

    const [transactionsResult, requestsResult, scenarioResult] = await Promise.all([
      withRequestEm(this.testRunRepo).query(transactionsQuery, params),
      withRequestEm(this.testRunRepo).query(requestsQuery, params),
      withRequestEm(this.testRunRepo).query(scenarioQuery, params),
    ]);

    const transactions = transactionsResult[0] || { peak_transactions_per_second: 0 };
    const requests = requestsResult[0] || { peak_requests_per_second: 0 };

    return {
      overall: {
        peak_transactions_per_second: parseInt(transactions.peak_transactions_per_second) || 0,
        peak_requests_per_second: parseInt(requests.peak_requests_per_second) || 0,
      },
      by_scenario: (scenarioResult as ThroughputScenarioRow[]).map((row) => ({
        scenario_name: row.scenario_name,
        peak_transactions_per_second: parseInt(row.peak_transactions_per_second) || 0,
        peak_requests_per_second: parseInt(row.peak_requests_per_second) || 0,
      })),
    };
  }

  /**
   * Get throughput stats for report generation
   * Calculates peak transactions/sec and peak requests/sec
   * @param testRunId - Test run ID
   * @param excludeRampUp - Whether to exclude ramp-up period
   * @param bounds - The run's time window, when the caller already resolved it. Omitted
   *                 (or null) it is looked up here — never left unbounded, because the
   *                 raw-scan fallback below would then lock every chunk of both tables.
   * @param roles - User roles from JWT token (for admin bypass)
   * @param organizationIds - User's accessible organization IDs from JWT token
   * @returns Throughput statistics (overall and per-scenario)
   */
  async getThroughputStatsForReport(
    testRunId: string,
    excludeRampUp: boolean = false,
    bounds: AnalysisBounds | null = null,
    userId: string = '',
    roles: string[] = [],
  ): Promise<ThroughputStats> {
    try {
      const window = bounds ?? await this.getAnalysisWindowBounds(testRunId, excludeRampUp, userId, roles);
      // Internal/system calls (no userId) or admin users bypass org filtering
      const orgIds = userId ? await withOrgFilter(userId, roles, this.authzService) : null;

      // Single round-trip: SUT/env (the CAGG keying), test-run window, and a probe
      // for whether the 5 s CAGGs already cover this run. When they do, the dashboard
      // queries collapse from ~30-40 s of raw-hypertable scans to a few hundred
      // pre-aggregated rows. See issue #288.
      const runInfo = await this.loadThroughputRunInfoForReport(testRunId, orgIds);
      if (runInfo && runInfo.hasCagg) {
        // The CAGGs are bucket-bounded by the run window, and keyed on system and environment
        // rather than on the run, so that window is all that keeps another run's buckets out.
        // The analysis window may only narrow it: its padded end would read the next run.
        const endTime = window.endCutoff && window.endCutoff < runInfo.endTime
          ? window.endCutoff
          : runInfo.endTime;
        return await this.getThroughputStatsFromCaggForReport(
          { ...runInfo, endTime }, excludeRampUp, excludeRampUp ? window.startCutoff : null);
      }

      // Fallback: in-flight run that pre-dates the next CAGG refresh (≤30 s lag),
      // run not yet started, or a stack where the CAGG policy never ran. Reverts
      // to the legacy raw-scan path.

      // Base params are [testRunId, ...time bounds]; the org params follow.
      const time = timeBoundsSql(window, 'time', 2);
      const orgStart = time.nextIndex;
      const orgFilter = orgIds !== null
        ? this.buildOrganizationFilterClause(orgStart, orgIds, 'tr')
        : { clause: '', params: [] };

      // Build the org filter CTE clause using tr.organization_id directly
      const orgFilterCte = orgIds !== null
        ? orgIds.length > 0
          ? `, org_filter AS (
              SELECT tr.test_run_id FROM test_runs tr
              WHERE tr.test_run_id = $1
                AND tr.organization_id IN (${orgIds.map((_, i) => `$${orgStart + i}`).join(', ')})
            )`
          : `, org_filter AS (
              SELECT tr.test_run_id FROM test_runs tr WHERE FALSE
            )`
        : '';

      const orgFilterJoin = orgIds !== null
        ? 'AND EXISTS (SELECT 1 FROM org_filter)'
        : '';

      const transactionsQuery = `
        WITH five_second_buckets AS (
          SELECT
            floor(extract(epoch from time) / 5) * 5 as time_bucket,
            COUNT(*) as total_count
          FROM transactions
          WHERE test_run_id = $1
            ${time.clause}
          GROUP BY floor(extract(epoch from time) / 5)
        )${orgFilterCte}
        SELECT CEIL(MAX(total_count)::numeric / 5) as peak_transactions_per_second
        FROM five_second_buckets
        WHERE 1=1 ${orgFilterJoin}
      `;

      const requestsQuery = `
        WITH five_second_buckets AS (
          SELECT
            floor(extract(epoch from time) / 5) * 5 as time_bucket,
            COUNT(*) as total_count
          FROM requests_raw
          WHERE test_run_id = $1
            ${time.clause}
          GROUP BY floor(extract(epoch from time) / 5)
        )${orgFilterCte}
        SELECT CEIL(MAX(total_count)::numeric / 5) as peak_requests_per_second
        FROM five_second_buckets
        WHERE 1=1 ${orgFilterJoin}
      `;

      const scenarioQuery = `
        WITH transaction_buckets AS (
          SELECT
            scenario_name,
            floor(extract(epoch from time) / 5) as time_bucket,
            COUNT(*) as total_count
          FROM transactions
          WHERE test_run_id = $1
            AND scenario_name IS NOT NULL
            ${time.clause}
          GROUP BY scenario_name, floor(extract(epoch from time) / 5)
        ),
        request_buckets AS (
          SELECT
            scenario_name,
            floor(extract(epoch from time) / 5) as time_bucket,
            COUNT(*) as total_count
          FROM requests_raw
          WHERE test_run_id = $1
            AND scenario_name IS NOT NULL
            ${time.clause}
          GROUP BY scenario_name, floor(extract(epoch from time) / 5)
        ),
        transaction_peaks AS (
          SELECT
            scenario_name,
            CEIL(MAX(total_count)::numeric / 5) as peak_transactions_per_second
          FROM transaction_buckets
          GROUP BY scenario_name
        ),
        request_peaks AS (
          SELECT
            scenario_name,
            CEIL(MAX(total_count)::numeric / 5) as peak_requests_per_second
          FROM request_buckets
          GROUP BY scenario_name
        )${orgFilterCte}
        SELECT
          COALESCE(t.scenario_name, r.scenario_name) as scenario_name,
          COALESCE(t.peak_transactions_per_second, 0) as peak_transactions_per_second,
          COALESCE(r.peak_requests_per_second, 0) as peak_requests_per_second
        FROM transaction_peaks t
        FULL OUTER JOIN request_peaks r ON t.scenario_name = r.scenario_name
        WHERE 1=1 ${orgFilterJoin}
        ORDER BY scenario_name ASC
      `;

      const queryParams = [testRunId, ...time.params, ...orgFilter.params];

      const [transactionsResult, requestsResult, scenarioResult] = await Promise.all([
        withRequestEm(this.testRunRepo).query(transactionsQuery, queryParams),
        withRequestEm(this.testRunRepo).query(requestsQuery, queryParams),
        withRequestEm(this.testRunRepo).query(scenarioQuery, queryParams),
      ]);

      const transactions = transactionsResult[0] || { peak_transactions_per_second: 0 };
      const requests = requestsResult[0] || { peak_requests_per_second: 0 };

      return {
        overall: {
          peak_transactions_per_second: parseInt(transactions.peak_transactions_per_second) || 0,
          peak_requests_per_second: parseInt(requests.peak_requests_per_second) || 0,
        },
        by_scenario: (scenarioResult as ThroughputScenarioRow[]).map((row) => ({
          scenario_name: row.scenario_name,
          peak_transactions_per_second: parseInt(row.peak_transactions_per_second) || 0,
          peak_requests_per_second: parseInt(row.peak_requests_per_second) || 0,
        })),
      };
    } catch (error) {
      this.logger.error(`Failed to fetch throughput stats for report:`, error);
      return {
        overall: { peak_transactions_per_second: 0, peak_requests_per_second: 0 },
        by_scenario: [],
      };
    }
  }

  /**
   * Get virtual user stats for report generation
   * Calculates peak and average active threads (users)
   * @param testRunId - Test run ID
   * @param excludeRampUp - Whether to exclude ramp-up period
   * @param bounds - The run's time window, when the caller already resolved it. Omitted
   *                 (or null) it is looked up here — never left unbounded; see
   *                 @perfana/shared/database/run-window.
   * @param roles - User roles from JWT token (for admin bypass)
   * @param organizationIds - User's accessible organization IDs from JWT token
   * @returns Virtual user statistics (overall and per-scenario)
   */
  async getVirtualUserStatsForReport(
    testRunId: string,
    excludeRampUp: boolean = false,
    bounds: AnalysisBounds | null = null,
    userId: string = '',
    roles: string[] = [],
  ): Promise<VirtualUserStats> {
    try {
      const window = bounds ?? await this.getAnalysisWindowBounds(testRunId, excludeRampUp, userId, roles);
      // Internal/system calls (no userId) or admin users bypass org filtering
      const orgIds = userId ? await withOrgFilter(userId, roles, this.authzService) : null;

      // Base params are [testRunId, ...time bounds]; the org params follow.
      const time = timeBoundsSql(window, 'vu.time', 2);
      const orgStart = time.nextIndex;
      const orgFilter = orgIds !== null
        ? this.buildOrganizationFilterClause(orgStart, orgIds, 'tr')
        : { clause: '', params: [] };

      // Build organization filter using tr.organization_id directly
      const orgFilterJoinClause = orgIds !== null
        ? orgIds.length > 0
          ? `AND EXISTS (
              SELECT 1 FROM test_runs tr
              WHERE tr.test_run_id = vu.test_run_id
                AND tr.organization_id IN (${orgIds.map((_, i) => `$${orgStart + i}`).join(', ')})
            )`
          : 'AND FALSE'
        : '';

      const overallQuery = `
        SELECT
          MAX(vu.active_threads) as peak_active_threads,
          AVG(vu.active_threads)::numeric(10,2) as avg_active_threads
        FROM virtual_users vu
        WHERE vu.test_run_id = $1
          ${time.clause}
          ${orgFilterJoinClause}
      `;

      const scenarioQuery = `
        SELECT
          vu.scenario_name,
          MAX(vu.active_threads) as peak_active_threads,
          AVG(vu.active_threads)::numeric(10,2) as avg_active_threads
        FROM virtual_users vu
        WHERE vu.test_run_id = $1
          AND vu.scenario_name IS NOT NULL
          ${time.clause}
          ${orgFilterJoinClause}
        GROUP BY vu.scenario_name
        ORDER BY vu.scenario_name ASC
      `;

      const queryParams = [testRunId, ...time.params, ...orgFilter.params];

      const [overallResult, scenarioResult] = await Promise.all([
        withRequestEm(this.testRunRepo).query(overallQuery, queryParams),
        withRequestEm(this.testRunRepo).query(scenarioQuery, queryParams),
      ]);

      const overall = overallResult[0] || {};

      return {
        overall: {
          peak_active_threads: parseInt(overall.peak_active_threads) || 0,
          avg_active_threads: parseFloat(overall.avg_active_threads) || 0,
        },
        by_scenario: (scenarioResult as VirtualUserScenarioRow[]).map((row) => ({
          scenario_name: row.scenario_name,
          peak_active_threads: parseInt(row.peak_active_threads) || 0,
          avg_active_threads: parseFloat(row.avg_active_threads) || 0,
        })),
      };
    } catch (error) {
      this.logger.error(`Failed to fetch virtual user stats for report:`, error);
      return {
        overall: { peak_active_threads: 0, avg_active_threads: 0 },
        by_scenario: [],
      };
    }
  }

  /**
   * Get mock scenario data matching PDF format
   * Used for preview mode when no test run is available
   *
   * @param scenarioName - Scenario to fetch data for
   * @returns Mock scenario data or null if not found
   */
  getMockScenarioData(scenarioName: string): ScenarioData | null {
    // Mock data structure matching the PDF example
    const mockScenarios: Record<string, ScenarioData> = {
      BrowseAndSearch: {
        scenario: 'BrowseAndSearch',
        summary: {
          peakTxnsPerSec: 6,
          peakReqsPerSec: 7,
          peakVu: 10,
          errors: 0,
          avgMs: 64.5,
          p95Ms: 141.75,
          p99Ms: 158.2,
          apdex: 0.992,
        },
        transactions: [
          {
            name: 'T01_Homepage_Load',
            avgMs: 92.24,
            p95Ms: 160.85,
            p99Ms: 213.62,
            pass: 144,
            fail: 0,
            errPct: 0.0,
          },
          {
            name: 'T02_Browse_Category',
            avgMs: 61.18,
            p95Ms: 127.0,
            p99Ms: 131.17,
            pass: 184,
            fail: 0,
            errPct: 0.0,
          },
          {
            name: 'T03_Search_Products',
            avgMs: 57.13,
            p95Ms: 155.9,
            p99Ms: 184.72,
            pass: 215,
            fail: 0,
            errPct: 0.0,
          },
          {
            name: 'T04_View_Product_Details',
            avgMs: 89.35,
            p95Ms: 188.0,
            p99Ms: 190.0,
            pass: 204,
            fail: 0,
            errPct: 0.0,
          },
          {
            name: 'T05_Apply_Filters',
            avgMs: 22.16,
            p95Ms: 67.05,
            p99Ms: 74.62,
            pass: 120,
            fail: 0,
            errPct: 0.0,
          },
          {
            name: 'T06_Compare_Products',
            avgMs: 78.64,
            p95Ms: 168.0,
            p99Ms: 171.0,
            pass: 117,
            fail: 0,
            errPct: 0.0,
          },
          {
            name: 'T07_Product_Assets',
            avgMs: 35.07,
            p95Ms: 85.2,
            p99Ms: 101.2,
            pass: 117,
            fail: 0,
            errPct: 0.0,
          },
        ],
      },
      Checkout: {
        scenario: 'Checkout',
        summary: {
          peakTxnsPerSec: 6,
          peakReqsPerSec: 9,
          peakVu: 10,
          errors: 0.38,
          avgMs: 84.27,
          p95Ms: 224.58,
          p99Ms: 230.42,
          apdex: 0.985,
        },
        transactions: [
          {
            name: 'T01_Add_To_Cart',
            avgMs: 45.3,
            p95Ms: 109.55,
            p99Ms: 113.82,
            pass: 210,
            fail: 0,
            errPct: 0.0,
          },
          {
            name: 'T02_User_Login',
            avgMs: 55.51,
            p95Ms: 108.0,
            p99Ms: 110.98,
            pass: 203,
            fail: 0,
            errPct: 0.0,
          },
          {
            name: 'T03_Shipping_Address',
            avgMs: 79.72,
            p95Ms: 210.0,
            p99Ms: 217.0,
            pass: 200,
            fail: 0,
            errPct: 0.0,
          },
          {
            name: 'T04_Payment_Processing',
            avgMs: 148.57,
            p95Ms: 509.05,
            p99Ms: 515.61,
            pass: 239,
            fail: 1,
            errPct: 0.42,
          },
          {
            name: 'T05_Order_Confirmation',
            avgMs: 122.88,
            p95Ms: 262.0,
            p99Ms: 266.0,
            pass: 222,
            fail: 0,
            errPct: 0.0,
          },
          {
            name: 'T06_Post_Order_Recommendations',
            avgMs: 51.6,
            p95Ms: 96.0,
            p99Ms: 101.88,
            pass: 107,
            fail: 0,
            errPct: 0.0,
          },
          {
            name: 'T07_Order_Tracking_Assets',
            avgMs: 43.26,
            p95Ms: 135.75,
            p99Ms: 148.3,
            pass: 132,
            fail: 4,
            errPct: 2.94,
          },
        ],
      },
      all: {
        scenario: 'All Scenarios',
        summary: {
          peakTxnsPerSec: 6,
          peakReqsPerSec: 9,
          peakVu: 10,
          errors: 0.21,
          avgMs: 75.27,
          p95Ms: 186.88,
          p99Ms: 197.55,
          apdex: 0.992,
        },
        transactions: [
          {
            name: 'BrowseAndSearch (7 transactions)',
            avgMs: 64.5,
            p95Ms: 141.75,
            p99Ms: 158.2,
            pass: 1101,
            fail: 0,
            errPct: 0.0,
          },
          {
            name: 'Checkout (7 transactions)',
            avgMs: 84.27,
            p95Ms: 224.58,
            p99Ms: 230.42,
            pass: 1113,
            fail: 5,
            errPct: 0.45,
          },
        ],
      },
    };

    return mockScenarios[scenarioName] || null;
  }

  /**
   * The run immediately before this one in the same system, environment and workload, or null
   * when there is none.
   *
   * "Previous" is relative to the run being reported on, not simply the newest run there is.
   * The two differ whenever a report is generated for an older run — backfilling, or re-running
   * a report after the fact — where the newest run is *later* and comparing against it would
   * read the change backwards.
   *
   * Scope and completed-only match the baseline dropdown in the UI (getBaselineCandidates), so
   * "previous" resolves to the run a person would have picked from the top of that list.
   */
  async getPreviousTestRun(
    testRun: TestRun,
    opts: { sloPassedOnly?: boolean } = {},
  ): Promise<TestRun | null> {
    const qb = this.previousRunScopeQb(testRun)
      .orderBy('tr.startTime', 'DESC')
      .limit(1);
    // "SLOs passed" is consolidated_result.meetsRequirement — the same field the
    // notifications call "Service Level Objectives". A run that never had its
    // requirements evaluated has no key at all, so `= 'true'` skips it, which is
    // what "known good" has to mean here. `previousRunSloMiss` is what tells those
    // two apart afterwards, so the empty state does not report the wrong one.
    //
    // snake_case is deliberate. TypeORM rewrites a camelCase entity property inside a raw
    // fragment only when it is preceded by ` `/`=`/`(` AND followed by ` `/`=`/`)`/`,`/EOL —
    // so `tr.consolidatedResult ->> …` survives ONLY because of the space before `->>`.
    // Closing that space in a tidy-up would send `tr.consolidatedResult` to Postgres and
    // throw at render time. The column name has no such dependency, and matches the one
    // prior site (test-runs-dashboard-query.service.ts).
    if (opts.sloPassedOnly) {
      qb.andWhere(`tr.consolidated_result ->> 'meetsRequirement' = 'true'`);
    }
    return qb.getOne();
  }

  /**
   * Why an SLO-passing predecessor could not be found: 'none' when the run has no earlier
   * run at all, 'not-evaluated' when earlier runs exist but none of them recorded a
   * requirements verdict, 'all-failed' when they did and none passed.
   *
   * `consolidated_result` is nullable jsonb and `meetsRequirement` is optional, so
   * `consolidated_result ->> 'meetsRequirement' = 'true'` is NULL — not false — for a run
   * whose SLOs were never evaluated, and the run is excluded. Reporting that as "no earlier
   * run passed its SLOs" asserts they FAILED, which is the opposite conclusion, printed into
   * a document served unauthenticated over a share link.
   */
  async previousRunSloMiss(testRun: TestRun): Promise<'none' | 'not-evaluated' | 'all-failed'> {
    const anyPredecessor = await this.previousRunScopeQb(testRun).limit(1).getOne();
    if (!anyPredecessor) return 'none';
    // `-> 'k' IS NOT NULL` rather than the `?` key-exists operator: `?` is a placeholder to
    // several drivers and has to be escaped, and the arrow form answers the same question
    // here (a NULL consolidated_result and an absent key both yield SQL NULL).
    const evaluated = await this.previousRunScopeQb(testRun)
      .andWhere(`tr.consolidated_result -> 'meetsRequirement' IS NOT NULL`)
      .getCount();
    return evaluated === 0 ? 'not-evaluated' : 'all-failed';
  }

  /**
   * The candidate set both predecessor lookups share: same system, environment and workload,
   * completed, and strictly earlier than the run being reported on — see getPreviousTestRun
   * for why "earlier" is relative to that run rather than to the newest run there is.
   *
   * Shared so the empty-state verdict is drawn from exactly the candidate set the lookup
   * searched; a scope that drifted between the two would explain a miss that never happened.
   */
  private previousRunScopeQb(testRun: TestRun): SelectQueryBuilder<TestRun> {
    return withRequestEm(this.testRunRepo)
      .createQueryBuilder('tr')
      .where('tr.systemUnderTestId = :systemUnderTestId', {
        systemUnderTestId: testRun.systemUnderTestId,
      })
      .andWhere('tr.testEnvironment = :testEnvironment', {
        testEnvironment: testRun.testEnvironment,
      })
      .andWhere('tr.workload = :workload', { workload: testRun.workload })
      .andWhere('tr.completed = :completed', { completed: true })
      .andWhere('tr.id != :id', { id: testRun.id })
      .andWhere('tr.startTime < :startTime', { startTime: testRun.startTime });
  }


  /**
   * Get AWR data for a test run
   * Fetches AWR reports and their analysis insights
   */
  async getAwrData(testRunId: string): Promise<AwrData | null> {
    try {
      // awr_reports.test_run_id is a uuid foreign key onto test_runs(id) — the ONLY table this
      // service reads that is keyed that way. transactions, requests_raw, ds_metrics, the
      // rollups and the rest are all keyed by the human test run id, which is what every
      // renderer passes and what this method is therefore handed.
      //
      // Sending the human id to a uuid column is a 22P02, and the catch below turns that into a
      // warning, so the AWR section came out empty in every generated report instead of failing
      // loudly. Resolving here rather than at the one call site keeps the renderers uniform:
      // they all pass testRun.testRunId, and none of them has to know which tables are keyed
      // which way.
      const testRunUuid = await resolveTestRunUuid(this.testRunRepo, testRunId);
      if (!testRunUuid) {
        return null;
      }
      const reportRows: Array<{
        id: string;
        db_name: string | null;
        instance_name: string | null;
        db_edition: string | null;
        db_release: string | null;
        host_name: string | null;
        platform: string | null;
        cpus: number | null;
        cores: number | null;
        memory_gb: string | null;
        begin_time: string | null;
        end_time: string | null;
        elapsed_minutes: string | null;
        db_time_minutes: string | null;
        parsed_data: Record<string, unknown> | null;
      }> = await this.dataSource.query(
        `SELECT id, db_name, instance_name, db_edition, db_release,
                host_name, platform, cpus, cores, memory_gb,
                begin_time, end_time, elapsed_minutes, db_time_minutes,
                parsed_data
         FROM awr_reports
         WHERE test_run_id = $1 AND parse_status = 'completed'
         ORDER BY begin_time ASC`,
        [testRunUuid],
      );

      if (reportRows.length === 0) return null;

      const reportIds = reportRows.map((r) => r.id);

      // Fetch analysis insights for all reports
      const analysisRows: Array<{
        insights: Array<{
          severity: string;
          category: string;
          title: string;
          description: string;
          recommendation?: string;
          value?: number;
          unit?: string;
        }> | null;
        severity_summary: { critical: number; warning: number; info: number; total: number } | null;
      }> = await this.dataSource.query(
        `SELECT insights, severity_summary
         FROM awr_analysis
         WHERE awr_report_id = ANY($1)
         ORDER BY analyzed_at DESC`,
        [reportIds],
      );

      const allInsights: AwrInsightSummary[] = [];
      let severitySummary = { critical: 0, warning: 0, info: 0, total: 0 };

      for (const row of analysisRows) {
        if (row.severity_summary) {
          severitySummary = {
            critical: severitySummary.critical + (row.severity_summary.critical || 0),
            warning: severitySummary.warning + (row.severity_summary.warning || 0),
            info: severitySummary.info + (row.severity_summary.info || 0),
            total: severitySummary.total + (row.severity_summary.total || 0),
          };
        }
        if (row.insights) {
          for (const insight of row.insights) {
            allInsights.push({
              severity: insight.severity,
              category: insight.category,
              title: insight.title,
              description: insight.description,
              recommendation: insight.recommendation || null,
              value: insight.value ?? null,
              unit: insight.unit || null,
            });
          }
        }
      }

      const reports: AwrReportSummary[] = reportRows.map((r) => ({
        id: r.id,
        dbName: r.db_name,
        instanceName: r.instance_name,
        dbEdition: r.db_edition,
        dbRelease: r.db_release,
        hostName: r.host_name,
        platform: r.platform,
        cpus: r.cpus,
        cores: r.cores,
        memoryGb: r.memory_gb != null ? Number(r.memory_gb) : null,
        beginTime: r.begin_time,
        endTime: r.end_time,
        elapsedMinutes: r.elapsed_minutes != null ? Number(r.elapsed_minutes) : null,
        dbTimeMinutes: r.db_time_minutes != null ? Number(r.db_time_minutes) : null,
        parsedData: r.parsed_data,
      }));

      return { reports, insights: allInsights, severitySummary };
    } catch (error) {
      this.logger.warn(`Failed to get AWR data for ${testRunId}: ${(error as Error).message}`);
      return null;
    }
  }

  /**
   * Get detailed SLO check results for a test run.
   * Returns individual check results with requirement/actual value for the SLO renderer.
   */
  /**
   * Returns `null` — not `[]` — when the query fails. An empty array means the run
   * genuinely has no checks, and the renderer draws a green "all clear" card for it.
   * Conflating the two produced a permanently stored report that said everything
   * passed because a transient DB error had been swallowed.
   */
  async getSloCheckResults(
    testRunId: string,
    _userId: string = '',
    _roles: string[] = [],
  ): Promise<SloCheckResult[] | null> {
    try {
      const rows: SloCheckResult[] = await this.dataSource.query(
        `SELECT
          cr.benchmark_id,
          cr.panel_title,
          cr.metric_name,
          cr.metric_unit,
          cr.evaluate_type,
          cr.source,
          -- The real source of a check is the benchmark's, not the check result's: the checker
          -- writes 'grafana' on every row because that is where the data was collected, while
          -- the benchmark knows whether it is a Grafana panel check, a performance-metrics
          -- check or a custom one. This is the same field the SLO card's source chip reads.
          b.source AS benchmark_source,
          cr.dashboard_label,
          cr.match_pattern,
          cr.requirement->>'operator' AS requirement_operator,
          -- Guarded cast: a single row whose requirement value is not numeric used to
          -- throw here and collapse EVERY SLO into the green "no results" card. A
          -- non-numeric value now yields NULL for that one row instead.
          CASE
            WHEN cr.requirement->>'value' ~ '^\\s*-?[0-9]+(\\.[0-9]+)?([eE][-+]?[0-9]+)?\\s*$'
            THEN (cr.requirement->>'value')::numeric
          END AS requirement_value,
          cr.requirement,
          cr.targets,
          cr.message,
          cr.panel_average,
          cr.average_all,
          cr.meets_requirement,
          cr.status
        FROM check_results cr
        LEFT JOIN benchmarks b ON b.id::text = cr.benchmark_id
        WHERE cr.test_run_id = $1
        ORDER BY cr.meets_requirement ASC NULLS LAST, cr.evaluate_type, cr.panel_title`,
        [testRunId],
      );

      return rows;
    } catch (error) {
      this.logger.error(`Failed to get SLO check results for ${testRunId}: ${(error as Error).message}`);
      return null;
    }
  }

  /**
   * Get SLO check result summary for a test run.
   * Queries check_results table and counts passed/failed using the meets_requirement column.
   */
  async getSloSummary(
    testRunId: string,
    _userId: string = '',
    _roles: string[] = [],
  ): Promise<SloSummary> {
    try {
      const rows: { meets_requirement: boolean | null }[] = await this.dataSource.query(
        `SELECT meets_requirement FROM check_results WHERE test_run_id = $1`,
        [testRunId],
      );

      let passed = 0;
      let failed = 0;

      // NULL is "not evaluated" (too few samples, or an ERROR) — neither bucket, matching the
      // worker's bool_and(COALESCE(meets_requirement, true)) verdict.
      for (const row of rows) {
        if (row.meets_requirement === true) {
          passed++;
        } else if (row.meets_requirement === false) {
          failed++;
        }
      }

      return { passed, failed, total: passed + failed };
    } catch (error) {
      this.logger.warn(`Failed to get SLO summary for ${testRunId}: ${(error as Error).message}`);
      return { passed: 0, failed: 0, total: 0 };
    }
  }

  /**
   * Get detailed regression/improvement data for a test run.
   * Queries ds_adapt_conclusion for summary and ds_adapt_results for per-metric details.
   */
  async getRegressionsData(
    testRunId: string,
    _userId: string = '',
    _roles: string[] = [],
  ): Promise<RegressionsData | null> {
    try {
      // Get overall conclusion
      // The control group joins in here rather than in a second round trip: a reader cannot
      // judge "9 regressions" without knowing how many runs ADAPT weighed them against.
      const conclusionRows: {
        conclusion: string;
        regressions: string[] | null;
        improvements: string[] | null;
        control_group_id: string | null;
        n_test_runs: number | null;
        test_runs: string[] | null;
        first_datetime: string | null;
        last_datetime: string | null;
      }[] = await this.dataSource.query(
        `SELECT c.conclusion, c.regressions, c.improvements, c.control_group_id,
                g.n_test_runs, g.test_runs, g.first_datetime, g.last_datetime
         FROM ds_adapt_conclusion c
         LEFT JOIN ds_control_groups g ON g.control_group_id = c.control_group_id
         WHERE c.test_run_id = $1
         LIMIT 1`,
        [testRunId],
      );

      const conclusionRow = conclusionRows[0];
      if (!conclusionRow) return null;

      // Get per-metric ADAPT results with conclusion and statistic data
      const resultRows: AdaptResultRow[] = await this.dataSource.query(
        `SELECT
          dashboard_label,
          panel_title,
          metric_name,
          unit,
          conclusion,
          statistic,
          uses_default_value
        FROM ds_adapt_results
        WHERE test_run_id = $1
        ORDER BY dashboard_label ASC, panel_title ASC, metric_name ASC`,
        [testRunId],
      );

      const metrics: RegressionsMetric[] = resultRows.map((row) => {
        const conclusion = row.conclusion as Record<string, unknown> | null;
        const statistic = row.statistic as Record<string, unknown> | null;
        const conclusionLabel = conclusion && typeof conclusion.label === 'string'
          ? conclusion.label : 'unknown';
        const testValue = statistic?.test != null ? Number(statistic.test) : null;
        const controlValue = statistic?.control != null ? Number(statistic.control) : null;
        const diff = statistic?.diff != null ? Number(statistic.diff) : null;

        return {
          dashboardLabel: row.dashboard_label,
          panelTitle: row.panel_title,
          metricName: row.metric_name,
          unit: row.unit || null,
          conclusionLabel,
          testValue,
          controlValue,
          ...(row.uses_default_value === true ? { controlIsConfigured: true } : {}),
          difference: diff,
          differencePercent: controlValue && controlValue !== 0 && diff != null
            ? (diff / Math.abs(controlValue)) * 100
            : null,
        };
      });

      const regressions = metrics.filter((m) => m.conclusionLabel === 'regression');
      const improvements = metrics.filter((m) => m.conclusionLabel === 'improvement');

      return {
        conclusion: conclusionRow.conclusion,
        regressionCount: conclusionRow.regressions?.length ?? regressions.length,
        improvementCount: conclusionRow.improvements?.length ?? improvements.length,
        totalMetrics: metrics.length,
        regressions,
        improvements,
        // ADAPT writes this label with a space, not an underscore.
        noDifference: metrics.filter((m) => m.conclusionLabel === 'no difference'),
        ...(conclusionRow.control_group_id
          ? {
              controlGroup: {
                id: conclusionRow.control_group_id,
                testRuns: conclusionRow.test_runs ?? [],
                nTestRuns: conclusionRow.n_test_runs ?? conclusionRow.test_runs?.length ?? 0,
                firstDatetime: conclusionRow.first_datetime,
                lastDatetime: conclusionRow.last_datetime,
              },
            }
          : {}),
      };
    } catch (error) {
      this.logger.warn(`Failed to get regressions data for ${testRunId}: ${(error as Error).message}`);
      return null;
    }
  }

  async getAnomalySummary(
    testRunId: string,
    _userId: string = '',
    _roles: string[] = [],
  ): Promise<AnomalySummary> {
    try {
      const rows: { conclusion: string; regressions: string[] | null; improvements: string[] | null }[] =
        await this.dataSource.query(
          `SELECT conclusion, regressions, improvements FROM ds_adapt_conclusion WHERE test_run_id = $1 LIMIT 1`,
          [testRunId],
        );

      const row = rows[0];
      if (!row) return { conclusion: 'no_data', regressionCount: 0, improvementCount: 0 };

      return {
        conclusion: row.conclusion,
        regressionCount: row.regressions?.length ?? 0,
        improvementCount: row.improvements?.length ?? 0,
      };
    } catch (error) {
      this.logger.warn(`Failed to get anomaly summary for ${testRunId}: ${(error as Error).message}`);
      return { conclusion: 'unknown', regressionCount: 0, improvementCount: 0 };
    }
  }

  /**
   * Get trends data: fetch historical test runs with the same system/environment/workload
   * and compute summary metrics for each run so the trends renderer can show progression.
   */
  async getTrendsData(
    testRun: TestRun,
    maxRuns: number = 10,
    userId: string = '',
    roles: string[] = [],
    /**
     * Where the window starts: a test run id, or the CHANGE_POINT_WINDOW sentinel for
     * "everything since ADAPT last saw the system change". Absent falls back to maxRuns.
     */
    oldestTestRunId?: string,
  ): Promise<TrendsData | null> {
    try {
      const safeMaxRuns = Math.max(1, Math.min(Math.floor(maxRuns), 50));
      const orgFilter = await this.resolveOrgFilter(userId, roles, 5, 'tr');
      const floorTime = await this.resolveTrendWindowStart(testRun, oldestTestRunId);
      // Bound as a parameter, not interpolated: the org filter claims $5..$N, so the floor
      // takes the next free index rather than shifting everything after it.
      const floorParamIndex = 5 + orgFilter.params.length;

      // Fetch recent completed runs for the same system/environment/workload.
      //
      // The per-run transaction stats are a SEPARATE query on purpose. They used to be a
      // LEFT JOIN LATERAL correlated to `tr.test_run_id`, which cannot carry a `time`
      // bound a planner can use — the window is only known per outer row, so every one of
      // these reads locked every chunk of `transactions` (see @perfana/shared/database/run-window).
      // Fetching the runs first turns it into one bounded `ANY(...)` read below.
      const query = `
        SELECT
          tr.test_run_id,
          tr.start_time,
          tr.end_time,
          tr.application_release,
          tr.duration,
          tr.consolidated_result,
          tr.annotations
        FROM test_runs tr
        JOIN systems_under_test sut ON sut.id = tr.system_under_test_id
        WHERE tr.system_under_test_id = $1
          AND tr.test_environment = $2
          AND tr.workload = $3
          AND tr.completed = true
          AND tr.is_stale = false
          AND tr.start_time <= $4
          ${floorTime ? `AND tr.start_time >= $${floorParamIndex}` : ''}
          ${orgFilter.clause}
        ORDER BY tr.start_time DESC
        -- Both constraints, always. The floor used to replace the run count with a
        -- flat 51, which was survivable while a floor required the author to pick
        -- one explicitly; once the change-point window became the DEFAULT it made
        -- every template's configured run count dead and quietly compared up to 50
        -- runs, five times the rows through the percentile LATERAL above. "Oldest
        -- run = change point" plus "run count = 10" now means what it reads like:
        -- at most 10 runs, none older than the change point.
        LIMIT ${safeMaxRuns + 1}
      `;

      const rows = await withRequestEm(this.testRunRepo).query(query, [
        testRun.systemUnderTestId,
        testRun.testEnvironment,
        testRun.workload,
        testRun.startTime || new Date(),
        ...orgFilter.params,
        ...(floorTime ? [floorTime] : []),
      ]);

      if (!rows || rows.length === 0) {
        return null;
      }

      // Per-run stats come from the transaction rollup's full-run rows (ramp_up_excluded =
      // false), which cover the same padded run window the raw read below does. The rollup
      // survives raw-data retention; the raw read is only for runs that have no rollup rows.
      // The ids came from the org-filtered query above, so neither read needs an org clause.
      // ponytail: p95/p99 are tdigest approximations here, exact PERCENTILE_CONT on the raw path.
      const runIds = (rows as Record<string, unknown>[]).map((r) => r.test_run_id as string);
      const em = withRequestEm(this.testRunRepo);
      const statRows: Array<Record<string, unknown>> = await em.query(
        `SELECT
           s.test_run_id,
           ROUND((SUM(s.avg_response_time * s.total_count) / NULLIF(SUM(s.total_count), 0))::numeric, 2) as avg_ms,
           ROUND(approx_percentile(0.95, rollup(s.pct_agg))::numeric, 2) as p95_ms,
           ROUND(approx_percentile(0.99, rollup(s.pct_agg))::numeric, 2) as p99_ms,
           ROUND((SUM(s.failed_count)::numeric / NULLIF(SUM(s.total_count), 0)::numeric) * 100, 2) as error_rate,
           SUM(s.total_count)::integer as total_transactions
         FROM test_run_transaction_stats s
         WHERE s.test_run_id = ANY($1) AND s.ramp_up_excluded = false AND s.total_count > 0
         GROUP BY s.test_run_id`,
        [runIds],
      );
      const rolledUp = new Set(statRows.map((r) => r.test_run_id as string));
      const rawRuns = (rows as Record<string, unknown>[]).filter((r) => !rolledUp.has(r.test_run_id as string));
      if (rawRuns.length > 0) {
        // One bounded read for every un-rolled run, spanning all of their windows.
        const time = timeBoundsSql(
          spanBounds(rawRuns.map((r) => analysisBoundsFromRow(r, false))),
          't.time',
          2,
        );
        statRows.push(
          ...(await em.query(
            `SELECT
               t.test_run_id,
               ROUND(AVG(t.response_time)::numeric, 2) as avg_ms,
               ROUND(PERCENTILE_CONT(0.95) WITHIN GROUP (ORDER BY t.response_time)::numeric, 2) as p95_ms,
               ROUND(PERCENTILE_CONT(0.99) WITHIN GROUP (ORDER BY t.response_time)::numeric, 2) as p99_ms,
               ROUND((COUNT(*) FILTER (WHERE t.success = false)::numeric / COUNT(*)::numeric) * 100, 2) as error_rate,
               COUNT(*)::integer as total_transactions
             FROM transactions t
             WHERE t.test_run_id = ANY($1)
             ${time.clause}
             GROUP BY t.test_run_id`,
            [rawRuns.map((r) => r.test_run_id as string), ...time.params],
          )),
        );
      }
      const statsByRun = new Map(statRows.map((r) => [r.test_run_id as string, r]));

      const mapRow = (row: Record<string, unknown>): TrendRunSummary => {
        // A run with no transactions has no stat row — the LATERAL's COALESCE(_, 0).
        const st = statsByRun.get(row.test_run_id as string) ?? {};
        return {
          testRunId: row.test_run_id as string,
          startTime: new Date(row.start_time as string),
          applicationRelease: (row.application_release as string) || null,
          duration: row.duration ? parseInt(row.duration as string) : null,
          avgMs: parseFloat(st.avg_ms as string) || 0,
          p95Ms: parseFloat(st.p95_ms as string) || 0,
          p99Ms: parseFloat(st.p99_ms as string) || 0,
          errorRate: parseFloat(st.error_rate as string) || 0,
          totalTransactions: parseInt(st.total_transactions as string) || 0,
          consolidatedResult: row.consolidated_result ?? null,
          annotations: Array.isArray(row.annotations) ? (row.annotations as string[]) : [],
        };
      };

      // First row is the current (or most recent) run
      const currentRun = mapRow(rows[0]);
      const previousRuns = rows.slice(1).map(mapRow);

      return { currentRun, previousRuns };
    } catch (error) {
      this.logger.error('Failed to fetch trends data:', error);
      return null;
    }
  }

  /**
   * Fetch time-series metric data from ds_metrics for graph rendering.
   */
  async getMetricsTimeSeries(
    testRunId: string,
    panels: MetricsPanelSelector[],
    excludeRampUp: boolean = true,
    userId: string = '',
    roles: string[] = [],
  ): Promise<MetricsTimeSeriesPanel[]> {
    try {
      if (!panels || panels.length === 0) {
        return [];
      }

      // Internal/system calls (no userId) or admin users bypass org filtering
      const orgIds = userId ? await withOrgFilter(userId, roles, this.authzService) : null;

      const results: MetricsTimeSeriesPanel[] = [];
      // One grouping lookup per panel, however many of its series the section names.
      const groupCache = new Map<string, Promise<SeriesGroup[]>>();

      for (const panel of panels) {
        const conditions: string[] = ['dm.test_run_id = $1'];
        const params: unknown[] = [testRunId];
        let paramIdx = 2;

        if (panel.dashboardLabel) {
          conditions.push(`dm.dashboard_label = $${paramIdx}`);
          params.push(panel.dashboardLabel);
          paramIdx++;
        }
        // Id wins over title: a display title can be a rename (see `panelId` on
        // MetricsPanelSelector), and filtering on both would match nothing.
        if (panel.panelId != null) {
          conditions.push(`dm.panel_id = $${paramIdx}`);
          params.push(panel.panelId);
          paramIdx++;
        } else if (panel.panelTitle) {
          conditions.push(`dm.panel_title = $${paramIdx}`);
          params.push(panel.panelTitle);
          paramIdx++;
        }
        // A series GROUP name (what the pickers offer, what a saved preset holds) is not a
        // series in ds_metrics: it is answered from its members, below. Only a named series
        // on a labelled panel is looked up; any other selector keeps the plain read.
        const groups = await this.expandSeriesGroups(testRunId, panel, groupCache);
        if (panel.metricName && groups.length === 0) {
          conditions.push(`dm.metric_name = $${paramIdx}`);
          params.push(panel.metricName);
          paramIdx++;
        }
        if (excludeRampUp) {
          conditions.push('(dm.ramp_up IS NULL OR dm.ramp_up = false)');
        }

        // Org filter via test_runs join
        if (orgIds !== null) {
          const orgFilter = this.buildOrganizationFilterClause(paramIdx, orgIds, 'tr');
          if (orgFilter.clause) {
            conditions.push(`EXISTS (SELECT 1 FROM test_runs tr WHERE tr.test_run_id = dm.test_run_id ${orgFilter.clause})`);
            params.push(...orgFilter.params);
          }
        }

        const query = `
          SELECT
            dm.time,
            dm.value,
            dm.metric_name,
            dm.panel_title,
            dm.dashboard_label,
            dm.unit
          FROM ds_metrics dm
          WHERE ${conditions.join(' AND ')}
          ORDER BY dm.time ASC
        `;

        // The grouped read keeps every filter above (label, panel, ramp-up, organization) and
        // swaps only the series: the members, combined per timestamp.
        const grouped =
          groups.length > 0
            ? buildSeriesRelation({
                alias: 'dm',
                conditions,
                params,
                groups,
                attributes: ['panel_title', 'dashboard_label', 'unit'],
              })
            : null;
        const rows: MetricsTimeSeriesRow[] = await withRequestEm(this.testRunRepo).query(
          grouped
            ? `SELECT "time", value, metric_name, panel_title, dashboard_label, unit
                 FROM (${grouped.sql}) s
                ORDER BY "time" ASC`
            : query,
          grouped ? grouped.params : params,
        );

        if (rows.length > 0) {
          const firstRow = rows[0]!;
          const panelTitle = panel.panelTitle || firstRow.panel_title || 'Untitled Panel';
          const dashboardLabel = panel.dashboardLabel || firstRow.dashboard_label || '';
          const metricName = panel.metricName || firstRow.metric_name || '';
          const unit = firstRow.unit || '';

          results.push({
            panelTitle,
            dashboardLabel,
            metricName,
            unit,
            key: panel.key,
            dataPoints: rows.map((row) => ({
              time: new Date(row.time),
              value: row.value !== null && row.value !== undefined ? parseFloat(String(row.value)) : null,
            })),
          });
        }
      }

      return results;
    } catch (error) {
      this.logger.error('Failed to fetch metrics time series:', error);
      return [];
    }
  }

  /**
   * Compare a current test run against a baseline run for the given source.
   * Returns paired rows with per-metric diff percentages.
   *
   * Performance-metrics branch: pairs transactions by scenario_name||transaction_name
   * and computes percentDiff for each requested metric key (avg/p95/p99).
   *
   * Grafana/dynatrace branch: pairs ds_metric_statistics rows by
   * dashboard_label/panel_title/metric_name, with optional dashboardMap
   * substitution so a differently named baseline dashboard pairs.
   */
  /**
   * The per-series history behind a trend section: one row per dashboard/panel/series,
   * carrying that series' value in each of the given runs.
   *
   * Reads the same `ds_metric_statistics` rollups the comparison section pairs against, so a
   * trend and a comparison of the same series never disagree. Selections scope it the same way
   * (no panel = the whole dashboard, no series = the whole panel); an empty selection returns
   * nothing rather than every series ever recorded — a trend section with nothing picked has
   * nothing to draw.
   */
  /**
   * Per-URL history for the virtual URL panels — the trends twin of getUrlComparison, reading
   * the same sampler rollup so a trend and a comparison of one URL cannot disagree.
   */
  private async getUrlTrends(
    testRunIds: string[],
    selections: BaselineComparisonSelection[],
    stat: 'avg' | 'p95' | 'p99',
  ): Promise<MetricTrendSeries[]> {
    const urlSelections = selections.filter((s) => isUrlPanel(s.panelId));
    if (urlSelections.length === 0) return [];

    // No org clause here: the run ids arrive from getTrendsData's own org-filtered window,
    // and the request EM applies RLS on top. Adding one would filter an already-filtered set.
    const rows: Array<Record<string, string | null>> = await withRequestEm(this.testRunRepo).query(
      `WITH agg AS (
         SELECT s.test_run_id, s.url_hash, s.system_under_test, s.test_environment,
                rollup(s.pct_agg) AS pct_agg,
                SUM(s.total_count) AS total_count,
                SUM(s.failed_count) AS failed_count,
                SUM(s.avg_response_time * s.total_count) / NULLIF(SUM(s.total_count), 0) AS avg_response_time,
                SUM(s.avg_latency      * s.total_count) / NULLIF(SUM(s.total_count), 0) AS avg_latency,
                SUM(s.avg_connect_time * s.total_count) / NULLIF(SUM(s.total_count), 0) AS avg_connect_time
         FROM test_run_sampler_stats s
         WHERE s.test_run_id = ANY($1::text[]) AND s.ramp_up_excluded = true AND s.total_count > 0
         GROUP BY s.test_run_id, s.url_hash, s.system_under_test, s.test_environment
       )
       SELECT a.test_run_id,
              COALESCE(up.normalized_url, a.url_hash) AS normalized_url,
              ROUND(a.avg_response_time::numeric, 2) AS avg_response_time,
              ROUND(approx_percentile(0.95, a.pct_agg)::numeric, 2) AS p95,
              ROUND(approx_percentile(0.99, a.pct_agg)::numeric, 2) AS p99,
              ROUND(a.avg_latency::numeric, 2) AS avg_latency,
              ROUND(a.avg_connect_time::numeric, 2) AS avg_connect_time,
              ROUND(a.failed_count::numeric / NULLIF(a.total_count, 0) * 100, 2) AS error_percentage,
              ROUND(a.total_count::numeric / NULLIF(${ANALYSED_SECONDS_SQL}, 0), 2) AS throughput
       FROM agg a
       JOIN test_runs tr ON tr.test_run_id = a.test_run_id
       LEFT JOIN url_patterns up
         ON up.url_hash = a.url_hash
        AND up.system_under_test = a.system_under_test
        AND up.test_environment = a.test_environment`,
      [testRunIds],
    );
    if (rows.length === 0) return [];

    const num = (v: string | null | undefined) => (v == null ? null : Number(v));
    const out: MetricTrendSeries[] = [];
    for (const sel of urlSelections) {
      const spec = getUrlPanel(sel.panelId!);
      if (!spec) continue;
      const scalarColumn = spec.metric === 'error_percentage' ? 'error_percentage'
        : spec.metric === 'throughput' ? 'throughput'
        : spec.metric === 'latency' ? 'avg_latency'
        : 'avg_connect_time';
      const byUrl = new Map<string, MetricTrendSeries>();
      for (const r of rows) {
        const url = r.normalized_url as string;
        if (sel.metricNames?.length && !sel.metricNames.includes(url)) continue;
        const series = byUrl.get(url) ?? {
          dashboardLabel: sel.dashboardLabel,
          panelTitle: spec.title,
          metricName: url,
          unit: spec.metric === 'error_percentage' ? 'percent' : spec.metric === 'throughput' ? 'reqps' : 'ms',
          valuesByRun: {},
        };
        series.valuesByRun[r.test_run_id as string] = spec.hasPercentiles
          ? num(stat === 'p95' ? r.p95 : stat === 'p99' ? r.p99 : r.avg_response_time)
          : num(r[scalarColumn]);
        byUrl.set(url, series);
      }
      out.push(...byUrl.values());
    }
    return out;
  }

  /**
   * Run-wide aggregate history for a panel whose series list carries the sentinel. Read
   * through `getAggregatedTrendValues`, so the Trends section and a Custom Graphs trend
   * preset show the same number for the same series (same rollup tables, same window rule
   * as the card's endpoint).
   */
  private async getAggregatedTrends(
    testRunIds: string[],
    selections: BaselineComparisonSelection[],
    stat: 'avg' | 'p95' | 'p99',
  ): Promise<MetricTrendSeries[]> {
    const wanted = selections.filter(isSyntheticAllAggregated);
    if (wanted.length === 0) return [];

    const byKind = new Map<string, Record<string, number | null>>();
    for (const kind of new Set(wanted.map((s) => aggregatedKindFor(s.panelId)!))) {
      const metric = kind === 'transaction' ? 'transaction_response_time' : 'request_response_time';
      byKind.set(kind, await this.getAggregatedTrendValues(testRunIds, metric, stat));
    }

    return wanted.map((sel) => ({
      dashboardLabel: sel.dashboardLabel,
      panelTitle: perfPanelTitle(sel.panelId ?? null, ''),
      metricName: ALL_AGGREGATED_SERIES,
      unit: 'ms',
      valuesByRun: byKind.get(aggregatedKindFor(sel.panelId)!) ?? {},
    }));
  }

  /**
   * `dashboard_label` → the Dynatrace host's labels, for every labelled HOST
   * mapped to this run's system. A host dashboard's label is the only carrier of
   * host identity in report data, so this is how a renderer gets from a group
   * heading back to the host it describes. Scoped by the run's own system, which
   * the caller has already been authorized for.
   */
  async getDynatraceHostLabels(testRun: TestRun | null): Promise<Record<string, string[]>> {
    if (!testRun?.systemUnderTestId) return {};
    const rows: Array<{ entity_display_name: string; labels: string[] }> = await this.dataSource.query(
      `SELECT entity_display_name, labels
         FROM dynatrace_entity_mappings
        WHERE system_under_test_id = $1
          AND entity_type = 'HOST'
          AND cardinality(labels) > 0
          AND (test_environment IS NULL OR test_environment = $2)
          AND (workload IS NULL OR workload = $3)`,
      [testRun.systemUnderTestId, testRun.testEnvironment ?? null, testRun.workload ?? null],
    );
    const map: Record<string, string[]> = {};
    for (const row of rows) {
      map[hostDashboardLabel(row.entity_display_name)] = row.labels ?? [];
    }
    return map;
  }

  async getMetricTrends(
    testRunIds: string[],
    selections: BaselineComparisonSelection[],
    stat: TrendStat = 'avg',
  ): Promise<MetricTrendSeries[]> {
    if (testRunIds.length === 0 || selections.length === 0) return [];
    try {
      const labels = [...new Set(selections.map((s) => s.dashboardLabel))];
      const rows: Array<{
        test_run_id: string;
        dashboard_label: string | null;
        panel_title: string | null;
        panel_id: number | null;
        metric_name: string | null;
        unit: string | null;
        source_type: string | null;
        mean: number | null;
        q95: number | null;
        q99: number | null;
        max_value: number | null;
        min_value: number | null;
        last_value: number | null;
        median: number | null;
        q90: number | null;
      }> = await this.dataSource.query(
        `SELECT s.test_run_id, s.dashboard_label, s.panel_title, s.panel_id, s.metric_name, s.unit,
                ms.source_type, s.mean, s.q95, s.q99, s.max_value, s.min_value, s.last_value, s.median, s.q90
         FROM ds_metric_statistics s
         LEFT JOIN metrics_sources ms ON ms.id = s.metrics_source_id
         WHERE s.test_run_id = ANY($1) AND s.dashboard_label = ANY($2)`,
        [testRunIds, labels],
      );

      const field = ({
        avg: 'mean', p95: 'q95', p99: 'q99', max: 'max_value', min: 'min_value',
        last: 'last_value', q50: 'median', q90: 'q90',
      } as const)[stat];
      // The URL and run-wide aggregate paths only know avg/p95/p99.
      const rollupStat = stat === 'p95' || stat === 'p99' ? stat : 'avg';
      const selected = (r: typeof rows[number]) =>
        selections.some(
          (sel) =>
            sel.dashboardLabel === r.dashboard_label &&
            (sel.panelId == null || sel.panelId === r.panel_id) &&
            (!sel.metricNames?.length || (r.metric_name != null && sel.metricNames.includes(r.metric_name))),
        );

      const byIdentity = new Map<string, MetricTrendSeries>();
      for (const r of rows.filter(selected)) {
        // Perf-test panels name the statistic in their stored title; the report names the
        // panel once, exactly as the comparison section does. Gated on the source: panel ids
        // are not unique across sources, so a Grafana panel 101 must keep its own title.
        const panelTitle = r.source_type === 'performance_test'
          ? perfPanelTitle(r.panel_id, r.panel_title)
          : (r.panel_title ?? '');
        // Keyed on panel_id, not the display title: perfPanelTitle folds the four RT
        // percentile panels into one title, and a trends preset keeps them apart (RT Avg
        // and RT P95 of one transaction are two lines). Keyed on the title they merged into
        // one series whose per-run value was whichever panel's row came last.
        const key = `${r.dashboard_label}||${r.panel_id}||${r.metric_name}`;
        let series = byIdentity.get(key);
        if (!series) {
          series = {
            dashboardLabel: r.dashboard_label ?? 'Other',
            panelTitle,
            metricName: r.metric_name ?? '',
            unit: r.unit,
            valuesByRun: {},
            ...(r.panel_title && r.panel_title !== panelTitle ? { storedPanelTitle: r.panel_title } : {}),
          };
          byIdentity.set(key, series);
        }
        series.valuesByRun[r.test_run_id] = r[field];
      }

      for (const extra of [
        ...(await this.getUrlTrends(testRunIds, selections, rollupStat)),
        ...(await this.getAggregatedTrends(testRunIds, selections, rollupStat)),
      ]) {
        byIdentity.set(`${extra.dashboardLabel}||${extra.panelTitle}||${extra.metricName}`, extra);
      }

      return [...byIdentity.values()].sort(
        (a, b) =>
          a.dashboardLabel.localeCompare(b.dashboardLabel) ||
          a.panelTitle.localeCompare(b.panelTitle) ||
          a.metricName.localeCompare(b.metricName),
      );
    } catch (error) {
      this.logger.warn(`Failed to get metric trends: ${(error as Error).message}`);
      return [];
    }
  }

  /**
   * Compare the per-URL sampler rollup between two runs.
   *
   * The "URL …" panels a performance-test dashboard offers are virtual: nothing writes them
   * to ds_metric_statistics, so the statistics path returns nothing for them. Their numbers
   * live in `test_run_sampler_stats`, rolled up per normalized URL — the same rollup the
   * compare card's URL dimension reads, so the report and the card cannot disagree.
   *
   * Only URL RT has a distribution; a rate, a throughput or a connect time is one number per
   * URL, so the percentile columns stay empty rather than repeating the average four times.
   */
  private async getUrlComparison(
    currentRunId: string,
    // null: no baseline run (a control-group comparison) — the URL panels have no pooled
    // control-group rows, so the rows carry the current values only.
    baselineRunId: string | null,
    selections: BaselineComparisonSelection[],
    opts: { metrics: ('avg' | 'p90' | 'p95' | 'p99')[]; userId: string; roles: string[] },
  ): Promise<BaselineComparisonRow[]> {
    const urlSelections = selections.filter((s) => isUrlPanel(s.panelId));
    if (urlSelections.length === 0) return [];

    const orgFilter = await this.resolveOrgFilter(opts.userId, opts.roles, 2, 'tr');
    const rows: Array<{
      test_run_id: string;
      normalized_url: string;
      avg_response_time: string | null;
      p90: string | null;
      p95: string | null;
      p99: string | null;
      avg_latency: string | null;
      avg_connect_time: string | null;
      error_percentage: string | null;
      throughput: string | null;
    }> = await withRequestEm(this.testRunRepo).query(
      `WITH agg AS (
         SELECT s.test_run_id, s.url_hash, s.system_under_test, s.test_environment,
                rollup(s.pct_agg) AS pct_agg,
                SUM(s.total_count) AS total_count,
                SUM(s.failed_count) AS failed_count,
                SUM(s.avg_response_time * s.total_count) / NULLIF(SUM(s.total_count), 0) AS avg_response_time,
                SUM(s.avg_latency      * s.total_count) / NULLIF(SUM(s.total_count), 0) AS avg_latency,
                SUM(s.avg_connect_time * s.total_count) / NULLIF(SUM(s.total_count), 0) AS avg_connect_time
         FROM test_run_sampler_stats s
         JOIN test_runs tr ON tr.test_run_id = s.test_run_id
         WHERE s.test_run_id = ANY($1::text[])
           AND s.ramp_up_excluded = true
           AND s.total_count > 0
           ${orgFilter.clause}
         GROUP BY s.test_run_id, s.url_hash, s.system_under_test, s.test_environment
       )
       SELECT a.test_run_id,
              COALESCE(up.normalized_url, a.url_hash) AS normalized_url,
              ROUND(a.avg_response_time::numeric, 2) AS avg_response_time,
              ROUND(approx_percentile(0.90, a.pct_agg)::numeric, 2) AS p90,
              ROUND(approx_percentile(0.95, a.pct_agg)::numeric, 2) AS p95,
              ROUND(approx_percentile(0.99, a.pct_agg)::numeric, 2) AS p99,
              ROUND(a.avg_latency::numeric, 2) AS avg_latency,
              ROUND(a.avg_connect_time::numeric, 2) AS avg_connect_time,
              ROUND(a.failed_count::numeric / NULLIF(a.total_count, 0) * 100, 2) AS error_percentage,
              ROUND(a.total_count::numeric / NULLIF(${ANALYSED_SECONDS_SQL}, 0), 2) AS throughput
       FROM agg a
       JOIN test_runs tr ON tr.test_run_id = a.test_run_id
       LEFT JOIN url_patterns up
         ON up.url_hash = a.url_hash
        AND up.system_under_test = a.system_under_test
        AND up.test_environment = a.test_environment
       ORDER BY a.total_count DESC`,
      [baselineRunId ? [currentRunId, baselineRunId] : [currentRunId], ...orgFilter.params],
    );
    if (rows.length === 0) return [];

    const num = (v: unknown) => (v == null ? null : Number(v));
    const byRun = (id: string | null) => new Map(rows.filter((r) => r.test_run_id === id).map((r) => [r.normalized_url, r]));
    const current = byRun(currentRunId);
    const baseline = byRun(baselineRunId);

    const out: BaselineComparisonRow[] = [];
    for (const sel of urlSelections) {
      const spec = getUrlPanel(sel.panelId!);
      if (!spec) continue;
      const scalarColumn = spec.metric === 'error_percentage' ? 'error_percentage'
        : spec.metric === 'throughput' ? 'throughput'
        : spec.metric === 'latency' ? 'avg_latency'
        : 'avg_connect_time';

      const urls = [...current.keys()].filter((u) => !sel.metricNames?.length || sel.metricNames.includes(u));
      for (const url of urls) {
        const c = current.get(url)!;
        const b = baseline.get(url);
        const pick = (row: typeof c | undefined, key: 'avg' | 'p90' | 'p95' | 'p99'): number | null => {
          if (!row) return null;
          if (!spec.hasPercentiles) return key === 'avg' ? num(row[scalarColumn]) : null;
          return key === 'avg' ? num(row.avg_response_time) : num(row[key]);
        };
        out.push({
          group: `${sel.dashboardLabel} / ${spec.title}`,
          dashboardLabel: sel.dashboardLabel,
          panelTitle: spec.title,
          label: url,
          unit: spec.unit,
          metrics: opts.metrics.map((k) => {
            const cv = pick(c, k);
            const bv = pick(b, k);
            return { key: k, current: cv, baseline: bv, diffPercent: percentDiff(cv, bv) };
          }),
        });
      }
    }
    return out;
  }

  async getBaselineRunComparison(
    currentRunId: string,
    baselineRunId: string,
    source: 'performance-metrics' | 'grafana' | 'dynatrace',
    opts: {
      metrics: ('avg' | 'p90' | 'p95' | 'p99')[];
      userId: string;
      roles: string[];
      // grafana/dynatrace only: restrict the comparison to a set of dashboard /
      // panel / series selections. Empty means "everything this run recorded".
      selections?: BaselineComparisonSelection[];
      // grafana/dynatrace only: pair a current-run dashboard with a differently
      // named baseline-run dashboard (e.g. per-environment dashboard names)
      dashboardMap?: { current: string; baseline: string }[];
    },
  ): Promise<BaselineComparisonData | null> {
    // Performance-test metrics are stored in the same rollups as every other source, under
    // their own artificial dashboards — so a section that picked dashboards/panels/series
    // compares them the same way. Without a selection the run-wide transaction comparison
    // below stays, which is what an unconfigured section has always rendered.
    if (source === 'performance-metrics' && (opts.selections?.length ?? 0) > 0) {
      const selections = opts.selections ?? [];
      // "All aggregated" is a series the run has no row for — it is the whole run rolled up.
      const aggregatedRows = await this.getAggregatedSeriesRows(currentRunId, baselineRunId, selections, opts);
      // The URL panels are virtual — they need the sampler rollup, not the statistics.
      const urlRows = await this.getUrlComparison(currentRunId, baselineRunId, selections, opts);
      const statSelections = selections
        .filter((s) => !isUrlPanel(s.panelId))
        // A panel that asked ONLY for the aggregate has no per-series query left to run.
        // Only the synthetic aggregate is substituted above; on the all-aggregated dashboard
        // the name is a real statistics row and must stay in the per-series query.
        .map((s) => (isSyntheticAllAggregated(s)
          ? { ...s, metricNames: s.metricNames!.filter((m) => m !== ALL_AGGREGATED_SERIES) }
          : s))
        .filter((s) => !(s.metricNames && s.metricNames.length === 0));
      const stats = statSelections.length
        ? await this.getBaselineRunComparisonFromStatistics(
            currentRunId, baselineRunId, source, { ...opts, selections: statSelections })
        : null;
      const rows = [...aggregatedRows, ...(stats?.rows ?? []), ...urlRows];
      return rows.length ? { source, rows } : null;
    }
    if (source === 'performance-metrics') {
      // Query the transactions table directly (like getScenarioDataFromDatabase)
      // instead of the controller-facing TestRunsService facade. The facade treats
      // an empty userId as a non-admin user with zero orgs and returns [] — but
      // report HTML generation runs in a background job with no user context.
      // resolveOrgFilter implements the fetcher's convention: empty userId =
      // system call = no org filter; real users get org-scoped results.
      // One window spanning both runs — per-run bounds cannot be expressed against a
      // single `ANY(...)` read, and an unbounded one locks every chunk of `transactions`
      // (see @perfana/shared/database/run-window). The span is wider than either run, which costs a
      // chunk or two of locks and nothing in correctness: `test_run_id` still selects.
      // Either run may be past samples retention — a baseline is usually the older of the two.
      // Such a run is read from its full-run rollup rows, whose percentiles are approximate, and
      // is left out of the raw read's window, which would otherwise reach back to it for nothing.
      const runIds = [currentRunId, baselineRunId];
      const purged = await Promise.all(runIds.map((id) => this.samplesPurged(id, opts.userId, opts.roles)));
      const rawIds = runIds.filter((_, i) => !purged[i]);
      const rollupIds = runIds.filter((_, i) => purged[i]);
      const time = timeBoundsSql(
        spanBounds(await Promise.all(rawIds.map((id) =>
          this.getAnalysisWindowBounds(id, false, opts.userId, opts.roles)))),
        'txn.time',
        2,
      );
      const orgFilter = await this.resolveOrgFilter(opts.userId, opts.roles, time.nextIndex, 'tr');
      // ponytail: full-run stats on both sides (consistent diff); apply
      // getAnalysisWindowBounds per run if analysis-window comparison is needed.
      const query = `
        SELECT
          txn.test_run_id,
          txn.scenario_name,
          txn.transaction_name,
          ROUND(AVG(txn.response_time)::numeric, 2) as avg_ms,
          ROUND(PERCENTILE_CONT(0.90) WITHIN GROUP (ORDER BY txn.response_time)::numeric, 2) as p90_ms,
          ROUND(PERCENTILE_CONT(0.95) WITHIN GROUP (ORDER BY txn.response_time)::numeric, 2) as p95_ms,
          ROUND(PERCENTILE_CONT(0.99) WITHIN GROUP (ORDER BY txn.response_time)::numeric, 2) as p99_ms
        FROM transactions txn
        JOIN test_runs tr ON tr.test_run_id = txn.test_run_id
        WHERE txn.test_run_id = ANY($1)
        ${time.clause}
        ${orgFilter.clause}
        GROUP BY txn.test_run_id, txn.scenario_name, txn.transaction_name
        ORDER BY txn.scenario_name, txn.transaction_name
      `;
      const allRows: Array<{
        test_run_id: string;
        scenario_name: string | null;
        transaction_name: string;
        avg_ms: string | null;
        p90_ms: string | null;
        p95_ms: string | null;
        p99_ms: string | null;
      }> = [];
      if (rawIds.length > 0) {
        allRows.push(...await withRequestEm(this.testRunRepo).query(
          query, [rawIds, ...time.params, ...orgFilter.params]));
      }
      if (rollupIds.length > 0) {
        const rollupOrg = await this.resolveOrgFilter(opts.userId, opts.roles, 2, 'tr');
        allRows.push(...await withRequestEm(this.testRunRepo).query(
          `SELECT
             s.test_run_id,
             NULLIF(s.scenario_name, '') AS scenario_name,
             s.transaction_name,
             ROUND(s.avg_response_time::numeric, 2) AS avg_ms,
             ROUND(approx_percentile(0.90, s.pct_agg)::numeric, 2) AS p90_ms,
             ROUND(approx_percentile(0.95, s.pct_agg)::numeric, 2) AS p95_ms,
             ROUND(approx_percentile(0.99, s.pct_agg)::numeric, 2) AS p99_ms
           FROM test_run_transaction_stats s
           JOIN test_runs tr ON tr.test_run_id = s.test_run_id
           WHERE s.test_run_id = ANY($1)
             AND s.ramp_up_excluded = false
             AND s.total_count > 0
             ${rollupOrg.clause}
           ORDER BY 2, 3`,
          [rollupIds, ...rollupOrg.params]));
      }
      if (allRows.length === 0) return null;

      const key = (r: { scenario_name?: string | null; transaction_name: string }) =>
        `${r.scenario_name ?? ''}||${r.transaction_name}`;
      const cur = allRows.filter((r) => r.test_run_id === currentRunId);
      const baseMap = new Map(allRows.filter((r) => r.test_run_id === baselineRunId).map((r) => [key(r), r]));
      const num = (v: unknown) => (v == null ? null : Number(v));
      const fieldByKey = { avg: 'avg_ms', p90: 'p90_ms', p95: 'p95_ms', p99: 'p99_ms' } as const;
      const rows: BaselineComparisonRow[] = cur.map((c) => {
        const b = baseMap.get(key(c));
        return {
          group: c.scenario_name ?? 'default',
          label: c.transaction_name,
          // transactions.response_time is milliseconds.
          unit: 'ms',
          metrics: opts.metrics.map((k) => {
            const cv = num(c[fieldByKey[k]]);
            const bv = b != null ? num(b[fieldByKey[k]]) : null;
            return { key: k, current: cv, baseline: bv, diffPercent: percentDiff(cv, bv) };
          }),
        };
      });
      return { source, rows };
    }
    // grafana / dynatrace: source is narrowed to 'grafana' | 'dynatrace' here
    return this.getBaselineRunComparisonFromStatistics(currentRunId, baselineRunId, source, opts);
  }

  /**
   * Fetch ds_metric_statistics rows for both runs and pair them by series identity.
   * Grafana: groups by `dashboard_label / panel_title`.
   * Dynatrace: groups by the dt.entity id prefix of the series name.
   * When a dashboardMap is provided, the current row's dashboard_label is
   * substituted with the mapped baseline label before the lookup, so a
   * differently named baseline dashboard pairs (both sources).
   */
  private async getBaselineRunComparisonFromStatistics(
    currentRunId: string,
    baselineRunId: string,
    source: 'grafana' | 'dynatrace' | 'performance-metrics',
    opts: {
      metrics: ('avg' | 'p90' | 'p95' | 'p99')[];
      selections?: BaselineComparisonSelection[];
      dashboardMap?: { current: string; baseline: string }[];
      userId?: string;
      roles?: string[];
    },
  ): Promise<BaselineComparisonData | null> {
    const sourceType =
      source === 'grafana' ? 'grafana' : source === 'dynatrace' ? 'dynatrace' : 'performance_test';
    // Optional scoping (from the section config's dashboard/panel/series selection).
    // Absent -> unfiltered, preserving behavior for configs saved before selection existed.
    // The mapped baseline labels must be included or their rows never reach the pairing.
    const selections = opts.selections ?? [];
    const params: unknown[] = [[currentRunId, baselineRunId], sourceType];
    let scopeFilter = '';
    if (selections.length > 0) {
      const labels = new Set<string>();
      for (const sel of selections) {
        labels.add(sel.dashboardLabel);
        const mapped = opts.dashboardMap?.find((m) => m.current === sel.dashboardLabel)?.baseline;
        if (mapped) labels.add(mapped);
      }
      params.push([...labels]);
      scopeFilter += ` AND s.dashboard_label = ANY($${params.length})`;
    }
    // `baselineRunId` is arbitrary caller-supplied section config — only the CURRENT run id
    // was ever access-checked. Without this, a member of org A could preview a Comparisons
    // section naming a guessed run id from org B and read back that run's dashboard labels,
    // panel titles, metric names and mean/q90/q95/q99. The sibling transactions branch above
    // is the model: inner-join `test_runs` and append the org clause. The join is free —
    // `test_runs.test_run_id` is unique, so the planner does not fan rows out.
    // ponytail: the org filter is the fix; this read stays on `this.dataSource` rather than
    // `withRequestEm(this.testRunRepo)` like its siblings, because the API's login role is
    // `rolbypassrls` so RLS adds nothing today and the switch costs ~18 spec rewirings.
    // Move it when `DB_ENABLE_RLS_ROLE` becomes the default.
    const orgFilter = await this.resolveOrgFilter(
      opts.userId ?? '', opts.roles ?? [], params.length + 1, 'tr');
    params.push(...orgFilter.params);
    const rows: Array<{
      test_run_id: string;
      dashboard_label: string | null;
      panel_title: string | null;
      panel_id: number | null;
      metric_name: string | null;
      unit: string | null;
      mean: number | null;
      q90: number | null;
      q95: number | null;
      q99: number | null;
    }> = await this.dataSource.query(
      `SELECT s.test_run_id, s.dashboard_label, s.panel_title, s.panel_id, s.metric_name, s.unit, s.mean, s.q90, s.q95, s.q99
       FROM ds_metric_statistics s
       JOIN test_runs tr ON tr.test_run_id = s.test_run_id
       LEFT JOIN metrics_sources ms ON ms.id = s.metrics_source_id
       WHERE s.test_run_id = ANY($1) AND (s.metrics_source_id IS NULL OR ms.source_type = $2)${scopeFilter}${orgFilter.clause}`,
      params,
    );
    if (rows.length === 0) return null;

    const identity = (r: typeof rows[number]) =>
      `${r.dashboard_label}||${r.panel_title}||${r.metric_name}`;

    // The selection applies to the CURRENT run only — the mapped baseline
    // dashboard may use different panel ids; pairing is by panel title.
    // A selection with no panelId means "every panel on that dashboard", and a
    // panel with no metricNames means "every series in that panel".
    const selected = (r: typeof rows[number]) =>
      selections.length === 0 ||
      selections.some(
        (sel) =>
          sel.dashboardLabel === r.dashboard_label &&
          (sel.panelId == null || sel.panelId === r.panel_id) &&
          (!sel.metricNames?.length || (r.metric_name != null && sel.metricNames.includes(r.metric_name))),
      );
    const cur = rows.filter((r) => r.test_run_id === currentRunId).filter(selected);
    const baseByIdentity = new Map(
      rows.filter((r) => r.test_run_id === baselineRunId).map((r) => [identity(r), r]),
    );

    // Substitute the current dashboard label with its mapped baseline label
    // before the lookup, so differently named baseline dashboards pair.
    const remapIdentity = (r: typeof rows[number]) => {
      const mapped = opts.dashboardMap?.find((m) => m.current === r.dashboard_label)?.baseline;
      if (!mapped) return identity(r);
      return `${mapped}||${r.panel_title}||${r.metric_name}`;
    };

    // Request rows are named `transaction_name.sampler_name`, which says nothing about what was
    // called — the compare card shows the URL underneath, so the report does too.
    const urlByMetricName = source === 'performance-metrics' && cur.some((r) => isRequestPanel(r.panel_id))
      ? await this.getSamplerUrlMap(currentRunId, opts.userId ?? '', opts.roles ?? [])
      : {};

    const rowsOut: BaselineComparisonRow[] = cur.map((c) =>
      this.statisticsComparisonRow(c, baseByIdentity.get(remapIdentity(c)), source, opts.metrics, urlByMetricName));

    return { source, rows: rowsOut };
  }

  /**
   * One comparison row from a current-run `ds_metric_statistics` row and whatever baseline row
   * paired with it — another run's statistics row, or the control group's pooled one. Both
   * statistics paths build their rows here, so a run-vs-run section and a control-group section
   * group, label and scale a series identically.
   */
  private statisticsComparisonRow(
    c: StatisticsComparisonSide & {
      dashboard_label: string | null;
      panel_title: string | null;
      panel_id: number | null;
      metric_name: string | null;
    },
    b: StatisticsComparisonSide | undefined,
    source: 'grafana' | 'dynatrace' | 'performance-metrics',
    metrics: ('avg' | 'p90' | 'p95' | 'p99')[],
    urlByMetricName: Record<string, string>,
  ): BaselineComparisonRow {
    const fieldByKey = { avg: 'mean', p90: 'q90', p95: 'q95', p99: 'q99' } as const;
    const host = source === 'dynatrace' ? this.extractHost(c.metric_name) : null;
    const panelTitle = source === 'performance-metrics'
      ? perfPanelTitle(c.panel_id, c.panel_title)
      : (c.panel_title ?? '');
    return {
      group:
        source === 'dynatrace'
          ? (host ?? 'Hosts')
          : `${c.dashboard_label ?? 'Other'} / ${panelTitle}`.trim(),
      label: c.metric_name ?? '',
      dashboardLabel: c.dashboard_label ?? 'Other',
      panelId: c.panel_id ?? undefined,
      panelTitle,
      ...(c.metric_name && urlByMetricName[c.metric_name] ? { url: urlByMetricName[c.metric_name] } : {}),
      unit: c.unit,
      // The pairing identity is dashboard/panel/metric name — the unit is NOT part of it,
      // so a dashboardMap can legitimately pair an `s` panel against an `ms` one. Carry the
      // baseline's own code rather than scaling and labelling its number with the current
      // row's; the renderer falls back to `unit` when this is null.
      baselineUnit: b?.unit ?? null,
      // percentDiffScaled, not percentDiff: this is the ONE builder whose two sides can
      // carry different unit codes (see baselineUnit above), and the raw pair 42 (`percent`)
      // against 0.4 (`percentunit`) reads as +10400% beside a cell printing `42 vs 40`.
      // Everywhere else the pair is fixed to one unit, where percentDiff is scale-invariant.
      metrics: metrics.map((k) => {
        const cv = c[fieldByKey[k]];
        const bv = b ? b[fieldByKey[k]] : null;
        return {
          key: k,
          current: cv,
          baseline: bv,
          diffPercent: percentDiffScaled(cv, bv, c.unit, b?.unit ?? null),
        };
      }),
    };
  }

  /**
   * The control group behind this run's anomaly detection, or null when it has none.
   *
   * The run itself was authorized before the section rendered; the group is keyed on it, so
   * this needs no access check of its own — the same footing as `getRegressionsData`.
   */
  async getControlGroupForRun(testRunId: string): Promise<ControlGroupInfo | null> {
    try {
      return await loadControlGroupForRun(this.dataSource, testRunId);
    } catch (error) {
      this.logger.warn(`Failed to resolve the control group of ${testRunId}: ${(error as Error).message}`);
      return null;
    }
  }

  /**
   * Compare this run against its control group: the pooled `ds_control_group_statistics` the
   * anomaly-detection card shows as "control", instead of another single run's statistics.
   *
   * Pairs on `(application_dashboard_id, panel_id, metric_name, metrics_source_id)`. ADAPT joins
   * the control rows on `metrics_source_id IS NOT DISTINCT FROM` + panel + series, so a series
   * whose source changed since the group's runs is "incomparable" there and gets no baseline
   * here either; the dashboard id keeps two dashboards that share a source apart. A control
   * group is built from the same system and environment, so the dashboard ids agree, which is
   * also why a `dashboardMap` has no meaning here and is ignored.
   *
   * Answers null when there is nothing to show at all, and an empty row list when there are
   * rows but not one of them has a baseline: the selection holds only series ADAPT does not
   * pool, or the group's statistics are missing or hold another source. A table of
   * baseline-less rows would count every one "within range", the opposite conclusion.
   *
   * Three shapes differ from the run-vs-run comparison:
   *  - A performance-metrics section with NO selection compares Transaction RT Avg (panel 101)
   *    per transaction. The run-vs-run default reads raw `transactions` for two runs; pooling
   *    raw percentiles over a whole control group is not what anomaly detection compares and
   *    would scan every member run, so the control-group default reads the panel ADAPT reads.
   *  - The synthetic "All aggregated" series and the URL panels have no pooled control rows.
   *    Beside pooled series they are listed with the current value only, never with an
   *    invented baseline; on their own they leave nothing to compare (the empty list above).
   *  - A series the control group has no row for (new since the group was built) keeps its
   *    row with an empty baseline, exactly as a series missing from a baseline run does.
   */
  async getControlGroupComparison(
    currentRunId: string,
    controlGroupId: string,
    source: 'performance-metrics' | 'grafana' | 'dynatrace',
    opts: {
      metrics: ('avg' | 'p90' | 'p95' | 'p99')[];
      userId: string;
      roles: string[];
      selections?: BaselineComparisonSelection[];
    },
  ): Promise<BaselineComparisonData | null> {
    // One rule for every exit (see the docblock): rows, but no baseline anywhere -> empty list.
    const answer = (rows: BaselineComparisonRow[]): BaselineComparisonData | null => {
      if (rows.length === 0) return null;
      return { source, rows: rows.some((r) => r.metrics.some((m) => m.baseline != null)) ? rows : [] };
    };
    let selections = opts.selections ?? [];
    let unpooledRows: { aggregated: BaselineComparisonRow[]; url: BaselineComparisonRow[] } = { aggregated: [], url: [] };
    let defaultPanels: number[] | undefined;
    if (source === 'performance-metrics') {
      if (selections.length === 0) {
        defaultPanels = [PERF_TXN_RT_AVG_PANEL_ID];
      } else {
        unpooledRows = {
          aggregated: await this.getAggregatedSeriesRows(currentRunId, null, selections, opts),
          url: await this.getUrlComparison(currentRunId, null, selections, opts),
        };
        selections = selections
          .filter((s) => !isUrlPanel(s.panelId))
          .map((s) => (isSyntheticAllAggregated(s)
            ? { ...s, metricNames: s.metricNames!.filter((m) => m !== ALL_AGGREGATED_SERIES) }
            : s))
          .filter((s) => !(s.metricNames && s.metricNames.length === 0));
        if (selections.length === 0) return answer([...unpooledRows.aggregated, ...unpooledRows.url]);
      }
    }

    const sourceType =
      source === 'grafana' ? 'grafana' : source === 'dynatrace' ? 'dynatrace' : 'performance_test';
    const params: unknown[] = [currentRunId, sourceType];
    let scopeFilter = '';
    if (selections.length > 0) {
      params.push([...new Set(selections.map((sel) => sel.dashboardLabel))]);
      scopeFilter += ` AND s.dashboard_label = ANY($${params.length})`;
    }
    if (defaultPanels) {
      params.push(defaultPanels);
      scopeFilter += ` AND s.panel_id = ANY($${params.length}::int[])`;
    }
    const orgFilter = await this.resolveOrgFilter(opts.userId, opts.roles, params.length + 1, 'tr');
    params.push(...orgFilter.params);
    const current: Array<StatisticsComparisonSide & {
      application_dashboard_id: string;
      metrics_source_id: string | null;
      dashboard_label: string | null;
      panel_title: string | null;
      panel_id: number | null;
      metric_name: string | null;
    }> = await this.dataSource.query(
      `/* report:control-group-comparison */
       SELECT s.application_dashboard_id, s.metrics_source_id, s.dashboard_label, s.panel_title, s.panel_id,
              s.metric_name, s.unit, s.mean, s.q90, s.q95, s.q99
       FROM ds_metric_statistics s
       JOIN test_runs tr ON tr.test_run_id = s.test_run_id
       LEFT JOIN metrics_sources ms ON ms.id = s.metrics_source_id
       WHERE s.test_run_id = $1 AND (s.metrics_source_id IS NULL OR ms.source_type = $2)${scopeFilter}${orgFilter.clause}`,
      params,
    );

    const selected = (r: typeof current[number]) =>
      selections.length === 0 ||
      selections.some(
        (sel) =>
          sel.dashboardLabel === r.dashboard_label &&
          (sel.panelId == null || sel.panelId === r.panel_id) &&
          (!sel.metricNames?.length || (r.metric_name != null && sel.metricNames.includes(r.metric_name))),
      );
    const cur = current.filter(selected);

    // Read the group only once the run has answered: an org filter that hid the run's own
    // statistics must not be followed by a read keyed on that run.
    const control = cur.length
      ? await loadControlGroupStatistics(this.dataSource, controlGroupId)
      : [];
    // NULL source ids pair with each other, as ADAPT's IS NOT DISTINCT FROM does.
    const key = (r: {
      application_dashboard_id: string; panel_id: number | null; metric_name: string | null; metrics_source_id: string | null;
    }) => `${r.application_dashboard_id}||${r.panel_id}||${r.metric_name}||${r.metrics_source_id ?? ''}`;
    const controlByKey = new Map(control.map((r) => [key(r), r]));

    const urlByMetricName = source === 'performance-metrics' && cur.some((r) => isRequestPanel(r.panel_id))
      ? await this.getSamplerUrlMap(currentRunId, opts.userId, opts.roles)
      : {};
    const statRows = cur.map((c) =>
      this.statisticsComparisonRow(c, controlByKey.get(key(c)), source, opts.metrics, urlByMetricName));

    return answer([...unpooledRows.aggregated, ...statRows, ...unpooledRows.url]);
  }

  /**
   * Map of `transaction_name.sampler_name` -> normalized URL for a run, matching
   * ds_metric_statistics.metric_name on the Request RT panels. Mirrors
   * TestRunsPerformanceQueryService.getSamplerUrlMap, but org-scoped through
   * resolveOrgFilter — report generation runs with no user context, and the
   * facade would return {} for an empty userId.
   * Requests with no url_patterns row are omitted; the label then stands alone.
   *
   * `testRunId` must be the human `test_run_id` — test_run_sampler_stats keys on it, so a
   * row UUID matches nothing and returns an empty map (no URLs, no error). Every caller
   * reaches here from `testRun.testRunId`.
   */
  private async getSamplerUrlMap(
    testRunId: string,
    userId: string,
    roles: string[],
  ): Promise<Record<string, string>> {
    try {
      const orgFilter = await this.resolveOrgFilter(userId, roles, 2, 'tr');
      const rows: Array<{ metric_name: string; normalized_url: string }> = await withRequestEm(this.testRunRepo).query(
        `SELECT DISTINCT ON (s.transaction_name || '.' || s.sampler_name)
           s.transaction_name || '.' || s.sampler_name AS metric_name,
           LOWER(up.normalized_url) AS normalized_url
         FROM test_run_sampler_stats s
         JOIN test_runs tr ON tr.test_run_id = s.test_run_id
         JOIN url_patterns up
           ON  up.url_hash          = s.url_hash
           AND up.system_under_test = s.system_under_test
           AND up.test_environment  = s.test_environment
         WHERE s.test_run_id = $1
           AND s.ramp_up_excluded = true
           AND s.total_count > 0
           ${orgFilter.clause}
         ORDER BY s.transaction_name || '.' || s.sampler_name, s.total_count DESC`,
        [testRunId, ...orgFilter.params],
      );
      const map: Record<string, string> = {};
      for (const r of rows) if (r.metric_name && r.normalized_url) map[r.metric_name] = r.normalized_url;
      return map;
    } catch (error) {
      // A missing URL is cosmetic — the comparison itself is still worth rendering.
      this.logger.warn('Failed to load sampler URL map for comparison rows:', error);
      return {};
    }
  }

  /**
   * Extract the host/entity grouping token from a Dynatrace series name.
   * The worker (DataProcessor) stores series as `{dimension values}_{metric}`,
   * where dimension values are dt.entity.* IDs (e.g. HOST-0A1B2C3D4E5F6789)
   * joined by underscores — so the entity id is a leading prefix.
   * ponytail: falls back to the full series name when no entity-id prefix
   * is present (DQL groupings by non-entity dimensions).
   */
  private extractHost(metricName: string | null): string | null {
    if (!metricName) return null;
    const m = metricName.match(/^([A-Z][A-Z_]*-[A-F0-9]{8,})/);
    return m ? m[1]! : metricName;
  }

  /**
   * Auto-discover available panels for a test run from ds_metrics.
   * Used when no explicit panel selection is provided.
   */
  /**
   * The series a set of graph presets selects, flattened into panel selectors.
   *
   * A preset stores whole series identities (dashboard, panel, metric) rather
   * than data, so a template pinned to a preset keeps working for every later
   * run: the selectors are re-applied to whichever run is being reported on,
   * even when the preset itself was saved against a different one.
   *
   * Read here rather than through GraphPresetsService because report rendering
   * runs as a background job with no user context, and that service treats an
   * empty userId as a user with zero organizations. resolveOrgFilter follows the
   * fetcher's convention instead: empty userId = system call = no org filter.
   *
   * Returned grouped BY PRESET, never flattened: a preset is one chart that may
   * draw series from several panels, which is exactly what the Graphs card
   * saves. Flattening them into a panel list turns a two-panel preset into two
   * charts and loses the combination the author built.
   *
   * `foundIds` lets a caller tell a preset that is empty from one that has been
   * deleted.
   */
  async getGraphPresetPanels(
    presetIds: string[],
    userId: string = '',
    roles: string[] = [],
  ): Promise<{ presets: GraphPresetPanels[]; foundIds: string[] }> {
    if (presetIds.length === 0) return { presets: [], foundIds: [] };
    try {
      const orgFilter = await this.resolveOrgFilter(userId, roles, 2, 'gp');
      presetIds = presetIds.filter(isUuid);
      const rows: Array<{ id: string; name: string; series_config: SeriesConfig[] | null; chart_options: { chartType?: unknown } | null }> =
        await withRequestEm(this.testRunRepo).query(
          `SELECT gp.id, gp.name, gp.series_config, gp.chart_options
           FROM graph_presets gp
           WHERE gp.id = ANY($1::uuid[])
             ${orgFilter.clause}`,
          [presetIds, ...orgFilter.params],
        );

      const byId = new Map(rows.map((r) => [r.id, r]));
      // Preserve the order the template listed the presets in — the report
      // reads top to bottom and the author chose that order.
      const presets: GraphPresetPanels[] = [];
      for (const id of presetIds) {
        const row = byId.get(id);
        if (!row) continue;
        // Deduped within the preset only: two presets may legitimately draw the
        // same series, and each still gets its own chart.
        presets.push({
          id,
          name: row.name,
          panels: selectorsFromPresetSeries(row.series_config ?? []),
          chartType: row.chart_options?.chartType,
        });
      }
      return { presets, foundIds: presets.map((p) => p.id) };
    } catch (error) {
      this.logger.error(`Failed to fetch graph presets ${presetIds.join(', ')}:`, error);
      return { presets: [], foundIds: [] };
    }
  }

  /**
   * The series a set of compare presets selects, grouped by preset, for the Custom Graphs
   * section's compare charts. Same visibility rule as `getGraphPresetPanels`: the org filter
   * of the background job (none), or the caller's organizations when a user renders.
   *
   * A preset saved against the control group keeps that sentinel out of `baselineTestRunId`,
   * which is set null: a report has no pooled series to draw as a line from the group.
   *
   * Scoped to the REPORT run's organization in every context, background jobs included: a
   * preset id is caller-named section config, so a preset of another organization is dropped,
   * and its baseline is dropped too when that run belongs to another organization than the
   * report's. The baseline is checked here rather than at the caller, because the caller
   * reads it with no organization filter when there is no user.
   */
  async getComparePresetSeries(
    presetIds: string[],
    reportTestRunId: string,
    userId: string = '',
    roles: string[] = [],
  ): Promise<{ presets: ComparePresetSeries[]; foundIds: string[] }> {
    if (presetIds.length === 0) return { presets: [], foundIds: [] };
    try {
      const orgFilter = await this.resolveOrgFilter(userId, roles, 3, 'cp');
      presetIds = presetIds.filter(isUuid);
      const rows: Array<{ id: string; name: string; baseline_test_run_id: string | null; series_config: SeriesConfig[] | null; display_config: { chartType?: unknown } | null }> =
        await withRequestEm(this.testRunRepo).query(
          `SELECT cp.id, cp.name,
                  CASE WHEN bt.organization_id = rt.organization_id THEN cp.baseline_test_run_id END AS baseline_test_run_id,
                  cp.series_config, cp.display_config
           FROM compare_filter_presets cp
           JOIN test_runs rt ON rt.test_run_id = $2
           LEFT JOIN test_runs bt ON bt.test_run_id = cp.baseline_test_run_id
           WHERE cp.id = ANY($1::uuid[])
             AND cp.organization_id = rt.organization_id
             ${orgFilter.clause}`,
          [presetIds, reportTestRunId, ...orgFilter.params],
        );

      const byId = new Map(rows.map((r) => [r.id, r]));
      const presets: ComparePresetSeries[] = [];
      for (const id of presetIds) {
        const row = byId.get(id);
        if (!row) continue;
        const baseline = row.baseline_test_run_id;
        presets.push({
          id,
          name: row.name,
          baselineTestRunId: baseline && baseline !== CONTROL_GROUP_BASELINE ? baseline : null,
          panels: selectorsFromPresetSeries(row.series_config ?? []),
          chartType: row.display_config?.chartType,
        });
      }
      return { presets, foundIds: presets.map((p) => p.id) };
    } catch (error) {
      this.logger.error(`Failed to fetch compare presets ${presetIds.join(', ')}:`, error);
      return { presets: [], foundIds: [] };
    }
  }

  /**
   * The report run's comments, oldest first, optionally limited to some cards.
   *
   * Scoped twice: to the run (by its uuid, which the caller already resolved and authorized)
   * and to its system's organization: a comment row carries the organization the comments
   * service copied from the SYSTEM at create (not `test_runs.organization_id`, which can
   * drift), and a row whose copy disagrees is not this run's to print. The usual
   * org filter applies on top (empty for the background job, which runs with no user).
   */
  async getTestRunComments(
    testRun: TestRun,
    cardKeys: readonly string[] | null,
    userId: string = '',
    roles: string[] = [],
  ): Promise<ReportCommentRow[]> {
    const params: unknown[] = [testRun.id];
    let cardClause = '';
    if (cardKeys && cardKeys.length > 0) {
      params.push([...cardKeys]);
      cardClause = `AND c.card_key = ANY($${params.length}::varchar[])`;
    }
    const orgFilter = await this.resolveOrgFilter(userId, roles, params.length + 1, 'tr');
    const rows: Array<{
      id: string; card_key: string; parent_id: string | null; body: string; author_name: string;
      item_label: string | null; marker_seq: number | null; marker_time: Date | null;
      chart_context: Record<string, unknown> | null; created_at: Date; edited_at: Date | null;
      deleted_at: Date | null; tag: string | null; author_kind: string | null;
    }> = await withRequestEm(this.testRunRepo).query(
      `SELECT c.id, c.card_key, c.parent_id, c.body, c.author_name, c.item_label,
              c.marker_seq, c.marker_time, c.chart_context, c.created_at, c.edited_at, c.deleted_at, c.tag,
              c.author_kind
         FROM test_run_comments c
         JOIN test_runs tr ON tr.id = c.test_run_id
         JOIN systems_under_test sut ON sut.id = tr.system_under_test_id
        WHERE c.test_run_id = $1
          AND c.organization_id = sut.organization_id
          ${cardClause}
          ${orgFilter.clause}
        ORDER BY c.created_at, c.id`,
      [...params, ...orgFilter.params],
    );
    return rows.map((r) => ({
      id: r.id,
      cardKey: r.card_key,
      parentId: r.parent_id,
      body: r.body,
      authorName: r.author_name,
      authorKind: r.author_kind === 'agent' ? 'agent' : 'user',
      itemLabel: r.item_label,
      markerSeq: r.marker_seq,
      markerTime: r.marker_time ? new Date(r.marker_time) : null,
      chartContext: r.chart_context,
      createdAt: new Date(r.created_at),
      editedAt: r.edited_at ? new Date(r.edited_at) : null,
      deletedAt: r.deleted_at ? new Date(r.deleted_at) : null,
      tag: r.tag,
    }));
  }

  /**
   * The report run's PUBLISHED analysis stories (migration 1830), ordered by `published_at`, each
   * with its steps in position order joined to their root comments. One query.
   *
   * Scoped like `getTestRunComments`: to the run (its uuid, already resolved and authorized by
   * the caller), and the story, each step and each comment must carry the organization of the
   * run's system, so a row whose copy disagrees never prints. A draft is never read, whoever
   * generates the report. A step whose comment fails those checks keeps its place with
   * `comment: null`.
   */
  async getPublishedStories(
    testRun: TestRun,
    userId: string = '',
    roles: string[] = [],
  ): Promise<ReportStory[]> {
    const orgFilter = await this.resolveOrgFilter(userId, roles, 2, 'tr');
    const rows: Array<{
      story_id: string; story_title: string; story_summary: string | null; story_author: string;
      story_author_kind: string | null; story_published_by: string | null;
      published_at: Date | null; position: number | null; note: string | null;
      id: string | null; card_key: string; parent_id: string | null; body: string; author_name: string;
      item_label: string | null; marker_seq: number | null; marker_time: Date | null;
      chart_context: Record<string, unknown> | null; created_at: Date; edited_at: Date | null;
      deleted_at: Date | null; tag: string | null; author_kind: string | null;
    }> = await withRequestEm(this.testRunRepo).query(
      `SELECT s.id AS story_id, s.title AS story_title, s.summary AS story_summary,
              s.author_name AS story_author, s.author_kind AS story_author_kind,
              s.published_by_name AS story_published_by, s.published_at, st.position, st.note,
              c.id, c.card_key, c.parent_id, c.body, c.author_name, c.item_label,
              c.marker_seq, c.marker_time, c.chart_context, c.created_at, c.edited_at, c.deleted_at, c.tag,
              c.author_kind
         FROM test_run_stories s
         JOIN test_runs tr ON tr.id = s.test_run_id
         JOIN systems_under_test sut ON sut.id = tr.system_under_test_id
         LEFT JOIN test_run_story_steps st
                ON st.story_id = s.id AND st.organization_id = sut.organization_id
         LEFT JOIN test_run_comments c
                ON c.id = st.comment_id AND c.test_run_id = s.test_run_id
               AND c.organization_id = sut.organization_id AND c.parent_id IS NULL
        WHERE s.test_run_id = $1
          AND s.status = 'published'
          AND s.organization_id = sut.organization_id
          ${orgFilter.clause}
        ORDER BY s.published_at NULLS LAST, s.created_at, s.id, st.position`,
      [testRun.id, ...orgFilter.params],
    );
    const stories: ReportStory[] = [];
    const byId = new Map<string, ReportStory>();
    for (const r of rows) {
      let story = byId.get(r.story_id);
      if (!story) {
        story = {
          id: r.story_id,
          title: r.story_title,
          summary: r.story_summary,
          authorName: r.story_author,
          authorKind: r.story_author_kind === 'agent' ? 'agent' : 'user',
          publishedByName: r.story_published_by,
          publishedAt: r.published_at ? new Date(r.published_at) : null,
          steps: [],
        };
        byId.set(r.story_id, story);
        stories.push(story);
      }
      if (r.position === null) continue; // a story with no steps
      story.steps.push({
        position: r.position,
        note: r.note,
        comment: r.id === null ? null : {
          id: r.id,
          cardKey: r.card_key,
          parentId: r.parent_id,
          body: r.body,
          authorName: r.author_name,
          authorKind: r.author_kind === 'agent' ? 'agent' : 'user',
          itemLabel: r.item_label,
          markerSeq: r.marker_seq,
          markerTime: r.marker_time ? new Date(r.marker_time) : null,
          chartContext: r.chart_context,
          createdAt: new Date(r.created_at),
          editedAt: r.edited_at ? new Date(r.edited_at) : null,
          deletedAt: r.deleted_at ? new Date(r.deleted_at) : null,
          tag: r.tag,
        },
      });
    }
    return stories;
  }

  /**
   * The Trends card's presets, each resolved to the per-series selections `getMetricTrends`
   * scopes on. Same shape and org filter as `getGraphPresetPanels`; the Custom Graphs section
   * draws both kinds side by side.
   */
  async getTrendsPresetSeries(
    presetIds: string[],
    userId: string = '',
    roles: string[] = [],
  ): Promise<{ presets: TrendsPresetSeries[]; foundIds: string[] }> {
    if (presetIds.length === 0) return { presets: [], foundIds: [] };
    try {
      const orgFilter = await this.resolveOrgFilter(userId, roles, 2, 'tp');
      // A non-uuid id in a template makes the `::uuid[]` cast throw for the whole batch,
      // reporting every valid preset beside it as gone; look up only the well-formed ones.
      presetIds = presetIds.filter(isUuid);
      const rows: Array<{
        id: string;
        name: string;
        evaluate_type: string | null;
        series_config: Array<{
          dashboardLabel?: string; panelId?: number; panelTitle?: string; metricName?: string;
        }> | null;
      }> = await withRequestEm(this.testRunRepo).query(
        `SELECT tp.id, tp.name, tp.evaluate_type, tp.series_config
         FROM trends_filter_presets tp
         WHERE tp.id = ANY($1::uuid[])
           ${orgFilter.clause}`,
        [presetIds, ...orgFilter.params],
      );

      const stats: Record<string, TrendStat> = {
        avg: 'avg', q95: 'p95', q99: 'p99', max: 'max', min: 'min', last: 'last', q50: 'q50', q90: 'q90',
      };
      const byId = new Map(rows.map((r) => [r.id, r]));
      const presets: TrendsPresetSeries[] = [];
      for (const id of presetIds) {
        const row = byId.get(id);
        if (!row) continue;
        const selections: BaselineComparisonSelection[] = [];
        const aggregates: TrendsPresetAggregate[] = [];
        for (const series of row.series_config ?? []) {
          if (!series.dashboardLabel || series.panelId == null || !series.metricName) continue;
          // The card stores the synthetic run-wide aggregate as "All aggregated — <panel>"
          // and computes it at the panel's own statistic; it has no ds_metric_statistics row.
          const spec = presetAggregateSpec(series);
          if (spec) {
            aggregates.push({
              dashboardLabel: series.dashboardLabel,
              panelTitle: series.panelTitle ?? '',
              metricName: series.metricName,
              ...spec,
            });
            continue;
          }
          selections.push({ dashboardLabel: series.dashboardLabel, panelId: series.panelId, metricNames: [series.metricName] });
        }
        presets.push({ id, name: row.name, stat: stats[row.evaluate_type ?? 'avg'] ?? 'avg', selections, aggregates });
      }
      return { presets, foundIds: presets.map((p) => p.id) };
    } catch (error) {
      this.logger.error(`Failed to fetch trends presets ${presetIds.join(', ')}:`, error);
      return { presets: [], foundIds: [] };
    }
  }

  /**
   * The runs of a trend window, oldest first: the same window `getTrendsData` builds
   * (same system/environment/workload, completed, not stale, change-point floor, run cap)
   * without its per-run percentile LATERAL over raw transactions — a caller that only needs
   * the run ids and start times must not pay for that.
   */
  async getTrendRunWindow(
    testRun: TestRun,
    maxRuns: number,
    userId: string = '',
    roles: string[] = [],
    oldestTestRunId?: string,
  ): Promise<TrendRun[]> {
    try {
      const safeMaxRuns = Math.max(1, Math.min(Math.floor(maxRuns), 50));
      const orgFilter = await this.resolveOrgFilter(userId, roles, 5, 'tr');
      const floorTime = await this.resolveTrendWindowStart(testRun, oldestTestRunId);
      const floorParamIndex = 5 + orgFilter.params.length;
      const rows: Array<{ test_run_id: string; start_time: string }> = await withRequestEm(this.testRunRepo).query(
        `SELECT tr.test_run_id, tr.start_time
         FROM test_runs tr
         WHERE tr.system_under_test_id = $1
           AND tr.test_environment = $2
           AND tr.workload = $3
           AND tr.completed = true
           AND tr.is_stale = false
           AND tr.start_time <= $4
           ${floorTime ? `AND tr.start_time >= $${floorParamIndex}` : ''}
           ${orgFilter.clause}
         ORDER BY tr.start_time DESC
         LIMIT ${safeMaxRuns + 1}`,
        [
          testRun.systemUnderTestId,
          testRun.testEnvironment,
          testRun.workload,
          testRun.startTime || new Date(),
          ...orgFilter.params,
          ...(floorTime ? [floorTime] : []),
        ],
      );
      return rows.reverse().map((r) => ({ testRunId: r.test_run_id, startTime: new Date(r.start_time) }));
    } catch (error) {
      this.logger.error('Failed to fetch trend run window:', error);
      return [];
    }
  }

  /**
   * The run-wide aggregate of one perf-test metric, one value per run — what the Trends
   * card's "All aggregated" series shows, from the same rollup tables and estimator as
   * `/test-runs/:id/aggregated-metric-statistic` (`getAggregatedMetricStatistics`): the
   * analysis-window rows when the run has them, else the full run; percentiles from the
   * merged tdigest. Keep the two in step — a plausible line that is not the card's line is
   * the failure this exists to prevent.
   *
   * No org clause: the run ids arrive from an org-filtered trend window.
   */
  async getAggregatedTrendValues(
    testRunIds: string[],
    metric: TrendsPresetAggregate['metric'],
    stat: TrendsPresetAggregate['stat'],
  ): Promise<Record<string, number | null>> {
    if (testRunIds.length === 0) return {};
    try {
      const table = metric === 'transaction_response_time' ? 'test_run_transaction_stats' : 'test_run_sampler_stats';
      const scoped = `
        scoped AS (
          SELECT s.* FROM ${table} s WHERE s.test_run_id = ANY($1::text[])
        ),
        win AS (
          SELECT test_run_id, bool_or(ramp_up_excluded) AS use_excluded FROM scoped GROUP BY test_run_id
        )`;
      const query = metric === 'error_percentage'
        ? `WITH ${scoped}
           SELECT s.test_run_id,
                  ROUND(SUM(s.failed_count)::numeric / NULLIF(SUM(s.total_count), 0) * 100, 2) AS value
           FROM scoped s JOIN win w ON w.test_run_id = s.test_run_id
           WHERE s.ramp_up_excluded = w.use_excluded
           GROUP BY s.test_run_id`
        : `WITH ${scoped},
           agg AS (
             SELECT s.test_run_id, rollup(s.pct_agg) AS pct_agg
             FROM scoped s JOIN win w ON w.test_run_id = s.test_run_id
             WHERE s.ramp_up_excluded = w.use_excluded
             GROUP BY s.test_run_id
           )
           SELECT test_run_id,
                  ROUND(${({
                    avg: 'mean(pct_agg)',
                    p50: 'approx_percentile(0.50, pct_agg)',
                    p90: 'approx_percentile(0.90, pct_agg)',
                    p95: 'approx_percentile(0.95, pct_agg)',
                    p99: 'approx_percentile(0.99, pct_agg)',
                    max: 'max_val(pct_agg)',
                  } as const)[stat]}::numeric, 2) AS value
           FROM agg`;
      const rows: Array<{ test_run_id: string; value: string | null }> =
        await withRequestEm(this.testRunRepo).query(query, [testRunIds]);
      return Object.fromEntries(rows.map((r) => [r.test_run_id, r.value == null ? null : Number(r.value)]));
    } catch (error) {
      this.logger.warn(`Failed to get aggregated trend values (${metric}/${stat}): ${(error as Error).message}`);
      return {};
    }
  }

  /**
   * The groups a named series of a labelled panel stands for, or none. The lookup is cached
   * per panel for the duration of one `getMetricsTimeSeries` call.
   *
   * Mirrors the read's own addressing: the id wins over the title (a display title can be a
   * rename), so a selector with an id is looked up by id alone.
   */
  private async expandSeriesGroups(
    testRunId: string,
    panel: MetricsPanelSelector,
    cache: Map<string, Promise<SeriesGroup[]>>,
  ): Promise<ResolvedSeries[]> {
    if (!this.seriesGroups || !panel.metricName || !panel.dashboardLabel) return [];
    const ref = {
      testRunId,
      dashboardLabel: panel.dashboardLabel,
      ...(panel.panelId != null ? { panelId: panel.panelId } : { panelTitle: panel.panelTitle }),
    };
    const key = `${panel.dashboardLabel}\u0000${panel.panelId ?? ''}\u0000${panel.panelId != null ? '' : (panel.panelTitle ?? '')}`;
    let available = cache.get(key);
    if (!available) {
      available = this.seriesGroups.groupsForPanel(withRequestEm(this.testRunRepo), ref);
      cache.set(key, available);
    }
    return expandSeriesNames(await available, [panel.metricName]).groups;
  }

  async getAvailableMetricsPanels(
    testRunId: string,
    userId: string = '',
    roles: string[] = [],
  ): Promise<MetricsPanelSelector[]> {
    try {
      // Internal/system calls (no userId) or admin users bypass org filtering
      const orgIds = userId ? await withOrgFilter(userId, roles, this.authzService) : null;
      let orgClause = '';
      const params: unknown[] = [testRunId];

      if (orgIds !== null) {
        const orgFilter = this.buildOrganizationFilterClause(2, orgIds, 'tr');
        if (orgFilter.clause) {
          orgClause = `AND EXISTS (SELECT 1 FROM test_runs tr WHERE tr.test_run_id = dm.test_run_id ${orgFilter.clause})`;
          params.push(...orgFilter.params);
        }
      }

      // A run with series groups offers the GROUP in place of the pods behind it. Probed first
      // and by itself: a run without grouping goes on to the statement below, unchanged.
      const grouping = this.seriesGroups
        ? await this.seriesGroups.loadRun(withRequestEm(this.testRunRepo), testRunId)
        : undefined;
      if (this.seriesGroups && grouping && !grouping.isEmpty) {
        const seriesGroups = this.seriesGroups;
        // Needs every raw series of the run to fold them, so no LIMIT here; the cap of 20 is
        // applied to what is offered, below.
        const rawRows: Array<{ dashboard_label: string; panel_title: string; panel_id: number; metric_name: string }> =
          await withRequestEm(this.testRunRepo).query(
            `
        SELECT DISTINCT
          dm.dashboard_label,
          dm.panel_title,
          dm.panel_id,
          dm.metric_name
        FROM ds_metrics dm
        WHERE dm.test_run_id = $1
          ${orgClause}
        ORDER BY dm.dashboard_label ASC, dm.panel_title ASC, dm.metric_name ASC
      `,
            params,
          );

        const namesByPanel = new Map<string, string[]>();
        for (const row of rawRows) {
          const key = seriesPanelKey(row.dashboard_label, row.panel_title, Number(row.panel_id));
          namesByPanel.set(key, [...(namesByPanel.get(key) ?? []), row.metric_name]);
        }
        const offered = new Map<string, MetricsPanelSelector>();
        for (const row of rawRows) {
          const key = seriesPanelKey(row.dashboard_label, row.panel_title, Number(row.panel_id));
          const groups = seriesGroups.groupsInRun(
            grouping,
            { dashboardLabel: row.dashboard_label, panelTitle: row.panel_title, panelId: Number(row.panel_id) },
            namesByPanel.get(key) ?? [],
          );
          const names = groups.length > 0 ? mapNamesToGroups([row.metric_name], groups).names : [row.metric_name];
          for (const name of names) {
            const selector = {
              dashboardLabel: row.dashboard_label || '',
              panelTitle: row.panel_title || '',
              metricName: name || '',
            };
            offered.set(`${selector.dashboardLabel}\u0000${selector.panelTitle}\u0000${selector.metricName}`, selector);
          }
        }
        const byCodeUnit = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
        return [...offered.values()]
          .sort(
            (a, b) =>
              byCodeUnit(a.dashboardLabel ?? '', b.dashboardLabel ?? '') ||
              byCodeUnit(a.panelTitle ?? '', b.panelTitle ?? '') ||
              byCodeUnit(a.metricName ?? '', b.metricName ?? ''),
          )
          .slice(0, 20);
      }

      const query = `
        SELECT DISTINCT
          dm.dashboard_label,
          dm.panel_title,
          dm.metric_name
        FROM ds_metrics dm
        WHERE dm.test_run_id = $1
          ${orgClause}
        ORDER BY dm.dashboard_label ASC, dm.panel_title ASC, dm.metric_name ASC
        LIMIT 20
      `;

      const rows: Array<{ dashboard_label: string; panel_title: string; metric_name: string }> =
        await withRequestEm(this.testRunRepo).query(query, params);

      return rows.map((row) => ({
        dashboardLabel: row.dashboard_label || '',
        panelTitle: row.panel_title || '',
        metricName: row.metric_name || '',
      }));
    } catch (error) {
      this.logger.error('Failed to discover metrics panels:', error);
      return [];
    }
  }
}
