import { TrendsSeries, MetricStatistic, TIME_RANGE_OPTIONS, type TimeRange } from '../types';
import type { StoredTimeRange } from '@/lib/trends-presets';

/**
 * `getSeriesColor`, `UNIT_SUFFIXES` and `getYAxisConfigs` used to live here. Colours come
 * from `@/lib/charts` by slot now, and axes from `resolveAxes` — the old splitter put the
 * first unit on the left and every other unit, however many, on one right axis labelled
 * for whichever of them came first.
 */

/**
 * Legend/hover name for a series. The metric name alone, unless another added series
 * shares it (every panel of the "all aggregated" dashboard has a series called
 * "All aggregated"), in which case the panel title is appended.
 */
export function trendsSeriesLabel(series: TrendsSeries, all: TrendsSeries[]): string {
  const others = all.filter(s => s.id !== series.id && s.metricName === series.metricName);
  if (others.length === 0) return series.metricName;
  // Two dashboards (two hosts, two scenarios) can share a panel title too.
  return others.some(s => s.panelTitle === series.panelTitle)
    ? `${series.metricName} — ${series.dashboardLabel} / ${series.panelTitle}`
    : `${series.metricName} — ${series.panelTitle}`;
}

/**
 * Shape the batch aggregate endpoint's per-run values into the MetricStatistic
 * rows the trends plot consumes. Runs without data (null value) are dropped so
 * the line simply skips them. created_at/version come from the related-run list
 * so the point sorts and hovers like a normal series point.
 */
export function buildAggregatedTrendsStatistics(
  series: TrendsSeries,
  values: Array<{ testRunId: string; value: number | null }>,
  runs: Array<{ test_run_id: string; created_at: string; version?: string | null }>,
): MetricStatistic[] {
  const runById = new Map(runs.map(r => [r.test_run_id, r]));
  const out: MetricStatistic[] = [];
  for (const { testRunId, value } of values) {
    const run = runById.get(testRunId);
    if (value == null || !run) continue;
    out.push({
      test_run_id: testRunId,
      series_id: series.id,
      panel_title: series.panelTitle,
      metric_name: series.metricName,
      value,
      created_at: run.created_at,
      version: run.version ?? null,
    });
  }
  return out;
}

/**
 * Where a relative Trends range ("Last week") ends: the viewed run, not the clock. Counted back
 * from now, a run older than the range was missing from its own Trends chart. The latest of the
 * run's end, start and creation times, so the run's own point always falls inside — the
 * statistics endpoint filters on `start_time`, the aggregated path on `created_at`. A run that
 * has not ended (or a clock-skewed one in the future) ends the range at `now`.
 */
export function rangeAnchorOf(
  run: { end_time?: string | null; start_time?: string | null; created_at?: string | null } | null | undefined,
  now: Date = new Date(),
): Date {
  if (!run?.end_time) return now;
  const times = [run.end_time, run.start_time, run.created_at]
    .map((t) => (t ? new Date(t).getTime() : NaN))
    .filter((t) => Number.isFinite(t));
  if (times.length === 0) return now;
  const latest = Math.max(...times);
  return latest > now.getTime() ? now : new Date(latest);
}

/**
 * The absolute window a Trends time range covers: the custom dates, or `anchor` minus the
 * option's days or months. `anchor` is the viewed run's end (`rangeAnchorOf`). One definition
 * for the fetch and for a comment's recorded view.
 */
export function resolveTimeRange(
  timeRange: (typeof TIME_RANGE_OPTIONS)[number],
  custom: TimeRange,
  anchor: Date = new Date(),
): TimeRange {
  if (timeRange.value === 'custom') return custom;
  const from = new Date(anchor);
  if (timeRange.type === 'months') from.setMonth(from.getMonth() - timeRange.value);
  else from.setTime(anchor.getTime() - timeRange.value * 24 * 60 * 60 * 1000);
  return { from, to: new Date(anchor) };
}

/**
 * The card's range as a preset stores it. A relative option keeps its unit and count, so the
 * saved preset ends at whichever run it is applied to, as the card does; a custom range keeps
 * its dates.
 */
export function storedTimeRangeOf(option: (typeof TIME_RANGE_OPTIONS)[number], custom: TimeRange): StoredTimeRange {
  if (option.value === 'custom') {
    return {
      time_range_unit: 'custom',
      time_range_value: null,
      time_range_from: custom.from.toISOString(),
      time_range_to: custom.to.toISOString(),
    };
  }
  return {
    time_range_unit: option.type,
    time_range_value: option.value,
    time_range_from: null,
    time_range_to: null,
  };
}
