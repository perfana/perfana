'use client';

import { useEffect, useState } from 'react';
import { Alert, Box, CircularProgress, Slider, Typography } from '@mui/material';
import { useTheme } from '@mui/material/styles';
import type { Config, Data, Layout } from 'plotly.js';
import { formatRunOffset } from '@perfana/shared/constants/comment-cards';
import type { PerfanaEvent } from '@/lib/events';
import Plot from '@/components/ResponsivePlot';
import {
  runDurationSeconds,
  type RunWindows,
  type SecondRange,
} from '../../shared/WithinRunWindowsPicker';
import { useResponseTimeSeries, type ResponseTimePoint } from '../hooks/useResponseTimeSeries';
import { useTracePointLink } from '../hooks/useTracePointLink';
import { mergeEventsInsidePlot } from '../../shared/event-lines';
import type { TraceSample } from './TraceDurationChart';

interface WithinRunRangesPanelProps {
  testRunId: string;
  startTime: string;
  endTime?: string | null;
  transaction: string;
  sampler: string | null;
  /** The ranges the comparison uses. */
  value: RunWindows;
  /** Fires when a slider is released; the comparison follows the committed ranges. */
  onChange: (windows: RunWindows) => void;
  currentLabel: string;
  /** The traces each range was last compared from. Empty until a comparison has run. */
  baselineSamples: TraceSample[];
  currentSamples: TraceSample[];
  /** Where a clicked trace point opens; omitted means points are not clickable. */
  traceLink?: (sample: TraceSample) => string | null;
  /** This run's events, drawn as vertical lines. */
  events?: PerfanaEvent[];
}

const clock = (startTime: string, offset: number): string =>
  new Date(Date.parse(startTime) + offset * 1000).toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });

/**
 * The request's response-time graph with this run's two ranges shaded, and one slider per range.
 * Dragging moves the shaded bands live; releasing a slider commits the range to the comparison.
 */
export function WithinRunRangesPanel({
  testRunId,
  startTime,
  endTime,
  transaction,
  sampler,
  value,
  onChange,
  currentLabel,
  baselineSamples,
  currentSamples,
  traceLink,
  events,
}: WithinRunRangesPanelProps) {
  const theme = useTheme();
  const duration = runDurationSeconds(startTime, endTime);
  const step = Math.max(1, Math.round(duration / 500));
  const startMs = Date.parse(startTime);
  // Live slider positions; reset whenever the committed ranges change from outside (e.g. the mode toggle).
  const [draft, setDraft] = useState<RunWindows>(value);
  useEffect(() => setDraft(value), [value]);

  const series = useResponseTimeSeries({
    testRunId,
    transactionName: transaction,
    samplerName: sampler || null,
  });

  const at = (offset: number): Date => new Date(startMs + offset * 1000);
  const points: ResponseTimePoint[] = series.status === 'done' ? series.points : [];

  const line = (label: string, pick: (p: ResponseTimePoint) => number | null, color: string): Data => {
    const shown = points.filter((p) => pick(p) !== null);
    return {
      type: 'scatter',
      mode: 'lines',
      name: label,
      x: shown.map((p) => new Date(p.time)),
      y: shown.map((p) => pick(p) as number),
      line: { color, width: 2 },
      hovertemplate: `${label} %{y:.0f} ms<extra></extra>`,
    };
  };

  // Both sides in one list: a marker's customdata is its index in it.
  const { rootRef, pointerSx, clickHint, plotHandlers } = useTracePointLink(
    [...baselineSamples, ...currentSamples],
    traceLink,
  );
  const markers = (label: string, samples: TraceSample[], firstIndex: number, color: string): Data => ({
    type: 'scatter',
    mode: 'markers',
    name: label,
    x: samples.map((s) => new Date(s.startMs)),
    y: samples.map((s) => s.durationMs),
    customdata: samples.map((_s, i) => firstIndex + i),
    marker: { size: 6, color },
    hovertemplate: `${label}<br>%{x|%H:%M:%S}<br>%{y:.0f} ms${clickHint}<extra></extra>`,
  });

  const data: Data[] = [
    line('avg response time', (p) => p.avg, theme.palette.secondary.main),
    line('p90 response time', (p) => p.p90, theme.palette.warning.main),
    line('max response time', (p) => p.max, theme.palette.error.main),
    ...(baselineSamples.length > 0
      ? [markers('Baseline range traces', baselineSamples, 0, theme.palette.secondary.main)]
      : []),
    ...(currentSamples.length > 0
      ? [markers(`${currentLabel} traces`, currentSamples, baselineSamples.length, theme.palette.primary.main)]
      : []),
  ];

  // Baseline in the secondary colour and the compare range in the primary, as the sliders below.
  const band = (range: SecondRange, color: string): Record<string, unknown> => ({
    type: 'rect',
    xref: 'x',
    yref: 'paper',
    x0: at(range[0]),
    x1: at(range[1]),
    y0: 0,
    y1: 1,
    fillcolor: color,
    opacity: 0.14,
    line: { width: 0 },
    layer: 'below',
  });

  const layout = {
    height: 260,
    margin: { l: 56, r: 16, t: 48, b: 36 },
    paper_bgcolor: 'rgba(0,0,0,0)',
    plot_bgcolor: 'rgba(0,0,0,0)',
    showlegend: true,
    // Anchored by its bottom, so a second legend row grows away from the plot.
    legend: { orientation: 'h', y: 1.02, yanchor: 'bottom', x: 0 },
    shapes: [
      band(draft.baseline, theme.palette.secondary.main),
      band(draft.current, theme.palette.primary.main),
    ],
    font: { color: theme.palette.text.secondary, size: 11 },
    xaxis: {
      type: 'date',
      range: [at(0), at(duration)],
      tickformat: '%H:%M',
      gridcolor: theme.palette.divider,
    },
    yaxis: { title: { text: 'duration (ms)' }, rangemode: 'tozero', gridcolor: theme.palette.divider },
  };

  const slider = (key: keyof RunWindows, label: string, color: 'primary' | 'secondary') => {
    const [from, to] = draft[key];
    return (
      <Box>
        <Typography variant="body2" sx={{ mb: 0.5 }}>
          {label}: <strong>{formatRunOffset(from)} – {formatRunOffset(to)}</strong>{' '}
          <Typography component="span" variant="caption" color="text.secondary">
            ({clock(startTime, from)} – {clock(startTime, to)})
          </Typography>
        </Typography>
        <Slider
          size="small"
          color={color}
          min={0}
          max={duration}
          step={step}
          disableSwap
          value={draft[key]}
          valueLabelDisplay="auto"
          valueLabelFormat={formatRunOffset}
          onChange={(_e, v) => setDraft((d) => ({ ...d, [key]: v as SecondRange }))}
          onChangeCommitted={(_e, v) => onChange({ ...draft, [key]: v as SecondRange })}
          getAriaLabel={() => label}
        />
      </Box>
    );
  };

  return (
    <Box ref={rootRef} sx={{ display: 'flex', flexDirection: 'column', gap: 1.5, ...pointerSx }}>
      <Typography variant="body2" color="text.secondary">
        Response times for {sampler ? `${transaction} / ${sampler}` : transaction}. Drag a slider to move its
        shaded band; the comparison uses the released ranges.
      </Typography>
      {series.status === 'loading' && (
        <Box sx={{ height: 260, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
          <CircularProgress size={24} />
        </Box>
      )}
      {series.status === 'error' && (
        <Alert severity="warning">
          Response times unavailable. The ranges can still be set with the sliders.
        </Alert>
      )}
      {series.status !== 'loading' && (
        <Plot
          data={data}
          layout={mergeEventsInsidePlot(layout, events, [startMs, startMs + duration * 1000]) as unknown as Partial<Layout>}
          config={{ displayModeBar: false, responsive: true } as Partial<Config>}
          style={{ width: '100%', height: 260 }}
          useResizeHandler
          {...plotHandlers}
        />
      )}
      {slider('baseline', 'Baseline range', 'secondary')}
      {slider('current', currentLabel, 'primary')}
    </Box>
  );
}
