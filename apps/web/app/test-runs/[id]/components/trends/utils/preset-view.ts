import type { TrendsPreset, TrendsSeriesConfig } from '@/lib/trends-presets';
import type { MetricStatistic, TrendsSeries } from '../types';
import type { OpenPreset } from '../../shared/preset-gallery/usePresetGallery';

/** What a trend draws, apart from the time range, which belongs to the whole card. */
export interface TrendView {
  series: TrendsSeries[];
  evaluateType: string;
}

export type OpenTrendState = OpenPreset<TrendView>;

const isValid = (s: Partial<TrendsSeriesConfig> | null | undefined) =>
  !!s && typeof s === 'object' && !Array.isArray(s) && !!s.dashboardId && s.panelId != null && !!s.metricName;

/** A preset's stored shape as a view. Presets are shared and their series unvalidated, hence the check. */
export function presetView(preset: TrendsPreset): TrendView {
  const stored = Array.isArray(preset.series_config) ? preset.series_config.filter(isValid) : [];
  return {
    series: stored.map((s, i) => ({ ...fromConfig(s), id: `${preset.id}-${i}` })),
    evaluateType: preset.evaluate_type || 'avg',
  };
}

const fromConfig = (s: TrendsSeriesConfig): Omit<TrendsSeries, 'id'> => ({
  dashboardId: s.dashboardId,
  dashboardLabel: s.dashboardLabel,
  panelId: s.panelId,
  panelTitle: s.panelTitle,
  metricName: s.metricName,
  source: s.source || 'grafana',
  yAxisFormat: s.yAxisFormat,
  metricsSourceId: s.metricsSourceId,
  isAggregated: s.isAggregated,
  colorSlot: s.colorSlot,
  hidden: s.hidden,
  chartType: s.chartType === 'bars' ? 'bars' : undefined,
});

export const TREND_CHART_TYPES = [
  { value: 'line', label: 'line', title: 'A line through every run' },
  { value: 'bars', label: 'bars', title: 'One bar per run, series side by side' },
] as const;

// Kept on the series, the only part of a preset that holds free-form settings: a field of the
// preset itself would need a column. A series added later takes the type of the others (useTrendsData).
export const chartTypeOfTrend = (series: ReadonlyArray<Pick<TrendsSeries, 'chartType'>>): 'line' | 'bars' =>
  series.some((s) => s.chartType === 'bars') ? 'bars' : 'line';

export const withChartType = (series: TrendsSeries[], type: string): TrendsSeries[] =>
  series.map((s) => ({ ...s, chartType: type === 'bars' ? 'bars' : undefined }));

/** The series as a preset stores them. */
export const toSeriesConfig = (series: TrendsSeries[]): TrendsSeriesConfig[] => series.filter(isValid).map(fromConfig);

/** Equal for two views that would be saved the same. */
export const viewKey = (view: TrendView): string =>
  JSON.stringify([toSeriesConfig(view.series).map((s) => ({ ...s, hidden: s.hidden ?? false })), view.evaluateType]);

/** Each series' points with the runs evenly spaced in time order, as the full chart draws them. */
export function runPoints(rows: MetricStatistic[]): Map<string, Array<{ time: string; value: number }>> {
  const created = new Map(rows.map((r) => [r.test_run_id, Date.parse(r.created_at)]));
  const position = new Map([...created].sort((a, b) => a[1] - b[1]).map(([id], i) => [id, new Date(i * 1000).toISOString()]));
  const points = new Map<string, Array<{ time: string; value: number }>>();
  for (const r of rows) {
    points.set(r.series_id, [...(points.get(r.series_id) ?? []), { time: position.get(r.test_run_id)!, value: r.value }]);
  }
  return points;
}
