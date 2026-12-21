'use client';

import { useEffect, useRef, useState } from 'react';
import { Box, Slider, Typography } from '@mui/material';
import { useTheme } from '@mui/material/styles';
import type { Config, Data, Layout } from 'plotly.js';
import Plot from '@/components/ResponsivePlot';
import type { ResponseTimePoint } from '../hooks/useResponseTimeSeries';

/** One trace the analysis used: its id, where it started (epoch ms) and how long it took (ms). */
export interface TraceSample {
  traceId: string;
  startMs: number;
  durationMs: number;
}

/** A time range as epoch milliseconds: [from, to). */
export type TimeWindow = [number, number];

export interface WindowStats {
  count: number;
  avg: number;
  p90: number;
  max: number;
}

/** The samples whose start falls inside the window. */
export function samplesInWindow(samples: TraceSample[], [from, to]: TimeWindow): TraceSample[] {
  return samples.filter((s) => s.startMs >= from && s.startMs < to);
}

/**
 * Avg, p90 (nearest rank, as the API computes it) and max of the samples' durations, or null when
 * there are none. Client-side, so moving the range costs no request.
 */
export function windowStats(samples: TraceSample[]): WindowStats | null {
  if (samples.length === 0) return null;
  const sorted = samples.map((s) => s.durationMs).sort((a, b) => a - b);
  const pick = (p: number) => sorted[Math.min(sorted.length - 1, Math.ceil(p * sorted.length) - 1)] ?? 0;
  const sum = sorted.reduce((acc, d) => acc + d, 0);
  return { count: sorted.length, avg: sum / sorted.length, p90: pick(0.9), max: sorted[sorted.length - 1] ?? 0 };
}

export const formatDurationMs = (v: number): string => (v >= 1000 ? `${(v / 1000).toFixed(2)} s` : `${Math.round(v)} ms`);

const clock = (ms: number): string =>
  new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });

interface TraceDurationChartProps {
  /** The traces of the range last summarised. Empty until a summary has run. */
  samples: TraceSample[];
  /** The request's response times over the run: avg, p90 and max per bucket. */
  responseTimes: ResponseTimePoint[];
  runStartMs: number;
  runEndMs: number;
  /** The range the summary covers. Changing it does not summarise; the caller decides when to. */
  window: TimeWindow;
  onWindowChange: (window: TimeWindow) => void;
  /** Colour of the plotted traces and the shaded range. Defaults to the primary colour. */
  accent?: string;
  /** Legend name of the plotted traces. */
  tracesLabel?: string;
  /**
   * The link a clicked trace opens, or null when there is none. Omitted means points are not
   * clickable at all; given, a point is clickable and hover says so only when it has a link.
   */
  traceLink?: (sample: TraceSample) => string | null;
}

/**
 * The request's response times over the run (avg, p90, max) with each sampled trace plotted at its
 * start time against its duration. The selected range is shaded. A range slider under the plot
 * picks the range; the caller summarises it, which replaces the traces plotted.
 */
export function TraceDurationChart({
  samples,
  responseTimes,
  runStartMs,
  runEndMs,
  window,
  onWindowChange,
  accent,
  tracesLabel = 'Traces in range',
  traceLink,
}: TraceDurationChartProps) {
  const theme = useTheme();
  // Local copy so the plot follows the slider while it is dragged; the caller hears about committed values.
  const [draft, setDraft] = useState<TimeWindow>(window);
  // A drag in progress keeps its draft. On a live run the window's end moves every render, so a parent
  // re-render must not snap the handle back mid-drag.
  const dragging = useRef(false);
  useEffect(() => {
    if (!dragging.current) setDraft(window);
  }, [window]);

  const span = runEndMs - runStartMs;
  const step = Math.max(1000, Math.round(span / 500 / 1000) * 1000);
  const [from, to] = draft;
  // Each marker carries its index into `samples`, so a click resolves the trace it was drawn for.
  const indexed = samples.map((sample, index) => ({ sample, index }));
  const inRange = indexed.filter(({ sample }) => sample.startMs >= from && sample.startMs < to);
  const outside = indexed.filter(({ sample }) => sample.startMs < from || sample.startMs >= to);
  const stats = windowStats(inRange.map(({ sample }) => sample));
  const linkable = traceLink !== undefined;
  const rootRef = useRef<HTMLDivElement>(null);
  const clickHint = linkable ? '<br><i>click to open this trace</i>' : '';

  const series = (label: string, pick: (p: ResponseTimePoint) => number | null, color: string): Data => {
    const points = responseTimes.filter((p) => pick(p) !== null);
    return {
      type: 'scatter',
      mode: 'lines',
      name: label,
      x: points.map((p) => new Date(p.time)),
      y: points.map((p) => pick(p) as number),
      line: { color, width: 2 },
      hovertemplate: `${label} %{y:.0f} ms<extra></extra>`,
    };
  };

  const data: Data[] = [
    series('avg response time', (p) => p.avg, theme.palette.secondary.main),
    series('p90 response time', (p) => p.p90, theme.palette.warning.main),
    series('max response time', (p) => p.max, theme.palette.error.main),
    {
      type: 'scatter',
      mode: 'markers',
      name: 'Other traces',
      x: outside.map(({ sample }) => new Date(sample.startMs)),
      y: outside.map(({ sample }) => sample.durationMs),
      customdata: outside.map(({ index }) => index),
      marker: { size: 5, color: theme.palette.text.disabled, opacity: 0.5 },
      ...(linkable
        ? { hovertemplate: `%{x|%H:%M:%S}<br>%{y:.0f} ms${clickHint}<extra></extra>` }
        : { hoverinfo: 'skip' as const }),
    },
    {
      type: 'scatter',
      mode: 'markers',
      name: tracesLabel,
      x: inRange.map(({ sample }) => new Date(sample.startMs)),
      y: inRange.map(({ sample }) => sample.durationMs),
      customdata: inRange.map(({ index }) => index),
      marker: { size: 6, color: accent ?? theme.palette.primary.main },
      hovertemplate: `%{x|%H:%M:%S}<br>%{y:.0f} ms${clickHint}<extra></extra>`,
    },
  ];

  const shapes: Array<Record<string, unknown>> = [
    {
      type: 'rect',
      xref: 'x',
      yref: 'paper',
      x0: new Date(from),
      x1: new Date(to),
      y0: 0,
      y1: 1,
      fillcolor: accent ?? theme.palette.primary.main,
      opacity: 0.08,
      line: { width: 0 },
      layer: 'below',
    },
  ];

  const layout = {
    height: 240,
    margin: { l: 56, r: 16, t: 28, b: 36 },
    paper_bgcolor: 'rgba(0,0,0,0)',
    plot_bgcolor: 'rgba(0,0,0,0)',
    showlegend: true,
    legend: { orientation: 'h', y: 1.12, x: 0 },
    shapes,
    font: { color: theme.palette.text.secondary, size: 11 },
    xaxis: {
      type: 'date',
      range: [new Date(runStartMs), new Date(runEndMs)],
      tickformat: '%H:%M',
      gridcolor: theme.palette.divider,
    },
    yaxis: { title: { text: 'duration (ms)' }, rangemode: 'tozero', gridcolor: theme.palette.divider },
  };

  // Plotly sets an inline cursor on its drag layer, so the pointer is a CSS rule that overrides it,
  // switched on by an attribute while a linkable trace point is under the mouse.
  const setPointHover = (on: boolean) => {
    rootRef.current?.setAttribute('data-point-hover', on ? 'true' : 'false');
  };

  return (
    <Box
      ref={rootRef}
      sx={{ mb: 2, '&[data-point-hover="true"] .nsewdrag': { cursor: 'pointer !important' } }}
    >
      <Plot
        data={data}
        layout={layout as unknown as Partial<Layout>}
        config={{ displayModeBar: false, responsive: true } as Partial<Config>}
        style={{ width: '100%', height: 240 }}
        useResizeHandler
        onHover={(event) => {
          const index = event.points?.[0]?.customdata;
          const sample = typeof index === 'number' ? samples[index] : undefined;
          // Only a point that opens something gets the pointer: the link can still be null for a trace.
          setPointHover(sample !== undefined && traceLink !== undefined && traceLink(sample) !== null);
        }}
        onUnhover={() => setPointHover(false)}
        onClick={(event) => {
          if (!traceLink) return;
          const index = event.points?.[0]?.customdata;
          const sample = typeof index === 'number' ? samples[index] : undefined;
          const url = sample ? traceLink(sample) : null;
          // A new tab, and no opener: the Grafana page is another origin and needs no handle on this one.
          // `window` is this component's prop (the range), so the global is named explicitly.
          if (url) globalThis.open(url, '_blank', 'noopener,noreferrer');
        }}
      />
      <Slider
        size="small"
        min={runStartMs}
        max={runEndMs}
        step={step}
        disableSwap
        value={draft}
        valueLabelDisplay="auto"
        valueLabelFormat={clock}
        onChange={(_e, v) => {
          dragging.current = true;
          setDraft(v as TimeWindow);
        }}
        onChangeCommitted={(_e, v) => {
          dragging.current = false;
          onWindowChange(v as TimeWindow);
        }}
        getAriaLabel={() => 'Time range'}
        sx={{ mt: 1 }}
      />
      <Typography variant="body2" color="text.secondary">
        {clock(from)} – {clock(to)} · {inRange.length} {inRange.length === 1 ? 'trace' : 'traces'}
        {stats
          ? ` · avg ${formatDurationMs(stats.avg)} · p90 ${formatDurationMs(stats.p90)} · max ${formatDurationMs(stats.max)}`
          : ''}
      </Typography>
    </Box>
  );
}
