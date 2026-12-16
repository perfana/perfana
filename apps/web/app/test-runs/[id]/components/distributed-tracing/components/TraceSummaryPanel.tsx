'use client';

import { useEffect, useRef, useState } from 'react';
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

interface TraceSummaryPanelProps {
  testRunId: string;
  tracingInstanceId: string;
  serviceName: string;
  scenario: string | null;
  transaction: string | null;
  sampler: string | null;
  // Both are null while a run is queued or running; a running run's window ends now.
  startTime: string | null | undefined;
  endTime: string | null | undefined;
  // From the tracing service's settings; omitted means the server default.
  sampleSize?: number;
  // How many trace bodies are fetched from Tempo at once; omitted means the server default.
  fetchConcurrency?: number;
}

// `forKey` is the selection the result was asked for. A result for another selection is shown as stale.
type State =
  | { status: 'idle' }
  | { status: 'loading' }
  | { status: 'done'; summary: TraceRunSummary; forKey: string }
  | { status: 'error'; message: string; forKey: string };

const ms = (v: number): string => (v >= 1000 ? `${(v / 1000).toFixed(2)} s` : `${Math.round(v)} ms`);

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
  startTime,
  endTime,
  sampleSize,
  fetchConcurrency,
}: TraceSummaryPanelProps) {
  const [state, setState] = useState<State>({ status: 'idle' });
  // Only the latest request may write. Pressing Summarise again replaces the request in flight.
  const seq = useRef(0);
  const controllerRef = useRef<AbortController | null>(null);
  const ready = Boolean(scenario && transaction && startTime);

  // The selection a summary would describe right now.
  const liveKey = JSON.stringify([
    testRunId, tracingInstanceId, serviceName, scenario, transaction, sampler,
    startTime, endTime, sampleSize, fetchConcurrency,
  ]);

  // Leaving the page cancels the request, so its reply is never read.
  useEffect(() => () => controllerRef.current?.abort(), []);

  const summarise = () => {
    if (!scenario || !transaction || !startTime) return;
    const mine = ++seq.current;
    controllerRef.current?.abort();
    const controller = new AbortController();
    controllerRef.current = controller;
    setState({ status: 'loading' });
    summarizeTraces(
      {
        testRunId,
        tracingInstanceId,
        serviceName,
        scenario,
        transaction,
        sampler: sampler || undefined,
        sampleSize,
        fetchConcurrency,
        startTime,
        // a running run has no end yet: its window runs to now
        endTime: endTime || new Date().toISOString(),
      },
      controller.signal,
    )
      .then((summary) => {
        if (mine === seq.current) setState({ status: 'done', summary, forKey: liveKey });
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

      {stale && (
        <Alert severity="info" sx={{ mb: 2 }}>
          The filters have changed since this summary. Summarise again to update it.
        </Alert>
      )}

      {state.status === 'error' && <Alert severity="warning">Trace summary unavailable: {state.message}</Alert>}

      {state.status === 'done' && state.summary.analyzedCount === 0 && (
        <Box>
          <Typography variant="body2" color="text.secondary">No traces found for this request in this run.</Typography>
          {state.summary.warnings?.map((w) => (
            <Typography key={w} variant="caption" color="text.secondary" display="block">{w}</Typography>
          ))}
        </Box>
      )}

      {state.status === 'done' && state.summary.analyzedCount > 0 && (
        <SummaryBody summary={state.summary} />
      )}
    </Box>
  );
}

function SummaryBody({ summary }: { summary: TraceRunSummary }) {
  const d = summary.durationMs;
  return (
    <>
      <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 3, mb: 2 }}>
        <Stat label="Traces" value={summary.analyzedCount === summary.totalCount
          ? `${summary.analyzedCount}`
          : `${summary.analyzedCount} of ${summary.totalCount}`} />
        {d && <Stat label="Duration p50" value={ms(d.p50)} />}
        {d && <Stat label="Duration p95" value={ms(d.p95)} />}
        {/* durations cover every trace the search found; spans and errors cover the analysed sample */}
        {summary.totalCount > summary.analyzedCount && (
          <Typography variant="caption" color="text.secondary" sx={{ alignSelf: 'flex-end' }}>
            Durations: all {summary.totalCount} traces found
          </Typography>
        )}
        {d && <Stat label="Duration max" value={ms(d.max)} />}
        <Stat label="Error spans" value={`${summary.errorSpanCount} (${summary.errorRate.toFixed(1)}%)`} />
      </Box>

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
                <TableCell align="right">Total self</TableCell>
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
                  <TableCell align="right">{ms(s.totalSelfMs)}</TableCell>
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
