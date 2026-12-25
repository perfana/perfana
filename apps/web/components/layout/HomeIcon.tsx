'use client';

import { Badge } from '@mui/material';
import { Home } from '@mui/icons-material';
import { useAttention, useAttentionRefresh } from '@/hooks/useAttention';

/** The sidebar's Home icon, with the number of items that need the user's attention. */
export function HomeIcon() {
  const { count, enabled } = useAttention();
  useAttentionRefresh(enabled);
  // Nothing instead of 0, which would be hidden but still read out.
  return (
    <Badge
      badgeContent={count || undefined}
      max={99}
      color="error"
      slotProps={{ badge: { 'aria-label': count > 0 ? `${count} need your attention` : undefined } }}
    >
      <Home />
    </Badge>
  );
}
