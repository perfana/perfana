import { ControllerRef } from '../renderers/controller-sections';
import { AggregatedSeriesSpec } from './url-perf-panels';
import type { TrendPresetWindow } from './trend-window';
/**
 * Shapes the report renderers consume.
 *
 * Split out of report-data-fetcher.service.ts, where 26 exported types sat above the class and
 * accounted for a sixth of the file. They are the contract between the fetcher and the ten
 * renderers that read it, so they are worth reading without scrolling past a query service.
 */

export interface SloSummary {
  passed: number;
  failed: number;
  total: number;
}

/** Individual SLO check result for the SLO renderer */
export interface SloCheckResult {
  benchmark_id: string;
  panel_title: string | null;
  metric_name: string | null;
  metric_unit: string | null;
  evaluate_type: string;
  source: string;
  /** The benchmark's own source — what the SLO card shows as the source chip. */
  benchmark_source: string | null;
  dashboard_label: string | null;
  /** Series filter of a metric check, shown under the metric name like the SLO card does. */
  match_pattern: string | null;
  requirement_operator: string | null;
  requirement_value: number | null;
  panel_average: number | null;
  /**
   * False when the check judges every target on its own rather than their average. It decides
   * what `panel_average` even means: `DataAggregator` stores the mean only when this is true,
   * and otherwise stores `values[0]` — the FIRST target, which is not a statement about the
   * check at all.
   *
   * The column is `boolean DEFAULT false NOT NULL`, so the nullable arm is defensive rather
   * than load-bearing: it is what a row looks like when the SELECT above stops carrying the
   * column, and readers treat that case as "averaged" so the display degrades to the old
   * behaviour instead of guessing.
   */
  average_all: boolean | null;
  meets_requirement: boolean | null;
  /** 'COMPLETE' | 'ERROR' | 'NO_DATA' — tells an errored check apart from one that was not evaluated. */
  status: string | null;
  /** The whole requirement object — apdex and aggregated checks carry fields no operator/value pair can express. */
  requirement: Record<string, unknown> | null;
  /** Per-target outcomes: the transactions/series behind a single pass/fail verdict. */
  targets: SloCheckTarget[] | null;
  /** The checker's own summary line, e.g. "2 of 15 transactions below minimum Apdex 0.85: …". */
  message: string | null;
}

/** One target inside a check — a transaction, a series, a host. */
export interface SloCheckTarget {
  target: string;
  value: number | null;
  /** NULL when the checker did not judge this target at all — a series the SLO's `match_pattern` excluded. */
  meets_requirement: boolean | null;
  /**
   * Trend SLOs: the correlation floor found no clear trend, so the slope was reported but not
   * judged — the target is passed on those grounds and `DataAggregator` leaves it out of
   * `panel_average`. Anything reading a target's value as "what the verdict came from" has to
   * leave it out too. Written by `RequirementChecker.createTargetResult`.
   */
  weak_trend?: boolean | null;
  /** Trend SLOs: the series' correlation coefficient, which `weak_trend` is derived from. */
  trend_corr?: number | null;
  /**
   * `DataAggregator`'s `is_constant` — the synthetic `default` row of a validate-with-default
   * check, but also a real series that simply never varied. The aggregator averages these, so
   * readers should not treat the flag as "not a measurement".
   */
  is_artificial?: boolean | null;
  /** apdex checks only */
  scenario_name?: string | null;
  threshold_ms?: number | null;
  avg_response_time_ms?: number | null;
  satisfied_count?: number | null;
  tolerating_count?: number | null;
  frustrated_count?: number | null;
  total_count?: number | null;
}

/** Anomaly detection summary for header renderer */
export interface AnomalySummary {
  conclusion: string;
  regressionCount: number;
  improvementCount: number;
}

/** Transaction summary for report rendering */
export interface ReportTransaction {
  name: string;
  avgMs: number;
  p95Ms: number;
  p99Ms: number;
  pass: number;
  fail: number;
  errPct: number;
  /**
   * The samplers that ran inside this transaction, when the section asked for
   * them. Same shape one level down — a request has no children of its own.
   */
  children?: ReportTransaction[];
  /**
   * The controllers this request ran under, outermost first — what the
   * Performance Analysis card bands its request table by. Only set on child
   * requests, and only for runs whose engine recorded the test-plan structure.
   */
  parentControllers?: ControllerRef[] | null;
  /**
   * Where this request first fired, a proxy for its position in the test plan.
   * Orders the bands so they read in plan order rather than by volume.
   */
  firstSeen?: number;
}

/** Transaction with Apdex score for apdex rendering */
export interface ApdexTransaction extends ReportTransaction {
  apdex: number;
  threshold: number;
}

/** Scenario data with transactions and optional time series */
export interface ScenarioData {
  scenario: string;
  transactions: ReportTransaction[];
  timeSeries?: Record<string, unknown>[];
  summary?: {
    peakTxnsPerSec: number;
    peakReqsPerSec: number;
    peakVu: number;
    avgVu?: number;
    errors: number;
    avgMs: number;
    p95Ms: number;
    p99Ms: number;
    apdex: number;
  };
}

/** Apdex scenario data with summary and apdex transactions */
export interface ApdexScenarioData {
  scenario: string;
  summary: {
    /** null when the run's samples and aggregates are both gone: unknown, not zero. */
    peakTxnsPerSec: number | null;
    peakReqsPerSec: number | null;
    peakVu: number;
    avgVu?: number;
    errors: number;
    avgMs: number;
    p95Ms: number;
    p99Ms: number;
    apdex: number;
  };
  transactions: ApdexTransaction[];
}

/** Overall Apdex metrics */
export interface ApdexOverallData {
  /** null when the run's samples and aggregates are both gone: unknown, not zero. */
  peakTxnsPerSec: number | null;
  peakReqsPerSec: number | null;
  peakActiveUsers: number;
  avgActiveUsers: number;
  errorRate: number;
  failedCount: number;
  avgMs: number;
  p95Ms: number;
  p99Ms: number;
  apdex: number;
  threshold: number | null;
  thresholdVaries: boolean;
}

/** Full Apdex data returned by getApdexDataFromDatabase */
export interface ApdexData {
  overall: ApdexOverallData;
  scenarios: Record<string, ApdexScenarioData>;
}

/** Throughput statistics (overall and per-scenario) */
export interface ThroughputStats {
  overall: {
    peak_transactions_per_second: number;
    peak_requests_per_second: number;
  };
  by_scenario: Array<{
    scenario_name: string;
    peak_transactions_per_second: number;
    peak_requests_per_second: number;
  }>;
}

/** Virtual user statistics (overall and per-scenario) */
export interface VirtualUserStats {
  overall: {
    peak_active_threads: number;
    avg_active_threads: number;
  };
  by_scenario: Array<{
    scenario_name: string;
    peak_active_threads: number;
    avg_active_threads: number;
  }>;
}

/** AWR report summary for report rendering */
export interface AwrReportSummary {
  id: string;
  dbName: string | null;
  instanceName: string | null;
  dbEdition: string | null;
  dbRelease: string | null;
  hostName: string | null;
  platform: string | null;
  cpus: number | null;
  cores: number | null;
  memoryGb: number | null;
  beginTime: string | null;
  endTime: string | null;
  elapsedMinutes: number | null;
  dbTimeMinutes: number | null;
  parsedData: Record<string, unknown> | null;
}

/** AWR insight for report rendering */
export interface AwrInsightSummary {
  severity: string;
  category: string;
  title: string;
  description: string;
  recommendation: string | null;
  value: number | null;
  unit: string | null;
}

/** Full AWR data for report rendering */
export interface AwrData {
  reports: AwrReportSummary[];
  insights: AwrInsightSummary[];
  severitySummary: { critical: number; warning: number; info: number; total: number };
}

/**
 * One dashboard/panel/series scope for a baseline comparison.
 *
 * Omitting `panelId` selects every panel on the dashboard; omitting `metricNames`
 * selects every series in the panel. A section can hold many of these, which is how
 * one comparison spans several dashboards.
 */
export interface BaselineComparisonSelection {
  dashboardLabel: string;
  panelId?: number;
  metricNames?: string[];
}

/** A single row in a baseline comparison result */
export interface BaselineComparisonRow {
  group: string;    // scenario_name (perf) | dashboard/panel (grafana) | host (dynatrace)
  label: string;    // transaction_name | metric_name
  /** Which dashboard the row came from — a section can span several, so it gets its own table. */
  dashboardLabel?: string;
  /**
   * The panel's id. `panelTitle` is for READING — the perf-test panels are renamed for
   * display — so anything that has to find this row's data again needs the id.
   */
  panelId?: number;
  panelTitle?: string;
  /** Normalized URL behind a request row (Request RT panels only) — shown as sub-text under the label. */
  url?: string;
  /**
   * Grafana unit code for this row's values (`ms`, `percent`, `reqps`, …). Used to scale the
   * value (`percentunit` is stored 0.0-1.0) and to print ONE unit chip in the heading above
   * the table — the cell values themselves are bare, not "412 ms". Absent when the source
   * never recorded one.
   */
  unit?: string | null;
  /**
   * The BASELINE row's own unit code, when it differs from `unit`. Rows pair on
   * dashboard/panel/metric name, which does not include the unit, so a dashboardMap that
   * pairs differently-named dashboards can legitimately match an `s` panel against an `ms`
   * one. Scaling the baseline with the current row's unit would silently misreport it.
   */
  baselineUnit?: string | null;
  metrics: {        // one entry per selected metric key
    key: 'avg' | 'p90' | 'p95' | 'p99';
    current: number | null;
    baseline: number | null;
    diffPercent: number | null;
  }[];
}

/** Full baseline comparison data returned by getBaselineRunComparison */
export interface BaselineComparisonData {
  source: 'performance-metrics' | 'grafana' | 'dynatrace';
  rows: BaselineComparisonRow[];
}

/** Per-metric regression/improvement detail for report rendering (regressions section) */
export interface RegressionsMetric {
  dashboardLabel: string;
  panelTitle: string;
  metricName: string;
  unit: string | null;
  conclusionLabel: string;
  testValue: number | null;
  controlValue: number | null;
  /** controlValue is the compare config's defaultValueIfControlGroupMissing, not a measured baseline. */
  controlIsConfigured?: boolean;
  difference: number | null;
  differencePercent: number | null;
}

/** Full regressions data for report rendering */
export interface RegressionsData {
  conclusion: string;
  regressionCount: number;
  improvementCount: number;
  totalMetrics: number;
  regressions: RegressionsMetric[];
  improvements: RegressionsMetric[];
  noDifference?: RegressionsMetric[];
  /** The runs ADAPT compared this run against. Absent when the control group row is gone. */
  controlGroup?: ControlGroupSummary;
}

/** The set of past runs ADAPT used as the baseline for this run's verdict. */
export interface ControlGroupSummary {
  id: string;
  testRuns: string[];
  /** ADAPT's own count — kept separate from testRuns.length, which can lag it. */
  nTestRuns: number;
  firstDatetime: string | null;
  lastDatetime: string | null;
}

/** Raw ADAPT result row from database query */
export interface AdaptResultRow {
  dashboard_label: string;
  panel_title: string;
  metric_name: string;
  unit: string | null;
  conclusion: Record<string, unknown> | null;
  statistic: Record<string, unknown> | null;
  uses_default_value?: boolean | null;
}

/** Raw transaction row from database query */
export interface TransactionRow {
  transaction_name: string;
  avg_ms: string;
  p95_ms: string;
  p99_ms: string;
  pass: string;
  fail: string;
  total: string;
}

/** Raw transaction row with Apdex columns from database query */
/** One scope's percentiles. `is_overall` is 1 on the whole-run row, where `scenario` is NULL. */
export interface ApdexPercentileRow {
  scenario: string | null;
  is_overall: number;
  p95_ms: string | null;
  p99_ms: string | null;
}

export interface ApdexTransactionRow extends TransactionRow {
  scenario_name: string;
  satisfied: string;
  tolerating: string;
  active_threshold: string;
}

/** A single historical test run summary for trends */
export interface TrendRunSummary {
  testRunId: string;
  startTime: Date;
  applicationRelease: string | null;
  duration: number | null;
  avgMs: number;
  p95Ms: number;
  p99Ms: number;
  errorRate: number;
  totalTransactions: number;
  consolidatedResult: unknown | null;
  /** Free-text notes attached to the run — what a reader needs to explain a jump. */
  annotations: string[];
}

/** Trends data: current run + historical runs for comparison */
export interface TrendsData {
  currentRun: TrendRunSummary;
  previousRuns: TrendRunSummary[];
}

/** One series' value in every run of a trend window, keyed by test run id. */
export interface MetricTrendSeries {
  dashboardLabel: string;
  panelTitle: string;
  metricName: string;
  unit: string | null;
  valuesByRun: Record<string, number | null>;
  /**
   * The panel's stored title when it differs from `panelTitle` — the perf-test RT
   * percentile panels fold into one display title, and a trend table that lists several
   * of them under it needs the stored one ("Transaction RT P95") to tell the rows apart.
   */
  storedPanelTitle?: string;
}

/** Panel selector for metrics time-series queries */
export interface MetricsPanelSelector {
  dashboardLabel?: string;
  /**
   * The panel's id, which is its stable identity. Set this where the TITLE in hand may not
   * be the stored one: the perf-test panels are renamed for display (`perfPanelTitle`
   * collapses `Transaction RT Avg/P90/P95/P99` to one `Transaction RT`), so selecting by
   * title silently matches nothing. When both are given, the id filters and the title is
   * only echoed back on the result, so a caller keeps the name it asked under.
   */
  panelId?: number;
  panelTitle?: string;
  metricName?: string;
  /**
   * Opaque correlation token, echoed back untouched on the matching result.
   *
   * Results come back only for panels that HAD rows, so a caller cannot pair them up
   * positionally, and reconstructing a key from the echoed fields does not work either: a
   * display title collapses four panels into one name, and a dashboard-mapped baseline is
   * selected by title with no id to echo. Set this and match on it.
   */
  key?: string;
  /**
   * Set when the series is the SYNTHETIC run-wide aggregate: it has no ds_metrics rows,
   * so it is computed from the raw tables instead (see presetAggregateSpec).
   */
  aggregate?: AggregatedSeriesSpec;
}

/** A single data point in a metrics time series */
export interface MetricsDataPoint {
  time: Date;
  value: number | null;
}

/** Time-series data for one panel/metric combination */
/** A graph preset's series, kept together so the preset renders as one chart. */
export interface GraphPresetPanels {
  id: string;
  name: string;
  panels: MetricsPanelSelector[];
  /** `chart_options.chartType` as stored (untrusted jsonb); the renderer normalises it. */
  chartType?: unknown;
}

/**
 * A compare preset (Compare card) resolved to the series it compares. `baselineTestRunId` is
 * the run it was saved against; null when that is a control group or no run at all, since a
 * report draws a baseline line only from a run.
 */
export interface ComparePresetSeries {
  id: string;
  name: string;
  baselineTestRunId: string | null;
  panels: MetricsPanelSelector[];
  /** `display_config.chartType` as stored (untrusted jsonb); the renderer normalises it. */
  chartType?: unknown;
}

/** The statistic a trend plots per run. `avg`/`p95`/`p99` are what the URL and aggregate paths can answer. */
export type TrendStat = 'avg' | 'p95' | 'p99' | 'max' | 'min' | 'last' | 'q50' | 'q90';

/** A trends preset (Trends card) resolved to the selections its series stand for. */
export interface TrendsPresetSeries {
  id: string;
  name: string;
  stat: TrendStat;
  /** Stored ds_metric_statistics series, read at `stat`. */
  selections: BaselineComparisonSelection[];
  /**
   * The synthetic run-wide "All aggregated" series, computed per run from the rollup
   * tables at the PANEL's own statistic — the way the Trends card does, regardless of the
   * preset's evaluate type.
   */
  aggregates: TrendsPresetAggregate[];
  /**
   * The card's saved time range (migration 1860). Null on a preset saved before ranges were
   * stored, which keeps the report's run-count window.
   */
  window?: TrendPresetWindow;
}

export interface TrendsPresetAggregate {
  dashboardLabel: string;
  panelTitle: string;
  metricName: string;
  metric: 'transaction_response_time' | 'request_response_time' | 'error_percentage';
  stat: 'avg' | 'p50' | 'p90' | 'p95' | 'p99' | 'max';
  unit: string;
}

/** One run of a trend window, oldest first. */
export interface TrendRun {
  testRunId: string;
  startTime: Date;
}

export interface MetricsTimeSeriesPanel {
  panelTitle: string;
  dashboardLabel: string;
  metricName: string;
  unit: string;
  dataPoints: MetricsDataPoint[];
  /** The selector's `key`, echoed back so the caller can pair this panel with its request. */
  key?: string;
}

/** Raw metrics row from database query */
export interface MetricsTimeSeriesRow {
  time: string;
  value: number | null;
  metric_name: string;
  panel_title: string;
  dashboard_label: string;
  unit: string;
}

/** Raw throughput scenario row from database query */
export interface ThroughputScenarioRow {
  scenario_name: string;
  peak_transactions_per_second: string;
  peak_requests_per_second: string;
}

/** Raw virtual user scenario row from database query */
export interface VirtualUserScenarioRow {
  scenario_name: string;
  peak_active_threads: string;
  avg_active_threads: string;
}

/** A single ranked row for the Top 10 Lists report section. */
export interface Top10Row {
  label: string;
  secondaryLabel?: string;
  scenarioName: string;
  avgResponseTime: number;
  callCount: number;
  errorCount: number;
  errorRate: number;
  throughput: number;
  impact: number;
}

/** Raw stat-table row shared by all three Top 10 scopes. */
export interface RawTop10Row {
  label: string;
  secondary_label: string | null;
  scenario_name: string | null;
  avg_response_time: string | number | null;
  total_count: string | number | null;
  failed_count: string | number | null;
}

/**
 * Error analysis for the `error_analysis` section.
 *
 * Aggregates only. `requests_error` also stores response bodies and request /
 * response headers — auth tokens, cookies, PII — and a generated report is
 * downloadable and shareable over an unauthenticated link, so none of that is
 * carried here. Per-error inspection stays in the app, behind auth.
 */
export interface ReportErrorAnalysis {
  /** The read failed, so the zeroes mean nothing. */
  failed?: boolean;
  totalErrors: number;
  errorRate: number | null;
  totalRequests: number | null;
  uniqueResponseCodes: number;
  transactionsWithErrors: number;
  byCode: ReportErrorByCode[];
  byTransaction: ReportErrorByTransaction[];
  overTime: ReportErrorOverTimePoint[];
}

export interface ReportErrorByCode {
  responseCode: string;
  errorCount: number;
  share: number;
  avgResponseTime: number | null;
  minResponseTime: number | null;
  maxResponseTime: number | null;
}

export interface ReportErrorByTransaction {
  transactionName: string;
  samplerName: string;
  url: string | null;
  responseCode: string | null;
  errorCount: number;
  share: number;
  avgResponseTime: number | null;
}

/** One minute bucket, with a count per response code seen in that bucket. */
export interface ReportErrorOverTimePoint {
  time: Date;
  countsByCode: Record<string, number>;
}

/**
 * One `test_run_comments` row as the Comments section reads it. A soft-deleted root keeps its
 * place (and marker number) with `body` already wiped by the delete; `chartContext` is the
 * card's recorded view (`kind` stamped by the comments service).
 */
export interface ReportCommentRow {
  id: string;
  cardKey: string;
  parentId: string | null;
  body: string;
  authorName: string;
  /** `agent` when an AI agent wrote it through an API key (migration 1831); printed as an AI chip. */
  authorKind?: 'user' | 'agent';
  /** What on the card the comment is anchored to; absent on a story step's comment. */
  itemKey?: string | null;
  itemLabel: string | null;
  markerSeq: number | null;
  markerTime: Date | null;
  chartContext: Record<string, unknown> | null;
  createdAt: Date;
  editedAt: Date | null;
  deletedAt: Date | null;
  /** A root's tag key (`COMMENT_TAGS`, migration 1829); kept on a soft-deleted root. */
  tag: string | null;
}

/** One step of a published analysis story, as the Comments section's `stories` layout reads it. */
export interface ReportStoryStep {
  /** 1-based, dense. */
  position: number;
  /** The story author's connecting words for this step. */
  note: string | null;
  /**
   * The step's root comment (soft-deleted roots included, body wiped). Null when the row is not
   * readable as this run's: a comment of another run or organization never prints.
   */
  comment: ReportCommentRow | null;
}

/** One published `test_run_stories` row with its steps in order (migration 1830). */
export interface ReportStory {
  id: string;
  title: string;
  summary: string | null;
  authorName: string;
  /** `agent` for an AI agent's investigation (migration 1833); printed as "proposed by <agent> [AI]". */
  authorKind: 'user' | 'agent';
  /** Who published it; for an agent's investigation, the person who reviewed it. */
  publishedByName: string | null;
  publishedAt: Date | null;
  steps: ReportStoryStep[];
}
