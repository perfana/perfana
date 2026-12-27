'use client';

import React, { useEffect, useRef, useState } from 'react';
import { Box, MenuItem, TextField, Typography, useTheme } from '@mui/material';
import { PillButton } from '@/components/charts';
import { chartTheme } from '@/lib/charts';
import { toDatetimeLocalValue, fromDatetimeLocalValue } from '@/lib/datetime-local';
import { TIME_RANGE_OPTIONS, type TimeRange, type TimeRangeOption } from '../types';

/** How long a typed date rests before every trend on the card is read again for it. */
const DATE_SETTLE_MS = 500;

function DateField({ label, value, onChange }: { label: string; value: Date; onChange: (date: Date | null) => void }) {
  const [draft, setDraft] = useState<string | null>(null);
  const change = useRef(onChange);
  change.current = onChange;
  useEffect(() => {
    if (draft === null) return;
    const timer = setTimeout(() => {
      change.current(fromDatetimeLocalValue(draft));
      setDraft(null);
    }, DATE_SETTLE_MS);
    return () => clearTimeout(timer);
  }, [draft]);
  return (
    <TextField
      label={label}
      type="datetime-local"
      size="small"
      value={draft ?? toDatetimeLocalValue(value)}
      onChange={(e) => setDraft(e.target.value)}
      InputLabelProps={{ shrink: true }}
    />
  );
}

interface TrendsToolbarProps {
  timeRange: TimeRangeOption;
  onTimeRangeChange: (range: TimeRangeOption) => void;
  customTimeRange: TimeRange;
  onCustomTimeRangeChange: (field: 'from' | 'to', date: Date | null) => void;
  /** Where a relative range ends (the viewed run's end), or null while the run is still going. */
  rangeEnd: Date | null;
  /** Omitted while there is nothing to close. */
  onCloseAll?: () => void;
}

/** What applies to every trend at once, the miniatures included: the time range. */
export function TrendsToolbar({
  timeRange, onTimeRangeChange, customTimeRange, onCustomTimeRangeChange, rangeEnd, onCloseAll,
}: TrendsToolbarProps) {
  const theme = chartTheme(useTheme().palette.mode === 'dark' ? 'dark' : 'light');
  return (
    <Box role="toolbar" aria-label="All trends" sx={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 1.5 }}>
      <TextField
        select
        size="small"
        label="Time range"
        // By label: "Last day" and "Last month" are both value 1.
        value={timeRange.label}
        onChange={(e) => {
          const next = TIME_RANGE_OPTIONS.find((o) => o.label === e.target.value);
          if (next) onTimeRangeChange(next);
        }}
        sx={{ width: 170 }}
      >
        {TIME_RANGE_OPTIONS.map((o) => <MenuItem key={o.label} value={o.label}>{o.label}</MenuItem>)}
      </TextField>
      {timeRange.value === 'custom' ? (
        <>
          <DateField label="From" value={customTimeRange.from} onChange={(d) => onCustomTimeRangeChange('from', d)} />
          <DateField label="To" value={customTimeRange.to} onChange={(d) => onCustomTimeRangeChange('to', d)} />
        </>
      ) : rangeEnd && (
        // A relative range is counted back from this run, not from now: say so, or "Last week"
        // on a run from March reads as the wrong week.
        <Typography variant="caption" color="text.secondary">
          Up to this run ({rangeEnd.toLocaleString(undefined, { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })})
        </Typography>
      )}
      <Box sx={{ flex: 1 }} />
      {onCloseAll && <PillButton theme={theme} onClick={onCloseAll} standalone>close all</PillButton>}
    </Box>
  );
}
