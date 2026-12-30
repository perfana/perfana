'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  Box,
  Button,
  CircularProgress,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableRow,
  Typography,
} from '@mui/material';
import { summarizeTraces, type TraceRunSummary } from '@/lib/trace-analysis-api';
import type { PerfanaEvent } from '@/lib/events';
import { useResponseTimeSeries } from '../hooks/useResponseTimeSeries';
import { durationFilterText } from '../trace-analysis/utils/duration-filter';
import { TraceDurationChart, type TimeWindow, type TraceSample } from './TraceDurationChart';

interface TraceSummaryPanelProps {
  testRunId: string;
  tracingInstanceId: string;
  serviceName: string;
  scenario: string | null;
  transaction: string | null;
  sampler: string | null;
  // The Min/Max Duration filter, in milliseconds. Omitted means no limit on that side.
  minDurationMs?: number;
  maxDurationMs?: number;
  // Both are null while a run is queued or running; a running run's window ends now.
  startTime: string | null | undefined;
  endTime: string | null | undefined;
  // From the tracing service's settings; omitted means the server default.
  sampleSize?: number;
  // How many trace bodies are fetched from Tempo at once; omitted means the server default.
  fetchConcurrency?: number;
  // The span attributes the traces are found by; omitted means the default names.
  testRunIdAttribute?: string;
  requestNameAttribute?: string;
  // The slider range, owned by the parent so the external link can follow it. Omitted means the panel keeps its own.
  window?: TimeWindow | null;
  onWindowChange?: (window: TimeWindow | null) => void;
  // Where a clicked trace point opens. Omitted means points are not clickable.
  traceLink?: (sample: TraceSample) => string | null;
  /** Shown under the graph when there is no traceLink: what to configure to get one. */
  noTraceLinkHint?: string;
  /** This run's events, drawn as vertical lines. */
  events?: PerfanaEvent[];
}

// `forKey` is the selection the result was asked for. A result for another selection is shown as stale.
// `window` is the range that was summarised, so an empty result can say where the nearest trace starts.
type State =
  | { status: 'idle' }
  | { status: 'loading' }
  | { status: 'done'; summary: TraceRunSummary; forKey: string; window: [number, number]; durations: string | null }
  | { status: 'error'; message: string; forKey: string };

const ms = (v: number): string => (v >= 1000 ? `${(v / 1000).toFixed(2)} s` : `${Math.round(v)} ms`);

const clock = (epochMs: number): string =>
  new Date(epochMs).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });

/** The empty-range message, from the API's run-wide hint. Without the hint (an older API) it says only what it knows. */
function emptyMessage(
  runTraces: TraceRunSummary['runTraces'],
  [from, to]: [number, number],
  durations: string | null,
): string {
  // With a duration filter the API counts only matching traces, so every sentence has to say so.
  const matching = durations ? ` ${durations}` : '';
  if (!runTraces) return `No traces${matching} found for this request in this range.`;
  if (runTraces.count === 0) return `This request has no traces${matching} in this run.`;
  const traces = `${runTraces.count} ${runTraces.count === 1 ? 'trace' : 'traces'}${matching}`;
  if (runTraces.nearestStartMs === null) return `No traces in this range. This request has ${traces} in the run.`;
  const near = runTraces.nearestStartMs;
  const where = near < from
    ? `${Math.round((from - near) / 1000)} s before the range starts`
    : near > to
      ? `${Math.round((near - to) / 1000)} s after the range ends`
      : 'inside the range';
  return `No traces in this range. This request has ${traces} in the run; the nearest starts at ${clock(near)}, ${where}.`;
}

/**
 * What this test run's traces show for one request: counts, duration, error rate, where the
 * time goes and the most frequent error spans. No baseline; comparing runs is on Traces Diff.
 * The API is asked only when the user presses Summarise, so changing a filter costs nothing.
 */
export function TraceSummaryPanel({
  testRunId,
  tracingInstanceId,
  serviceName,
  scenario,
  transaction,
  sampler,
  minDurationMs,
  maxDurationMs,
  startTime,
  endTime,
  sampleSize,
  fetchConcurrency,
  testRunIdAttribute,
  requestNameAttribute,
  window: windowProp,
  onWindowChange,
  traceLink,
  noTraceLinkHint,
  events,
}: TraceSummaryPanelProps) {
  const [state, setState] = useState<State>({ status: 'idle' });
  // Only the latest request may write. Pressing Summarise again replaces the request in flight.
  const seq = useRef(0);
  const controllerRef = useRef<AbortController | null>(null);
  const ready = Boolean(scenario && transaction && startTime);
  // The time range the next summary covers. null is the whole run. Picked on the chart's slider.
  // When the parent passes `window`, the parent holds it (the external link reads it too).
  const [localRange, setLocalRange] = useState<TimeWindow | null>(null);
  const controlled = windowProp !== undefined;
  const range = controlled ? windowProp : localRange;
  const setRange = (next: TimeWindow | null) => {
    if (!controlled) setLocalRange(next);
    onWindowChange?.(next);
  };
  // The request's response times over the run. Loaded as the filters change; the chart shows them before any summary.
  const responseSeries = useResponseTimeSeries(
    scenario && transaction && startTime
      ? { testRunId, transactionName: transaction, samplerName: sampler || null }
      : null,
  );
  // The traces of the range last summarised, plotted on the chart. Replaced by each summary; a filter change hides them until then.
  const [plotted, setPlotted] = useState<{ key: string; samples: TraceSample[] } | null>(null);
  const filterKey = JSON.stringify([
    testRunId, tracingInstanceId, serviceName, scenario, transaction, sampler,
    startTime, endTime, sampleSize, fetchConcurrency, minDurationMs, maxDurationMs,
    testRunIdAttribute, requestNameAttribute,
  ]);
  // The selection a summary would describe right now.
  const liveKey = JSON.stringify([filterKey, range]);
  const runStartMs = startTime ? Date.parse(startTime) : NaN;
  const runEndMs = endTime ? Date.parse(endTime) : Date.now();
  const canPlot = Number.isFinite(runStartMs) && Number.isFinite(runEndMs) && runEndMs > runStartMs;
  // The chart's range: the chosen one, or the whole run. Memoised, since the chart resets its draft when it changes.
  const shownRange = useMemo<TimeWindow>(
    () => range ?? [runStartMs, runEndMs],
    [range, runStartMs, runEndMs],
  );

  // Leaving the page cancels the request, so its reply is never read.
  useEffect(() => () => controllerRef.current?.abort(), []);

  const summarise = () => {
    if (!scenario || !transaction || !startTime) return;
    const mine = ++seq.current;
    controllerRef.current?.abort();
    const controller = new AbortController();
    controllerRef.current = controller;
    setState({ status: 'loading' });
    // The chosen range, or the run's own window when none is chosen. A running run has no end yet: its window runs to now.
    const runEnd = endTime || new Date().toISOString();
    const from = range ? new Date(range[0]).toISOString() : startTime;
    const to = range ? new Date(range[1]).toISOString() : runEnd;
    summarizeTraces(
      {
        testRunId,
        tracingInstanceId,
        serviceName,
        scenario,
        transaction,
        sampler: sampler || undefined,
        minDurationMs,
        maxDurationMs,
        sampleSize,
        fetchConcurrency,
        testRunIdAttribute,
        requestNameAttribute,
        startTime: from,
        endTime: to,
        runStartTime: startTime,
        runEndTime: runEnd,
      },
      controller.signal,
    )
      .then((summary) => {
        if (mine !== seq.current) return;
        setState({ status: 'done', summary, forKey: liveKey, window: [Date.parse(from), Date.parse(to)], durations: durationFilterText(minDurationMs, maxDurationMs) });
        // The summarised range's traces replace whatever was plotted before.
        setPlotted({ key: filterKey, samples: summary.samples ?? [] });
      })
      .catch((err: unknown) => {
        if (mine !== seq.current || controller.signal.aborted) return;
        setState({
          status: 'error',
          message: err && typeof err === 'object' && 'message' in err ? (err as Error).message : 'Failed to summarise traces',
          forKey: liveKey,
        });
      });
  };

  if (!ready) {
    return (
      <Typography variant="body2" color="text.secondary" sx={{ mb: 3 }}>
        Choose a scenario and transaction to summarise this run&apos;s traces.
      </Typography>
    );
  }

  const hasResult = state.status === 'done' || state.status === 'error';
  const stale = hasResult && state.forKey !== liveKey;

  return (
    <Box sx={{ border: '1px solid', borderColor: 'divider', borderRadius: 2, p: 2, mb: 3 }}>
      <Box display="flex" alignItems="center" gap={2} sx={{ mb: hasResult || state.status === 'loading' ? 2 : 0 }}>
        <Button
          variant="outlined"
          size="small"
          onClick={summarise}
          disabled={state.status === 'loading'}
        >
          {hasResult ? 'Summarise again' : 'Summarise traces'}
        </Button>
        {state.status === 'idle' && (
          <Typography variant="body2" color="text.secondary">
            Set the filters, then summarise this run&apos;s traces for them.
          </Typography>
        )}
        {state.status === 'loading' && (
          <Box display="flex" alignItems="center" gap={1}>
            <CircularProgress size={16} />
            <Typography variant="body2" color="text.secondary">Summarising traces...</Typography>
          </Box>
        )}
      </Box>

      {canPlot && (responseSeries.status === 'done' || plotted?.key === filterKey) && (
        <Box sx={{ mb: 2 }}>
          <Box display="flex" alignItems="center" gap={2} sx={{ mb: 1 }}>
            <Typography variant="subtitle2">
              {range ? 'Range of this run' : 'Traces over the run'}
            </Typography>
            <Typography variant="caption" color="text.secondary">
              Drag the slider to pick a range, then summarise it.
            </Typography>
            {range && (
              <Button size="small" onClick={() => setRange(null)}>Whole run</Button>
            )}
          </Box>
          <TraceDurationChart
            samples={plotted?.key === filterKey ? plotted.samples : []}
            responseTimes={responseSeries.status === 'done' ? responseSeries.points : []}
            runStartMs={runStartMs}
            runEndMs={runEndMs}
            window={shownRange}
            onWindowChange={(w) => setRange(w[0] <= runStartMs && w[1] >= runEndMs ? null : w)}
            traceLink={traceLink}
            events={events}
          />
          {plotted?.key === filterKey && plotted.samples.length > 0 && (
            <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 0.5 }}>
              Each dot is one analysed trace ({plotted.samples.length}).
              {traceLink ? ' Click a dot to open that trace.' : noTraceLinkHint && ` ${noTraceLinkHint}`}
            </Typography>
          )}
        </Box>
      )}

      {stale && (
        <Alert severity="info" sx={{ mb: 2 }}>
          The filters have changed since this summary. Summarise again to update it.
        </Alert>
      )}

      {state.status === 'error' && <Alert severity="warning">Trace summary unavailable: {state.message}</Alert>}

      {state.status === 'done' && state.summary.analyzedCount === 0 && (
        <Box>
          <Typography variant="body2" color="text.secondary">{emptyMessage(state.summary.runTraces, state.window, state.durations)}</Typography>
          {state.summary.warnings?.map((w) => (
            <Typography key={w} variant="caption" color="text.secondary" display="block">{w}</Typography>
          ))}
        </Box>
      )}

      {state.status === 'done' && state.summary.analyzedCount > 0 && (
        <SummaryBody summary={state.summary} durations={state.durations} />
      )}
    </Box>
  );
}

function SummaryBody({ summary, durations }: { summary: TraceRunSummary; durations: string | null }) {
  const d = summary.durationMs;
  return (
    <>
      {durations && (
        <Typography variant="body2" sx={{ mb: 1 }}>
          Only traces {durations}. The percentiles and the error rate describe that selection, not every request.
        </Typography>
      )}
      <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 3, mb: 2 }}>
        <Stat label="Traces" value={summary.analyzedCount === summary.totalCount
          ? `${summary.analyzedCount}`
          : `${summary.analyzedCount} of ${summary.totalCount}`} />
        {d && <Stat label="Duration avg" value={ms(d.avg)} />}
        {d && <Stat label="Duration p50" value={ms(d.p50)} />}
        {d && <Stat label="Duration p90" value={ms(d.p90)} />}
        {d && <Stat label="Duration p95" value={ms(d.p95)} />}
        {d && <Stat label="Duration max" value={ms(d.max)} />}
        <Stat label="Error spans" value={`${summary.errorSpanCount} (${summary.errorRate.toFixed(1)}%)`} />
      </Box>
      {/* Two samples are in play: durations come from every trace the search found, while spans, errors and the chart's dots come from the analysed ones. Say so in words. */}
      <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
        {summary.totalCount > summary.analyzedCount
          ? `Durations are from all ${summary.totalCount} traces the search found. Spans, errors and the dots on the chart are from the ${summary.analyzedCount} traces analysed.`
          : `Durations, spans, errors and the dots on the chart are all from the ${summary.analyzedCount} traces analysed.`}
      </Typography>

      {summary.topSpans.length > 0 && (
        <>
          <Typography variant="subtitle2" sx={{ mb: 1 }}>Where the time goes</Typography>
          <Table size="small" sx={{ mb: 2 }}>
            <TableHead>
              <TableRow>
                <TableCell>Span</TableCell>
                <TableCell>Service</TableCell>
                <TableCell align="right">Calls</TableCell>
                <TableCell align="right">Avg self</TableCell>
                <TableCell align="right">Errors</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {summary.topSpans.map((s) => (
                <TableRow key={`${s.serviceName}::${s.spanName}`}>
                  <TableCell sx={{ overflowWrap: 'anywhere' }}>{s.spanName}</TableCell>
                  <TableCell>{s.serviceName}</TableCell>
                  <TableCell align="right">{s.callCount}</TableCell>
                  <TableCell align="right">{ms(s.avgSelfMs)}</TableCell>
                  <TableCell align="right">{s.errorCount}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </>
      )}

      {summary.topErrors.length > 0 && (
        <>
          <Typography variant="subtitle2" sx={{ mb: 1 }}>Most frequent errors</Typography>
          {summary.topErrors.map((e) => (
            <Typography key={e.spanName} variant="body2" sx={{ overflowWrap: 'anywhere' }}>
              {e.spanName}: {e.count}
            </Typography>
          ))}
        </>
      )}

      {summary.warnings?.map((w) => (
        <Typography key={w} variant="caption" color="text.secondary" display="block" sx={{ mt: 1 }}>{w}</Typography>
      ))}
    </>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <Box>
      <Typography variant="caption" color="text.secondary" display="block">{label}</Typography>
      <Typography variant="body1" sx={{ fontWeight: 600 }}>{value}</Typography>
    </Box>
  );
}
