import { useEffect, useRef } from 'react';
import { DIFF_VIEW_SUMMARY_MAX_LENGTH, jsonbSafeText, type DiffCommentView } from '@perfana/shared/constants/comment-cards';
import type { DiffView } from '@/lib/test-run-comments';
import { useComments } from './CommentsContext';
import type { RunWindows } from '../shared/WithinRunWindowsPicker';

export interface DiffTabState {
  /** The diff tab is the one on screen. */
  open: boolean;
  /** Record the summary tab too (tracing), not only the diff tab. */
  summaryTab?: boolean;
  baselineTestRunId?: string | null;
  /** Set when two time ranges of this run are compared instead of another run. */
  windows?: RunWindows | null;
  resultSummary?: string | null;
  /** Card state that is recorded on either tab (filters, slider window, run-mode ranges). */
  extra?: Omit<DiffCommentView, 'kind' | 'view'>;
}

/**
 * A new root comment on the Distributed tracing or Pyroscope card records the tab it was written on
 * and that tab's state: the baseline run or the two time ranges of this run, and on tracing the
 * Compare Traces result. Tracing also records its card state on the summary tab (`summaryTab`).
 * Pyroscope records its diff tab only. `read` is called when the comment is posted, so it sees the
 * latest state.
 */
export function useDiffCommentView(card: DiffView['kind'], read: () => DiffTabState) {
  const register = useComments()?.registerViewCapture;
  const latest = useRef(read);
  latest.current = read;
  useEffect(
    () =>
      register?.(card, (): DiffView | null => {
        const s = latest.current();
        if (!s.open && !s.summaryTab) return null;
        return {
          kind: card,
          view: s.open ? 'diff' : 'summary',
          ...(s.extra ?? {}),
          ...(s.open
            ? {
                ...(s.windows
                  ? { baselineWindowSeconds: s.windows.baseline, currentWindowSeconds: s.windows.current }
                  : s.baselineTestRunId
                    ? { baselineTestRunId: s.baselineTestRunId }
                    : {}),
                // Cut by code points, as the API's Length counts them: a UTF-16 cut can leave half an
                // emoji, which Postgres jsonb refuses (a 500 the drawer's view-less retry does not catch).
                ...(s.resultSummary ? { resultSummary: Array.from(jsonbSafeText(s.resultSummary)).slice(0, DIFF_VIEW_SUMMARY_MAX_LENGTH).join('') } : {}),
              }
            : {}),
        };
      }),
    [register, card],
  );
}
