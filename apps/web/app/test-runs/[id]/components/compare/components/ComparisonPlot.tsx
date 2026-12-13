'use client';

import React, { useMemo, useState } from 'react';
import { Box, CircularProgress, Typography, useTheme } from '@mui/material';
import type { Config, Data, Layout } from 'plotly.js';
import Plot from '@/components/ResponsivePlot';
import { GraphData, Panel, RelatedTestRun } from '../types/compare.types';
import { TestRun } from '@/types/test-runs';
import { PlotlyGraphDiv, focusTraces } from '@/lib/plotly';
import type { PerfanaEvent } from '@/lib/events';
import { mergeEventShapesIntoIndexedLayout } from '../../shared/event-lines';
import { AnalystChartCard, PillButton, ChartActions, SeriesTable, UnitPicker, useSeriesFocus, type SeriesRow } from '@/components/charts';
import {
  GRAPH_CHART_TYPES,
  MONO,
  SIZE,
  analysisWindowShapes,
  buildTimeSeriesLayout,
  chartTheme,
  chartTypeOf,
  formatBarValue,
  resolveAxes,
  runMean,
  toDisplay,
  traceStyle,
  unitText,
  windowStats,
} from '@/lib/charts';
import type { GraphChartType } from '@/lib/graph-presets';
import { formatRunCount } from '@/lib/control-group-baseline';

interface ComparisonPlotProps {
  metricName: string;
  graphData: GraphData | undefined;
  graphLoading: boolean;
  selectedMetric: Panel | null;
  /** The compared row's own unit. Falls back to the cascade's primary panel. */
  panelUnit?: string;
  testRun: TestRun | null;
  relatedTestRuns: RelatedTestRun[];
  showToast: (message: string) => void;
  /**
   * Set when the baseline is the run's control group. A control group is several runs pooled
   * into one distribution, so it has no series to overlay — only the mean its table cell
   * prints, which is drawn as a flat dashed line across the current run. `mean` is null when
   * the group has no value for this series; the plot then shows the current run alone.
   */
  controlGroup?: { mean: number | null; runCount: number };
  /** The current run's events, placed on its own samples (the baseline ran at another time). */
  events?: PerfanaEvent[];
  /** Owned by the table, so the choice holds across rows and survives a row collapse. */
  showEvents?: boolean;
  onToggleEvents?: () => void;
  /** The chart type, shared by every row like the events switch. See `GRAPH_CHART_TYPES`. */
  chartType: GraphChartType;
  onChartTypeChange: (next: GraphChartType) => void;
}

type Sample = { time: string; value: number; ramp_up?: boolean };

/**
 * The analysis window in sample-index space: `[start, end)` are the in-window samples.
 *
 * The `StatisticsPipeline` bakes `ramp_up = true` onto BOTH the leading start-offset and
 * the trailing end-offset samples — the exact flag the statistics aggregate on — so that
 * is preferred; the offsets are only a fallback for data that carries no flag.
 */
function analysisWindow(samples: Sample[], testRun: TestRun | null): {
  startIndex: number | null;
  endIndex: number | null;
} {
  const n = samples.length;
  if (n === 0) return { startIndex: null, endIndex: null };

  if (samples.some((d) => typeof d.ramp_up === 'boolean')) {
    const first = samples.findIndex((d) => d.ramp_up === false);
    if (first !== -1) {
      let last = first;
      for (let i = n - 1; i >= first; i -= 1) {
        if (samples[i].ramp_up === false) { last = i; break; }
      }
      return { startIndex: first, endIndex: last + 1 };
    }
    return { startIndex: null, endIndex: null };
  }

  if (n < 2 || !testRun?.start_time) return { startIndex: null, endIndex: null };
  const bucketSeconds =
    (new Date(samples[1].time).getTime() - new Date(samples[0].time).getTime()) / 1000;
  if (bucketSeconds <= 0) return { startIndex: null, endIndex: null };

  return {
    startIndex: testRun.analysis_start_offset
      ? Math.min(Math.floor(testRun.analysis_start_offset / bucketSeconds), n - 1)
      : null,
    endIndex: testRun.analysis_end_offset
      ? Math.max(0, n - Math.floor(testRun.analysis_end_offset / bucketSeconds))
      : null,
  };
}

/**
 * Baseline vs current for one metric.
 *
 * **The x axis stays the sample index on purpose.** The two runs happened at different
 * wall-clock times; overlaying them by sample index is what makes them comparable at all,
 * and a time axis would draw them as two disjoint lines with a gap between.
 *
 * `buildAnalysisWindowShapes` and the four-branch unit conversion that used to live in
 * this file are `@/lib/charts` now — the same code the Graphs and Trends cards run.
 */
/** Trace 0 is the baseline, trace 1 the current run — the row ids in `plot.rows`. */
const COMPARE_TRACE_IDS = ['baseline', 'current'];

export default function ComparisonPlot({
  metricName,
  graphData,
  graphLoading,
  selectedMetric,
  panelUnit,
  testRun,
  showToast,
  controlGroup,
  events,
  showEvents = true,
  onToggleEvents,
  chartType,
  onChartTypeChange,
}: ComparisonPlotProps) {
  const hasEvents = (events?.length ?? 0) > 0;
  const againstControlGroup = controlGroup !== undefined;
  const controlGroupMean = controlGroup?.mean ?? null;
  const controlGroupRuns = controlGroup?.runCount ?? 0;
  const mode = useTheme().palette.mode === 'dark' ? 'dark' : 'light';
  const theme = chartTheme(mode);

  const storedUnit = panelUnit ?? selectedMetric?.yAxesFormat;
  // One unit for the whole panel: baseline and current are the same metric, so a per-row
  // override would let them be drawn against two different scales.
  const [unitOverride, setUnitOverride] = useState<string | undefined>(undefined);
  const unit = unitOverride ?? storedUnit;
  const [pickerEl, setPickerEl] = useState<HTMLElement | null>(null);
  const [cursorIndex, setCursorIndex] = useState<number | null>(null);
  // The actions live in the header, outside the plot, so they need a re-render when the
  // graph div appears: a ref alone would leave them permanently disabled.
  const [graphEl, setGraphEl] = useState<PlotlyGraphDiv | null>(null);

  const plot = useMemo(() => {
    if (!graphData) return null;

    const byTime = (a: { time: string }, b: { time: string }) =>
      new Date(a.time).getTime() - new Date(b.time).getTime();
    const current = [...graphData.currentMetrics].sort(byTime) as Sample[];
    const baseline: Sample[] = againstControlGroup
      ? (controlGroupMean !== null && Number.isFinite(controlGroupMean)
          ? current.map((d) => ({ time: d.time, value: controlGroupMean }))
          : [])
      : ([...graphData.baselineMetrics].sort(byTime) as Sample[]);
    const baselineTrace = againstControlGroup
      ? `Control group mean (${formatRunCount(controlGroupRuns)})`
      : `Baseline (${graphData.baselineTestRunId})`;
    const baselineRow = againstControlGroup
      ? `Control group · mean of ${formatRunCount(controlGroupRuns)}`
      : `Baseline · ${graphData.baselineTestRunId}`;

    const all = [...baseline, ...current].map((d) => d.value).filter((v) => Number.isFinite(v));
    const axisInput = [
      {
        id: 'panel',
        unit,
        max: all.length ? Math.max(...all) : undefined,
        min: all.length ? Math.min(...all) : undefined,
      },
    ];
    const { groups } = resolveAxes(axisInput);
    const display = groups[0]?.display ?? { label: unitText(unit), divisor: 1 };

    // The window is read off the CURRENT run; the baseline is overlaid on the same
    // sample-index axis, so drawing its own window too would say the current run's
    // ramp-up belongs to both.
    const { startIndex, endIndex } = analysisWindow(current, testRun);

    const currentName = `Current (${graphData.currentTestRunId})`;
    const summary = chartType === 'summary';

    // One line (or bar, or marker) per run. The baseline keeps its dash on every line form,
    // so it still reads as the reference where the two overlap.
    const line = (samples: Sample[], name: string, isBaseline: boolean) => {
      const style = traceStyle(chartType, isBaseline ? theme.baseline : theme.primary, samples.length);
      return {
        x: samples.map((_, index) => index),
        y: samples.map((d) => toDisplay(d.value, unit, display)),
        name,
        connectgaps: true,
        hoverinfo: 'none' as const,
        ...style,
        ...(isBaseline && style.line ? { line: { ...style.line, dash: SIZE.baselineDash } } : {}),
      };
    };

    // The whole-test mean of each run, one bar apiece, side by side at a single position. A run
    // with no mean keeps its trace with a null value: dropping it would shift the trace indices
    // the row hover highlights by.
    const meanBar = (samples: Sample[], name: string, color: string) => {
      const mean = runMean(samples);
      const value = mean === null ? null : toDisplay(mean, unit, display);
      return {
        x: [0],
        y: [value],
        type: 'bar' as const,
        marker: { color },
        text: [value === null ? '' : formatBarValue(value)],
        textposition: 'outside' as const,
        name,
        hoverinfo: 'none' as const,
      };
    };

    const traces: Array<object> = summary
      ? [meanBar(baseline, baselineTrace, theme.baseline), meanBar(current, currentName, theme.primary)]
      : [line(baseline, baselineTrace, true), line(current, currentName, false)];

    const edgePad = chartType === 'bars' || chartType === 'points' ? 0.5 : 0;
    const baseLayout = buildTimeSeriesLayout({
      theme,
      groups,
      x: summary
        ? { tickvals: [0], ticktext: ['whole test'], range: [-0.5, 0.5] }
        : {
            // Bars and markers sit centred on their index: half a sample of room keeps the outermost ones whole.
            range: [-edgePad, Math.max(current.length, baseline.length, 2) - 1 + edgePad],
          },
      overlay: summary ? undefined : analysisWindowShapes(startIndex, endIndex, current.length, theme),
      height: SIZE.compareHeight,
    });
    // Events belong to the current run, so they are placed on its samples' timestamps.
    // Only events inside the current run's samples: the merge clamps an out-of-range event to
    // the first or last sample, which would draw it at the chart edge as if it happened there.
    const firstMs = current.length ? new Date(current[0].time).getTime() : NaN;
    const lastMs = current.length ? new Date(current[current.length - 1].time).getTime() : NaN;
    const inRun = showEvents && !summary
      ? (events ?? []).filter((e) => {
          const t = new Date(e.timestamp).getTime();
          return t >= firstMs && t <= lastMs;
        })
      : [];
    const shaped = inRun.length
      ? mergeEventShapesIntoIndexedLayout(baseLayout, inRun, current.map((d) => d.time), theme)
      : baseLayout;
    // Bars have no line to name in the plot, so a summary carries its own legend.
    const layout = summary
      ? {
          ...shaped,
          showlegend: true,
          legend: { orientation: 'h', x: 0, y: 1.14, font: { family: MONO, size: SIZE.tickFont, color: theme.muted } },
          margin: { ...((shaped.margin as Record<string, number> | undefined) ?? {}), t: 40 },
        }
      : shaped;

    const windowed = (samples: Sample[]) =>
      samples
        .filter((_, i) => (startIndex === null || i >= startIndex) && (endIndex === null || i < endIndex))
        .map((d) => d.value);

    const rows: SeriesRow[] = [
      {
        id: 'baseline',
        name: baselineRow,
        color: theme.baseline,
        dashed: true,
        unit,
        displayUnit: display.label,
        axis: 'L',
        stats: windowStats(windowed(baseline), unit, display),
        cursor:
          cursorIndex !== null && baseline[cursorIndex]
            ? toDisplay(baseline[cursorIndex].value, unit, display)
            : null,
      },
      {
        id: 'current',
        name: `Current · ${graphData.currentTestRunId}`,
        color: theme.primary,
        unit,
        displayUnit: display.label,
        axis: 'L',
        stats: windowStats(windowed(current), unit, display),
        cursor:
          cursorIndex !== null && current[cursorIndex]
            ? toDisplay(current[cursorIndex].value, unit, display)
            : null,
      },
    ];

    // No modebar: Plotly's own buttons export the live layout, which has no title and no
    // legend. The copy and download actions are in the card header instead (ChartActions).
    const config = { displayModeBar: false, responsive: true };

    return { traces, layout, config, rows, display };
  }, [graphData, unit, testRun, theme, cursorIndex, againstControlGroup, controlGroupMean, controlGroupRuns, showEvents, events, chartType]);

  const { focusId, focusIndex, chartFocusId, onHoverRow } = useSeriesFocus(graphEl, COMPARE_TRACE_IDS);
  const traces = useMemo(() => (plot ? focusTraces(plot.traces, focusIndex) : []), [plot, focusIndex]);

  if (graphLoading) {
    return (
      <Box sx={{ display: 'flex', justifyContent: 'center', alignItems: 'center', gap: 1, py: 4 }}>
        <CircularProgress size={18} />
        <Typography variant="body2" color="text.secondary">
          Loading graph data...
        </Typography>
      </Box>
    );
  }

  if (!plot) {
    return (
      <Box sx={{ textAlign: 'center', py: 3 }}>
        <Typography variant="body2" color="text.secondary">
          No graph data available
        </Typography>
      </Box>
    );
  }

  const chipLabel = `${unitText(unit) || 'none'}${
    plot.display.label && plot.display.label !== unitText(unit) ? ` →${plot.display.label}` : ''
  }`;

  return (
    <>
      <AnalystChartCard
        mode={mode}
        title={metricName}
        subtitle="sample"
        cursor={cursorIndex !== null ? `sample ${cursorIndex}` : ''}
        cursorSeries={chartFocusId ? plot.rows.find((r) => r.id === chartFocusId) : undefined}
        footerNote={againstControlGroup ? 'Applies to control group and current' : 'Applies to baseline and current'}
        actions={
          <>
            {hasEvents && onToggleEvents && chartType !== 'summary' && (
              <PillButton
                theme={theme}
                active={showEvents}
                onClick={onToggleEvents}
                title="Show or hide this run's events on the chart"
                standalone
              >
                events
              </PillButton>
            )}
            <ChartActions graph={graphEl} mode={mode} chartName={metricName} notify={showToast} />
          </>
        }
        headerExtra={
          <Box
            component="button"
            type="button"
            aria-label={`Panel unit for ${metricName}`}
            onClick={(e) => setPickerEl(e.currentTarget)}
            sx={{
              display: 'flex',
              alignItems: 'center',
              gap: 0.4,
              height: 18,
              px: 0.5,
              flexShrink: 0,
              border: `1px solid ${theme.divider}`,
              borderRadius: '4px',
              bgcolor: 'transparent',
              cursor: 'pointer',
              fontFamily: MONO,
              fontSize: 10,
              color: theme.muted,
              '&:hover': { bgcolor: theme.hover },
            }}
          >
            {unitOverride && (
              <Box
                aria-hidden="true"
                sx={{ width: 5, height: 5, borderRadius: '50%', bgcolor: theme.primary }}
              />
            )}
            {chipLabel} ▾
          </Box>
        }
        chartTypes={{
          value: chartType,
          options: GRAPH_CHART_TYPES,
          onChange: (next) => onChartTypeChange(chartTypeOf(next)),
        }}
        table={<SeriesTable rows={plot.rows} mode={mode} onHoverRow={onHoverRow} focusId={focusId} />}
      >
        <Plot
          data={traces as unknown as Data[]}
          layout={plot.layout as unknown as Partial<Layout>}
          config={plot.config as unknown as Partial<Config>}
          style={{ width: '100%', height: `${SIZE.compareHeight}px` }}
          onInitialized={(_fig, gd) => {
            setGraphEl(gd as unknown as PlotlyGraphDiv);
          }}
          onHover={(e) => setCursorIndex(chartType === 'summary' ? null : Number(e.points?.[0]?.x ?? NaN))}
          onUnhover={() => setCursorIndex(null)}
        />
      </AnalystChartCard>

      <UnitPicker
        open={!!pickerEl}
        anchorEl={pickerEl}
        onClose={() => setPickerEl(null)}
        mode={mode}
        title={`Panel unit · ${metricName}`}
        value={unit}
        panelUnit={storedUnit}
        panelSource={selectedMetric?.title}
        onSelect={(unitId) => setUnitOverride(unitId === storedUnit ? undefined : unitId)}
      />
    </>
  );
}
