'use client';

import { useCallback, useRef, useState } from 'react';
import type { ToastAction } from '../../../types';

/** A preset opened from the gallery, with whatever its ⋯ menu changed since (kept until saved). */
export type OpenPreset<V> = V & {
  id: string;
  /** Takes the full width instead of half. */
  wide: boolean;
};

/** The preset in the editor and how it was when it was loaded or last saved. */
export interface EditedPreset {
  id: string;
  savedKey: string;
}

interface PresetGalleryOptions<P, V> {
  /** The saved presets. One that is gone is neither open nor being edited, so its chart counts as unsaved. */
  presets: P[];
  /** What the editor draws now. */
  editorView: V;
  emptyView: V;
  /** Equal for two views that would be saved the same. */
  viewKey: (view: V) => string;
  viewOfPreset: (preset: P) => V | Promise<V>;
  /** Replaces the editor's chart. Undo calls it later, so it must not read this render's state. */
  showInEditor: (view: V) => void;
  /** Runs before the editor's chart is replaced. */
  onLeaveEditor?: () => void;
  showToast: (message: string, action?: ToastAction) => void;
  /** What the card calls one of its charts. */
  noun?: string;
}

/**
 * The open charts of a card, and the one editor among them. The editor is the card's own data
 * hook, which card links, "Restore view" and `?preset=` all drive; the open charts only read.
 */
export function usePresetGallery<P extends { id: string }, V extends { series: readonly unknown[] }>({
  presets,
  editorView,
  emptyView,
  viewKey,
  viewOfPreset,
  showInEditor,
  onLeaveEditor,
  showToast,
  noun = 'graph',
}: PresetGalleryOptions<P, V>) {
  const [openState, setOpen] = useState<OpenPreset<V>[]>([]);
  const [editorRequested, setEditorRequested] = useState(false);
  const [editingState, setEditingState] = useState<EditedPreset | null>(null);
  const exists = (id: string) => presets.some((p) => p.id === id);
  const open = openState.filter((g) => exists(g.id));
  const editing = editingState && exists(editingState.id) ? editingState : null;
  // A series added from anywhere (another card, a link, a comment's view) brings the editor up.
  const editorOpen = editorRequested || editorView.series.length > 0;
  const dirty = editing ? viewKey(editorView) !== editing.savedKey : editorView.series.length > 0;

  // Loading a preset and saving one both take a request, and the editor can change meanwhile.
  const latest = useRef({ editorView, editing, open, dirty, onLeaveEditor });
  latest.current = { editorView, editing, open, dirty, onLeaveEditor };
  /** Bumped when another chart takes the editor. */
  const chart = useRef(0);
  /** Bumped when a preset that is still loading for the editor is no longer wanted there. */
  const request = useRef(0);
  const setEditing = useCallback((next: EditedPreset | null) => {
    chart.current++;
    request.current++;
    setEditingState(next);
  }, []);

  const openPreset = (id: string, view: V) =>
    setOpen((prev) => (prev.some((g) => g.id === id) ? prev : [...prev, { ...view, id, wide: false }]));

  /** Put another chart in the editor, or close it with null. Unsaved work comes back with Undo. */
  const swapEditor = (next: { view: V; preset?: { id: string; saved: V } } | null) => {
    const { editorView: view, editing: was, dirty: unsaved } = latest.current;
    const previous = { view, editing: was };
    latest.current.onLeaveEditor?.();
    setEditing(next?.preset ? { id: next.preset.id, savedKey: viewKey(next.preset.saved) } : null);
    setEditorRequested(next !== null);
    showInEditor(next?.view ?? emptyView);
    if (!unsaved) return;
    showToast(`The ${noun} was closed with unsaved changes`, {
      label: 'Undo',
      onClick: () => {
        setEditing(previous.editing);
        setEditorRequested(true);
        // The preset may have been closed with it, by "close all".
        if (previous.editing) openPreset(previous.editing.id, previous.view);
        showInEditor(previous.view);
      },
    });
  };

  return {
    noun,
    open,
    editorOpen,
    editing,
    setEditing,
    dirty,
    newGraph: () => swapEditor({ view: emptyView }),
    closeEditor: () => swapEditor(null),
    closeAll: () => {
      request.current++;
      if (editorOpen) swapEditor(null);
      setOpen([]);
    },
    change: (id: string, next: Partial<OpenPreset<V>>) =>
      setOpen((prev) => prev.map((g) => (g.id === id ? { ...g, ...next } : g))),
    toggle: async (preset: P) => {
      if (open.some((g) => g.id === preset.id)) {
        if (editing?.id === preset.id) swapEditor(null);
        setOpen((prev) => prev.filter((g) => g.id !== preset.id));
        return;
      }
      openPreset(preset.id, await viewOfPreset(preset));
    },
    /** False when something else took the editor before the preset had loaded. */
    edit: async (preset: P): Promise<boolean> => {
      const own = ++request.current;
      if (latest.current.editing?.id === preset.id) return true;
      const saved = await viewOfPreset(preset);
      if (request.current !== own) return false;
      const current = latest.current.open.find((g) => g.id === preset.id);
      openPreset(preset.id, saved);
      // What its ⋯ menu changed counts as unsaved, so it can be saved from here.
      swapEditor({ view: current ?? saved, preset: { id: preset.id, saved } });
      return true;
    },
    /** Call as a save begins, and the answer once preset `id` holds what the editor drew then. */
    startSave: () => {
      const view = latest.current.editorView;
      const own = chart.current;
      return (id: string) => {
        const inEditor = chart.current === own;
        if (inEditor) setEditingState({ id, savedKey: viewKey(view) });
        setOpen((prev) =>
          prev.some((g) => g.id === id)
            ? prev.map((g) => (g.id === id ? { ...g, ...view } : g))
            : inEditor ? [...prev, { ...view, id, wide: false }] : prev);
      };
    },
  };
}

export type PresetGalleryState<P extends { id: string }, V extends { series: readonly unknown[] }> =
  ReturnType<typeof usePresetGallery<P, V>>;
