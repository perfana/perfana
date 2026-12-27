'use client';

import React, { useMemo, useState } from 'react';
import { Box, Button, Dialog, DialogActions, DialogContent, DialogTitle, TextField, Typography } from '@mui/material';
import { Add } from '@mui/icons-material';
import { OpenChartMenu, OpenChartMenuItem } from './OpenChartControls';
import type { OpenPreset, PresetGalleryState } from './usePresetGallery';

/** Fewer presets than this are all in view, so there is nothing to filter. */
const FILTER_FROM = 6;

interface GalleryPreset {
  id: string;
  name: string;
  description?: string | null;
}

interface PresetGalleryProps<P extends GalleryPreset, V extends { series: readonly unknown[] }> {
  gallery: PresetGalleryState<P, V>;
  presets: P[];
  loading: boolean;
  isOwn: (preset: P) => boolean;
  onDelete: (id: string) => void;
  /** Omitted where the card has no such action. */
  onDeleteAll?: () => void;
  /** Saves the editor's chart over its preset, once confirmed. */
  onSaveChanges: () => void;
  editorTestId: string;
  toolbar: (state: { anyOpen: boolean; onCloseAll?: () => void }) => React.ReactNode;
  renderOpen: (
    open: OpenPreset<V>,
    preset: P,
    /** `resizable` is false when it is the only chart open, which has the whole width already. */
    actions: { onEdit: () => void; onClose: () => void; onDelete?: () => void; resizable: boolean },
  ) => React.ReactNode;
  renderTile: (
    preset: P,
    actions: { open: boolean; onToggle: () => void; onEdit: () => void; onDelete?: () => void },
  ) => React.ReactNode;
  /** `onSaveChanges` is there only while the user's own preset is being edited. */
  renderEditor: (state: { editing?: P; onClose?: () => void; onSaveChanges?: () => void }) => React.ReactNode;
}

type Confirm = { title: string; text: string; action: string; danger?: boolean; run: () => void };

/**
 * An expanded card's charts: the open ones on top, side by side, and every saved preset as a
 * miniature below. One of the open charts can be in the editor, which is the only place that
 * changes a chart's series, units and title.
 */
export function PresetGallery<P extends GalleryPreset, V extends { series: readonly unknown[] }>({
  gallery, presets, loading, isOwn, onDelete, onDeleteAll, onSaveChanges, editorTestId,
  toolbar, renderOpen, renderTile, renderEditor,
}: PresetGalleryProps<P, V>) {
  const [filter, setFilter] = useState('');
  const [confirm, setConfirm] = useState<Confirm | null>(null);
  const { editorOpen, noun } = gallery;
  const editingId = gallery.editing?.id;

  const byId = useMemo(() => new Map(presets.map((p) => [p.id, p])), [presets]);
  const editing = editingId ? byId.get(editingId) : undefined;
  const ownCount = presets.filter(isOwn).length;
  const hasFilter = presets.length > FILTER_FROM;
  const wanted = hasFilter ? filter.trim().toLowerCase() : '';
  const shown = presets.filter((p) => `${p.name} ${p.description ?? ''}`.toLowerCase().includes(wanted));

  const askDelete = (preset: P) =>
    isOwn(preset)
      ? () => setConfirm({
          title: `Delete ${noun} preset`,
          text: `Are you sure you want to delete the preset "${preset.name}"? This cannot be undone.`,
          action: 'Delete',
          danger: true,
          run: () => onDelete(preset.id),
        })
      : undefined;

  const graphs = gallery.open;
  // With nothing saved there is nothing to pick from, so the empty editor is the starting point.
  const showEditor = editorOpen || (!loading && presets.length === 0);
  const editsOpenGraph = showEditor && graphs.some((g) => g.id === editingId);
  const single = graphs.length + (showEditor && !editsOpenGraph ? 1 : 0) === 1;
  const anyOpen = graphs.length > 0 || showEditor;

  // The editor keeps ONE key and stays mounted, hidden when unused: its series picker is what
  // walks an "Open in …" link, and a remount would lose that walk and the chart. Under a
  // stable key React moves it to the edited graph's place without remounting it.
  const editor = (
    <Box key="editor" data-testid={editorTestId} sx={{ gridColumn: '1 / -1', minWidth: 0, display: showEditor ? 'block' : 'none' }}>
      {renderEditor({
        editing,
        onClose: editorOpen ? gallery.closeEditor : undefined,
        onSaveChanges: editing && isOwn(editing)
          ? () => setConfirm({
              title: 'Save changes',
              text: `This changes the preset "${editing.name}" for everyone who uses it. Reports generated from now on that use it draw the new version.`,
              action: 'Save changes',
              run: onSaveChanges,
            })
          : undefined,
      })}
    </Box>
  );

  return (
    <Box sx={{ pb: 1, display: 'flex', flexDirection: 'column', gap: 2 }}>
      {toolbar({ anyOpen, onCloseAll: graphs.length > 0 || editorOpen ? gallery.closeAll : undefined })}

      <Box
        sx={{
          display: anyOpen ? 'grid' : 'none',
          gridTemplateColumns: { xs: 'minmax(0, 1fr)', lg: 'repeat(2, minmax(0, 1fr))' },
          gap: 2,
          alignItems: 'start',
        }}
      >
        {/* One flat list: React only keeps a moved element mounted among siblings of one list. */}
        {[...(editsOpenGraph ? [] : [null]), ...graphs].map((graph) => {
          if (!graph || (showEditor && graph.id === editingId)) return editor;
          const preset = byId.get(graph.id)!;
          return (
            <Box key={graph.id} sx={{ minWidth: 0, ...(single || graph.wide ? { gridColumn: '1 / -1' } : {}) }}>
              {renderOpen(graph, preset, {
                onEdit: () => gallery.edit(preset),
                onClose: () => gallery.toggle(preset),
                onDelete: askDelete(preset),
                resizable: !single,
              })}
            </Box>
          );
        })}
      </Box>

      <Box component="section" aria-label="Saved presets">
        <Box sx={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 1, mb: 1.5 }}>
          <Typography component="h3" variant="body2" sx={{ fontWeight: 600 }}>
            Saved presets{loading ? '' : ` (${presets.length})`}
          </Typography>
          <Box sx={{ flex: 1 }} />
          {hasFilter && (
            <TextField
              size="small"
              placeholder="Filter presets"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              inputProps={{ 'aria-label': 'Filter presets' }}
              sx={{ width: 200, '& input': { py: 0.625, fontSize: 12 } }}
            />
          )}
          <Button
            size="small"
            variant="outlined"
            startIcon={<Add sx={{ fontSize: 14 }} />}
            onClick={gallery.newGraph}
            sx={{ textTransform: 'none', fontSize: 12 }}
          >
            New {noun}
          </Button>
          {onDeleteAll && ownCount > 0 && (
            <OpenChartMenu name="saved presets">
              <OpenChartMenuItem
                danger
                onClick={() => setConfirm({
                  title: `Delete all my ${noun} presets`,
                  text: `Are you sure you want to delete all ${ownCount} of your ${noun} presets? This cannot be undone.`,
                  action: `Delete all (${ownCount})`,
                  danger: true,
                  run: onDeleteAll,
                })}
              >
                Delete all my presets ({ownCount})
              </OpenChartMenuItem>
            </OpenChartMenu>
          )}
        </Box>
        {!loading && shown.length === 0 && (
          <Typography variant="body2" color="text.secondary">
            {presets.length > 0
              ? 'No preset matches this filter.'
              : `No saved presets yet. Add series to the ${noun} above and choose “Save as preset” to keep it here.`}
          </Typography>
        )}
        <Box
          sx={{
            display: 'grid',
            // A nearly full row stretches to the card's edge; one or two tiles would become banners.
            gridTemplateColumns: `repeat(${shown.length > 2 ? 'auto-fit' : 'auto-fill'}, minmax(min(100%, 240px), 1fr))`,
            gap: 1.5,
          }}
        >
          {shown.map((preset) => (
            <React.Fragment key={preset.id}>
              {renderTile(preset, {
                open: gallery.open.some((g) => g.id === preset.id),
                onToggle: () => gallery.toggle(preset),
                onEdit: () => gallery.edit(preset),
                onDelete: askDelete(preset),
              })}
            </React.Fragment>
          ))}
        </Box>
      </Box>

      <Dialog open={confirm !== null} onClose={() => setConfirm(null)} maxWidth="sm" fullWidth>
        <DialogTitle>{confirm?.title}</DialogTitle>
        <DialogContent><Typography>{confirm?.text}</Typography></DialogContent>
        <DialogActions>
          <Button onClick={() => setConfirm(null)} color="inherit">Cancel</Button>
          <Button
            variant="contained"
            color={confirm?.danger ? 'error' : 'primary'}
            onClick={() => { confirm?.run(); setConfirm(null); }}
          >
            {confirm?.action}
          </Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}
