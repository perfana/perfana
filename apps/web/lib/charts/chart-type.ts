import type { GraphChartType } from '@/lib/graph-presets';
import { SIZE } from './tokens';

/**
 * How a Graphs chart draws its series. Chosen for what Perfana series look like:
 *
 * - `line`   — the default; a time series.
 * - `step`   — a value held until the next sample: thread and pod counts, ramp stages.
 * - `area`   — a line filled to zero: volume and throughput, where the mass is the point.
 * - `bars`   — one bar per point. A perf-test scenario panel (Error Count, Active Threads)
 *              holds ONE point per run, which a line cannot draw at all; a bar can.
 * - `points` — markers only, for sparse series.
 */
export const GRAPH_CHART_TYPES: readonly { value: GraphChartType; label: string; title: string }[] = [
  { value: 'line', label: 'line', title: 'A connected line through every point' },
  { value: 'step', label: 'step', title: 'Holds each value until the next sample: thread counts, pod counts, ramp stages' },
  { value: 'area', label: 'area', title: 'The line filled down to zero: volume and throughput' },
  { value: 'bars', label: 'bars', title: 'One bar per point, series side by side: one value per run, error counts' },
  { value: 'points', label: 'points', title: 'Markers only: sparse series and single values' },
  { value: 'summary', label: 'run mean', title: 'Mean over the complete test, grouped by transaction with one bar per panel (e.g. percentile)' },
];

/** Reads a stored value; anything that is not a known type (an old or foreign preset) is `line`. */
export function chartTypeOf(value: unknown): GraphChartType {
  return GRAPH_CHART_TYPES.some((t) => t.value === value) ? (value as GraphChartType) : 'line';
}

/**
 * The mean of a series over every point it has, ramp-up and ramp-down included. Null when it has
 * no finite point. The analysis window and the analysis-range toggle play no part: this is the test.
 */
export function runMean(points: readonly { value: number }[]): number | null {
  const values = points.map((p) => p.value).filter(Number.isFinite);
  return values.length ? values.reduce((sum, v) => sum + v, 0) / values.length : null;
}

/** A bar's value label, three significant figures: `214`, `0.341`. */
export function formatBarValue(value: number): string {
  return Number.isFinite(value) ? String(Number(value.toPrecision(3))) : '';
}

/** The Plotly trace fields a chart type adds. Merged over the trace's shared fields. */
export interface TraceStyle {
  type: 'scatter' | 'bar';
  mode?: 'lines' | 'lines+markers' | 'markers';
  line?: { color: string; width: number; shape: 'linear' | 'hv' };
  marker?: { color: string; size?: number };
  fill?: 'tozeroy';
  fillcolor?: string;
}

/** `#rrggbb` at a given alpha. Palette colours are always six-digit hex (`CAT`). */
function withAlpha(hex: string, alpha: number): string {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${alpha})`;
}

/**
 * The trace shape for a chart type and a series with `points` samples.
 *
 * A one-point line or area has no segment, so Plotly draws nothing for it while the axes still
 * scale to the value: those become a marker. `bars` and `points` need no such rule.
 */
export function traceStyle(type: GraphChartType, color: string, points: number): TraceStyle {
  if (type === 'bars' || type === 'summary') return { type: 'bar', marker: { color } };
  if (type === 'points') return { type: 'scatter', mode: 'markers', marker: { color, size: SIZE.line * 4 } };
  if (points === 1) {
    return {
      type: 'scatter',
      mode: 'lines+markers',
      line: { color, width: SIZE.line, shape: 'linear' },
      marker: { color, size: SIZE.line * 4 },
    };
  }
  const line = { color, width: SIZE.line, shape: type === 'step' ? ('hv' as const) : ('linear' as const) };
  if (type === 'area') return { type: 'scatter', mode: 'lines', line, fill: 'tozeroy', fillcolor: withAlpha(color, 0.18) };
  return { type: 'scatter', mode: 'lines', line };
}
