import { Injectable, Logger } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import {
  AnalysisBounds,
  TEST_RUN_TIMES_SQL,
  analysisBoundsFromRow,
  snapBoundsToChunks,
} from '@perfana/shared/database/run-window';

const NO_SCENARIO_SENTINEL = '__NO_SCENARIO__';

/**
 * Builds a SQL fragment + params for filtering by scenario_name.
 * Returns { clause: '', params: [] } when no scenarios are selected (no filter).
 *
 * The frontend can pass NO_SCENARIO_SENTINEL to include rows with NULL scenario_name.
 * startIndex is the $N position to use for the first new param (1-based).
 */
function buildScenarioFilter(
  scenarios: string[] | undefined,
  startIndex: number,
): { clause: string; params: unknown[] } {
  if (!scenarios || scenarios.length === 0) {
    return { clause: '', params: [] };
  }

  const includeNull = scenarios.includes(NO_SCENARIO_SENTINEL);
  const namedScenarios = scenarios.filter((s) => s !== NO_SCENARIO_SENTINEL);

  const conditions: string[] = [];
  const params: unknown[] = [];

  if (namedScenarios.length > 0) {
    conditions.push(`scenario_name = ANY($${startIndex})`);
    params.push(namedScenarios);
  }
  if (includeNull) {
    conditions.push(`scenario_name IS NULL`);
  }

  if (conditions.length === 0) return { clause: '', params: [] };

  return { clause: ` AND (${conditions.join(' OR ')})`, params };
}

/**
 * Variant of buildScenarioFilter for the test_run_sampler_stats rollup,
 * where scenario_name is `text NOT NULL DEFAULT ''` (the empty string represents
 * "no scenario", not NULL).
 */
function buildScenarioFilterForRollup(
  scenarios: string[] | undefined,
  startIndex: number,
): { clause: string; params: unknown[] } {
  if (!scenarios || scenarios.length === 0) {
    return { clause: '', params: [] };
  }

  const includeNull = scenarios.includes(NO_SCENARIO_SENTINEL);
  const namedScenarios = scenarios.filter((s) => s !== NO_SCENARIO_SENTINEL);

  const conditions: string[] = [];
  const params: unknown[] = [];

  if (namedScenarios.length > 0) {
    conditions.push(`scenario_name = ANY($${startIndex})`);
    params.push(namedScenarios);
  }
  if (includeNull) {
    conditions.push(`scenario_name = ''`);
  }

  if (conditions.length === 0) return { clause: '', params: [] };

  return { clause: ` AND (${conditions.join(' OR ')})`, params };
}

/**
 * Builds a SQL fragment + params for restricting a raw-hypertable read to the
 * run's time window (and, with excludeRampUp, to the analysis timerange).
 * Returns an empty clause only when both cutoffs are null — an in-flight run
 * with no start_time at all. Every other read MUST carry this, see
 * `@perfana/shared/database/run-window`: without it the statement locks every chunk.
 * startIndex is the $N position to use for the first new param (1-based).
 */
function buildTimeFilter(
  bounds: AnalysisBounds,
  startIndex: number,
): { clause: string; params: unknown[]; nextIndex: number } {
  const conditions: string[] = [];
  const params: unknown[] = [];
  let idx = startIndex;

  if (bounds.startCutoff) {
    conditions.push(`time >= $${idx++}`);
    params.push(bounds.startCutoff);
  }
  if (bounds.endCutoff) {
    conditions.push(`time < $${idx++}`);
    params.push(bounds.endCutoff);
  }

  const clause = conditions.length > 0 ? ` AND ${conditions.join(' AND ')}` : '';
  return { clause, params, nextIndex: idx };
}

export interface ErrorSummary {
  totalErrors: number;
  uniqueResponseCodes: number;
  transactionsWithErrors: number;
  uniqueErrorUrls: number;
  totalRequests?: number;
  errorRate?: number;
}

export interface ErrorByCode {
  responseCode: string;
  errorCount: number;
  avgResponseTime: number;
  minResponseTime: number;
  maxResponseTime: number;
}

export interface ErrorByTransaction {
  transactionName: string;
  samplerName: string;
  url: string;
  errorCount: number;
  avgResponseTime: number;
  responseCode?: string;
  hasSessionVariables: boolean;
}

export interface ErrorOverTime {
  timeBucket: string;
  errorsPerMinute: number;
}

export interface ErrorOverTimeByCode {
  timeBucket: string;
  [responseCode: string]: number | string; // Dynamic keys for each response code
}

export interface ErrorDetail {
  time: string;
  transactionName: string;
  samplerName: string;
  responseCode: string;
  responseTime: number;
  url: string;
  responseMessage: string;
  responseData: string;
  requestHeaders: string;
  responseHeaders: string;
  sessionVariables: Record<string, string> | null;
}

@Injectable()
export class TestRunsErrorAnalysisService {
  private readonly logger = new Logger(TestRunsErrorAnalysisService.name);

  constructor(
    @InjectDataSource()
    private readonly dataSource: DataSource,
  ) {}

  /**
   * Resolve the `time` cutoffs for a run: always the padded run window (the
   * chunk-lock bound, see `@perfana/shared/database/run-window`), narrowed to the analysis
   * timerange when `excludeRampUp` is on.
   *
   * Fetched as its own round trip on purpose — a join or subquery on
   * `test_runs` inside the hypertable read excludes nothing and locks more.
   */
  private async getAnalysisBounds(testRunId: string, excludeRampUp: boolean): Promise<AnalysisBounds> {
    const rows = await this.dataSource.query(TEST_RUN_TIMES_SQL, [testRunId]);
    return analysisBoundsFromRow(rows?.[0], excludeRampUp);
  }

  /**
   * Get error summary statistics for a test run
   */
  async getErrorSummary(testRunId: string, scenarios?: string[], excludeRampUp = false): Promise<ErrorSummary> {
    this.logger.log(`Getting error summary for test run: ${testRunId}`);

    const bounds = await this.getAnalysisBounds(testRunId, excludeRampUp);
    const time = buildTimeFilter(bounds, 2);
    const { clause, params } = buildScenarioFilter(scenarios, time.nextIndex);
    const query = `
      SELECT
        COUNT(*) as "totalErrors",
        COUNT(DISTINCT response_code) as "uniqueResponseCodes",
        COUNT(DISTINCT transaction_name) as "transactionsWithErrors",
        COUNT(DISTINCT url) as "uniqueErrorUrls"
      FROM requests_error
      WHERE test_run_id = $1${time.clause}${clause}
    `;

    const result = await this.dataSource.query(query, [testRunId, ...time.params, ...params]);

    if (!result || result.length === 0) {
      return {
        totalErrors: 0,
        uniqueResponseCodes: 0,
        transactionsWithErrors: 0,
        uniqueErrorUrls: 0,
      };
    }

    const summary: ErrorSummary = {
      totalErrors: parseInt(result[0].totalErrors, 10),
      uniqueResponseCodes: parseInt(result[0].uniqueResponseCodes, 10),
      transactionsWithErrors: parseInt(result[0].transactionsWithErrors, 10),
      uniqueErrorUrls: parseInt(result[0].uniqueErrorUrls, 10),
    };

    // Calculate total request count for error rate. Prefer the per-test-run
    // rollup table (test_run_sampler_stats) — a few hundred rows — over
    // COUNT(*) FROM requests_raw, which scans the active hypertable chunk and
    // can take seconds on populated TimescaleDB. #287
    try {
      const totalRequests = await this.getTotalRequestCount(testRunId, scenarios, excludeRampUp, bounds);
      if (totalRequests !== null) {
        summary.totalRequests = totalRequests;
        summary.errorRate = totalRequests > 0 ? (summary.totalErrors / totalRequests) * 100 : 0;
      }
    } catch (error) {
      this.logger.warn(`Could not calculate error rate: ${error instanceof Error ? error.message : 'Unknown error'}`);
    }

    return summary;
  }

  /**
   * Read total request count for a test run. Reads from
   * test_run_sampler_stats (rollup) when populated; falls back to
   * COUNT(*) FROM requests_raw when the rollup hasn't been computed yet.
   *
   * Never from test_run_transaction_stats: requests_error holds one row per failed
   * request, and a transaction holds many requests, so dividing by transactions
   * overstates the rate (5.7% where 1.2% of the requests failed).
   *
   * Returns null when neither path produces a value (e.g., test run still
   * ingesting and rollup not yet built — caller skips the errorRate field).
   */
  private async getTotalRequestCount(
    testRunId: string,
    scenarios?: string[],
    excludeRampUp = false,
    bounds: AnalysisBounds = { startCutoff: null, endCutoff: null },
  ): Promise<number | null> {
    // Rollup path: the rollup stores both aggregations. ramp_up_excluded = true
    // is the analysis-timerange total; = false is the full run. Pick to match
    // the toggle so numerator (errors) and denominator (requests) share a window.
    const rollupExcluded = excludeRampUp ? 'true' : 'false';
    const rollupExists = await this.dataSource.query(
      `SELECT 1 FROM test_run_sampler_stats WHERE test_run_id = $1 LIMIT 1`,
      [testRunId],
    );

    if (rollupExists.length > 0) {
      const rollupFilter = buildScenarioFilterForRollup(scenarios, 2);
      const rollupQuery = `
        SELECT COALESCE(SUM(total_count), 0)::bigint AS total
        FROM test_run_sampler_stats
        WHERE test_run_id = $1
          AND ramp_up_excluded = ${rollupExcluded}
          ${rollupFilter.clause}
      `;
      const result = await this.dataSource.query(rollupQuery, [testRunId, ...rollupFilter.params]);
      if (result && result.length > 0) {
        return parseInt(String(result[0].total), 10);
      }
      return null;
    }

    // Fallback: rollup not yet computed (ingestion in progress, or finalization
    // failed). Scan requests_raw directly — slow on big runs, but keeps the
    // error-rate readout populated for in-progress runs.
    // Whole-run aggregate: widen to the chunk boundary so the planner can drop the
    // qual on a fully covered chunk. Restores the ~1.9x buffer cost a plain bound adds
    // to a scan like this (8,513 vs 16,186 on a 2.5 M-row run) for one ~3 ms catalog
    // lookup, cached per table. Selective reads must NOT do this — 3 ms dwarfs them.
    const rawTime = buildTimeFilter(
      await snapBoundsToChunks((sql, p) => this.dataSource.query(sql, p), 'requests_raw', bounds), 2);
    const rawFilter = buildScenarioFilter(scenarios, rawTime.nextIndex);
    const totalRequestsQuery = `
      SELECT COUNT(*) as total
      FROM requests_raw
      WHERE test_run_id = $1${rawTime.clause}${rawFilter.clause}
    `;
    const totalRequestsResult = await this.dataSource.query(
      totalRequestsQuery,
      [testRunId, ...rawTime.params, ...rawFilter.params],
    );

    if (totalRequestsResult && totalRequestsResult.length > 0) {
      return parseInt(String(totalRequestsResult[0].total), 10);
    }
    return null;
  }

  /**
   * Get errors grouped by response code
   */
  async getErrorsByCode(testRunId: string, scenarios?: string[], excludeRampUp = false): Promise<ErrorByCode[]> {
    this.logger.log(`Getting errors by code for test run: ${testRunId}`);

    const bounds = await this.getAnalysisBounds(testRunId, excludeRampUp);
    const time = buildTimeFilter(bounds, 2);
    const { clause, params } = buildScenarioFilter(scenarios, time.nextIndex);
    const query = `
      SELECT
        response_code as "responseCode",
        COUNT(*) as "errorCount",
        ROUND(AVG(response_time)) as "avgResponseTime",
        MIN(response_time) as "minResponseTime",
        MAX(response_time) as "maxResponseTime"
      FROM requests_error
      WHERE test_run_id = $1${time.clause}${clause}
      GROUP BY response_code
      ORDER BY "errorCount" DESC
    `;

    const results = await this.dataSource.query(query, [testRunId, ...time.params, ...params]);

    return results.map((row: Record<string, unknown>) => ({
      responseCode: row.responseCode as string,
      errorCount: parseInt(String(row.errorCount), 10),
      avgResponseTime: parseFloat(String(row.avgResponseTime)),
      minResponseTime: row.minResponseTime as number,
      maxResponseTime: row.maxResponseTime as number,
    }));
  }

  /**
   * Get errors grouped by transaction/sampler/url
   */
  async getErrorsByTransaction(testRunId: string, scenarios?: string[], excludeRampUp = false): Promise<ErrorByTransaction[]> {
    this.logger.log(`Getting errors by transaction for test run: ${testRunId}`);

    const bounds = await this.getAnalysisBounds(testRunId, excludeRampUp);
    const time = buildTimeFilter(bounds, 2);
    const { clause, params } = buildScenarioFilter(scenarios, time.nextIndex);
    const query = `
      SELECT
        transaction_name as "transactionName",
        sampler_name as "samplerName",
        url,
        response_code as "responseCode",
        COUNT(*) as "errorCount",
        ROUND(AVG(response_time)) as "avgResponseTime",
        bool_or(session_variables IS NOT NULL AND session_variables <> '{}'::jsonb) as "hasSessionVariables"
      FROM requests_error
      WHERE test_run_id = $1${time.clause}${clause}
      GROUP BY transaction_name, sampler_name, url, response_code
      ORDER BY "errorCount" DESC
      LIMIT 100
    `;

    const results = await this.dataSource.query(query, [testRunId, ...time.params, ...params]);

    return results.map((row: Record<string, unknown>) => ({
      transactionName: row.transactionName as string,
      samplerName: row.samplerName as string,
      url: row.url as string,
      responseCode: row.responseCode as string,
      errorCount: parseInt(String(row.errorCount), 10),
      avgResponseTime: parseFloat(String(row.avgResponseTime)),
      hasSessionVariables: Boolean(row.hasSessionVariables),
    }));
  }

  /**
   * Get errors over time (grouped by minute)
   */
  async getErrorsOverTime(testRunId: string, scenarios?: string[], excludeRampUp = false): Promise<ErrorOverTime[]> {
    this.logger.log(`Getting errors over time for test run: ${testRunId}`);

    const bounds = await this.getAnalysisBounds(testRunId, excludeRampUp);
    const time = buildTimeFilter(bounds, 2);
    const { clause, params } = buildScenarioFilter(scenarios, time.nextIndex);
    const query = `
      SELECT
        DATE_TRUNC('minute', time) as "timeBucket",
        COUNT(*) as "errorsPerMinute"
      FROM requests_error
      WHERE test_run_id = $1${time.clause}${clause}
      GROUP BY "timeBucket"
      ORDER BY "timeBucket"
    `;

    const results = await this.dataSource.query(query, [testRunId, ...time.params, ...params]);

    return results.map((row: Record<string, unknown>) => ({
      timeBucket: row.timeBucket as string,
      errorsPerMinute: parseInt(String(row.errorsPerMinute), 10),
    }));
  }

  /**
   * Get errors over time grouped by response code (for multi-line chart)
   */
  async getErrorsOverTimeByCode(testRunId: string, scenarios?: string[], excludeRampUp = false): Promise<ErrorOverTimeByCode[]> {
    this.logger.log(`Getting errors over time by code for test run: ${testRunId}`);

    const bounds = await this.getAnalysisBounds(testRunId, excludeRampUp);
    const time = buildTimeFilter(bounds, 2);
    const { clause, params } = buildScenarioFilter(scenarios, time.nextIndex);
    const query = `
      SELECT
        DATE_TRUNC('minute', time) as "timeBucket",
        response_code as "responseCode",
        COUNT(*) as "errorCount"
      FROM requests_error
      WHERE test_run_id = $1${time.clause}${clause}
      GROUP BY "timeBucket", response_code
      ORDER BY "timeBucket", response_code
    `;

    const results = await this.dataSource.query(query, [testRunId, ...time.params, ...params]);

    // Transform results into the format needed for the chart
    // Group by timeBucket and create dynamic properties for each response code
    const groupedByTime = new Map<string, ErrorOverTimeByCode>();

    results.forEach((row: Record<string, unknown>) => {
      const timeBucket = row.timeBucket as string;
      const responseCode = row.responseCode as string;
      const errorCount = parseInt(String(row.errorCount), 10);

      if (!groupedByTime.has(timeBucket)) {
        groupedByTime.set(timeBucket, { timeBucket });
      }

      const timeData = groupedByTime.get(timeBucket)!;
      timeData[responseCode] = errorCount;
    });

    return Array.from(groupedByTime.values()).sort((a, b) =>
      new Date(a.timeBucket).getTime() - new Date(b.timeBucket).getTime()
    );
  }

  /**
   * Get detailed error information for specific transaction/sampler/url
   */
  async getErrorDetails(
    testRunId: string,
    transactionName: string,
    samplerName: string,
    url: string,
  ): Promise<ErrorDetail[]> {
    this.logger.log(
      `Getting error details for test run: ${testRunId}, transaction: ${transactionName}, sampler: ${samplerName}`
    );

    // The run window matters most here: `ORDER BY time DESC LIMIT 10` cannot
    // stop early on a miss, so without a bound this walks — and locks — every
    // chunk in the table. No ramp trim: a drill-down shows what was recorded.
    const bounds = await this.getAnalysisBounds(testRunId, false);
    const time = buildTimeFilter(bounds, 5);
    const query = `
      SELECT
        time,
        transaction_name as "transactionName",
        sampler_name as "samplerName",
        response_code as "responseCode",
        response_time as "responseTime",
        url,
        response_message as "responseMessage",
        response_data as "responseData",
        request_headers as "requestHeaders",
        response_headers as "responseHeaders",
        session_variables as "sessionVariables"
      FROM requests_error
      WHERE test_run_id = $1
        AND transaction_name = $2
        AND sampler_name = $3
        AND url = $4${time.clause}
      ORDER BY time DESC
      LIMIT 10
    `;

    const results = await this.dataSource.query(query, [
      testRunId,
      transactionName,
      samplerName,
      url,
      ...time.params,
    ]);

    return results.map((row: Record<string, unknown>) => ({
      time: row.time as string,
      transactionName: row.transactionName as string,
      samplerName: row.samplerName as string,
      responseCode: row.responseCode as string,
      responseTime: row.responseTime as number,
      url: row.url as string,
      responseMessage: (row.responseMessage as string) || '',
      responseData: (row.responseData as string) || '',
      requestHeaders: (row.requestHeaders as string) || '',
      responseHeaders: (row.responseHeaders as string) || '',
      sessionVariables:
        (row.sessionVariables as Record<string, string> | null) ?? null,
    }));
  }
}
