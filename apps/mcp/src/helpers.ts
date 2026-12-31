// Types re-exported from perfana-client (single source of truth)
import type {
  AvailablePanel,
  CheckResult,
  CheckResultTarget,
  TestRunListItem,
  TransactionStats,
  ErrorSummary,
  ErrorByCode,
  ErrorByTransaction,
  AdaptMetricSummary,
  AdaptConclusion,
  ControlGroup,
  ControlGroupRun,
  MetricDataPoint,
  TrackedRegression,
  TrackedRegressionsResponse,
  TraceComparison,
} from './perfana-client.js';

/** How many rows of each trace-comparison list an answer carries. */
export const TRACE_COMPARE_LIMIT = 10;

/**
 * The parts of a trace comparison an answer can use, each list cut to its largest rows: root causes by
 * share of the extra time, the spans that slowed most, contention indicators and the error spans that
 * are new or gone. The raw comparison lists every span of the request and carries every sampled trace's
 * id, which an answer has no use for.
 */
// ponytail: plain filter and sort per list, no ranking model; a list over the limit is cut, not summarised.
export function trimTraceComparison(result: TraceComparison, limit = TRACE_COMPARE_LIMIT) {
  const byShare = [...(result.rootCauses ?? [])].sort((a, b) => b.contributionToTotalIncrease - a.contributionToTotalIncrease);
  const slowed = (result.spanComparison ?? [])
    .filter((s) => s.durationChange > 0)
    .sort((a, b) => b.durationChange - a.durationChange);
  return {
    summary: result.summary,
    rootCauses: byShare.slice(0, limit),
    slowedSpans: slowed.slice(0, limit),
    spanComposition: {
      newSpans: (result.spanComposition?.newSpans ?? []).slice(0, limit),
      missingSpans: (result.spanComposition?.missingSpans ?? []).slice(0, limit),
    },
    contentionIndicators: (result.contentionAnalysis ?? []).filter((c) => c.isContentionIndicator).slice(0, limit),
    errors: {
      newErrors: (result.errorAnalysis?.newErrors ?? []).slice(0, limit),
      resolvedErrors: (result.errorAnalysis?.resolvedErrors ?? []).slice(0, limit),
    },
    warnings: result.warnings,
    error: result.error,
  };
}

export type {
  TransactionStats,
  ErrorSummary,
  ErrorByCode,
  ErrorByTransaction,
  AdaptMetricSummary,
  AdaptConclusion,
  TrackedRegression,
  TrackedRegressionsResponse,
};

// ─── Config diff helper ───────────────────────────────────────────────────────

export interface ConfigItem {
  key: string;
  value: string;
  category?: string;
}

export interface ConfigDiff {
  added: Array<{ key: string; value: string; category?: string }>;
  removed: Array<{ key: string; value: string; category?: string }>;
  changed: Array<{ key: string; baseline: string; current: string; category?: string }>;
  unchanged: number;
}

export function diffConfigs(current: ConfigItem[], baseline: ConfigItem[]): ConfigDiff {
  const baseMap = new Map(baseline.map((c) => [c.key, c]));
  const currMap = new Map(current.map((c) => [c.key, c]));

  const added: ConfigDiff['added'] = [];
  const removed: ConfigDiff['removed'] = [];
  const changed: ConfigDiff['changed'] = [];
  let unchanged = 0;

  for (const [key, curr] of currMap) {
    const base = baseMap.get(key);
    if (!base) {
      added.push({ key, value: curr.value, category: curr.category });
    } else if (base.value !== curr.value) {
      changed.push({ key, baseline: base.value, current: curr.value, category: curr.category });
    } else {
      unchanged++;
    }
  }

  for (const [key, base] of baseMap) {
    if (!currMap.has(key)) {
      removed.push({ key, value: base.value, category: base.category });
    }
  }

  return { added, removed, changed, unchanged };
}

// ─── Text for the model ──────────────────────────────────────────────────────

/**
 * A tool result as text. No indentation, which was about a third of a large answer, and no more
 * than six significant digits: a stored 41.283950617283 costs the model several tokens and says
 * nothing more than 41.284. Whole numbers and large ones (timestamps, bytes) are left alone.
 */
export function toText(value: unknown): string {
  return JSON.stringify(value, (_key, v) =>
    typeof v === 'number' && !Number.isInteger(v) && Math.abs(v) < 1e6 ? Number(v.toPrecision(6)) : v);
}

// ─── Recent runs ─────────────────────────────────────────────────────────────

/** A run in one short row. The list endpoint returns every column, about 1,800 tokens a run. */
export function summarizeRecentRun(run: TestRunListItem) {
  const result = run.consolidated_result ?? {};
  const annotations = Array.isArray(run.annotations) ? run.annotations : run.annotations ? [run.annotations] : [];
  return {
    test_run_id: run.test_run_id,
    start_time: run.start_time,
    duration_seconds: run.duration ?? run.duration_seconds ?? null,
    ...(run.completed ? {} : { completed: false }),
    ...(run.application_release ? { version: run.application_release } : {}),
    ...(annotations.length ? { annotations } : {}),
    slos_passed: result.meetsRequirement ?? null,
    anomaly_detection_passed: result.adaptTestRunOK ?? null,
    overall_passed: result.overall ?? null,
    ...(run.abort ? { aborted: run.abort_message || true } : {}),
    ...(run.valid === false ? { not_valid: run.reasons_not_valid ?? true } : {}),
  };
}

// ─── SLO results ─────────────────────────────────────────────────────────────

export const SLO_MAX_TARGETS = 10;

export interface SloDetail {
  id?: string;
  slo: string;
  requirement: unknown;
  evaluateType?: string;
  unit?: string;
  message?: string;
  /** Only when the SLO judges the average of its series; otherwise the stored value is one arbitrary series. */
  average?: number | string | null;
  seriesCount: number;
  failedSeriesCount?: number;
  /** The failed series furthest from the limit, at most SLO_MAX_TARGETS. */
  failedSeries?: { series: string; value: number | string | null }[];
}

export interface SloSummary {
  total: number;
  passed: number;
  failed: number;
  notJudged: number;
  failedSlos: SloDetail[];
  notJudgedSlos: SloDetail[];
  /** Names and limits only, unless passed SLOs were asked for in full. */
  passedSlos: (string | SloDetail)[];
}

const sloName = (r: CheckResult): string =>
  [r.dashboard_label, r.panel_title, r.metric_name].filter(Boolean).join(' / ') || 'SLO';

function requirementOf(r: CheckResult): { operator?: unknown; value?: unknown } | null {
  return r.requirement && typeof r.requirement === 'object' ? r.requirement : null;
}

function sloDetail(r: CheckResult): SloDetail {
  const targets: CheckResultTarget[] = Array.isArray(r.targets) ? r.targets : [];
  const limit = Number(requirementOf(r)?.value);
  const distance = (t: CheckResultTarget) => {
    const d = t.value === null ? NaN : Math.abs(Number(t.value) - limit);
    return Number.isFinite(d) ? d : -1;
  };
  const failed = targets.filter((t) => t.meets_requirement === false).sort((a, b) => distance(b) - distance(a));
  return {
    ...(r.id ? { id: r.id } : {}),
    slo: sloName(r),
    requirement: r.requirement ?? null,
    ...(r.evaluate_type ? { evaluateType: r.evaluate_type } : {}),
    ...(r.metric_unit ? { unit: r.metric_unit } : {}),
    ...(r.message ? { message: r.message } : {}),
    ...(r.average_all ? { average: r.panel_average ?? null } : {}),
    seriesCount: targets.length,
    ...(failed.length
      ? {
          failedSeriesCount: failed.length,
          failedSeries: failed.slice(0, SLO_MAX_TARGETS).map((t) => ({ series: t.target, value: t.value })),
        }
      : {}),
  };
}

/**
 * The SLO results with the failed ones in full and the passed ones as a line each. Every row used
 * to carry all its columns and all its series, so the answer grew with each SLO and each
 * transaction, mostly for SLOs that passed.
 */
export function buildSloSummary(results: CheckResult[], includePassed = false): SloSummary {
  const failed = results.filter((r) => r.meets_requirement === false);
  const passed = results.filter((r) => r.meets_requirement === true);
  const notJudged = results.filter((r) => r.meets_requirement !== true && r.meets_requirement !== false);
  const line = (r: CheckResult): string => {
    const req = requirementOf(r);
    const limit = req?.operator != null && req.value != null ? `: ${r.evaluate_type ?? 'value'} ${String(req.operator)} ${String(req.value)}` : '';
    return `${sloName(r)}${limit}${limit && r.metric_unit ? ` ${r.metric_unit}` : ''}`;
  };
  return {
    total: results.length,
    passed: passed.length,
    failed: failed.length,
    notJudged: notJudged.length,
    failedSlos: failed.map(sloDetail),
    notJudgedSlos: notJudged.map(sloDetail),
    passedSlos: passed.map((r) => (includePassed ? sloDetail(r) : line(r))),
  };
}

// ─── Comparison helper ────────────────────────────────────────────────────────

export interface ComparisonResult {
  transaction: string;
  /** The dashboard of this run's own series is "Performance test metrics <scenario>". */
  scenario?: string;
  status: string;
  current?: TransactionStats;
  p95?: { baseline: number; current: number; changePct: number };
  p99?: { baseline: number; current: number; changePct: number };
  apdex?: { baseline: number; current: number; delta: number };
  errors?: { baseline: number; current: number; changePct: number };
}

function errorRate(t: TransactionStats): number {
  return t.total_count > 0 ? (t.failed_count / t.total_count) * 100 : 0;
}

export function buildComparison(
  current: TransactionStats[],
  baseline: TransactionStats[],
): ComparisonResult[] {
  const baselineMap = new Map(baseline.map((t) => [t.transaction_name, t]));

  return current.map((curr) => {
    const base = baselineMap.get(curr.transaction_name);
    if (!base) return { transaction: curr.transaction_name, status: 'new', current: curr };

    const p95Delta = pctChange(base.p95_response_time, curr.p95_response_time);
    const apdexDelta = (curr.apdex_score ?? 0) - (base.apdex_score ?? 0);
    const errorDelta = pctChange(errorRate(base), errorRate(curr));

    return {
      transaction: curr.transaction_name,
      ...(curr.scenario_name ? { scenario: curr.scenario_name } : {}),
      status: regression(p95Delta, apdexDelta),
      p95: { baseline: base.p95_response_time, current: curr.p95_response_time, changePct: p95Delta },
      p99: { baseline: base.p99_response_time, current: curr.p99_response_time, changePct: pctChange(base.p99_response_time, curr.p99_response_time) },
      apdex: { baseline: base.apdex_score, current: curr.apdex_score, delta: apdexDelta },
      errors: {
        baseline: errorRate(base),
        current: errorRate(curr),
        changePct: errorDelta,
      },
    };
  });
}

export function pctChange(base: number, current: number): number {
  if (base === 0) return 0;
  return Math.round(((current - base) / base) * 1000) / 10; // one decimal
}

export function regression(p95Delta: number, apdexDelta: number): 'regression' | 'improvement' | 'stable' {
  if (p95Delta > 20 || apdexDelta < -0.05) return 'regression';
  if (p95Delta < -10 || apdexDelta > 0.05) return 'improvement';
  return 'stable';
}

// ─── Performance rankings helper ─────────────────────────────────────────────

export type RankingDimension = 'slowest' | 'highest_throughput' | 'highest_impact' | 'highest_error_rate';

export interface RankedTransaction {
  rank: number;
  transaction_name: string;
  scenario_name: string;
  avg_response_time_ms: number;
  p95_response_time_ms: number;
  total_count: number;
  error_rate_pct: number;
  throughput_per_sec: number;
  impact: number;
  apdex_score: number;
}

export interface PerformanceRankingResult {
  dimension: RankingDimension;
  testRunId: string;
  items: RankedTransaction[];
  totalTransactions: number;
}

/**
 * The seconds an analysis-window rate divides by: `getTransactionStats` asks for the analysis
 * window (excludeRampUp=true), whose rows cover [start + ramp_up, end - ramp_down). Mirrors
 * `analysedSeconds` in packages/shared/src/database/run-window.ts, which this app cannot import:
 * ramp-down counts only once the run has an end, and offsets that do not fit leave the whole run.
 * Dividing by the whole run read a third too low on a run with a long ramp-down.
 */
export function analysisWindowSeconds(run: {
  duration?: number | null;
  duration_seconds?: number | null;
  start_time?: string | null;
  end_time?: string | null;
  analysis_start_offset?: number | null;
  analysis_end_offset?: number | null;
}): number {
  const pos = (v: number | null | undefined) => (typeof v === 'number' && v > 0 ? v : 0);
  const duration = pos(run.duration ?? run.duration_seconds);
  const up = pos(run.analysis_start_offset);
  const down = pos(run.analysis_end_offset);
  if (run.start_time && run.end_time) {
    const runSeconds = (Date.parse(run.end_time) - Date.parse(run.start_time)) / 1000;
    if (!(runSeconds > up + down)) return duration;
  }
  const trimmed = up + (run.end_time ? down : 0);
  return duration > trimmed ? duration - trimmed : duration;
}

export function buildPerformanceRanking(
  transactions: TransactionStats[],
  durationSeconds: number,
  dimension: RankingDimension,
  limit: number,
): PerformanceRankingResult {
  const enriched = transactions.map((t) => {
    const throughput = durationSeconds > 0 ? t.total_count / durationSeconds : 0;
    const errRate = t.total_count > 0 ? (t.failed_count / t.total_count) * 100 : 0;
    return {
      transaction_name: t.transaction_name,
      scenario_name: t.scenario_name,
      avg_response_time_ms: t.avg_response_time,
      p95_response_time_ms: t.p95_response_time,
      total_count: t.total_count,
      error_rate_pct: Math.round(errRate * 100) / 100,
      throughput_per_sec: Math.round(throughput * 100) / 100,
      impact: Math.round(t.avg_response_time * t.total_count),
      apdex_score: t.apdex_score,
    };
  });

  const sortFn: Record<RankingDimension, (a: typeof enriched[0], b: typeof enriched[0]) => number> = {
    slowest: (a, b) => b.avg_response_time_ms - a.avg_response_time_ms,
    highest_throughput: (a, b) => b.throughput_per_sec - a.throughput_per_sec,
    highest_impact: (a, b) => b.impact - a.impact,
    highest_error_rate: (a, b) => b.error_rate_pct - a.error_rate_pct,
  };

  enriched.sort(sortFn[dimension]);
  const items = enriched.slice(0, limit).map((t, i) => ({ rank: i + 1, ...t }));

  return {
    dimension,
    testRunId: '',
    items,
    totalTransactions: transactions.length,
  };
}

// ─── Error analysis helper ───────────────────────────────────────────────────

export interface ErrorAnalysisResult {
  testRunId: string;
  summary: ErrorSummary;
  errorsByCode: ErrorByCode[];
  topErrorsByTransaction: ErrorByTransaction[];
}

export function buildErrorAnalysis(
  testRunId: string,
  summary: ErrorSummary,
  byCode: ErrorByCode[],
  byTransaction: ErrorByTransaction[],
): ErrorAnalysisResult {
  return {
    testRunId,
    summary,
    errorsByCode: byCode,
    topErrorsByTransaction: byTransaction.slice(0, 20),
  };
}

// ─── Available metrics helper ───────────────────────────────────────────────

/** Largest get_available_metrics answer, in characters. The model re-reads it on every later call. */
export const AVAILABLE_METRICS_MAX_CHARS = 12_000;
/** Series names listed per panel, tried in order until the answer fits. */
const NAME_CAPS = [Infinity, 40, 10, 3];

const lower = (s: string | null | undefined) => (s ?? '').trim().toLowerCase();

interface AvailablePanelEntry {
  panel_title: string;
  panel_id: number;
  unit?: string;
  metric_count: number;
  metric_names: string[];
}

interface AvailableDashboard {
  dashboard_label: string;
  application_dashboard_id?: string;
  application_dashboard_ids?: string[];
  panels: AvailablePanelEntry[];
}

/**
 * What a run recorded, as compact JSON of at most AVAILABLE_METRICS_MAX_CHARS. Each dashboard's label
 * and ids are named once. When the whole list does not fit, series names are cut first, then the panels
 * are reduced to title and series count, then to a count per dashboard; `note` says so and how to see
 * the rest. Throws, naming the dashboards, when nothing matches.
 */
export function buildAvailableMetrics(
  rows: AvailablePanel[],
  filter: { dashboard?: string; search?: string } = {},
): string {
  if (rows.length === 0) return JSON.stringify({ dashboards: [], note: 'No metrics are stored for this run.' });

  const labels = [...new Set(rows.map((r) => r.dashboard_label))];
  const dashboardsHint = `Dashboards: ${labels.slice(0, 50).join(' | ')}${labels.length > 50 ? ` | and ${labels.length - 50} more` : ''}`;

  let selected = rows;
  if (filter.dashboard?.trim()) {
    const wanted = lower(filter.dashboard);
    const exact = rows.filter((r) => lower(r.dashboard_label) === wanted);
    selected = exact.length > 0 ? exact : rows.filter((r) => lower(r.dashboard_label).includes(wanted));
    if (selected.length === 0) throw new Error(`No dashboard "${filter.dashboard}" on this run. ${dashboardsHint}`);
  }
  if (filter.search?.trim()) {
    const term = lower(filter.search);
    selected = selected.flatMap((r) => {
      // A dashboard or panel that matches keeps every series; otherwise only the series that match.
      if (lower(r.dashboard_label).includes(term) || lower(r.panel_title).includes(term)) return [r];
      const names = (r.metric_names ?? []).filter((n) => lower(n).includes(term));
      return names.length > 0 ? [{ ...r, metric_names: names }] : [];
    });
    if (selected.length === 0) throw new Error(`Nothing matches "${filter.search}" on this run. ${dashboardsHint}`);
  }

  const byLabel = new Map<string, AvailableDashboard>();
  for (const r of selected) {
    let dashboard = byLabel.get(r.dashboard_label);
    if (!dashboard) {
      dashboard = {
        dashboard_label: r.dashboard_label,
        ...(r.application_dashboard_id
          ? { application_dashboard_id: r.application_dashboard_id }
          : r.application_dashboard_ids?.length ? { application_dashboard_ids: r.application_dashboard_ids } : {}),
        panels: [],
      };
      byLabel.set(r.dashboard_label, dashboard);
    }
    const names = r.metric_names ?? [];
    dashboard.panels.push({
      panel_title: r.panel_title,
      panel_id: r.panel_id,
      ...(r.unit ? { unit: r.unit } : {}),
      metric_count: names.length,
      metric_names: names,
    });
  }
  const dashboards = [...byLabel.values()];
  const more = 'Call again with `dashboard` (a dashboard_label) and/or `search` (part of a panel or series name) for the rest.';

  for (const cap of NAME_CAPS) {
    const text = JSON.stringify({
      ...(cap === Infinity ? {} : { note: `Shortened: at most ${cap} metric_names per panel, of the metric_count it has. ${more}` }),
      dashboards: dashboards.map((d) => ({ ...d, panels: d.panels.map((p) => ({ ...p, metric_names: p.metric_names.slice(0, cap) })) })),
    });
    if (text.length <= AVAILABLE_METRICS_MAX_CHARS) return text;
  }

  // Panel title -> number of series. Two panels with one title (or one panel split by unit) add up.
  const titles = JSON.stringify({
    note: `Shortened: panel titles with their number of series, no series names. ${more}`,
    dashboards: dashboards.map((d) => {
      const panels = new Map<string, number>();
      for (const p of d.panels) panels.set(p.panel_title, (panels.get(p.panel_title) ?? 0) + p.metric_count);
      return { dashboard_label: d.dashboard_label, panels: Object.fromEntries(panels) };
    }),
  });
  if (titles.length <= AVAILABLE_METRICS_MAX_CHARS) return titles;

  // Dashboard label -> number of panels; past the limit even for that, the first that fit.
  const counts: Record<string, number> = {};
  let size = 400;
  for (const d of dashboards) {
    size += JSON.stringify(d.dashboard_label).length + 8;
    if (size > AVAILABLE_METRICS_MAX_CHARS) break;
    counts[d.dashboard_label] = d.panels.length;
  }
  return JSON.stringify({
    note: `Shortened: ${Object.keys(counts).length} of ${dashboards.length} dashboards, with their number of panels. ${more}`,
    dashboards: counts,
  });
}

// ─── Adapt results summary helper ──────────────────────────────────────────

interface ClassifiedMetric extends AdaptMetricSummary {
  classification: string;
  hypothesis: string;
}

interface DashboardGroup {
  dashboard: string;
  sourceType: string;
  regressionCount: number;
  topMetrics: Array<{ metric_name: string; change_pct: number | null; panel: string; applicationDashboardId?: string; panelId?: number }>;
}

interface CausalChain {
  description: string;
  confidence: 'High' | 'Medium' | 'Low';
  sources: string[];
}

export interface AdaptSummary {
  verdict: string;
  controlGroupId: string | null;
  controlGroupNote?: string;
  updatedAt: string;
  totalRegressions: number;
  totalImprovements: number;
  totalDifferences: number;
  /** Counts only. The items come from get_tracked_regressions, so this answer stays small. */
  trackedRegressions: {
    unresolved: number;
    total: number;
  };
  classifiedRegressions: ClassifiedMetric[];
  classifiedImprovements: ClassifiedMetric[];
  /** ADAPT's significant changes with no direction verdict yet ("increase"/"decrease"), largest change first. */
  unclassifiedChanges: AdaptMetricSummary[];
  byDashboard: DashboardGroup[];
  causalChains: CausalChain[];
  hypotheses: string[];
  /** Present when a list was cut: what is shown, and how to see the rest. */
  truncated?: string;
}

export interface AdaptSummaryOptions {
  /** Only list regressions and improvements from this dashboard (case-insensitive). */
  dashboard?: string;
  /** How many regressions and improvements to list, largest change first. */
  limit?: number;
}

/**
 * Default list sizes. A run with one series per pod or transaction can have hundreds of
 * regressions; listing them all made the tool answer 190k characters, past what an MCP client
 * passes to the model (Claude Code: ~25k tokens), so the agent saw none of it.
 */
export const ADAPT_DEFAULT_REGRESSIONS = 25;
export const ADAPT_DEFAULT_IMPROVEMENTS = 10;
export const ADAPT_DEFAULT_CHANGES = 25;
/** Labels of a significant change whose panel has no higher-is-better setting, so ADAPT cannot call it good or bad. */
const UNCLASSIFIED_LABELS = new Set(['increase', 'decrease']);
export const ADAPT_MAX_LIMIT = 200;
const ADAPT_MAX_HYPOTHESES = 20;

const bySizeOfChange = (a: AdaptMetricSummary, b: AdaptMetricSummary) =>
  Math.abs(b.change_pct ?? 0) - Math.abs(a.change_pct ?? 0);

/** Format a percentage change safely, handling null and NaN. */
function fmtPct(pct: number | null): string {
  if (pct == null || !Number.isFinite(pct)) return 'unknown change';
  return `${pct > 0 ? '+' : ''}${pct.toFixed(1)}%`;
}

function classifyMetric(m: AdaptMetricSummary): { classification: string; hypothesis: string } {
  const mn = m.metric_name.toLowerCase();
  const panel = (m.panel ?? '').toLowerCase();
  const dashboard = (m.dashboard ?? '').toLowerCase();

  if (mn.endsWith('_compute') || mn.endsWith('_processing') || mn.endsWith('_ranking') ||
      mn.endsWith('_engine') || mn.endsWith('_hash') || mn.endsWith('_generate') ||
      mn.includes('/cpu/')) {
    return { classification: 'Computation kernel', hypothesis: `CPU-bound work regression in compute sub-request: ${m.metric_name} (${fmtPct(m.change_pct)})` };
  }
  if (panel.includes('transaction rt') || panel.includes('transaction apdex')) {
    return { classification: 'Transaction latency', hypothesis: `Transaction latency regression: ${m.metric_name} (${fmtPct(m.change_pct)})` };
  }
  if (panel.includes('request rt') || panel.includes('request latency')) {
    return { classification: 'Request latency', hypothesis: `Request latency regression in ${m.metric_name}` };
  }
  if (dashboard.includes('jvm memory') || dashboard.includes('g1gc')) {
    return { classification: 'JVM memory / GC', hypothesis: `JVM GC pressure: ${m.metric_name} (${fmtPct(m.change_pct)})` };
  }
  if (dashboard.includes('jvm') && (panel.includes('cpu') || panel.includes('threads'))) {
    return { classification: 'JVM CPU / threads', hypothesis: `JVM CPU/thread contention: ${m.metric_name}` };
  }
  if (dashboard.includes('docker container')) {
    return { classification: 'Container resources', hypothesis: `Container resource spike: ${m.metric_name} (${fmtPct(m.change_pct)})` };
  }
  if (dashboard.includes('hikari') || dashboard.includes('connection pool')) {
    return { classification: 'DB connection pool', hypothesis: `Connection pool pressure: ${m.metric_name}` };
  }
  if (panel.includes('error rate') || panel.includes('error count')) {
    return { classification: 'Error rates', hypothesis: `Error rate regression: ${m.metric_name}` };
  }
  if (panel.includes('throughput')) {
    return { classification: 'Throughput', hypothesis: `Throughput drop (secondary effect): ${m.metric_name}` };
  }
  return { classification: 'Other', hypothesis: `Regression in ${m.metric_name} on ${m.dashboard}` };
}

function inferSourceType(dashboard: string): string {
  const d = dashboard.toLowerCase();
  if (d.includes('jmeter') || d.includes('gatling') || d.includes('k6') || d.includes('neoload') || d.includes('performance test')) return 'Performance test';
  if (d.includes('jvm') || d.includes('g1gc') || d.includes('micrometer')) return 'JVM monitoring';
  if (d.includes('docker') || d.includes('container') || d.includes('kubernetes')) return 'Infrastructure';
  if (d.includes('hikari') || d.includes('connection pool')) return 'Connection pool';
  if (d.includes('http')) return 'HTTP metrics';
  if (d.includes('dynatrace')) return 'Dynatrace';
  return 'Other';
}

function detectCausalChains(groups: DashboardGroup[]): CausalChain[] {
  const chains: CausalChain[] = [];
  const sourceTypes = new Set(groups.map(g => g.sourceType));

  const hasPerfTest = sourceTypes.has('Performance test');
  const hasInfra = sourceTypes.has('Infrastructure');
  const hasJvm = sourceTypes.has('JVM monitoring');
  const hasConnPool = sourceTypes.has('Connection pool');

  if (hasPerfTest && hasInfra && hasJvm) {
    chains.push({
      description: 'Compute regressions (perf test) -> CPU spike (container) -> GC pressure (JVM)',
      confidence: 'High',
      sources: ['Performance test', 'Infrastructure', 'JVM monitoring'],
    });
  }
  if (hasPerfTest && hasInfra) {
    chains.push({
      description: 'Latency regression (perf test) -> container resource saturation',
      confidence: 'High',
      sources: ['Performance test', 'Infrastructure'],
    });
  }
  if (hasPerfTest && hasConnPool) {
    chains.push({
      description: 'Latency regression (perf test) -> connection pool saturation',
      confidence: 'High',
      sources: ['Performance test', 'Connection pool'],
    });
  }
  if (hasPerfTest && hasJvm && !hasInfra) {
    chains.push({
      description: 'Latency regression (perf test) -> GC pressure (JVM)',
      confidence: 'Medium',
      sources: ['Performance test', 'JVM monitoring'],
    });
  }

  return chains;
}

// ─── Baseline runs ───────────────────────────────────────────────────────────

export interface BaselineSummary {
  /** Newest first. `problems` is absent on a run that had none of its own. */
  runs: { testRunId: string; startTime?: string | null; version?: string; problems?: string[] }[];
  /** The newest run without problems of its own; null when every run has one. */
  suggestedBaselineRunId: string | null;
  note: string;
}

function baselineProblems(r: ControlGroupRun): string[] {
  const problems: string[] = [];
  if (r.aborted) problems.push('aborted');
  if (r.slos_passed === false) problems.push('SLOs failed');
  if (r.anomaly_verdict?.toUpperCase() === 'REGRESSION' && !r.differences_accepted) {
    problems.push(`anomaly detection found ${r.regression_count} regression${r.regression_count === 1 ? '' : 's'}`);
  }
  return problems;
}

/**
 * The runs anomaly detection compared a run with, and the one to compare it with side by side.
 * A run with a regression of its own can be among them, and an agent that picked one of those
 * explained the difference between two problems. Undefined when there is nothing to choose from.
 */
export function buildBaselineSummary(group: ControlGroup | null): BaselineSummary | undefined {
  if (!group || group.test_runs.length === 0) return undefined;
  if (!group.runs) {
    return {
      runs: group.test_runs.map((testRunId) => ({ testRunId })),
      suggestedBaselineRunId: null,
      note: 'The runs anomaly detection compared this run with. This Perfana version does not say whether they had problems of their own: check a run with get_test_run before you use it as the baseline.',
    };
  }
  const runs = group.runs.map((r) => {
    const problems = baselineProblems(r);
    return {
      testRunId: r.test_run_id,
      startTime: r.start_time,
      ...(r.application_release ? { version: r.application_release } : {}),
      ...(problems.length ? { problems } : {}),
    };
  });
  const suggested = runs.find((r) => !r.problems)?.testRunId ?? null;
  const pooled = runs.some((r) => r.problems)
    ? ' The verdict and percentages below are against all of these runs together, including those with problems, so a normal value can show as an improvement. Check one before you report it: a transaction with compare_runs, a single request with get_metric_trends (summary, panel "Request RT Avg") on both runs.'
    : '';
  return {
    runs,
    suggestedBaselineRunId: suggested,
    note: (suggested
      ? 'The runs anomaly detection compared this run with, newest first. Use suggestedBaselineRunId as the baseline in every comparison: it is the newest one without problems of its own.'
      : 'The runs anomaly detection compared this run with, newest first. Every one has problems of its own, so a comparison with any of them can hide or invert a change. Say so in the answer.') + pooled,
  };
}

// ─── Change within a run ─────────────────────────────────────────────────────

export const TREND_SUMMARY_MAX_SERIES = 30;
const TREND_SUMMARY_MIN_POINTS = 6;

export interface TrendSummary {
  note: string;
  series: { metric: string; unit?: string; firstThird: number; middleThird: number; lastThird: number; changePct: number | null }[];
}

/**
 * Each series' mean in the first, middle and last third of the time range, largest change first.
 * It shows a slowdown that starts during the run, which a whole-run average hides, for a fraction
 * of the tokens of the points. The thirds are of the time range of all series together, so a
 * series that starts late is not cut at different moments than the rest.
 */
export function buildTrendSummary(data: MetricDataPoint[]): TrendSummary {
  const points = data
    .filter((p) => p.value !== null && Number.isFinite(p.value))
    .map((p) => ({ metric: p.metric_name ?? 'unknown', unit: p.unit, value: p.value as number, t: Date.parse(p.time) }))
    .filter((p) => Number.isFinite(p.t));
  let start = Infinity;
  let end = -Infinity;
  for (const p of points) {
    if (p.t < start) start = p.t;
    if (p.t > end) end = p.t;
  }
  const third = (end - start) / 3;

  const bySeries = new Map<string, { unit?: string; count: number; sums: number[]; counts: number[] }>();
  for (const p of points) {
    const s = bySeries.get(p.metric) ?? { unit: p.unit, count: 0, sums: [0, 0, 0], counts: [0, 0, 0] };
    const i = third > 0 ? Math.min(2, Math.floor((p.t - start) / third)) : 0;
    s.sums[i]! += p.value;
    s.counts[i]! += 1;
    s.count += 1;
    bySeries.set(p.metric, s);
  }

  const round = (v: number) => Number(v.toPrecision(4));
  const series: TrendSummary['series'] = [];
  for (const [metric, s] of bySeries) {
    if (s.count < TREND_SUMMARY_MIN_POINTS || s.counts.includes(0)) continue;
    const [a, b, c] = s.sums.map((sum, i) => sum / s.counts[i]!) as [number, number, number];
    series.push({
      metric,
      ...(s.unit ? { unit: s.unit } : {}),
      firstThird: round(a), middleThird: round(b), lastThird: round(c),
      changePct: a === 0 ? null : Number((((c - a) / Math.abs(a)) * 100).toFixed(1)),
    });
  }
  // A rise from zero has no percentage; it goes first rather than last.
  const size = (s: { changePct: number | null; lastThird: number }) =>
    s.changePct === null ? (s.lastThird === 0 ? 0 : Infinity) : Math.abs(s.changePct);
  series.sort((x, y) => { const d = size(y) - size(x); return Number.isNaN(d) ? 0 : d; });

  const shown = series.slice(0, TREND_SUMMARY_MAX_SERIES);
  const skipped = bySeries.size - series.length;
  return {
    note: `Mean per series in the first, middle and last third of the time range; changePct is last against first. Showing ${shown.length} of ${series.length} series, largest change first.`
      + (skipped ? ` ${skipped} series with too few points to split were left out.` : ''),
    series: shown,
  };
}

export function buildAdaptSummary(
  conclusion: AdaptConclusion,
  tracked: Pick<TrackedRegressionsResponse, 'unresolvedCount' | 'totalTracked'>,
  options: AdaptSummaryOptions = {},
): AdaptSummary {
  // Defensive: default to empty arrays if API returns null/undefined
  const regressions = conclusion.regressions ?? [];
  const improvements = conclusion.improvements ?? [];
  const differences = conclusion.differences ?? [];

  const classifyAll = (metrics: AdaptMetricSummary[]): ClassifiedMetric[] =>
    metrics.map(m => ({ ...m, ...classifyMetric(m) }));

  const wanted = options.dashboard?.trim().toLowerCase();
  const inScope = (m: AdaptMetricSummary) => !wanted || (m.dashboard ?? '').toLowerCase() === wanted;
  const limit = (fallback: number) =>
    Math.min(Math.max(Math.floor(options.limit ?? fallback), 1), ADAPT_MAX_LIMIT);

  const scopedRegressions = regressions.filter(inScope).sort(bySizeOfChange);
  const scopedImprovements = improvements.filter(inScope).sort(bySizeOfChange);
  const classifiedRegressions = classifyAll(scopedRegressions.slice(0, limit(ADAPT_DEFAULT_REGRESSIONS)));
  const classifiedImprovements = classifyAll(scopedImprovements.slice(0, limit(ADAPT_DEFAULT_IMPROVEMENTS)));
  const scopedChanges = differences
    .filter((m) => inScope(m) && UNCLASSIFIED_LABELS.has((m.conclusion ?? '').toLowerCase()))
    .sort(bySizeOfChange);
  const unclassifiedChanges = scopedChanges.slice(0, limit(ADAPT_DEFAULT_CHANGES));

  const cut = classifiedRegressions.length < scopedRegressions.length
    || classifiedImprovements.length < scopedImprovements.length
    || unclassifiedChanges.length < scopedChanges.length;
  const truncated = cut
    ? `Listed the ${classifiedRegressions.length} of ${scopedRegressions.length} regressions and ${classifiedImprovements.length} of ${scopedImprovements.length} improvements and ${unclassifiedChanges.length} of ${scopedChanges.length} unclassified changes with the largest change${wanted ? ` on dashboard "${options.dashboard}"` : ''}. byDashboard counts all of them. For the rest, call again with dashboard (one of byDashboard) and/or a larger limit (max ${ADAPT_MAX_LIMIT}).`
    : undefined;

  // Group regressions by dashboard
  const dashboardMap = new Map<string, AdaptMetricSummary[]>();
  for (const r of regressions) {
    const key = r.dashboard || 'Unknown';
    if (!dashboardMap.has(key)) dashboardMap.set(key, []);
    dashboardMap.get(key)!.push(r);
  }

  // A regression already listed below is not repeated here: it was paid for twice.
  const listed = new Set(scopedRegressions.slice(0, classifiedRegressions.length));
  const byDashboard: DashboardGroup[] = [...dashboardMap.entries()]
    .map(([dashboard, metrics]) => ({
      dashboard,
      sourceType: inferSourceType(dashboard),
      regressionCount: metrics.length,
      topMetrics: metrics
        .filter((m) => !listed.has(m))
        .sort(bySizeOfChange)
        .slice(0, 5)
        .map(m => ({
          metric_name: m.metric_name,
          change_pct: m.change_pct,
          panel: m.panel,
          ...(m.applicationDashboardId ? { applicationDashboardId: m.applicationDashboardId, panelId: m.panelId } : {}),
        })),
    }))
    .sort((a, b) => b.regressionCount - a.regressionCount);

  const causalChains = detectCausalChains(byDashboard);

  // Deduplicate hypotheses
  // Causal chains first, so the hypotheses cap never drops one.
  const hypothesisSet = new Set<string>();
  for (const chain of causalChains) {
    hypothesisSet.add(`Causal chain: ${chain.description} [${chain.confidence} confidence]`);
  }
  for (const r of classifiedRegressions) {
    hypothesisSet.add(r.hypothesis);
  }

  return {
    verdict: conclusion.conclusion,
    controlGroupId: conclusion.control_group_id ?? null,
    // The id is named after the run the baseline was built FOR, so it usually equals the run's own
    // id; an agent read that as "this run is marked as a control group".
    ...(conclusion.control_group_id
      ? { controlGroupNote: 'controlGroupId names the baseline anomaly detection built for this run (it is named after that run). The baseline itself is a set of earlier runs; it does not mean this run is a baseline. Explain the verdict against that baseline, not against one run you picked.' }
      : {}),
    updatedAt: conclusion.updated_at,
    totalRegressions: regressions.length,
    totalImprovements: improvements.length,
    totalDifferences: differences.length,
    trackedRegressions: {
      unresolved: tracked.unresolvedCount,
      total: tracked.totalTracked,
    },
    classifiedRegressions,
    classifiedImprovements,
    unclassifiedChanges,
    byDashboard,
    causalChains,
    hypotheses: [...hypothesisSet].slice(0, ADAPT_MAX_HYPOTHESES),
    ...(truncated ? { truncated } : {}),
  };
}

export const TRACKED_DEFAULT_LIMIT = 20;
export const TRACKED_MAX_LIMIT = 100;

export interface TrackedPageOptions {
  status?: 'UNRESOLVED' | 'RESOLVED' | 'ACCEPTED' | 'ALL';
  limit?: number;
  offset?: number;
}

/**
 * One page of a run's tracked regressions. Unresolved by default, in the API's order (newest
 * run first). The counts cover the whole list, not the page.
 */
export function buildTrackedRegressionsPage(
  testRunId: string,
  tracked: TrackedRegressionsResponse,
  options: TrackedPageOptions = {},
) {
  const status = options.status ?? 'UNRESOLVED';
  const limit = Math.min(Math.max(Math.floor(options.limit ?? TRACKED_DEFAULT_LIMIT), 1), TRACKED_MAX_LIMIT);
  const offset = Math.max(Math.floor(options.offset ?? 0), 0);
  const all = tracked.regressions ?? [];
  const matching = status === 'ALL' ? all : all.filter(r => r.status === status);
  const items = matching.slice(offset, offset + limit);
  const next = offset + items.length;
  const kind = status === 'ALL' ? 'tracked regressions' : `${status.toLowerCase()} tracked regressions`;

  return {
    testRunId,
    status,
    unresolved: tracked.unresolvedCount,
    total: tracked.totalTracked,
    matching: matching.length,
    offset,
    returned: items.length,
    items,
    ...(next < matching.length
      ? { truncated: `Listed ${items.length} of ${matching.length} ${kind}. Call again with offset ${next} for the next page.` }
      : {}),
  };
}
