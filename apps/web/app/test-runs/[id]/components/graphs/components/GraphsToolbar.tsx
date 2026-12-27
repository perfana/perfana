'use client';

import React from 'react';
import { Box, useTheme } from '@mui/material';
import { PillButton } from '@/components/charts';
import { chartTheme } from '@/lib/charts';
import type { TestRun } from '@/types/test-runs';

export const hasAnalysisWindow = (testRun: TestRun | null) =>
  Boolean(testRun?.analysis_start_offset || testRun?.analysis_end_offset);

interface GraphsToolbarProps {
  testRun: TestRun | null;
  rangeOnly: boolean;
  onRangeOnlyChange: (on: boolean) => void;
  hasEvents: boolean;
  showEvents: boolean;
  onShowEventsChange: (on: boolean) => void;
  zoomed: boolean;
  onResetZoom: () => void;
  /** Omitted while there is nothing to close. */
  onCloseAll?: () => void;
}

/** What applies to every open graph at once: the time range, the events and the zoom. */
export function GraphsToolbar({
  testRun,
  rangeOnly,
  onRangeOnlyChange,
  hasEvents,
  showEvents,
  onShowEventsChange,
  zoomed,
  onResetZoom,
  onCloseAll,
}: GraphsToolbarProps) {
  const theme = chartTheme(useTheme().palette.mode === 'dark' ? 'dark' : 'light');
  return (
    <Box role="toolbar" aria-label="All open graphs" sx={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 1 }}>
      {hasAnalysisWindow(testRun) && (
        <PillButton
          theme={theme}
          active={rangeOnly}
          onClick={() => onRangeOnlyChange(!rangeOnly)}
          title="Draw the analysis time range only, with a small margin so the start/end markers stay visible"
          standalone
        >
          analysis range only
        </PillButton>
      )}
      {hasEvents && (
        <PillButton
          theme={theme}
          active={showEvents}
          onClick={() => onShowEventsChange(!showEvents)}
          title="Show or hide this run's events on the open graphs"
          standalone
        >
          events
        </PillButton>
      )}
      {zoomed && (
        <PillButton
          theme={theme}
          onClick={onResetZoom}
          title="Draw the whole run again, at the whole run's resolution (double-clicking a graph does the same)"
          standalone
        >
          reset zoom
        </PillButton>
      )}
      <Box sx={{ flex: 1 }} />
      {onCloseAll && <PillButton theme={theme} onClick={onCloseAll} standalone>close all</PillButton>}
    </Box>
  );
}
