'use client';

import React, { useState } from 'react';
import { Alert, Button, IconButton, Menu, MenuItem, useTheme } from '@mui/material';
import { Check, Close, MoreVert } from '@mui/icons-material';
import { PillButton } from '@/components/charts';
import { chartTheme } from '@/lib/charts';

/** The buttons in an open chart's header: into the editor, and half or full width. */
export function OpenChartActions({ wide, onResize, onEdit, editTitle = 'Change the series, units and title of this graph' }: {
  wide: boolean;
  onResize?: () => void;
  onEdit: () => void;
  editTitle?: string;
}) {
  const theme = chartTheme(useTheme().palette.mode === 'dark' ? 'dark' : 'light');
  return (
    <>
      <PillButton theme={theme} onClick={onEdit} title={editTitle} standalone>
        edit
      </PillButton>
      {onResize && <PillButton theme={theme} onClick={onResize} standalone>{wide ? 'half width' : 'full width'}</PillButton>}
    </>
  );
}

/** The ⋯ menu, whose items are `children`, and close at the end of an open chart's header. */
export function OpenChartMenu({ name, onClose, children }: { name: string; onClose?: () => void; children: React.ReactNode }) {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  return (
    <>
      <IconButton
        size="small"
        aria-label={`More options for ${name}`}
        aria-haspopup="menu"
        onClick={(e) => setAnchor(e.currentTarget)}
        sx={{ p: 0.25 }}
      >
        <MoreVert sx={{ fontSize: 16 }} />
      </IconButton>
      {onClose && (
        <IconButton size="small" aria-label={`Close ${name}`} onClick={onClose} sx={{ p: 0.25 }}>
          <Close sx={{ fontSize: 16 }} />
        </IconButton>
      )}
      <Menu anchorEl={anchor} open={!!anchor} onClose={() => setAnchor(null)} onClick={() => setAnchor(null)}>
        {children}
      </Menu>
    </>
  );
}

/** One item of the ⋯ menu. `checked` makes it a choice; every label keeps the same indent, ticked or not. */
export const OpenChartMenuItem = React.forwardRef<HTMLLIElement, {
  checked?: boolean;
  /** One of several choices, rather than on or off. */
  radio?: boolean;
  danger?: boolean;
  title?: string;
  onClick: () => void;
  children: React.ReactNode;
}>(function OpenChartMenuItem({ checked, radio, danger, children, ...props }, ref) {
  return (
    <MenuItem
      ref={ref}
      dense
      role={checked === undefined ? 'menuitem' : radio ? 'menuitemradio' : 'menuitemcheckbox'}
      aria-checked={checked}
      sx={danger ? { color: 'error.main' } : undefined}
      {...props}
    >
      <Check aria-hidden="true" sx={{ fontSize: 16, mr: 1, visibility: checked ? 'visible' : 'hidden' }} />
      {children}
    </MenuItem>
  );
});

export function LoadFailedAlert({ onRetry, noun = 'graph' }: { onRetry: () => void; noun?: string }) {
  return (
    <Alert
      severity="warning"
      sx={{ mt: 1 }}
      action={<Button color="inherit" size="small" onClick={onRetry}>Try again</Button>}
    >
      Some of this {noun}&apos;s data could not be loaded.
    </Alert>
  );
}
