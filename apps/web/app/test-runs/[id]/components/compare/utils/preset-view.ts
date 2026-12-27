import { normaliseLegacyAggregatedSeries } from '@/lib/aggregated-perf-series';
import type { ComparePreset, CompareSeriesConfig } from '@/lib/compare-presets';
import type { CompareSeries, MetricComparison, RelatedTestRun } from '../types';
import type { OpenPreset } from '../../shared/preset-gallery/usePresetGallery';
import { gatedDiffPercent } from './compare-bands';
import { DEFAULT_DISPLAY_CONFIG, graphKeyOf, type DisplayConfig } from './compare-utils';

/** What one comparison shows. */
export interface CompareView {
  series: CompareSeries[];
  /** One of the card's baseline options, or null while none is chosen. */
  baselineId: string | null;
  displayConfig: DisplayConfig;
  searchText: string;
}

export type OpenComparisonState = OpenPreset<CompareView>;

export const EMPTY_VIEW: CompareView = { series: [], baselineId: null, displayConfig: DEFAULT_DISPLAY_CONFIG, searchText: '' };

const isValid = (s: Partial<CompareSeriesConfig> | null | undefined) =>
  !!s && typeof s === 'object' && !!s.dashboardId && s.panelId != null && !!s.metricName;

const toConfig = (s: CompareSeriesConfig): CompareSeriesConfig => ({
  dashboardId: s.dashboardId,
  dashboardLabel: s.dashboardLabel,
  panelId: s.panelId,
  panelTitle: s.panelTitle,
  metricName: s.metricName,
  source: s.source,
  metricsSourceId: s.metricsSourceId,
  isAggregated: s.isAggregated,
  yAxesFormat: s.yAxesFormat,
});

/** The series as a preset stores them. */
export const toSeriesConfig = (series: CompareSeriesConfig[]): CompareSeriesConfig[] => series.map(toConfig);

/**
 * A preset's stored shape as a view. Both preset types bring their baseline; one that this run
 * cannot be compared with (deleted, or another workload's) leaves the choice open.
 */
export function presetView(preset: ComparePreset, baselines: RelatedTestRun[]): CompareView {
  const stored = Array.isArray(preset.series_config) ? preset.series_config.filter(isValid) : [];
  const config = preset.display_config;
  return {
    // A preset from before the per-percentile panels were merged still names e.g. panel 202.
    series: stored.map((s, i) => normaliseLegacyAggregatedSeries({ ...toConfig(s), id: `${preset.id}-${i}` })),
    baselineId: baselines.find((b) => b.test_run_id === preset.baseline_test_run_id)?.test_run_id ?? null,
    displayConfig: {
      ...DEFAULT_DISPLAY_CONFIG,
      ...config,
      percentiles: { ...DEFAULT_DISPLAY_CONFIG.percentiles, ...config?.percentiles },
    },
    searchText: preset.series_search_text ?? '',
  };
}

/** Equal for two views that would be saved the same. */
export const viewKey = ({ series, baselineId, displayConfig: c, searchText }: CompareView): string =>
  JSON.stringify([
    toSeriesConfig(series), baselineId, searchText,
    c.warningThreshold, c.regressionThreshold, c.minAbsolute, c.percentiles.p90, c.percentiles.p95, c.percentiles.p99, c.chartType ?? 'line',
  ]);

/** One series' change, as a miniature draws it. */
export interface Change {
  key: string;
  name: string;
  panel: string;
  dashboard: string;
  /** Percent; Infinity for a change from 0. */
  diff: number;
  higherIsBetter?: boolean | null;
}

/** Each series' change in its average, largest first. A series missing on either side is left out. */
export function changesOf(comparisons: MetricComparison[], minAbsolute: number): Change[] {
  const rows = new Map<string, MetricComparison>();
  for (const c of comparisons) {
    const key = graphKeyOf(c.dashboardId ?? '', c.panelId ?? 0, c.metric_name);
    // An "All aggregated" series from an older API has one statistic, which need not be the average.
    if (!rows.has(key) || c.evaluate_type === 'avg') rows.set(key, c);
  }
  return [...rows].flatMap(([key, c]) => {
    const { current_value: current, selected_value: baseline } = c;
    if (current == null || baseline == null) return [];
    const percent = baseline === 0 ? (current === 0 ? 0 : Infinity) : c.percentage_difference;
    return [{
      key,
      name: c.metric_name,
      panel: c.panel_title ?? '',
      dashboard: c.dashboard_label ?? '',
      diff: gatedDiffPercent(current, baseline, percent, minAbsolute, c.yAxesFormat) ?? 0,
      higherIsBetter: c.higherIsBetter,
    }];
  }).sort((a, b) => (Math.abs(a.diff) === Math.abs(b.diff) ? 0 : Math.abs(b.diff) - Math.abs(a.diff)));
}

/**
 * What tells the changes apart, for the little room a tile has: the first of series, panel and
 * dashboard that differs on every row. When they share a long start, what matters is the end:
 * `keepEnd` says to cut such a label at its start when it does not fit.
 */
export function changeLabels(changes: Change[]): Array<{ text: string; keepEnd: boolean }> {
  const options = [
    changes.map((c) => c.name), changes.map((c) => c.panel), changes.map((c) => c.dashboard),
    changes.map((c) => `${c.name} · ${c.panel}`),
  ];
  const labels = options.find((o) => o.every(Boolean) && new Set(o).size === o.length)
    ?? changes.map((c) => `${c.name} · ${c.panel} · ${c.dashboard}`);
  let shared = 0;
  while (labels.length > 1 && labels.every((l) => shared < l.length && l[shared] === labels[0]![shared])) shared++;
  // Cut between words only.
  const cut = labels[0]!.slice(0, shared).search(/[^\s\-_./]*$/);
  return labels.map((l) => {
    if (cut < 12) return { text: l, keepEnd: false };
    // An end too long for the tile would push the difference itself out of view.
    return l.length - cut > 18 ? { text: `…${l.slice(cut)}`, keepEnd: false } : { text: l, keepEnd: true };
  });
}

export function changeText(diff: number): string {
  if (diff === Infinity) return 'from 0';
  if (diff > 900) return 'over 10×';
  return `${diff > 0 ? '+' : ''}${diff.toFixed(1)}%`;
}

/** A run of the same workload by its number alone: "00034" beside "Shop-acc-load-00044". */
export function shortRunId(id: string, beside: string): string {
  const cut = id.lastIndexOf('-') + 1;
  return cut > 0 && beside.startsWith(id.slice(0, cut)) ? id.slice(cut) : id;
}
