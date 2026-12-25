'use client';

import type { PlotTrace } from './types/chart.types';
import type { Config, Data, Layout } from 'plotly.js';
import React, { useCallback, useMemo, useState } from 'react';
import { Box, Typography, useTheme } from '@mui/material';

import { GraphsChartProps, SeriesConfig } from './types';
import {
  buildTimestampMapping,
  calculateXAxisTicks,
  calculateAnalysisWindowIndices,
  analysisRangeClip,
  buildChartConfig,
  zoomRangeFromRelayout,
} from './utils';
import { GRAPH_CHART_TYPES, chartTypeOf, traceStyle, runMean, formatBarValue } from '@/lib/charts';
import { ChartLoadingState, ChartEmptyState } from './components';
import { mergeEventShapesIntoIndexedLayout, nearestBucketIndex } from '../shared/event-lines';
import type { RunComment } from '@/lib/test-run-comments';
import { seriesRowName } from '@/lib/aggregated-perf-series';

import Plot from '@/components/ResponsivePlot';
import { AnalystChartCard, ChartActions, PillButton, SeriesTable, useSeriesFocus, type SeriesRow } from '@/components/charts';
import {
  EMPTY,
  MONO,
  SIZE,
  analysisWindowShapes,
  axisBadge,
  buildPlotLayout,
  catColor,
  chartTheme,
  fmtClock,
  lanesNote,
  resolveAxes,
  toDisplay,
  unitText,
  windowStats,
  type AxisGroup,
} from '@/lib/charts';
import { focusTraces, type PlotlyGraphDiv } from '@/lib/plotly';

/**
 * GraphsChart — the Analyst chart card for the Graphs builder.
 *
 * - one axis per unit family, lanes past two families (`resolveAxes`)
 * - colours by slot, so removing a series never recolours the rest
 * - the series table is the legend, the stats panel and the cursor readout
 * - no floating tooltip: `hoverinfo: 'none'` plus a crosshair
 */
export default function GraphsChart({
  testRun,
  seriesData,
  seriesConfig,
  loading,
  chartName,
  events,
  showToast,
  titleNode,
  actions,
  cascade,
  axisMode = 'overlay',
  onAxisModeChange,
  chartType = 'line',
  onChartTypeChange,
  onRemoveSeries,
  onUpdateSeriesUnit,
  onToggleSeriesVisibility,
  onZoomRange,
  zoomed = false,
  markers,
  selectedMarkerId = null,
  markerDraftTime = null,
  onStartMarker,
  onPlaceMarker,
  onMarkerClick,
}: GraphsChartProps) {
  const muiTheme = useTheme();
  const mode = muiTheme.palette.mode === 'dark' ? 'dark' : 'light';
  const theme = chartTheme(mode);

  const [cascadeOpen, setCascadeOpen] = useState(false);
  // Draw the analysis time range only, the way the report's Custom graphs section does.
  const [rangeOnly, setRangeOnly] = useState(false);
  const [showEvents, setShowEvents] = useState(true);
  const hasEvents = (events?.length ?? 0) > 0;
  const hasWindow = Boolean(testRun?.analysis_start_offset || testRun?.analysis_end_offset);
  const [cursorIndex, setCursorIndex] = useState<number | null>(null);
  // Built once, not per render. The card keeps this panel MOUNTED while the picker is
  // closed (the card-link walk needs it), and `cursorIndex` below re-renders this component
  // on every Plotly hover — so an element rebuilt inline would re-render the whole dashboard
  // list, which is every dashboard on the system, on each pointer move across the chart.
  const closeCascade = useCallback(() => setCascadeOpen(false), []);
  const cascadePanel = useMemo(() => cascade?.(closeCascade), [cascade, closeCascade]);
  // The actions live in the header, outside the plot, so they need a re-render when
  // the graph div appears — a ref alone would leave them permanently disabled.
  const [graphEl, setGraphEl] = useState<PlotlyGraphDiv | null>(null);

  const visible = useMemo(() => seriesConfig.filter((s) => !s.hidden), [seriesConfig]);
  // One bar per series over the whole test. It has no time axis, so the time-only pieces
  // (window shading, events, markers, cursor, zoom, the range toggle) are switched off.
  const isSummary = chartType === 'summary';

  const rowName = (series: SeriesConfig) => seriesRowName(series.panelTitle, series.metricName);

  const plot = useMemo(() => {
    if (visible.length === 0 || seriesData.size === 0) return null;

    const { sortedTimestamps, timestampToIndex } = buildTimestampMapping(visible, seriesData);
    if (sortedTimestamps.length === 0) return null;

    const { startIndex, endIndex } = calculateAnalysisWindowIndices(testRun, sortedTimestamps);

    const clip =
      rangeOnly && hasWindow
        ? analysisRangeClip(startIndex, endIndex, sortedTimestamps.length)
        : null;
    const inClip = (time: string) => {
      if (!clip) return true;
      const i = timestampToIndex.get(time);
      return i !== undefined && i >= clip.lo && i <= clip.hi;
    };

    // Ticks come from the samples actually on screen: spacing them over the whole run and
    // then narrowing the axis leaves the labels outside the domain, so a short window on a
    // long run renders with one time label or none at all. The report's chart windows its
    // labels the same way (`labelPoints` in `chart-svg.service.ts`).
    const tickSource = clip ? sortedTimestamps.slice(clip.lo, clip.hi + 1) : sortedTimestamps;
    const { tickValues, tickLabels } = calculateXAxisTicks(tickSource);
    const tickOffset = clip ? clip.lo : 0;

    // The axis scale is chosen from whatever is DRAWN — the whole run normally, the clip in
    // the analysis-range-only view — while the table's stats are the analysis window only.
    // A line is drawn outside the window too, so an axis sized to the window would clip the
    // ramp-up. Zero-pinning is dropped in the narrowed views (`zeroBase` below).
    const axisSeries = visible.map((series) => {
      // A summary's axis fits its bars: the whole-test means, not the points drawn.
      const values = isSummary
        ? [runMean(seriesData.get(series.id) ?? [])].filter((v): v is number => v !== null)
        : (seriesData.get(series.id) ?? []).filter((d) => inClip(d.time)).map((d) => d.value).filter((v) => Number.isFinite(v));
      return {
        id: series.id,
        unit: series.yAxisFormat,
        name: series.metricName,
        max: values.length ? Math.max(...values) : undefined,
        min: values.length ? Math.min(...values) : undefined,
      };
    });

    const { mode: axisLayoutMode, groups } = resolveAxes(axisSeries, {
      split: axisMode === 'split',
    });
    const groupOf = new Map<string, AxisGroup<(typeof axisSeries)[number]>>();
    for (const group of groups) for (const s of group.series) groupOf.set(s.id, group);

    const traces: PlotTrace[] = [];
    const traceIndexOf = new Map<string, number>();

    // A summary is grouped by transaction (the series name): one group per name, one bar per
    // panel inside it, so the percentiles of a transaction sit side by side. Colour is per panel
    // here, not per table row, so each percentile keeps its colour across transactions.
    const summaryTicks: string[] = [];
    if (isSummary) {
      const categories = new Map<string, number>();
      const panels = new Map<string, { name: string; axis: string; values: (number | null)[] }>();
      visible.forEach((series) => {
        const group = groupOf.get(series.id);
        const mean = runMean(seriesData.get(series.id) ?? []);
        if (!group || mean === null) return;
        if (!categories.has(series.metricName)) categories.set(series.metricName, categories.size);
        // A series with the same dashboard, panel and name is the same series, so a repeat overwrites.
        const key = `${series.dashboardLabel}|${series.panelTitle}|${group.axis}`;
        let panel = panels.get(key);
        if (!panel) {
          panel = { name: series.panelTitle, axis: group.axis, values: [] };
          panels.set(key, panel);
        }
        panel.values[categories.get(series.metricName)!] = toDisplay(mean, series.yAxisFormat, group.display);
      });
      summaryTicks.push(...categories.keys());
      [...panels.values()].forEach((panel, i) => {
        const values = Array.from({ length: summaryTicks.length }, (_, c) => panel.values[c] ?? null);
        traces.push({
          x: values.map((_, c) => c),
          y: values,
          type: 'bar',
          marker: { color: catColor(i, mode) },
          text: values.map((v) => (v === null ? '' : formatBarValue(v))),
          textposition: 'outside',
          name: panel.name,
          yaxis: panel.axis,
          hoverinfo: 'none',
        });
      });
    }
    visible.forEach((series) => {
      if (isSummary) return;
      const data = seriesData.get(series.id);
      const group = groupOf.get(series.id);
      if (!data || data.length === 0 || !group) return;

      const sorted = [...data]
        .filter((d) => inClip(d.time))
        .sort((a, b) => new Date(a.time).getTime() - new Date(b.time).getTime());
      const color = catColor(series.colorSlot ?? seriesConfig.indexOf(series), mode);

      traceIndexOf.set(series.id, traces.length);
      traces.push({
        x: sorted.map((d) => timestampToIndex.get(d.time) as number),
        y: sorted.map((d) => toDisplay(d.value, series.yAxisFormat, group.display)),
        // Shape per chart type. A one-point line has no segment and becomes a marker there.
        ...traceStyle(chartType, color, sorted.length),
        // The SAME name the series table shows. ChartActions turns the legend back on for
        // an exported PNG, so a second spelling here means the copied chart's legend
        // disagrees with the table beside it — including the double-titled
        // "All aggregated" case `rowName` exists to avoid.
        name: rowName(series),
        yaxis: group.axis,
        connectgaps: true,
        hoverinfo: 'none',
      });
    });

    const overlay = isSummary ? undefined : analysisWindowShapes(startIndex, endIndex, sortedTimestamps.length, theme);
    // Bars and markers are centred on their index, so the outermost ones need half a sample of
    // room or the plot edge cuts them in half. Lines and areas end exactly on their first and last sample.
    const edgePad = chartType === 'bars' || chartType === 'points' ? 0.5 : 0;
    const summaryAxis = {
      tickvals: summaryTicks.map((_, i) => i),
      ticktext: summaryTicks,
      range: [-0.5, Math.max(summaryTicks.length - 0.5, 0.5)] as [number, number],
      tickangle: -30,
    };

    let layout = buildPlotLayout(axisLayoutMode, {
      theme,
      groups,
      x: isSummary ? summaryAxis : {
        tickvals: tickValues.map((i) => i + tickOffset),
        ticktext: tickLabels,
        // `clip.lo + 1`, never a bare `clip.hi`: a window on a one-sample run clips to a
        // single index, and a zero-width range is what the unclipped arm's `Math.max(…, 1)`
        // exists to avoid. The pad is on the AXIS only — widening the clip itself would pull
        // a neighbouring sample back into the view on a two-sample run.
        range: clip
          ? [clip.lo - edgePad, Math.max(clip.hi, clip.lo + 1) + edgePad]
          : [0 - edgePad, Math.max(sortedTimestamps.length - 1, 1) + edgePad],
      },
      overlay,
      // A narrowed view scales y to what is on screen; the whole run stays pinned to zero.
      zeroBase: !(zoomed || clip !== null),
    });

    if (isSummary) {
      // The panels inside each group are the only key a reader has, so the legend names them.
      layout = {
        ...layout,
        showlegend: true,
        legend: { orientation: 'h', x: 0, y: 1.14, font: { family: MONO, size: SIZE.tickFont, color: theme.muted } },
        margin: { ...((layout.margin as Record<string, number> | undefined) ?? {}), t: 40 },
      };
    }
    if (!isSummary && showEvents && events && events.length > 0) {
      layout = mergeEventShapesIntoIndexedLayout(layout, events, sortedTimestamps, theme);
    }

    return {
      traces,
      layout,
      // Plotly's modebar floats over the plot and is styled by Plotly; the copy and
      // download actions live in the card header instead (ChartActions).
      config: { ...buildChartConfig(chartName), displayModeBar: false },
      sortedTimestamps,
      timestampToIndex,
      groupOf,
      groups,
      axisLayoutMode,
      startIndex,
      endIndex,
      traceIndexOf,
      // The x indices on screen, so a marker outside the analysis-range clip is hidden too.
      visibleRange: clip ? ([clip.lo, clip.hi] as const) : ([0, sortedTimestamps.length - 1] as const),
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, seriesConfig, seriesData, testRun, mode, axisMode, chartType, isSummary, chartName, events, showEvents, rangeOnly, hasWindow, zoomed]);

  /**
   * One row per configured series — hidden ones included, or a hidden series could never
   * be shown again, and its stats would vanish rather than grey out.
   */
  const rows: SeriesRow[] = useMemo(() => {
    return seriesConfig.map((series) => {
      const data = seriesData.get(series.id) ?? [];
      const group = plot?.groupOf.get(series.id);
      const display = group?.display ?? { label: unitText(series.yAxisFormat), divisor: 1 };

      // min/mean/max are the analysis window only: a mean that includes the ramp-up is
      // not the number ADAPT compared.
      const windowed = plot
        ? data.filter((d) => {
            const i = plot.timestampToIndex.get(d.time);
            if (i === undefined) return false;
            if (plot.startIndex !== null && i < plot.startIndex) return false;
            if (plot.endIndex !== null && i >= plot.endIndex) return false;
            return true;
          })
        : data;

      const cursorPoint =
        cursorIndex !== null && plot
          ? data.find((d) => plot.timestampToIndex.get(d.time) === cursorIndex)
          : undefined;

      return {
        id: series.id,
        name: rowName(series),
        source: series.source === 'performance-metrics' ? 'performance_test' : series.source,
        sourceLabel: series.dashboardLabel,
        color: catColor(series.colorSlot ?? seriesConfig.indexOf(series), mode),
        unit: series.yAxisFormat,
        panelUnit: series.panelYAxisFormat,
        displayUnit: display.label,
        hidden: series.hidden,
        axis: plot ? axisBadge(plot.groups, series.id) : EMPTY,
        stats: windowStats(windowed.map((d) => d.value), series.yAxisFormat, display),
        cursor: cursorPoint ? toDisplay(cursorPoint.value, series.yAxisFormat, display) : null,
      } satisfies SeriesRow;
    });
  }, [seriesConfig, seriesData, plot, cursorIndex, mode]);

  /**
   * A drag-zoom refetches the visible window at full resolution; a double-click widens back
   * to the whole run. The mapping from Plotly's index axis lives in `zoomRangeFromRelayout`.
   */
  const onRelayout = useCallback(
    (e: Readonly<Record<string, unknown>>) => {
      if (!onZoomRange || !plot || isSummary) return;
      const range = zoomRangeFromRelayout(e, plot.sortedTimestamps, zoomed);
      if (range !== undefined) onZoomRange(range);
    },
    [onZoomRange, plot, zoomed, isSummary],
  );

  const traceIds = useMemo(() => {
    const ids: string[] = [];
    plot?.traceIndexOf.forEach((index, id) => { ids[index] = id; });
    return ids;
  }, [plot]);
  const { focusId, focusIndex, chartFocusId, onHoverRow } = useSeriesFocus(graphEl, traceIds);
  const traces = useMemo(() => (plot ? focusTraces(plot.traces, focusIndex) : []), [plot, focusIndex]);

  const markerMode = markerDraftTime !== null;
  // Only marker mode follows the cursor; depending on cursorIndex otherwise re-ran Plotly.react on
  // every hover of any chart that had a marker.
  const previewIndex = markerMode ? cursorIndex : null;
  const primary = theme.primary;
  const primaryText = theme.paper; // text on a filled (selected) pin
  // Kept out of `plot`'s memo, so a new marker or a moving draft re-lays-out the shapes only.
  const layout = useMemo(() => {
    if (!plot) return null;
    // Markers pin a moment on the time axis, which a summary does not have.
    if (isSummary) return plot.layout;
    const overlay = markerOverlay({
      markers: markers ?? [],
      sortedTimestamps: plot.sortedTimestamps,
      visibleRange: plot.visibleRange,
      selectedId: selectedMarkerId,
      draftTime: markerDraftTime,
      previewIndex,
      primary,
      primaryText,
      paper: theme.plotBg,
    });
    if (overlay.shapes.length === 0) return plot.layout;
    const margin = (plot.layout.margin ?? {}) as Record<string, number>;
    return {
      ...plot.layout,
      // Pins sit above the plot area; the default 20px top margin clipped their top edge.
      margin: { ...margin, t: Math.max(margin.t ?? 0, overlay.headroom) },
      shapes: [...((plot.layout.shapes as unknown[]) ?? []), ...overlay.shapes],
      annotations: [...((plot.layout.annotations as unknown[]) ?? []), ...overlay.annotations],
    };
  }, [plot, markers, selectedMarkerId, markerDraftTime, previewIndex, primary, primaryText, theme.plotBg, isSummary]);

  const note = plot ? lanesNote(plot.groups, plot.axisLayoutMode) : undefined;

  const sources = new Set(seriesConfig.map((s) => s.dashboardLabel));
  const summary = `${seriesConfig.length} series · ${sources.size} ${sources.size === 1 ? 'source' : 'sources'}`;

  // `loading && plot` is a zoom or an add landing on a chart that is already drawn: keep it
  // rather than swapping it for a spinner. A drag-zoom has already redrawn the narrowed
  // range client-side, and unmounting it there reads as the chart breaking, not sharpening.
  // The busy state is the header's "updating…" instead — see the note beside it for why it
  // is not an opacity on this subtree.
  const body = loading && !plot ? (
    <ChartLoadingState />
  ) : seriesConfig.length === 0 ? (
    <ChartEmptyState variant="no-series" />
  ) : !plot || !layout ? (
    <ChartEmptyState variant="no-data" />
  ) : (
    <Plot
      data={traces as unknown as Data[]}
      layout={layout as unknown as Partial<Layout>}
      config={plot.config as unknown as Partial<Config>}
      style={{ width: '100%', height: `${(plot.layout.height as number) ?? SIZE.overlayHeight}px` }}
      onInitialized={(_fig, gd) => {
        setGraphEl(gd as unknown as PlotlyGraphDiv);
      }}
      // The plot unmounts when the chart empties, and a purged div exports a blank image.
      onPurge={() => setGraphEl(null)}
      onHover={(e) => setCursorIndex(isSummary ? null : Number(e.points?.[0]?.x ?? NaN))}
      onUnhover={() => setCursorIndex(null)}
      onRelayout={onRelayout}
      // Marker mode: a click snaps the pending pin to the clicked bucket (design R14).
      onClick={(e) => {
        const i = Number(e.points?.[0]?.x ?? NaN);
        const time = Number.isInteger(i) ? plot.sortedTimestamps[i] : undefined;
        if (markerMode && time) onPlaceMarker?.(time);
      }}
      onClickAnnotation={(e) => {
        const id = (e.annotation as { name?: string } | undefined)?.name;
        if (id?.startsWith(MARKER_NAME)) onMarkerClick?.(id.slice(MARKER_NAME.length));
      }}
    />
  );

  return (
    <AnalystChartCard
      mode={mode}
      title={titleNode ?? chartName ?? 'Untitled graph'}
      cursor={
        plot && cursorIndex !== null && plot.sortedTimestamps[cursorIndex]
          ? fmtClock(plot.sortedTimestamps[cursorIndex])
          : ''
      }
      cursorSeries={chartFocusId ? rows.find((r) => r.id === chartFocusId) : undefined}
      axisMode={onAxisModeChange ? axisMode : undefined}
      onAxisModeChange={onAxisModeChange}
      chartTypes={
        onChartTypeChange
          ? {
              value: chartType,
              options: GRAPH_CHART_TYPES,
              onChange: (next) => {
                const type = chartTypeOf(next);
                // The run mean is over the complete test, so a zoomed window must not feed it.
                if (type === 'summary' && zoomed && onZoomRange) onZoomRange(null);
                onChartTypeChange(type);
              },
            }
          : undefined
      }
      viewToggle={
        hasWindow && !isSummary
          ? {
              label: 'analysis range only',
              active: rangeOnly,
              title:
                'Draw the analysis time range only, with a small margin so the start/end markers stay visible',
              onToggle: () => setRangeOnly((on) => !on),
            }
          : undefined
      }
      lanesNote={note}
      actions={
        <>
          {actions}
          {hasEvents && plot && !isSummary && (
            <PillButton
              theme={theme}
              active={showEvents}
              onClick={() => setShowEvents((on) => !on)}
              title="Show or hide this run's events on the chart"
              standalone
            >
              events
            </PillButton>
          )}
          {onStartMarker && plot && !isSummary && (
            <PillButton
              theme={theme}
              onClick={() => {
                if (markerMode) return;
                const steps = plot.sortedTimestamps.slice(plot.visibleRange[0], plot.visibleRange[1] + 1);
                onStartMarker(steps, plot.sortedTimestamps[plot.startIndex ?? plot.visibleRange[0]] ?? steps[0]!);
              }}
              title="Pin a numbered comment to a moment on this chart, with the view you are looking at"
              standalone
            >
              {markerMode ? 'placing marker…' : '+ add marker'}
            </PillButton>
          )}
          {loading && plot && (
            // NOT a dim on the plot: `faint` and `muted` paint 9-11px text inside it, and
            // `lib/charts/tokens.ts` measures 0.45 at 3.36:1 — below the floor — which is
            // why `faint` was raised to 0.58. A layer opacity would put the axis labels
            // under it again, during exactly the refetch the reader is meant to read
            // through. The chart stays fully legible and the header says it is updating.
            // `role="status"` carries the implicit `aria-live="polite"`: the plot's own
            // `aria-busy` announces nothing on a container that is not a live region, so
            // without this the refetch is visible to sighted readers only.
            <Typography
              role="status"
              sx={{ fontFamily: MONO, fontSize: 10, color: theme.muted, flexShrink: 0 }}
            >
              updating…
            </Typography>
          )}
          {zoomed && onZoomRange && (
            <PillButton
              theme={theme}
              onClick={() => onZoomRange(null)}
              title="Draw the whole run again, at the whole run's resolution (double-clicking the plot does the same)"
              standalone
            >
              reset zoom
            </PillButton>
          )}
          <ChartActions
            graph={graphEl}
            mode={mode}
            chartName={chartName}
            notify={showToast}
          />
        </>
      }
      addSeries={
        cascadePanel
          ? {
              open: cascadeOpen,
              onToggle: () => setCascadeOpen((open) => !open),
              summary,
              panel: cascadePanel,
            }
          : undefined
      }
      table={
        <SeriesTable
          rows={rows}
          mode={mode}
          onUpdateUnit={onUpdateSeriesUnit}
          onToggleVisibility={onToggleSeriesVisibility}
          onRemove={onRemoveSeries}
          onHoverRow={onHoverRow}
          focusId={focusId}
        />
      }
    >
      <Box
        sx={{ width: '100%', ...(markerMode ? { '& .nsewdrag': { cursor: 'crosshair !important' } } : {}) }}
        aria-busy={loading || undefined}
      >
        {body}
      </Box>
    </AnalystChartCard>
  );
}

const MARKER_NAME = 'comment-marker:';

/**
 * Numbered marker pins for the indexed x-axis (design DR10): a dashed `primary` line, distinct
 * from events' dotted orange and alerts' solid red, and a numbered pin above the plot. Selected
 * pins are filled, deleted ones kept at 40% opacity with their number, the pending one is
 * unnumbered. Markers on the same bucket stack upwards. A marker outside the plotted range is
 * not drawn (R14).
 */
export function markerOverlay(opts: {
  markers: RunComment[];
  sortedTimestamps: string[];
  visibleRange: readonly [number, number];
  selectedId: string | null;
  draftTime: string | null;
  previewIndex: number | null;
  primary: string;
  primaryText: string;
  paper: string;
}): { shapes: Record<string, unknown>[]; annotations: Record<string, unknown>[]; headroom: number } {
  const shapes: Record<string, unknown>[] = [];
  const annotations: Record<string, unknown>[] = [];
  const [lo, hi] = opts.visibleRange;
  const stack = new Map<number, number>();
  const line = (x: number, opacity: number, width = 1.5) =>
    shapes.push({ type: 'line', xref: 'x', yref: 'paper', x0: x, x1: x, y0: 0, y1: 1, opacity, line: { color: opts.primary, width, dash: 'dash' } });
  const pin = (x: number, text: string, extra: Record<string, unknown>) => {
    const level = stack.get(x) ?? 0;
    stack.set(x, level + 1);
    annotations.push({
      x, y: 1, xref: 'x', yref: 'paper', yanchor: 'bottom', yshift: 4 + level * 22, showarrow: false,
      text, font: { size: 11, color: opts.primary, family: 'inherit' }, align: 'center',
      bgcolor: opts.paper, bordercolor: opts.primary, borderwidth: 1.5, borderpad: 3, width: 14,
      ...extra,
    });
  };
  const ordered = [...opts.markers].sort((a, b) => (a.markerSeq ?? 0) - (b.markerSeq ?? 0));
  for (const m of ordered) {
    const x = m.markerTime ? nearestBucketIndex(m.markerTime, opts.sortedTimestamps) : null;
    if (x === null || x < lo || x > hi) continue;
    const selected = m.id === opts.selectedId;
    const opacity = m.deleted ? 0.4 : 1;
    line(x, opacity);
    pin(x, `<b>${m.markerSeq}</b>`, {
      opacity,
      captureevents: true,
      name: MARKER_NAME + m.id,
      hovertext: `Marker ${m.markerSeq}${m.deleted ? ' (deleted)' : ''}`,
      ...(selected ? { bgcolor: opts.primary, font: { size: 11, color: opts.primaryText, family: 'inherit' } } : {}),
    });
  }
  const draft = opts.draftTime ? nearestBucketIndex(opts.draftTime, opts.sortedTimestamps) : null;
  if (draft !== null && draft >= lo && draft <= hi) {
    line(draft, 0.9);
    pin(draft, '+', { hovertext: 'New marker' });
  }
  if (opts.previewIndex !== null && opts.previewIndex !== draft && opts.previewIndex >= lo && opts.previewIndex <= hi) {
    line(opts.previewIndex, 0.35, 1);
  }
  // Top margin the pins need: yshift (4 + 22 per stacked level) plus one pin (~20px: 11px text,
  // 3px padding and a 1.5px border each side) and a little air. 0 when no pin is drawn.
  const levels = Math.max(0, ...stack.values());
  const headroom = levels ? 4 + (levels - 1) * 22 + 24 : 0;
  return { shapes, annotations, headroom };
}
