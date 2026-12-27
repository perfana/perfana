import type { GraphChartType, GraphPreset } from '@/lib/graph-presets';
import { fetchGrafanaDashboardByUid } from '@/lib/grafana-dashboards';
import { chartTypeOf } from '@/lib/charts';
import type { AxisDisplayMode } from '@/components/charts';
import type { SeriesConfig } from '../types';
import type { OpenPreset } from '../../shared/preset-gallery/usePresetGallery';
import { convertFromAPISeriesConfig, convertToSeriesConfigDto, extractYAxisFormat, generateChartName } from './graph-formatters';

/** What a graph draws, apart from its points and the zoom, which belongs to the whole card. */
export interface GraphView {
  series: SeriesConfig[];
  axisMode: AxisDisplayMode;
  chartType: GraphChartType;
  /** Null when the title just follows the series. */
  title: string | null;
}

export type OpenGraphState = OpenPreset<GraphView>;

/** A preset's stored shape as a view. `chartOptions` is unvalidated and presets are shared, hence the checks. */
export function presetView(preset: GraphPreset): GraphView {
  const series = (preset.seriesConfig ?? []).map(convertFromAPISeriesConfig);
  // A preset saved before the title was stored has only its name, which the save dialog
  // defaults to the title on screen. A title that is just the composed default keeps following
  // the series, so adding one to a loaded preset does not leave it describing the old set.
  const stored = preset.chartOptions?.title;
  const title = typeof stored === 'string' ? stored : preset.name;
  return {
    series,
    // Absent on presets saved before the standard: overlay is what they were drawn as.
    axisMode: preset.chartOptions?.axisMode === 'split' ? 'split' : 'overlay',
    chartType: chartTypeOf(preset.chartOptions?.chartType),
    title: title === generateChartName(series) ? null : title,
  };
}

/** Fill in the unit from the dashboard's panel, for a preset saved before units were stored. */
async function withUnit(series: SeriesConfig): Promise<SeriesConfig> {
  if (series.yAxisFormat) return series;
  try {
    // No instance to scope by: SeriesConfig is a PERSISTED preset shape and carries no
    // grafanaInstanceId, so adding one means migrating stored presets. The helper reports
    // the ambiguity instead of resolving it silently. See TODOS.md.
    const dashboard = await fetchGrafanaDashboardByUid(series.dashboardId);
    const panel = (
      (dashboard?.panels ?? []) as (Parameters<typeof extractYAxisFormat>[0] & { id: number })[]
    ).find((p) => p.id === series.panelId);
    if (!panel) {
      console.warn(`No panel ${series.panelId} on dashboard ${series.dashboardId}: the preset may name a deleted one`);
      return series;
    }
    return { ...series, yAxisFormat: extractYAxisFormat(panel) };
  } catch (error) {
    console.error('Error looking up a series unit:', error);
    return series;
  }
}

/** `presetView`, with missing units looked up. For opening; a miniature shows no unit. */
export async function loadPresetView(preset: GraphPreset): Promise<GraphView> {
  const view = presetView(preset);
  return { ...view, series: await Promise.all(view.series.map(withUnit)) };
}

/** Equal for two views that would be saved the same. */
export const viewKey = (view: GraphView): string =>
  JSON.stringify([
    view.series.map((s) => ({ ...convertToSeriesConfigDto(s), hidden: s.hidden ?? false })),
    view.axisMode,
    view.chartType,
    view.title,
  ]);
