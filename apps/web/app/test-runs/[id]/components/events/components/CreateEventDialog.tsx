'use client';

import React, { useEffect, useState } from 'react';
import {
  Dialog,
  DialogTitle,
  DialogContent,
  DialogActions,
  Button,
  TextField,
  Box,
  Chip,
  Slider,
  Typography,
  useTheme,
} from '@mui/material';
import {
  ComposedChart, Area, Line, XAxis, YAxis, CartesianGrid, Tooltip, ReferenceLine, ResponsiveContainer, Legend,
} from 'recharts';
import { createEvent } from '@/lib/events';
import { authenticatedFetch } from '@/lib/api';

interface SummaryBucket {
  timeSeconds: number;
  throughput: number;
  avgResponseTime: number;
  errorsPerSecond: number;
}

/**
 * A `datetime-local` value (YYYY-MM-DDTHH:MM) for `date` in the browser's own time zone.
 * `toISOString().slice(0, 16)` gives the UTC wall clock instead, which the field then reads
 * as local time, so the default was off by the user's UTC offset.
 */
export function toDateTimeLocalValue(date: Date, withSeconds = false): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
    + `T${pad(date.getHours())}:${pad(date.getMinutes())}`
    + (withSeconds ? `:${pad(date.getSeconds())}` : '');
}

function formatOffset(totalSeconds: number): string {
  const s = Math.round(totalSeconds);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  return h > 0 ? `${h}h ${m}m ${sec}s` : m > 0 ? `${m}m ${sec}s` : `${sec}s`;
}

interface CreateEventDialogProps {
  open: boolean;
  onClose: () => void;
  systemUnderTest: string;
  testEnvironment: string;
  /** The run's workload. Sent so the event shows on this workload's runs only. */
  workload?: string;
  /** The run's start, ISO. With it the dialog offers a slider across the run. */
  runStart?: string;
  /** The run's end, ISO. Unset while the run is still going, so the slider runs to now. */
  runEnd?: string;
  /** The run's uuid. With it the slider gets the run's throughput chart, as in the analysis time range dialog. */
  testRunId?: string;
  onCreated: () => void;
  showToast: (message: string) => void;
}

export default function CreateEventDialog({
  open,
  onClose,
  systemUnderTest,
  testEnvironment,
  workload,
  runStart,
  runEnd,
  testRunId,
  onCreated,
  showToast,
}: CreateEventDialogProps) {
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [timestamp, setTimestamp] = useState(() => toDateTimeLocalValue(new Date()));
  const [tagInput, setTagInput] = useState('');
  const [tags, setTags] = useState<string[]>([]);
  const [submitting, setSubmitting] = useState(false);

  // Slider across the run, in seconds from its start. A run with no end yet ends at "now", read
  // once per opening so the slider's scale does not shift under the thumb on every render.
  const [openedAt, setOpenedAt] = useState(() => Date.now());
  useEffect(() => { if (open) setOpenedAt(Date.now()); }, [open]);
  const startMs = runStart ? new Date(runStart).getTime() : NaN;
  const endMs = runEnd ? new Date(runEnd).getTime() : openedAt;
  const runSeconds = Math.floor((endMs - startMs) / 1000);
  const showSlider = Number.isFinite(startMs) && runSeconds > 0;
  const offsetSeconds = (new Date(timestamp).getTime() - startMs) / 1000;
  const insideRun = Number.isFinite(offsetSeconds) && offsetSeconds >= 0 && offsetSeconds <= runSeconds;

  // The same series the analysis time range dialog draws. A run with no samples yet (or a
  // failed read) shows the slider alone.
  const theme = useTheme();
  const [buckets, setBuckets] = useState<SummaryBucket[]>([]);
  useEffect(() => {
    if (!open || !testRunId || !showSlider) return;
    let cancelled = false;
    authenticatedFetch(`/test-runs/${testRunId}/summary-timeseries`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { buckets?: SummaryBucket[] } | null) => {
        if (cancelled) return;
        // The endpoint counts bucket seconds from the run start floored to 5 s; shift them onto
        // the slider's own origin so the marker sits over the right bucket.
        const shift = (((startMs % 5000) + 5000) % 5000) / 1000;
        setBuckets((data?.buckets ?? []).map((b) => ({ ...b, timeSeconds: b.timeSeconds - shift })));
      })
      .catch(() => { if (!cancelled) setBuckets([]); });
    return () => { cancelled = true; };
  }, [open, testRunId, showSlider, startMs]);

  const handleSliderChange = (_: Event, value: number | number[]) => {
    setTimestamp(toDateTimeLocalValue(new Date(startMs + (value as number) * 1000), true));
  };

  const handleAddTag = () => {
    const tag = tagInput.trim();
    if (tag && !tags.includes(tag)) {
      setTags([...tags, tag]);
      setTagInput('');
    }
  };

  const handleRemoveTag = (tag: string) => {
    setTags(tags.filter((t) => t !== tag));
  };

  const handleTagKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      handleAddTag();
    }
  };

  const handleSubmit = async () => {
    if (!title.trim()) return;
    setSubmitting(true);

    try {
      await createEvent({
        title: title.trim(),
        description: description.trim() || undefined,
        systemUnderTest,
        testEnvironment,
        workload: workload || undefined,
        timestamp: new Date(timestamp).toISOString(),
        tags: tags.length > 0 ? tags : undefined,
      });

      showToast('Event created');
      onCreated();
      handleClose();
    } catch (err) {
      const msg = err && typeof err === 'object' && 'message' in err
        ? (err as Error).message
        : 'Failed to create event';
      showToast(msg);
    } finally {
      setSubmitting(false);
    }
  };

  const handleClose = () => {
    setTitle('');
    setDescription('');
    setTimestamp(toDateTimeLocalValue(new Date()));
    setTagInput('');
    setTags([]);
    onClose();
  };

  return (
    <Dialog open={open} onClose={handleClose} maxWidth="md" fullWidth>
      <DialogTitle>Create Event</DialogTitle>
      <DialogContent>
        <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2, mt: 1 }}>
          <TextField
            label="Title"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            required
            fullWidth
            autoFocus
            size="small"
          />
          <TextField
            label="Description"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            fullWidth
            multiline
            rows={2}
            size="small"
          />
          <TextField
            label="Timestamp"
            type="datetime-local"
            value={timestamp}
            onChange={(e) => setTimestamp(e.target.value)}
            required
            fullWidth
            size="small"
            slotProps={{ inputLabel: { shrink: true }, htmlInput: { step: 1 } }}
          />
          {showSlider && (
            <Box sx={{ px: 1 }}>
              {buckets.length > 0 && (
                <Box sx={{ height: 180, mb: 1, background: theme.palette.mode === 'dark' ? '#0f172a' : '#f8fafc', borderRadius: 1, p: 1 }}>
                  <ResponsiveContainer width="100%" height="100%">
                    <ComposedChart data={buckets} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke={theme.palette.mode === 'dark' ? '#1e293b' : '#e2e8f0'} />
                      <XAxis
                        dataKey="timeSeconds"
                        type="number"
                        domain={[0, runSeconds]}
                        tickFormatter={formatOffset}
                        tick={{ fontSize: 10, fill: '#94a3b8' }}
                      />
                      <YAxis yAxisId="left" tick={{ fontSize: 10, fill: '#94a3b8' }} />
                      <YAxis yAxisId="right" orientation="right" tick={{ fontSize: 10, fill: '#94a3b8' }} />
                      <Tooltip
                        labelFormatter={(v) => formatOffset(Number(v))}
                        contentStyle={{ background: '#1e293b', border: 'none', borderRadius: 6, fontSize: 12 }}
                        labelStyle={{ color: '#94a3b8' }}
                      />
                      <Legend iconSize={8} wrapperStyle={{ fontSize: 11 }} />
                      <Area yAxisId="left" type="monotone" dataKey="throughput" name="Throughput (tx/s)" fill="rgba(16,185,129,0.15)" stroke="#10b981" strokeWidth={1.5} dot={false} isAnimationActive={false} />
                      <Line yAxisId="right" type="monotone" dataKey="avgResponseTime" name="Avg RT (ms)" stroke="#6366f1" strokeWidth={1.5} dot={false} isAnimationActive={false} />
                      <Area yAxisId="left" type="monotone" dataKey="errorsPerSecond" name="Errors/s" fill="rgba(239,68,68,0.15)" stroke="#ef4444" strokeWidth={1} dot={false} isAnimationActive={false} />
                      {insideRun && (
                        <ReferenceLine yAxisId="left" x={offsetSeconds} stroke="#f59e0b" strokeWidth={2} strokeDasharray="4 3" />
                      )}
                    </ComposedChart>
                  </ResponsiveContainer>
                </Box>
              )}
              <Slider
                value={insideRun ? offsetSeconds : Math.min(Math.max(offsetSeconds || 0, 0), runSeconds)}
                onChange={handleSliderChange}
                min={0}
                max={runSeconds}
                step={1}
                valueLabelDisplay="auto"
                valueLabelFormat={formatOffset}
                aria-label="Event time within the test run"
                getAriaValueText={formatOffset}
              />
              <Box sx={{ display: 'flex', justifyContent: 'space-between' }}>
                <Typography variant="caption" color="text.secondary">Run start</Typography>
                <Typography variant="caption" color={insideRun ? 'text.primary' : 'warning.main'}>
                  {insideRun ? `+${formatOffset(offsetSeconds)} into the run` : 'Outside the test run'}
                </Typography>
                <Typography variant="caption" color="text.secondary">
                  {runEnd ? `Run end (${formatOffset(runSeconds)})` : 'Now'}
                </Typography>
              </Box>
            </Box>
          )}
          <Box>
            <TextField
              label="Tags (press Enter to add)"
              value={tagInput}
              onChange={(e) => setTagInput(e.target.value)}
              onKeyDown={handleTagKeyDown}
              onBlur={handleAddTag}
              fullWidth
              size="small"
            />
            {tags.length > 0 && (
              <Box sx={{ display: 'flex', gap: 0.5, flexWrap: 'wrap', mt: 1 }}>
                {tags.map((tag) => (
                  <Chip key={tag} label={tag} size="small" onDelete={() => handleRemoveTag(tag)} />
                ))}
              </Box>
            )}
          </Box>
        </Box>
      </DialogContent>
      <DialogActions>
        <Button onClick={handleClose} disabled={submitting}>Cancel</Button>
        <Button onClick={handleSubmit} variant="contained" disabled={submitting || !title.trim()}>
          {submitting ? 'Creating...' : 'Create'}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
