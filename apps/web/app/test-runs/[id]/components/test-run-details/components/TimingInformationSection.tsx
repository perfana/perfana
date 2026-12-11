'use client';

import { useState, useEffect, useCallback, useRef } from 'react';
import { Box, Typography, Divider, Button, CircularProgress, TextField, Alert, useTheme } from '@mui/material';
import { Timeline, Edit } from '@mui/icons-material';
import { TestRun } from '@/types/test-runs';
import { authenticatedFetch } from '@/lib/api';
import { formatDuration } from '../utils/test-run-formatters';
import { AnalysisTimeRangeDialog } from './AnalysisTimeRangeDialog';
import { purgeNotice } from '@/lib/retention';
import { useTestRunChange } from '../../../hooks/useTestRunChange';

interface SummaryTimeseriesResponse {
  duration: number;
  bucketSizeSeconds: number;
  buckets: { timeSeconds: number; throughput: number; avgResponseTime: number; errorsPerSecond: number }[];
}

interface TimingInformationSectionProps {
  testRun: TestRun;
  onTestRunUpdate?: (updatedTestRun: TestRun) => void;
  showToast?: (message: string) => void;
}

/** ISO timestamp -> the browser-local `YYYY-MM-DDTHH:mm:ss` a datetime-local input takes. */
function toLocalInput(iso?: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 19);
}

export function TimingInformationSection({ testRun, onTestRunUpdate, showToast }: TimingInformationSectionProps) {
  const theme = useTheme();
  const isDark = theme.palette.mode === 'dark';

  const [timeseriesData, setTimeseriesData] = useState<SummaryTimeseriesResponse | null>(null);
  const [timeseriesLoading, setTimeseriesLoading] = useState(false);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editingTimes, setEditingTimes] = useState(false);
  const [startInput, setStartInput] = useState('');
  const [endInput, setEndInput] = useState('');
  const [savingTimes, setSavingTimes] = useState(false);
  const [timesError, setTimesError] = useState<string | null>(null);

  const startEditingTimes = () => {
    setStartInput(toLocalInput(testRun.start_time));
    setEndInput(toLocalInput(testRun.end_time));
    setTimesError(null);
    setEditingTimes(true);
  };

  const saveTimes = async () => {
    // A datetime-local value parses as local time, which is what the inputs show. Compare
    // parsed times, not strings: the browser rewrites `HH:mm:00` as `HH:mm`.
    const changed = (input: string, iso?: string | null) =>
      new Date(input).getTime() !== new Date(toLocalInput(iso)).getTime();
    const body: { startTime?: string; endTime?: string } = {};
    if (changed(startInput, testRun.start_time)) body.startTime = new Date(startInput).toISOString();
    if (changed(endInput, testRun.end_time)) body.endTime = new Date(endInput).toISOString();
    if (!body.startTime && !body.endTime) {
      setEditingTimes(false);
      return;
    }
    if (new Date(startInput).getTime() >= new Date(endInput).getTime()) {
      setTimesError('Start time must be before end time');
      return;
    }
    setSavingTimes(true);
    setTimesError(null);
    try {
      const res = await authenticatedFetch(`/test-runs/${testRun.id}/time-range`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => null);
        setTimesError(err?.message ?? `Failed to update times (${res.status})`);
        return;
      }
      onTestRunUpdate?.(await res.json());
      setEditingTimes(false);
      showToast?.('Test run times updated — metrics are being re-collected and re-analysed');
    } catch {
      setTimesError('Failed to update times');
    } finally {
      setSavingTimes(false);
    }
  };

  // Only the latest run's answer may land: a reply for a run navigated away from is dropped.
  const timeseriesRunId = useRef(testRun.id);
  timeseriesRunId.current = testRun.id;

  // A silent fetch (a live run moved) keeps the chart data and the button on screen until the reply lands.
  const fetchTimeseries = useCallback(async (silent: boolean) => {
    const runId = testRun.id;
    if (!silent) setTimeseriesLoading(true);
    try {
      const res = await authenticatedFetch(`/test-runs/${runId}/summary-timeseries`);
      const data: SummaryTimeseriesResponse | null = res.ok ? await res.json() : null;
      if (runId === timeseriesRunId.current && (res.ok || !silent)) setTimeseriesData(data);
    } catch {
      if (runId === timeseriesRunId.current && !silent) setTimeseriesData(null);
    } finally {
      if (!silent) setTimeseriesLoading(false);
    }
  }, [testRun.id]);

  useEffect(() => {
    if (!testRun.completed) return;
    fetchTimeseries(false);
  }, [fetchTimeseries, testRun.completed]);

  // Data is held only once the run has completed, so the completed flip (handled by the effect above)
  // does not also refetch here.
  useTestRunChange(testRun, () => {
    if (testRun.completed && timeseriesData) fetchTimeseries(true);
  });

  const startOffset = testRun.analysis_start_offset ?? 0;
  const endOffset   = testRun.analysis_end_offset ?? 0;
  const duration    = testRun.duration ?? 0;
  const effectiveEnd = duration - endOffset;
  const effectiveDuration = effectiveEnd - startOffset;

  // formatDuration(0) returns "N/A" which is wrong for a zero start offset
  const formatOffset = (seconds: number) => seconds === 0 ? '0s' : formatDuration(seconds);

  // A purged run's window and times are frozen: the API refuses both edits with a 409.
  const purged = purgeNotice(testRun) !== null;
  const showButton = testRun.completed && !purged && !timeseriesLoading && timeseriesData !== null;

  return (
    <Box sx={{
      p: 3,
      backgroundColor: isDark ? 'rgba(76, 175, 80, 0.04)' : 'rgba(255, 255, 255, 0.7)',
      backdropFilter: 'blur(10px)',
      border: isDark ? '1px solid rgba(76, 175, 80, 0.15)' : '1px solid rgba(76, 175, 80, 0.08)',
      borderRadius: 3,
      borderLeft: '4px solid',
      borderLeftColor: isDark ? '#81c784' : '#4caf50',
      boxShadow: isDark ? '0 2px 8px rgba(0, 0, 0, 0.2)' : '0 2px 8px rgba(0, 0, 0, 0.04)',
      transition: 'all 0.2s ease',
      '&:hover': {
        boxShadow: isDark ? '0 4px 12px rgba(0, 0, 0, 0.3)' : '0 4px 12px rgba(0, 0, 0, 0.08)',
        borderLeftColor: isDark ? '#a5d6a7' : '#388e3c',
      }
    }}>
      <Typography variant="overline" sx={{ display: 'block', fontSize: '0.875rem', fontWeight: 700, letterSpacing: '0.5px', color: '#4caf50', mb: 2.5 }}>
        Timing Information
      </Typography>

      {/* Total Duration */}
      <Box sx={{ mb: 2.5 }}>
        <Typography variant="caption" sx={{ display: 'block', fontSize: '0.75rem', fontWeight: 500, letterSpacing: '0.5px', textTransform: 'uppercase', color: 'text.secondary', mb: 0.75, opacity: 0.8 }}>
          Total Duration
        </Typography>
        <Typography variant="h6" sx={{ fontSize: '1.5rem', fontWeight: 700, color: 'text.primary', lineHeight: 1, fontFamily: '"SF Mono", "Monaco", monospace' }}>
          {formatDuration(testRun.duration)}
        </Typography>
      </Box>

      {/* Analysis Window */}
      <Box sx={{ mb: 2.5 }}>
        <Typography variant="caption" sx={{ display: 'block', fontSize: '0.75rem', fontWeight: 500, letterSpacing: '0.5px', textTransform: 'uppercase', color: 'text.secondary', mb: 0.75, opacity: 0.8 }}>
          Analysis Window
        </Typography>
        <Typography variant="body2" sx={{ fontSize: '0.9375rem', fontWeight: 600, color: 'text.primary', lineHeight: 1.4 }}>
          {formatOffset(startOffset)} → {formatOffset(effectiveEnd)}
          <Typography component="span" variant="caption" sx={{ ml: 1, color: 'text.secondary', fontWeight: 400 }}>
            ({formatDuration(Math.max(0, effectiveDuration))} effective)
          </Typography>
        </Typography>
        <Box sx={{ mt: 0.75 }}>
          {timeseriesLoading ? (
            <CircularProgress size={14} sx={{ mt: 0.25 }} />
          ) : showButton ? (
            <Button
              size="small"
              variant="outlined"
              startIcon={<Timeline sx={{ fontSize: 14 }} />}
              onClick={() => setDialogOpen(true)}
              sx={{ fontSize: '0.75rem', py: 0.25, px: 1, borderRadius: 1.5, borderColor: 'primary.main', color: 'primary.main', textTransform: 'none' }}
            >
              Change analysis time range
            </Button>
          ) : null}
        </Box>
      </Box>

      <Divider sx={{ my: 2, opacity: 0.4 }} />

      {editingTimes ? (
        <Box>
          <TextField
            label="Start time"
            type="datetime-local"
            size="small"
            fullWidth
            value={startInput}
            onChange={(e) => setStartInput(e.target.value)}
            inputProps={{ step: 1 }}
            InputLabelProps={{ shrink: true }}
            sx={{ mb: 2 }}
          />
          <TextField
            label="End time"
            type="datetime-local"
            size="small"
            fullWidth
            value={endInput}
            onChange={(e) => setEndInput(e.target.value)}
            inputProps={{ step: 1 }}
            InputLabelProps={{ shrink: true }}
          />
          <Typography variant="caption" sx={{ display: 'block', mt: 1, color: 'text.secondary' }}>
            Saving re-collects all metrics for the new window and re-runs statistics, SLO checks and anomaly detection.
          </Typography>
          {timesError && <Alert severity="error" sx={{ mt: 1 }}>{timesError}</Alert>}
          <Box sx={{ display: 'flex', gap: 1, mt: 1.5 }}>
            <Button size="small" variant="contained" onClick={saveTimes} disabled={savingTimes || !startInput || !endInput} sx={{ textTransform: 'none' }}>
              {savingTimes ? <CircularProgress size={14} /> : 'Save'}
            </Button>
            <Button size="small" onClick={() => setEditingTimes(false)} disabled={savingTimes} sx={{ textTransform: 'none' }}>
              Cancel
            </Button>
          </Box>
        </Box>
      ) : (
        <>
          {/* Start Time */}
          <Box sx={{ mb: 2.5 }}>
            <Typography variant="caption" sx={{ display: 'block', fontSize: '0.75rem', fontWeight: 500, letterSpacing: '0.5px', textTransform: 'uppercase', color: 'text.secondary', mb: 0.75, opacity: 0.8 }}>
              Start Time
            </Typography>
            <Typography variant="body2" sx={{ fontSize: '0.9375rem', fontWeight: 600, color: 'text.primary', lineHeight: 1.4 }}>
              {testRun.start_time ? new Date(testRun.start_time).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'medium' }) : <span style={{ fontStyle: 'italic', opacity: 0.5 }}>Not available</span>}
            </Typography>
          </Box>

          {/* End Time */}
          <Box>
            <Typography variant="caption" sx={{ display: 'block', fontSize: '0.75rem', fontWeight: 500, letterSpacing: '0.5px', textTransform: 'uppercase', color: 'text.secondary', mb: 0.75, opacity: 0.8 }}>
              End Time
            </Typography>
            <Typography variant="body2" sx={{ fontSize: '0.9375rem', fontWeight: 600, color: 'text.primary', lineHeight: 1.4 }}>
              {testRun.end_time ? new Date(testRun.end_time).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'medium' }) : <span style={{ fontStyle: 'italic', opacity: 0.5 }}>Not available</span>}
            </Typography>
          </Box>
          {testRun.completed && !purged && (
            <Button
              size="small"
              variant="outlined"
              startIcon={<Edit sx={{ fontSize: 14 }} />}
              onClick={startEditingTimes}
              sx={{ mt: 1.5, fontSize: '0.75rem', py: 0.25, px: 1, borderRadius: 1.5, textTransform: 'none' }}
            >
              Change start / end time
            </Button>
          )}
        </>
      )}

      {dialogOpen && timeseriesData && (
        <AnalysisTimeRangeDialog
          open={dialogOpen}
          testRun={testRun}
          timeseriesData={timeseriesData}
          onClose={() => setDialogOpen(false)}
          onSaved={(updated) => {
            onTestRunUpdate?.(updated);
            setDialogOpen(false);
            showToast?.('Analysis time range updated — re-analysis enqueued');
          }}
        />
      )}
    </Box>
  );
}
