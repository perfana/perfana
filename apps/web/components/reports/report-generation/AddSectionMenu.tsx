'use client';

import { useEffect, useMemo, useState } from 'react';
import {
  Box,
  Button,
  InputAdornment,
  ListItemText,
  Menu,
  MenuItem,
  TextField,
  Tooltip,
} from '@mui/material';
import {
  Add as AddIcon,
  ArrowDropDown as ArrowDropDownIcon,
  DragIndicator as DragIcon,
  Search as SearchIcon,
} from '@mui/icons-material';
import { useDndContext, useDraggable } from '@dnd-kit/core';
import { REPORT_SECTION_TYPES, type ReportSectionType } from '@/lib/api/reports';
import { SECTION_CONFIG } from './section-config';

export interface AddSectionMenuProps {
  onAdd: (type: ReportSectionType) => void;
  /** At the section cap: the button stays visible, but nothing can be added. */
  disabled?: boolean;
}

/**
 * One section type in the menu. A click adds it to the end of the report; a press and drag carries
 * it into the list, to the position the pointer is over. Only the pointer starts a drag: the
 * keyboard listeners are left out so that Enter and Space keep choosing the item.
 */
function PaletteMenuItem({ type, onPick }: { type: ReportSectionType; onPick: (type: ReportSectionType) => void }) {
  const { setNodeRef, listeners } = useDraggable({ id: `palette:${type}`, data: { paletteType: type } });
  const config = SECTION_CONFIG[type];
  return (
    <MenuItem
      ref={setNodeRef}
      onPointerDown={(e) => listeners?.onPointerDown?.(e)}
      onClick={() => onPick(type)}
      sx={{ cursor: 'grab' }}
    >
      {/* The same grip and badge as the section row in the builder, so a type reads the same in both places. */}
      <DragIcon sx={{ color: 'text.secondary', mr: 1 }} />
      <Box
        sx={{
          width: 36,
          height: 36,
          flexShrink: 0,
          borderRadius: '50%',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          bgcolor: `${config.color}15`,
          color: config.color,
          mr: 1.5,
        }}
      >
        {config.icon}
      </Box>
      <ListItemText primary={config.label} secondary={config.description} />
    </MenuItem>
  );
}

/**
 * The dropdown that adds a section to the report. It lists every section type with its description,
 * filters as you type, and appends the chosen section to the end of the layout. A section can also
 * be dragged from it into the list, to the position it should take.
 */
export function AddSectionMenu({ onAdd, disabled }: AddSectionMenuProps) {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const [search, setSearch] = useState('');

  // Dragging an item out of the menu closes it, so the list it drops into is not under a popover.
  // The menu stays mounted for that: the item being dragged has to remain in the page.
  const { active } = useDndContext();
  const paletteDragging = Boolean(active?.data?.current?.paletteType);
  useEffect(() => {
    if (paletteDragging) {
      setAnchor(null);
      setSearch('');
    }
  }, [paletteDragging]);

  const matches = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return REPORT_SECTION_TYPES;
    return REPORT_SECTION_TYPES.filter((type) => {
      const { label, description } = SECTION_CONFIG[type];
      return label.toLowerCase().includes(q) || description.toLowerCase().includes(q);
    });
  }, [search]);

  const close = () => {
    setAnchor(null);
    setSearch('');
  };

  const addAndClose = (type: ReportSectionType) => {
    onAdd(type);
    close();
  };

  return (
    <>
      {/* span: a disabled button fires no events, so the tooltip needs a live wrapper */}
      <Tooltip title={disabled ? 'Section limit reached' : ''} placement="bottom-start">
        <span style={{ display: 'inline-block' }}>
          <Button
            variant="outlined"
            size="small"
            startIcon={<AddIcon />}
            endIcon={<ArrowDropDownIcon />}
            disabled={disabled}
            aria-haspopup="menu"
            aria-expanded={Boolean(anchor)}
            onClick={(e) => setAnchor(e.currentTarget)}
          >
            Add section
          </Button>
        </span>
      </Tooltip>

      {/* keepMounted: a drag that starts in the menu keeps its source element, even after the menu closes. */}
      <Menu anchorEl={anchor} open={Boolean(anchor)} onClose={close} keepMounted>
        <Box sx={{ px: 1.5, pt: 0.5, pb: 1 }}>
          <TextField
            autoFocus={Boolean(anchor)}
            size="small"
            placeholder="Search sections"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            // Typing inside a Menu otherwise jumps focus to whichever item starts with that
            // letter, which makes the field impossible to use.
            onKeyDown={(e) => e.stopPropagation()}
            InputProps={{
              startAdornment: (
                <InputAdornment position="start">
                  <SearchIcon fontSize="small" />
                </InputAdornment>
              ),
            }}
            sx={{ width: 300 }}
          />
        </Box>
        {matches.map((type) => (
          <PaletteMenuItem key={type} type={type} onPick={addAndClose} />
        ))}
        {matches.length === 0 && (
          <MenuItem disabled>
            <ListItemText primary={`No section matches "${search}"`} />
          </MenuItem>
        )}
      </Menu>
    </>
  );
}
