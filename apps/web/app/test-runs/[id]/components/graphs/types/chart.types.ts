import { SeriesConfig, MetricDataPoint } from './graphs.types';
import { TestRun } from '@/types/test-runs';
import type { PerfanaEvent } from '@/lib/events';
import type { RunComment } from '@/lib/test-run-comments';
import type { AxisDisplayMode } from '@/components/charts';
import type { GraphChartType } from '@/lib/graph-presets';

/**
 * A zoom window, as ISO timestamps. Zooming refetches the visible range so the API's
 * per-panel downsample budget is spent on it; it cannot go below the bucket size the
 * data was collected at.
 */
export interface ChartTimeRange {
  from: string;
  to: string;
}

/**
 * Props for GraphsChart component
 *
 * `extractChartThemeColors`, `AxisAssignment`, `UnitConversion` and `ChartThemeColors`
 * used to live here. They are `@/lib/charts` now — the dark-mode `#121212` paper and
 * `#1e1e1e` plot background they defined sat inside a `#1e293b` card, which is the
 * mismatch the Analyst standard's single theme exists to end.
 */
export interface GraphsChartProps {
  testRun: TestRun | null;
  seriesData: Map<string, MetricDataPoint[]>; // key = series.id
  seriesConfig: SeriesConfig[];
  loading: boolean;
  chartName?: string;
  events?: PerfanaEvent[];
  /** Toast host for the header's copy/download actions. */
  showToast?: (message: string) => void;
  /** The card header's title slot — an editable name in the expanded card. */
  titleNode?: React.ReactNode;
  /** Chart-level buttons (save as preset). */
  actions?: React.ReactNode;
  /** Buttons after copy and download. Given, "add marker" is offered to it instead of drawn as a button. */
  trailing?: (chart: { addMarker?: () => void }) => React.ReactNode;
  /** Draw the analysis time range only. Set for every open graph at once, from the card's toolbar. */
  rangeOnly?: boolean;
  /** Draw the run's events. Also a toolbar setting. */
  showEvents?: boolean;
  /** The cascade, shown when `+ add series` is open. `close` collapses the panel again. */
  cascade?: (close: () => void) => React.ReactNode;
  /** Overlay, or one lane per unit family. Persisted with the preset. */
  axisMode?: AxisDisplayMode;
  onAxisModeChange?: (mode: AxisDisplayMode) => void;
  /** How the series are drawn. Persisted with the preset. Omitted `onChartTypeChange` hides the choice. */
  chartType?: GraphChartType;
  onChartTypeChange?: (type: GraphChartType) => void;
  onRemoveSeries?: (seriesId: string) => void;
  onUpdateSeriesUnit?: (seriesId: string, unitId: string) => void;
  onToggleSeriesVisibility?: (seriesId: string) => void;
  /**
   * A drag-zoom on the plot, or `null` on a double-click reset. Given, the card refetches
   * the window at full resolution; omitted, zoom is plot-local as before.
   */
  onZoomRange?: (range: ChartTimeRange | null) => void;
  /** True while a zoom window is in force — the chart holds that window's data only. */
  zoomed?: boolean;
  /** Numbered comment markers to pin (design PR2); deleted ones render greyed. */
  markers?: RunComment[];
  /** The marker whose thread is open, drawn filled. */
  selectedMarkerId?: string | null;
  /** The pending marker's bucket; set = marker mode, a click on the plot moves it. */
  markerDraftTime?: string | null;
  /** "+ Add marker": the buckets the draft may snap to, and where it starts. */
  onStartMarker?: (steps: string[], initial: string) => void;
  onPlaceMarker?: (time: string) => void;
  onMarkerClick?: (id: string) => void;
}

/**
 * A Plotly scatter trace as this card builds it. Loose where Plotly is loose (`yaxis` is
 * `y`, `y2`, `y3`… once lanes exist) rather than re-stating the library's types.
 */
export interface PlotTrace {
  x: number[];
  /** `null` leaves a gap, which a grouped summary needs where a transaction lacks a panel. */
  y: (number | null)[];
  /** The chart type's shape: see `traceStyle` in utils/chart-type.ts. */
  type: 'scatter' | 'bar';
  mode?: 'lines' | 'lines+markers' | 'markers';
  name: string;
  line?: { color: string; width: number; shape: 'linear' | 'hv'; dash?: string };
  marker?: { color: string; size?: number };
  fill?: 'tozeroy';
  fillcolor?: string;
  /** Keeps bars side by side across two y axes, where Plotly would draw one over the other. */
  offsetgroup?: string;
  /** A bar's value label, for the run-mean summary. */
  text?: string[];
  textposition?: 'outside';
  yaxis: string;
  connectgaps?: boolean;
  /** The series table is the readout, so no floating tooltip is drawn. */
  hoverinfo: 'none';
}

/**
 * Props for ChartEmptyState component
 */
export interface ChartEmptyStateProps {
  variant: 'no-series' | 'no-data';
  height?: number;
}

/**
 * Props for ChartLoadingState component
 */
export interface ChartLoadingStateProps {
  height?: number;
}
