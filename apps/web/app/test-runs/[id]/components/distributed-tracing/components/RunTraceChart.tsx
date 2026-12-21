'use client';

import { Alert, Box, CircularProgress, Typography } from '@mui/material';
import type { PerfanaEvent } from '@/lib/events';
import { useEventsData } from '../../events/hooks';
import { useResponseTimeSeries } from '../hooks/useResponseTimeSeries';
import { TraceDurationChart, type TimeWindow, type TraceSample } from './TraceDurationChart';

interface RunTraceChartProps {
  testRunId: string;
  startTime: string;
  endTime: string;
  transaction: string;
  sampler: string | null;
  /** Names the run on the chart, e.g. "Current run". */
  label: string;
  /** Colour of this run's traces and shaded range, so two runs' charts read apart. */
  accent: string;
  /** The traces the last comparison of this run's window fetched. Empty until one has run. */
  samples: TraceSample[];
  /** The time range of this run that is compared. */
  window: TimeWindow;
  onWindowChange: (window: TimeWindow) => void;
  /** Where a clicked trace point opens; omitted means points are not clickable. */
  traceLink?: (sample: TraceSample) => string | null;
  /** The run's events, drawn as vertical lines. Omitted means the chart loads them for its run. */
  events?: PerfanaEvent[];
}

/**
 * One run's response-time graph for the request, with its traces and a range slider. Used once per
 * run in run-vs-run mode, so the baseline and the current run are each drawn over their own time.
 */
export function RunTraceChart({
  testRunId,
  startTime,
  endTime,
  transaction,
  sampler,
  label,
  accent,
  samples,
  window,
  onWindowChange,
  traceLink,
  events,
}: RunTraceChartProps) {
  const series = useResponseTimeSeries({
    testRunId,
    transactionName: transaction,
    samplerName: sampler || null,
  });
  // An empty id loads nothing: the caller already has this run's events.
  const loaded = useEventsData(events ? '' : testRunId);
  const runStartMs = Date.parse(startTime);
  const runEndMs = endTime ? Date.parse(endTime) : Date.now();

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.5 }}>
      <Typography variant="subtitle2" sx={{ color: accent }}>
        {label}
      </Typography>
      {series.status === 'loading' && (
        <Box sx={{ height: 240, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
          <CircularProgress size={24} />
        </Box>
      )}
      {series.status === 'error' && (
        <Alert severity="warning">
          Response times unavailable. The range and traces still work.
        </Alert>
      )}
      {series.status !== 'loading' && (
        <TraceDurationChart
          samples={samples}
          responseTimes={series.status === 'done' ? series.points : []}
          runStartMs={runStartMs}
          runEndMs={runEndMs}
          window={window}
          onWindowChange={onWindowChange}
          accent={accent}
          tracesLabel={`${label} traces`}
          traceLink={traceLink}
          events={events ?? loaded.events}
        />
      )}
    </Box>
  );
}
