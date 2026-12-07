'use client';

import React, { useEffect, useState } from 'react';
import { Button } from '@mui/material';
import { DeleteSweepOutlined } from '@mui/icons-material';
import { chartTheme } from '@/lib/charts';

/**
 * "Clear all" for a chart card's series: two clicks, not a modal. Assembling 17 series is real
 * work to lose, but it is re-addable, so a dialog would cost more than the mistake. The armed
 * state disarms itself after 3s (and on blur) so it cannot sit waiting for a stray click.
 * Renders nothing with no series — there is nothing to clear. Shared by Graphs and Trends.
 */
export function ClearAllSeriesButton({
  count,
  onClear,
  mode,
}: {
  count: number;
  onClear: () => void;
  mode: 'light' | 'dark';
}) {
  const [armed, setArmed] = useState(false);
  // Cleared on unmount: the card lives in a Collapse and gets torn down, and a pending timer
  // would set state on a dead component.
  useEffect(() => {
    if (!armed) return;
    const t = setTimeout(() => setArmed(false), 3000);
    return () => clearTimeout(t);
  }, [armed]);
  if (count === 0) return null;
  const theme = chartTheme(mode);
  return (
    <Button
      size="small"
      variant="text"
      startIcon={<DeleteSweepOutlined sx={{ fontSize: 14 }} />}
      onClick={() => {
        if (armed) {
          onClear();
          setArmed(false);
        } else {
          setArmed(true);
        }
      }}
      onBlur={() => setArmed(false)}
      sx={{
        flexShrink: 0,
        textTransform: 'none',
        fontSize: 11,
        color: armed ? theme.error : undefined,
      }}
    >
      {armed ? `Clear ${count}?` : 'Clear all'}
    </Button>
  );
}
