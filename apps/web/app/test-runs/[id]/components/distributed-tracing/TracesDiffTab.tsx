'use client';

import { useState, useEffect, useRef, useMemo } from 'react';
import {
  Box,
  Typography,
  Autocomplete,
  TextField,
  Button,
  CircularProgress,
  Alert,
  Chip,
} from '@mui/material';
import { CompareArrows } from '@mui/icons-material';
import { useTheme } from '@mui/material/styles';
import { authenticatedFetch } from '@/lib/api';
import {
  compareTraces,
  type TraceAnalysisResponse,
  type CompareTracesParams,
} from '@/lib/trace-analysis-api';
import TraceAnalysisReport from './TraceAnalysisReport';
import { formatRunOffset } from '@perfana/shared/constants/comment-cards';
import {
  WithinRunWindowsPicker,
  CompareMode,
  RunWindows,
  defaultRunWindows,
  runDurationSeconds,
  windowToIso,
} from '../shared/WithinRunWindowsPicker';
import type { PerfanaEvent } from '@/lib/events';
import { WithinRunRangesPanel } from './components/WithinRunRangesPanel';
import { durationFilterText } from './trace-analysis/utils/duration-filter';
import { RunTraceChart } from './components/RunTraceChart';
import type { TimeWindow, TraceSample } from './components/TraceDurationChart';

const NO_EVENTS: PerfanaEvent[] = [];

const clockOf = (ms: number): string =>
  new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });

/** What the run-vs-run comparison compares, in words, for the result's key. */
const runRangesText = (current: TimeWindow, baseline: TimeWindow | null): string =>
  `this run ${clockOf(current[0])}–${clockOf(current[1])}, baseline ${
    baseline ? `${clockOf(baseline[0])}–${clockOf(baseline[1])}` : 'whole run'
  }`;

interface RelatedTestRun {
  test_run_id: string;
  created_at: string;
  completed: boolean;
  application_release?: string;
  start_time?: string;
  end_time?: string;
  annotations?: string[];
}

/** What the tab shows: the baseline picked, and the last result with the request and baseline it was computed for. */
export interface DiffTabReport {
  baselineTestRunId: string | null;
  /** Set when two time ranges of this run are compared instead of another run. */
  windows: RunWindows | null;
  /** Run mode: each run's compared time range, in epoch ms; null means the whole run. Null in within mode. */
  runRanges: RunRanges | null;
  result: TraceAnalysisResponse | null;
  resultFor: string | null;
}

/** Each run's compared time range in epoch ms, or null for the whole run. */
export type RunRanges = { current: TimeWindow | null; baseline: TimeWindow | null };

/**
 * A comment's saved diff selection, applied when the tab mounts (the card remounts the tab for each
 * restore). The result is not part of it: Compare Traces is what computes one.
 */
export interface DiffRestore {
  compareMode: CompareMode;
  baselineTestRunId: string | null;
  windows: RunWindows | null;
  runRanges: RunRanges | null;
}

interface TracesDiffTabProps {
  testRun: {
    id: string;
    test_run_id: string;
    system_under_test_id: string;
    start_time: string;
    end_time: string;
    test_environment: string;
    workload: string;
    systems_under_test?: {
      name: string;
    };
  };
  tracingInstanceId: string;
  serviceName: string;
  scenario: string;
  transaction: string;
  sampler: string | null;
  /** The Min/Max Duration filter, in milliseconds, applied to both sides. Omitted means no limit on that side. */
  minDurationMs?: number;
  maxDurationMs?: number;
  onSamplerChange?: (sampler: string | null) => void;
  /** Traces analysed per side, from the tracing service's settings. Omitted means the server default. */
  sampleSize?: number;
  /** Trace bodies fetched from Tempo at once, from the same settings. Omitted means the server default. */
  fetchConcurrency?: number;
  /** Span attributes the traces are found by, from the same settings. Omitted means the default names. */
  testRunIdAttribute?: string;
  requestNameAttribute?: string;
  /** Told the baseline and the result on screen, for a comment written on this tab; null on unmount. */
  onDiffStateChange?: (state: DiffTabReport | null) => void;
  /** A saved selection to start from, from a comment's view. Read on mount: the card remounts the tab to apply a new one. */
  restore?: DiffRestore | null;
  /** Where a clicked trace point opens, from the tracing instance; omitted means points are not clickable. */
  traceLink?: (sample: TraceSample) => string | null;
  /** This run's events, drawn as vertical lines. */
  events?: PerfanaEvent[];
}

/**
 * What a comparison is for, in words. Built once when a result lands and again from the live
 * selection, so a result that no longer matches the selection can be told apart from one that does.
 */
function describeComparison(p: {
  serviceName: string;
  scenario: string;
  transaction: string;
  sampler: string | null;
  mode: CompareMode;
  runWindows: RunWindows;
  baselineTestRunId: string | null;
  // The tracing service's sample size: a change to it makes the shown result stale too
  sampleSize?: number;
  // The duration filter in words, null without one
  durations: string | null;
  // Run mode: the time range each run's traces come from, so a range change makes a result stale
  runRanges?: string;
}): string {
  const against = p.mode === 'within'
    ? `${formatRunOffset(p.runWindows.current[0])}–${formatRunOffset(p.runWindows.current[1])} vs ${formatRunOffset(p.runWindows.baseline[0])}–${formatRunOffset(p.runWindows.baseline[1])} of this run`
    : `vs run ${p.baselineTestRunId}${p.runRanges ? ` (${p.runRanges})` : ''}`;
  return `${p.serviceName}: ${[p.scenario, p.transaction, p.sampler].filter(Boolean).join(' / ')} ${against} (${p.sampleSize ?? 'default'} traces${p.durations ? `, only those ${p.durations}` : ''})`;
}

/**
 * TracesDiffTab component for comparing traces between test runs
 */
export default function TracesDiffTab({
  testRun,
  tracingInstanceId,
  serviceName,
  scenario,
  transaction,
  sampler,
  minDurationMs,
  maxDurationMs,
  onSamplerChange,
  sampleSize,
  fetchConcurrency,
  testRunIdAttribute,
  requestNameAttribute,
  onDiffStateChange,
  restore,
  traceLink,
  events = NO_EVENTS,
}: TracesDiffTabProps) {
  // State
  const [relatedTestRuns, setRelatedTestRuns] = useState<RelatedTestRun[]>([]);
  const [selectedBaseline, setSelectedBaseline] = useState<RelatedTestRun | null>(null);
  const [fetchingBaselines, setFetchingBaselines] = useState(false);
  // A restored baseline is looked up once the related runs load; it is not on screen until then.
  const pendingBaselineId = useRef<string | null>(restore?.baselineTestRunId ?? null);
  // 'within' compares two time ranges of this run instead of a baseline run
  const [compareMode, setCompareMode] = useState<CompareMode>(restore?.compareMode ?? 'run');
  const [runWindows, setRunWindows] = useState<RunWindows>(() =>
    restore?.windows ?? defaultRunWindows(runDurationSeconds(testRun.start_time, testRun.end_time))
  );
  const canCompare = compareMode === 'within' || !!selectedBaseline;
  const theme = useTheme();
  // Run mode: each run's compared time range, in epoch ms. Null means the whole run.
  const [runRanges, setRunRanges] = useState<RunRanges>(restore?.runRanges ?? { current: null, baseline: null });
  const runStartMs = Date.parse(testRun.start_time);
  const runEndMs = testRun.end_time ? Date.parse(testRun.end_time) : Date.now();
  const currentRange = runRanges.current;
  const baselineRange = runRanges.baseline;
  const currentWindow = useMemo<TimeWindow>(
    () => currentRange ?? [runStartMs, runEndMs],
    [currentRange, runStartMs, runEndMs],
  );
  const baselineSpan = useMemo<TimeWindow | null>(
    () =>
      selectedBaseline?.start_time && selectedBaseline.end_time
        ? [Date.parse(selectedBaseline.start_time), Date.parse(selectedBaseline.end_time)]
        : null,
    [selectedBaseline],
  );
  const baselineWindow = useMemo<TimeWindow | null>(
    () => baselineRange ?? baselineSpan,
    [baselineRange, baselineSpan],
  );
  const runModeRanges = compareMode === 'run' ? runRangesText(currentWindow, baselineWindow) : undefined;

  const [analysisResult, setAnalysisResult] = useState<TraceAnalysisResponse | null>(null);
  const [resultFor, setResultFor] = useState<string | null>(null);
  const [analyzing, setAnalyzing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const durations = durationFilterText(minDurationMs, maxDurationMs);
  // The selection the result on screen was computed for, and whether the selection has moved on
  // since (a sampler picked above the tab changes no state here, so nothing else would notice).
  const liveFor = describeComparison({
    serviceName,
    scenario,
    transaction,
    sampler: sampler ?? null,
    mode: compareMode,
    runWindows,
    baselineTestRunId: selectedBaseline?.test_run_id ?? null,
    sampleSize,
    durations,
    runRanges: runModeRanges,
  });
  const stale = analysisResult !== null && resultFor !== null && resultFor !== liveFor;

  // Only the latest Compare Traces request may write its result: a mode, range or baseline change
  // while one is out would otherwise show the old reply under the new choice.
  const compareSeq = useRef(0);
  const invalidateCompare = (): void => {
    compareSeq.current++;
    setAnalysisResult(null);
    setAnalyzing(false);
    setError(null); // an error from the previous choice must not read as this one's
  };

  // The tab stays mounted while the service, scenario or transaction changes, so a result computed
  // for the previous one must not survive the switch (a comment would record it under this one).
  // The sampler is left out: a drill-down changes it and then compares again on purpose.
  const scopeKey = `${serviceName}\u0000${scenario}\u0000${transaction}`;
  const lastScope = useRef(scopeKey);
  useEffect(() => {
    if (lastScope.current === scopeKey) return;
    lastScope.current = scopeKey;
    invalidateCompare();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scopeKey]);

  const report = useRef(onDiffStateChange);
  report.current = onDiffStateChange;
  useEffect(() => {
    report.current?.({
      baselineTestRunId: compareMode === 'run' ? (selectedBaseline?.test_run_id ?? null) : null,
      windows: compareMode === 'within' ? runWindows : null,
      runRanges: compareMode === 'run' ? runRanges : null,
      result: analysisResult,
      resultFor,
    });
  }, [compareMode, runWindows, runRanges, selectedBaseline, analysisResult, resultFor]);
  useEffect(() => () => report.current?.(null), []);

  // Track if we should auto-compare after sampler change (drill-down)
  const [pendingDrillDown, setPendingDrillDown] = useState<string | null>(null);

  // Auto-trigger comparison when drill-down completes (sampler prop updated)
  useEffect(() => {
    if (pendingDrillDown && sampler === pendingDrillDown && canCompare) {
      setPendingDrillDown(null);
      // Trigger comparison with the new sampler
      triggerCompare(pendingDrillDown);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sampler, pendingDrillDown, canCompare]);

  // Load related test runs on mount
  useEffect(() => {
    loadRelatedTestRuns();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const loadRelatedTestRuns = async (): Promise<void> => {
    try {
      setFetchingBaselines(true);
      const system = testRun.systems_under_test?.name;
      const environment = testRun.test_environment;
      const workload = testRun.workload;

      let url = `/test-runs/${testRun.test_run_id}/related`;
      if (system && environment && workload) {
        const queryParams = new URLSearchParams({
          system,
          environment,
          workload,
        });
        url += `?${queryParams.toString()}`;
      }

      const response = await authenticatedFetch(url);
      if (response.ok) {
        const data = await response.json();

        // Filter to only include completed test runs with valid timestamps
        const validTestRuns = (data || []).filter(
          (tr: RelatedTestRun) => tr.completed && tr.start_time && tr.end_time
        );

        setRelatedTestRuns(validTestRuns);
        // A restored baseline that is still among the related runs is selected; one that is not is left unselected.
        const wanted = pendingBaselineId.current;
        pendingBaselineId.current = null;
        const match = wanted ? validTestRuns.find((tr: RelatedTestRun) => tr.test_run_id === wanted) : undefined;
        if (match) setSelectedBaseline(match);
      } else {
        console.warn('Failed to fetch related test runs');
        setRelatedTestRuns([]);
      }
    } catch (err) {
      console.error('Failed to fetch related test runs:', err);
      setError(
        err && typeof err === 'object' && 'message' in err
          ? (err as Error).message
          : 'Failed to fetch related test runs'
      );
      setRelatedTestRuns([]);
    } finally {
      setFetchingBaselines(false);
    }
  };

  // Core comparison function that accepts sampler parameter
  const triggerCompare = async (samplerOverride?: string | null): Promise<void> => {
    // Both sides of a within-run comparison are this run, filtered to its two windows.
    let windows: Pick<CompareTracesParams,
      'baselineTestRunId' | 'baselineStartTime' | 'baselineEndTime' | 'currentStartTime' | 'currentEndTime'>;
    if (compareMode === 'within') {
      const baseline = windowToIso(testRun.start_time, runWindows.baseline);
      const current = windowToIso(testRun.start_time, runWindows.current);
      windows = {
        baselineTestRunId: testRun.test_run_id,
        baselineStartTime: baseline.start,
        baselineEndTime: baseline.end,
        currentStartTime: current.start,
        currentEndTime: current.end,
      };
    } else if (selectedBaseline && baselineWindow) {
      windows = {
        baselineTestRunId: selectedBaseline.test_run_id,
        baselineStartTime: new Date(baselineWindow[0]).toISOString(),
        baselineEndTime: new Date(baselineWindow[1]).toISOString(),
        currentStartTime: new Date(currentWindow[0]).toISOString(),
        currentEndTime: new Date(currentWindow[1]).toISOString(),
      };
    } else {
      setError('Please select a baseline test run with valid timestamps');
      return;
    }

    const seq = ++compareSeq.current;
    try {
      setAnalyzing(true);
      setError(null);
      setAnalysisResult(null);

      // Use override if provided, otherwise use prop
      const effectiveSampler = samplerOverride !== undefined ? samplerOverride : sampler;

      const params: CompareTracesParams = {
        currentTestRunId: testRun.test_run_id,
        tracingInstanceId,
        serviceName,
        scenario,
        transaction,
        sampler: effectiveSampler || undefined,
        minDurationMs,
        maxDurationMs,
        sampleSize,
        fetchConcurrency,
        testRunIdAttribute,
        requestNameAttribute,
        ...windows,
      };

      const result = await compareTraces(params);
      if (seq !== compareSeq.current) return;
      setAnalysisResult(result);
      setResultFor(describeComparison({
        serviceName,
        scenario,
        transaction,
        sampler: effectiveSampler ?? null,
        mode: compareMode,
        runWindows,
        baselineTestRunId: windows.baselineTestRunId,
        sampleSize,
        durations,
        runRanges: runModeRanges,
      }));

      if (result.error) {
        setError(result.error);
      }
    } catch (err) {
      if (seq !== compareSeq.current) return;
      console.error('Trace comparison failed:', err);
      setError(
        err && typeof err === 'object' && 'message' in err
          ? (err as Error).message
          : 'Failed to compare traces'
      );
    } finally {
      if (seq === compareSeq.current) setAnalyzing(false);
    }
  };

  // Handler for manual compare button
  const handleCompare = (): void => {
    triggerCompare();
  };

  // Helper function to format test run display text
  const getTestRunDisplayText = (testRun: RelatedTestRun): string => {
    const startTime = testRun.start_time || testRun.created_at;
    const formattedTime = new Date(startTime).toLocaleString('en-US', {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
    return `${testRun.test_run_id} - ${formattedTime}`;
  };

  // Helper function to get test run secondary info
  const getTestRunSecondaryInfo = (testRun: RelatedTestRun): string => {
    const parts = [];

    if (testRun.application_release) {
      parts.push(`Version: ${testRun.application_release}`);
    }

    if (testRun.annotations && testRun.annotations.length > 0) {
      parts.push(`Annotations: ${testRun.annotations.join(', ')}`);
    }

    return parts.join(' • ');
  };

  // Build request name display parts for better visibility
  const requestNameParts = [scenario, transaction];
  if (sampler) {
    requestNameParts.push(sampler);
  }

  // Handler for drilling down into a specific sampler
  const handleDrillDown = (samplerName: string): void => {
    if (onSamplerChange) {
      // Set pending state to trigger auto-compare after prop updates
      setPendingDrillDown(samplerName);
      onSamplerChange(samplerName);
    }
  };

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
      <WithinRunWindowsPicker
        mode={compareMode}
        onModeChange={(m) => {
          setCompareMode(m);
          invalidateCompare();
        }}
        startTime={testRun.start_time}
        endTime={testRun.end_time}
        value={runWindows}
        currentLabel="Current range"
      />
      {compareMode === 'within' && (
        <WithinRunRangesPanel
          testRunId={testRun.test_run_id}
          startTime={testRun.start_time}
          endTime={testRun.end_time}
          transaction={transaction}
          sampler={sampler}
          value={runWindows}
          currentLabel="Current range"
          baselineSamples={analysisResult?.baselineSamples ?? []}
          currentSamples={analysisResult?.currentSamples ?? []}
          traceLink={traceLink}
          events={events}
          onChange={(w) => {
            setRunWindows(w);
            invalidateCompare();
          }}
        />
      )}

      {/* Baseline selector */}
      {compareMode === 'run' && (
        <Box>
          <Autocomplete
            fullWidth
            size="small"
            options={relatedTestRuns}
            getOptionLabel={getTestRunDisplayText}
            value={selectedBaseline}
            onChange={(_event, newValue) => {
              setSelectedBaseline(newValue);
              // A new baseline run has its own timeline: its range goes back to the whole run.
              setRunRanges((r) => ({ ...r, baseline: null }));
              invalidateCompare();
            }}
            loading={fetchingBaselines}
            renderInput={(params) => (
              <TextField
                {...params}
                label="Baseline Test Run"
                helperText={
                  relatedTestRuns.length === 0
                    ? 'No related test runs with valid timestamps available'
                    : selectedBaseline
                    ? `Comparing with: ${selectedBaseline.test_run_id}`
                    : `Select from ${relatedTestRuns.length} available test runs`
                }
                InputProps={{
                  ...params.InputProps,
                  endAdornment: (
                    <>
                      {fetchingBaselines ? <CircularProgress size={20} /> : null}
                      {params.InputProps.endAdornment}
                    </>
                  ),
                }}
              />
            )}
            renderOption={(props, option) => {
              const { key, ...otherProps } = props;
              return (
                <Box component="li" key={key} {...otherProps}>
                  <Box>
                    <Typography variant="body2">{getTestRunDisplayText(option)}</Typography>
                    {getTestRunSecondaryInfo(option) && (
                      <Typography variant="caption" color="text.secondary">
                        {getTestRunSecondaryInfo(option)}
                      </Typography>
                    )}
                  </Box>
                </Box>
              );
            }}
          />
        </Box>
      )}

      {/* Run mode: each run's response times, with its own range slider and its compared traces */}
      {compareMode === 'run' && (
        <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
          <RunTraceChart
            testRunId={testRun.test_run_id}
            startTime={testRun.start_time}
            endTime={testRun.end_time}
            transaction={transaction}
            sampler={sampler}
            label="Current run"
            accent={theme.palette.primary.main}
            samples={analysisResult?.currentSamples ?? []}
            traceLink={traceLink}
            events={events}
            window={currentWindow}
            onWindowChange={(w) => {
              setRunRanges((r) => ({ ...r, current: w }));
              invalidateCompare();
            }}
          />
          {selectedBaseline && baselineWindow && (
            <RunTraceChart
              // Remounted per baseline, so one run's late events cannot land on another's graph.
              key={selectedBaseline.test_run_id}
              testRunId={selectedBaseline.test_run_id}
              startTime={selectedBaseline.start_time ?? testRun.start_time}
              endTime={selectedBaseline.end_time ?? testRun.end_time}
              transaction={transaction}
              sampler={sampler}
              label="Baseline run"
              accent={theme.palette.info.main}
              samples={analysisResult?.baselineSamples ?? []}
              traceLink={traceLink}
              window={baselineWindow}
              onWindowChange={(w) => {
                setRunRanges((r) => ({ ...r, baseline: w }));
                invalidateCompare();
              }}
            />
          )}
        </Box>
      )}

      {/* Comparing info and button */}
      <Box
        sx={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          gap: 2,
        }}
      >
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5, flexWrap: 'wrap' }}>
          <Typography variant="body2" color="text.secondary" sx={{ mr: 0.5 }}>
            Comparing:
          </Typography>
          {requestNameParts.map((part, index) => (
            <Box key={index} sx={{ display: 'flex', alignItems: 'center' }}>
              {index > 0 && (
                <Typography
                  variant="body2"
                  sx={{ mx: 0.5, color: 'text.disabled', fontWeight: 500 }}
                >
                  &gt;
                </Typography>
              )}
              <Chip
                label={part}
                size="small"
                color={index === requestNameParts.length - 1 && sampler ? 'primary' : 'default'}
                sx={{
                  fontFamily: 'monospace',
                  fontSize: '0.75rem',
                  height: 24,
                  '& .MuiChip-label': {
                    px: 1,
                  },
                }}
              />
            </Box>
          ))}
          {!sampler && (
            <Typography
              variant="caption"
              sx={{
                ml: 1,
                px: 1,
                py: 0.25,
                borderRadius: 1,
                backgroundColor: 'info.light',
                color: 'info.contrastText',
                fontSize: '0.65rem',
              }}
            >
              All Requests
            </Typography>
          )}
        </Box>

        <Button
          variant="contained"
          startIcon={analyzing ? <CircularProgress size={18} color="inherit" /> : <CompareArrows />}
          onClick={handleCompare}
          disabled={!canCompare || analyzing}
        >
          {analyzing ? 'Comparing...' : 'Compare Traces'}
        </Button>
      </Box>

      {/* Error display */}
      {error && (
        <Alert severity="error" onClose={() => setError(null)}>
          {error}
        </Alert>
      )}

      {/* Loading state */}
      {analyzing && (
        <Box textAlign="center" py={4}>
          <CircularProgress size={48} />
          <Typography variant="body2" color="text.secondary" sx={{ mt: 2 }}>
            Fetching and analyzing traces...
          </Typography>
          <Typography variant="caption" color="text.secondary">
            This may take a few moments depending on trace volume
          </Typography>
        </Box>
      )}

      {/* Analysis results */}
      {!analyzing && analysisResult && !analysisResult.error && (
        <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
          {stale && (
            <Alert
              severity="warning"
              action={
                <Button color="inherit" size="small" onClick={handleCompare} disabled={!canCompare}>
                  Compare again
                </Button>
              }
            >
              The request, durations or time ranges changed since this comparison. The results below are from the earlier choice.
            </Alert>
          )}
          <Typography variant="caption" color="text.secondary" sx={{ overflowWrap: 'anywhere' }}>
            Showing: {resultFor}
          </Typography>
          <Box sx={{ opacity: stale ? 0.5 : 1, transition: 'opacity 0.2s' }}>
            <TraceAnalysisReport
              analysis={analysisResult}
              onDrillDown={onSamplerChange ? handleDrillDown : undefined}
            />
          </Box>
        </Box>
      )}

      {/* Empty state */}
      {!analyzing && !analysisResult && !error && (
        <Box
          sx={{
            textAlign: 'center',
            py: 6,
            color: 'text.secondary',
            border: '1px dashed',
            borderColor: 'divider',
            borderRadius: 2,
          }}
        >
          <CompareArrows sx={{ fontSize: 48, mb: 1, opacity: 0.5 }} />
          <Typography variant="body1" sx={{ mb: 0.5 }}>
            {compareMode === 'within'
              ? 'Pick the two time ranges and click "Compare Traces"'
              : 'Select a baseline test run and click "Compare Traces"'}
          </Typography>
          <Typography variant="body2">
            The analysis will compare traces for{' '}
            <strong style={{ fontFamily: 'monospace' }}>{requestNameParts.join(' > ')}</strong>
          </Typography>
        </Box>
      )}
    </Box>
  );
}
