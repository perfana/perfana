import { RelatedTestRun, CompareSeries, MetricComparison } from '../types/compare.types';
import { DiffThresholds } from './compare-bands';
import { toUnitScale } from '@/lib/units';
import type { GraphChartType } from '@/lib/graph-presets';
import {
  CONTROL_GROUP_BASELINE,
  controlGroupRunCount,
  formatRunCount,
  isControlGroupBaseline,
  summariseControlGroupRuns,
  type ControlGroup,
} from '@/lib/control-group-baseline';

/**
 * The baseline picker's "Control group" option.
 *
 * It rides in the same list as the runs (and in the same `selectedTestRun` state) so every
 * consumer that only needs an id — preset save and restore, the "is a baseline selected"
 * checks — keeps working unchanged. The ones that would treat the id as a run branch on
 * `isControlGroupBaseline` instead.
 */
export const controlGroupOption = (group: ControlGroup): RelatedTestRun => ({
  test_run_id: CONTROL_GROUP_BASELINE,
  created_at: group.last_datetime ?? '',
  completed: true,
  control_group: group,
});

/** True for the synthetic option above. */
export const isControlGroupOption = (testRun: RelatedTestRun | null | undefined): boolean =>
  !!testRun && isControlGroupBaseline(testRun.test_run_id);

/** What the baseline is called in a caption: the run id, or "control group (3 runs)". */
export const baselineDisplayName = (testRun: RelatedTestRun): string =>
  isControlGroupOption(testRun)
    ? `control group${testRun.control_group ? ` (${formatRunCount(controlGroupRunCount(testRun.control_group))})` : ''}`
    : testRun.test_run_id;

// Module-level: constructing an Intl.NumberFormat per call measured 14.8us vs 0.34us for a
// cached one — 43x, on a table that formats two values per cell across up to 4 columns.
// Locale pinned like apps/web/lib/format-units.ts, so output does not depend on the
// runner's or the viewer's ICU default.
const COMPARE_NUM = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 });

/**
 * A comparison value for display: percentunit scaled to 0-100, grouped thousands, at most
 * 2 decimals. No unit suffix — the unit is printed once in the panel header instead of on
 * every value (it is constant within a panel, and repeating it crowded the cell).
 */
export const formatCompareNumber = (
  value: number | null | undefined,
  panelYAxesFormat?: string,
): string => {
  if (value === null || value === undefined) return 'N/A';
  return COMPARE_NUM.format(toUnitScale(value, panelYAxesFormat));
};

/**
 * Calculate percentage difference between current and baseline values
 */
export const calculatePercentageDifference = (
  current: number | null,
  selected: number | null
): number | null => {
  if (current === null || selected === null || selected === 0) {
    return null;
  }
  return ((current - selected) / selected) * 100;
};

/**
 * Get color for percentage difference
 */
export const getDiffColor = (diff: number | null): string => {
  if (diff === null) return 'text.secondary';
  if (Math.abs(diff) < 1) return 'text.secondary'; // Less than 1% difference
  if (diff > 0) return 'error.main'; // Increase (worse performance)
  return 'success.main'; // Decrease (better performance)
};

/**
 * Format test run display text
 */
export const getTestRunDisplayText = (testRun: RelatedTestRun): string => {
  // The synthetic option has no run behind it, so no timestamp to format.
  if (isControlGroupOption(testRun)) {
    return testRun.control_group
      ? `Control group (${formatRunCount(controlGroupRunCount(testRun.control_group))})`
      : 'Control group';
  }
  const startTime = testRun.start_time || testRun.created_at;
  const formattedTime = new Date(startTime).toLocaleString('en-US', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit'
  });
  return `${testRun.test_run_id} - ${formattedTime}`;
};

/**
 * Get test run secondary info string
 */
export const getTestRunSecondaryInfo = (testRun: RelatedTestRun): string => {
  if (isControlGroupOption(testRun)) {
    return testRun.control_group ? `Runs: ${summariseControlGroupRuns(testRun.control_group.test_runs)}` : '';
  }
  const parts = [];

  if (testRun.application_release) {
    parts.push(`Version: ${testRun.application_release}`);
  }

  if (testRun.annotations && testRun.annotations.length > 0) {
    parts.push(`Annotations: ${testRun.annotations.join(', ')}`);
  }

  return parts.join(' • ');
};

/**
 * Get visible columns based on percentiles toggle
 */
export const getVisibleColumns = (showPercentiles: boolean, forceInclude: string[] = []): string[] => {
  const baseColumns = ['avg', 'max', 'min', 'last', 'count'];
  const percentileColumns = ['q50', 'q90', 'q95', 'q99'];
  const visiblePercentiles = showPercentiles
    ? percentileColumns
    : percentileColumns.filter(c => forceInclude.includes(c));
  return [...baseColumns, ...visiblePercentiles];
};

/**
 * Get grid template columns CSS value
 */
export const getGridTemplateColumns = (showPercentiles: boolean, forceInclude: string[] = []): string => {
  const totalDataColumns = getVisibleColumns(showPercentiles, forceInclude).length;
  return `2fr repeat(${totalDataColumns}, 1fr)`; // 2fr for label column, 1fr for each data column
};

/**
 * Column labels for the comparison table
 */
export const COLUMN_LABELS: Record<string, string> = {
  avg: 'Mean',
  max: 'Max',
  min: 'Min',
  last: 'Last',
  count: 'Count',
  q50: 'Q50',
  q90: 'Q90',
  q95: 'Q95',
  q99: 'Q99'
};

/**
 * Get status icon and color based on comparison status
 */
export const getStatusIcon = (
  status: 'success' | 'warning' | 'info'
): { icon: string; color: string } => {
  switch (status) {
    case 'success':
      return { icon: '✓', color: '#4caf50' };
    case 'warning':
      return { icon: '⚠', color: '#ff9800' };
    default:
      return { icon: 'ℹ', color: '#2196f3' };
  }
};

/**
 * Compare card accent color
 */
export const COMPARE_ACCENT_COLOR = '#1976d2';

/** Aggregate stats for one run: the panel's own stat plus, when the API sent them, all of them. */
export interface AggregateValues {
  value: number | null;
  values?: Record<string, number | null>;
}

/**
 * API stat -> table column. Deliberately the exact set `getMetricColumns`
 * renders: the API also returns p50 and max, but the table has no Q50 or Max
 * column for these rows (normal metric rows emit the same four), so emitting
 * them would produce cells nothing consumes.
 */
const AGG_STAT_TO_COLUMN: Record<string, string> = { avg: 'avg', p90: 'q90', p95: 'q95', p99: 'q99' };

/**
 * Comparison cells for an "All aggregated" series — one per stat the API
 * returned, so the row fills the same AVG/P90/P95/P99 columns as a normal
 * metric. Falls back to a single cell keyed by the panel's own stat when the
 * API only sent `value` (older backend).
 */
export function buildAggregatedComparisons(
  series: CompareSeries,
  current: AggregateValues | undefined,
  baseline: AggregateValues | undefined,
  stat: string,
): MetricComparison[] {
  const statsOf = (v?: AggregateValues): Record<string, number | null> =>
    v?.values ?? (v ? { [stat]: v.value } : {});
  const cur = statsOf(current);
  const base = statsOf(baseline);

  const stats = Object.keys(AGG_STAT_TO_COLUMN)
    .filter(s => cur[s] != null || base[s] != null);
  // No data at all: still emit the panel's own stat so the series stays visible.
  if (stats.length === 0) stats.push(stat);

  return stats.map(s => ({
    metric_name: series.metricName,
    evaluate_type: AGG_STAT_TO_COLUMN[s] ?? s,
    current_value: cur[s] ?? null,
    selected_value: base[s] ?? null,
    percentage_difference: calculatePercentageDifference(cur[s] ?? null, base[s] ?? null),
  }));
}

/** Per-view display config for the baseline-style compare table. Persisted in presets. */
export interface DisplayConfig {
  /** Good→warn band ceiling %, shown as "Warning threshold" in the UI. */
  warningThreshold: number;
  /** Warn→bad band ceiling %, shown as "Regression threshold" in the UI. */
  regressionThreshold: number;
  /** Min absolute change gate; 0 = off. */
  minAbsolute: number;
  percentiles: { p90: boolean; p95: boolean; p99: boolean };
  /** The graph's chart type, saved with the preset. Absent means `line`. */
  chartType?: GraphChartType;
}

export const DEFAULT_DISPLAY_CONFIG: DisplayConfig = {
  warningThreshold: 10,
  regressionThreshold: 50,
  minAbsolute: 0,
  percentiles: { p90: false, p95: true, p99: true },
};

/** Map the UI's warning/regression labels onto the band-logic good/warning fields. */
export function toDiffThresholds(cfg: DisplayConfig): DiffThresholds {
  return {
    good: cfg.warningThreshold,
    warning: cfg.regressionThreshold,
    minAbsolute: cfg.minAbsolute > 0 ? cfg.minAbsolute : undefined,
  };
}

/** Ordered evaluate-type columns: avg always, then the enabled percentiles. */
export function getMetricColumns(cfg: DisplayConfig): string[] {
  const cols = ['avg'];
  if (cfg.percentiles.p90) cols.push('q90');
  if (cfg.percentiles.p95) cols.push('q95');
  if (cfg.percentiles.p99) cols.push('q99');
  return cols;
}

/** Report-style column headers. */
export const METRIC_COLUMN_LABELS: Record<string, string> = {
  avg: 'AVG',
  q90: 'P90',
  q95: 'P95',
  q99: 'P99',
};

/** Stable per-row key for graph state maps (rows are unique by dashboard+panel+metric). */
export const graphKeyOf = (dashboardId: string, panelId: number, metricName: string): string =>
  `${dashboardId}::${panelId}::${metricName}`;

/**
 * The `application_dashboard_id` to store on a compare preset.
 *
 * The compare picker lists Dynatrace dashboards as synthetic rows whose `id` is `dynatrace-<n>`
 * (`useCompareData.getAllDashboardsMerged`); posting that to the API fails with
 * `invalid input syntax for type uuid`. The real uuid is on the selected metric or on the added
 * series, so those are preferred and the synthetic id is never returned.
 */
export const resolvePresetDashboardId = (filters: {
  selectedDashboard?: { id: string } | null;
  selectedMetric?: { applicationDashboardId?: string } | null;
  addedSeries?: Array<{ dashboardId: string }>;
}): string | undefined => {
  const picked = filters.selectedMetric?.applicationDashboardId || filters.selectedDashboard?.id;
  if (picked && !picked.startsWith('dynatrace-')) return picked;
  return filters.addedSeries?.[0]?.dashboardId || undefined;
};

