'use client';

import React, { useEffect, useRef, useState } from 'react';
import { Box, Button, IconButton, Menu, MenuItem, Typography, useTheme } from '@mui/material';
import { MoreVert } from '@mui/icons-material';
import { SIZE, catColor, chartTheme } from '@/lib/charts';
import { MINI, type MiniPath } from './miniature';
import { AiAuthorChip } from '../../comments/CommentAuthor';

const STROKE = { line: 1.5, dot: 4, bar: 10, bars: 0 };
/** With more lines than this they are drawn thinner and lighter, or they read as a tangle. */
const BUSY = 6;

/** What a tile shows: lines, or a drawing of its own. */
interface TileDrawing {
  paths?: MiniPath[];
  body?: React.ReactNode;
  failed: boolean;
}

interface PresetTileProps {
  name: string;
  description?: string | null;
  createdAt: string;
  byAgent: boolean;
  /** Shown after the number of series. */
  detail?: string;
  /** Each series' colour slot, by its index in the preset. */
  colorSlots: Array<number | undefined>;
  /** Reads the drawing. Must be stable: a new function reads again. */
  load: () => Promise<TileDrawing>;
  /** Changes when there is new data to read. */
  refresh: number;
  emptyText: string;
  testId: string;
  noun?: string;
  open: boolean;
  onToggle: () => void;
  onEdit: () => void;
  /** Omitted for someone else's preset. */
  onDelete?: () => void;
}

/** A saved preset drawn small. Click to open or close it full size. */
export function PresetTile({
  name, description, createdAt, byAgent, detail, colorSlots, load, refresh, emptyText, testId, noun = 'graph', open, onToggle, onEdit, onDelete,
}: PresetTileProps) {
  const mode = useTheme().palette.mode === 'dark' ? 'dark' : 'light';
  const theme = chartTheme(mode);
  const tileRef = useRef<HTMLDivElement>(null);
  const [seen, setSeen] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<TileDrawing | null>(null);
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);

  // Loaded once scrolled into view. A collapsed card clips its content, so it loads nothing.
  useEffect(() => {
    if (!tileRef.current) return undefined;
    if (typeof IntersectionObserver === 'undefined') {
      setSeen(true);
      return undefined;
    }
    const observer = new IntersectionObserver((entries) => {
      if (!entries.some((e) => e.isIntersecting)) return;
      setSeen(true);
      observer.disconnect();
    });
    observer.observe(tileRef.current);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!seen) return undefined;
    let stale = false;
    void load().then((next) => {
      if (!stale) setResult(next);
    });
    return () => { stale = true; };
  }, [seen, load, refresh, attempt]);

  const paths = result?.paths ?? [];
  const count = colorSlots.length;
  const note = !result ? 'Loading…' : paths.length > 0 || result.body ? null : result.failed ? 'Could not load' : emptyText;

  return (
    <Box
      ref={tileRef}
      data-testid={testId}
      sx={{
        position: 'relative',
        minWidth: 0,
        bgcolor: open ? theme.selectedBg : theme.paper,
        border: `1px solid ${open ? theme.selectedBorder : theme.divider}`,
        borderRadius: `${SIZE.radius}px`,
        '&:hover': { borderColor: theme.primary },
      }}
    >
      <Box
        component="button"
        type="button"
        aria-pressed={open}
        aria-label={`${name}, ${count} series. ${open ? 'Close' : 'Open'} ${noun}`}
        title={description || name}
        onClick={onToggle}
        sx={{
          display: 'block', width: '100%', p: 0, border: 0, bgcolor: 'transparent', color: 'inherit',
          font: 'inherit', textAlign: 'left', cursor: 'pointer', borderRadius: 'inherit',
          '&:focus-visible': { outline: `2px solid ${theme.primary}`, outlineOffset: 2 },
        }}
      >
        <Box sx={{ display: 'flex', alignItems: 'flex-start', gap: 0.75, pl: 1.5, pr: 5, pt: 1, pb: 0.75 }}>
          <Typography
            component="span"
            sx={{
              // Two lines, always: generated names differ only at the end, and the graphs line up.
              display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden',
              overflowWrap: 'anywhere', height: '2.6em', lineHeight: 1.3,
              fontSize: 12, fontWeight: 600, color: theme.text, minWidth: 0,
            }}
          >
            {name}
          </Typography>
          {byAgent && <AiAuthorChip title="Saved by Ask Perfana for this test run" />}
        </Box>
        <Box sx={{ position: 'relative', height: 92, mx: 1.5 }}>
          {result?.body}
          {/* Inset so a stroke at the very top or bottom is not cut in half. */}
          <Box
            component="svg"
            aria-hidden="true"
            viewBox={`0 0 ${MINI.width} ${MINI.height}`}
            preserveAspectRatio="none"
            sx={{ position: 'absolute', left: 0, top: 4, width: '100%', height: 84, overflow: 'visible' }}
          >
            {paths.map((p) => {
              const color = catColor(colorSlots[p.index] ?? p.index, mode);
              const busy = p.kind === 'line' && paths.length > BUSY;
              return (
                <g key={p.index} opacity={busy ? 0.6 : 1}>
                  {p.area && <path d={p.area} fill={color} fillOpacity={0.15} />}
                  <path
                    d={p.d}
                    fill={p.kind === 'bars' ? color : 'none'}
                    stroke={p.kind === 'bars' ? 'none' : color}
                    strokeWidth={busy ? 1 : STROKE[p.kind]}
                    strokeLinecap={p.kind === 'bar' ? 'butt' : 'round'}
                    strokeLinejoin="round"
                    vectorEffect="non-scaling-stroke"
                  />
                </g>
              );
            })}
          </Box>
          {note && (
            <Typography
              component="span"
              sx={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center', fontSize: 12, color: theme.muted }}
            >
              {note}
            </Typography>
          )}
        </Box>
        <Box sx={{ px: 1.5, pt: 0.75, pb: 1, fontSize: 11, color: theme.muted, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
          {[`${count} series`, detail].filter(Boolean).join(' · ')}
        </Box>
      </Box>
      {note === 'Could not load' && (
        <Button
          size="small"
          onClick={() => { setResult(null); setAttempt((n) => n + 1); }}
          sx={{ position: 'absolute', left: '50%', bottom: 32, transform: 'translateX(-50%)', textTransform: 'none', fontSize: 11 }}
        >
          Try again
        </Button>
      )}
      <IconButton
        size="small"
        aria-label={`Options for ${name}`}
        aria-haspopup="menu"
        onClick={(e) => setAnchor(e.currentTarget)}
        sx={{ position: 'absolute', top: 4, right: 4 }}
      >
        <MoreVert sx={{ fontSize: 18 }} />
      </IconButton>
      <Menu anchorEl={anchor} open={!!anchor} onClose={() => setAnchor(null)}>
        <Box component="li" sx={{ px: 2, pb: 1, fontSize: 12, color: 'text.secondary', maxWidth: 280 }}>
          {description && <Box sx={{ mb: 0.5 }}>{description}</Box>}
          Created {new Date(createdAt).toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' })}
        </Box>
        <MenuItem dense onClick={() => { setAnchor(null); onEdit(); }}>Edit</MenuItem>
        {onDelete && (
          <MenuItem dense onClick={() => { setAnchor(null); onDelete(); }} sx={{ color: 'error.main' }}>
            Delete preset
          </MenuItem>
        )}
      </Menu>
    </Box>
  );
}
