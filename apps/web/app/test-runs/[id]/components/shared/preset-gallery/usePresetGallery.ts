'use client';

import { useState } from 'react';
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
  editorView,
  emptyView,
  viewKey,
  viewOfPreset,
  showInEditor,
  onLeaveEditor,
  showToast,
  noun = 'graph',
}: PresetGalleryOptions<P, V>) {
  const [open, setOpen] = useState<OpenPreset<V>[]>([]);
  const [editorRequested, setEditorRequested] = useState(false);
  const [editing, setEditing] = useState<EditedPreset | null>(null);
  // A series added from anywhere (another card, a link, a comment's view) brings the editor up.
  const editorOpen = editorRequested || editorView.series.length > 0;
  const dirty = editing ? viewKey(editorView) !== editing.savedKey : editorView.series.length > 0;

  const openPreset = (id: string, view: V) =>
    setOpen((prev) => (prev.some((g) => g.id === id) ? prev : [...prev, { ...view, id, wide: false }]));

  /** Put another chart in the editor, or close it with null. Unsaved work comes back with Undo. */
  const swapEditor = (next: { view: V; preset?: { id: string; saved: V } } | null) => {
    const previous = { view: editorView, editing };
    onLeaveEditor?.();
    setEditing(next?.preset ? { id: next.preset.id, savedKey: viewKey(next.preset.saved) } : null);
    setEditorRequested(next !== null);
    showInEditor(next?.view ?? emptyView);
    if (!dirty) return;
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
    edit: async (preset: P) => {
      if (editing?.id === preset.id) return;
      const current = open.find((g) => g.id === preset.id);
      const saved = await viewOfPreset(preset);
      openPreset(preset.id, saved);
      // What its ⋯ menu changed counts as unsaved, so it can be saved from here.
      swapEditor({ view: current ?? saved, preset: { id: preset.id, saved } });
    },
    /** The editor's chart is now what preset `id` holds. */
    markSaved: (id: string) => {
      setEditing({ id, savedKey: viewKey(editorView) });
      setOpen((prev) =>
        prev.some((g) => g.id === id)
          ? prev.map((g) => (g.id === id ? { ...g, ...editorView } : g))
          : [...prev, { ...editorView, id, wide: false }]);
    },
  };
}

export type PresetGalleryState<P extends { id: string }, V extends { series: readonly unknown[] }> =
  ReturnType<typeof usePresetGallery<P, V>>;
