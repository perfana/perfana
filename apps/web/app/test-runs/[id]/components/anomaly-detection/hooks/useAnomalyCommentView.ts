import { useEffect, useRef } from 'react';
import { useComments } from '../../comments/CommentsContext';
import { viewOf, type AnomalyView } from '@/lib/test-run-comments';
import type { ToastAction } from '../../../types';

export interface AnomalyFilters {
  conclusion: string;
  classification: string;
  dashboard: string;
  panel: string;
}

interface Args {
  filters: AnomalyFilters;
  /** Sets all four filters ('all' = no filter), shows the table tab and goes to its first page. */
  applyFilters: (f: AnomalyFilters) => void;
  showToast: (message: string, action?: ToastAction) => void;
}

const ALL: AnomalyFilters = { conclusion: 'all', classification: 'all', dashboard: 'all', panel: 'all' };

/**
 * Anomaly detection comments record the table's filters, and "Show in context" / the story reader
 * reopen the card with them: a comment on "the 14 regressions" shows those 14 rows. A comment on
 * one row (an item anchor) records nothing; the row focus handles it. Unfiltered records nothing.
 */
export function useAnomalyCommentView({ filters, applyFilters, showToast }: Args) {
  const comments = useComments();
  const latest = useRef({ filters, applyFilters });
  latest.current = { filters, applyFilters };

  const register = comments?.registerViewCapture;
  useEffect(
    () =>
      register?.('anomaly', (itemKey): AnomalyView | null => {
        if (itemKey) return null;
        const f = latest.current.filters;
        const view: AnomalyView = { kind: 'anomaly' };
        if (f.conclusion !== 'all') view.conclusion = f.conclusion;
        if (f.classification !== 'all') view.classification = f.classification;
        if (f.dashboard !== 'all') view.dashboard = f.dashboard;
        if (f.dashboard !== 'all' && f.panel !== 'all') view.panel = f.panel;
        return Object.keys(view).length > 1 ? view : null;
      }),
    [register],
  );

  const consumed = useRef(new Set<string>());
  const request = comments?.viewRequest?.card === 'anomaly' ? comments.viewRequest : null;
  useEffect(() => {
    const view = request ? viewOf(request.comment, 'anomaly') : null;
    if (!request || !view || consumed.current.has(request.key)) return;
    consumed.current.add(request.key);
    const previous = latest.current.filters;
    latest.current.applyFilters({
      conclusion: view.conclusion ?? ALL.conclusion,
      classification: view.classification ?? ALL.classification,
      dashboard: view.dashboard ?? ALL.dashboard,
      panel: view.dashboard && view.panel ? view.panel : ALL.panel,
    });
    if (!request.silent) showToast("Showing the comment's filters", { label: 'Undo', onClick: () => latest.current.applyFilters(previous) });
  }, [request, showToast]);
}
