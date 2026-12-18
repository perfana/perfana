'use client';

import { useEffect, useRef } from 'react';
import { useComments } from '../../comments/CommentsContext';
import { NO_EVENT } from '../../comments/ItemCommentHeader';
import { parseTracingItemKey } from '../components/DistributedTracingExpandedContent';
import type { DiffRestore } from '../TracesDiffTab';
import type { DistributedTracingCardProps } from '../types';
import type { useDistributedTracingData } from './useDistributedTracingData';

type Pair = [number, number];
type TracingData = ReturnType<typeof useDistributedTracingData>;

interface Args {
  data: TracingData;
  testRun: DistributedTracingCardProps['testRun'];
  /** The diff tab's saved selection to apply; null clears it. The key changes per restore. */
  onRestoreDiff: (restore: { key: string; value: DiffRestore } | null) => void;
}

/**
 * Puts the tracing card back to the state a comment recorded: its service (when written on a row),
 * request filters, slider window and tab, and on the diff tab the baseline or the two time ranges.
 * The Compare Traces result is not restored; it is computed again on demand. Runs when the card's
 * view is restored, which the drawer's "Restore view" and a deep link both do.
 */
export function useTracingCommentView({ data, testRun, onRestoreDiff }: Args) {
  const comments = useComments();
  const request = comments?.viewRequest?.card === 'distributed-tracing' ? comments.viewRequest : null;
  // Each restore request carries its own key; a request already applied is not applied again.
  const applied = useRef<string | null>(null);
  const latest = useRef({ data, testRun, onRestoreDiff });
  latest.current = { data, testRun, onRestoreDiff };

  useEffect(() => {
    if (!request || applied.current === request.key) return;
    applied.current = request.key;
    const chart = request.comment.chartContext;
    if (!chart || chart.kind !== 'distributed-tracing') return;
    const { data: d, testRun: run, onRestoreDiff: restoreDiff } = latest.current;

    const startMs = Date.parse(run.start_time);
    const at = (s?: Pair): Pair | null => (s ? [startMs + s[0] * 1000, startMs + s[1] * 1000] : null);

    // A row comment names its service. A card-level one keeps the service on screen.
    const target = request.comment.itemKey ? parseTracingItemKey(request.comment.itemKey) : null;
    const idx = target
      ? d.allServiceNames.findIndex((s) => s.tracingServiceId === target.serviceId && s.serviceName === target.serviceName)
      : -1;
    // A service change clears the filters, so the setters below run after it in the same batch.
    if (idx >= 0 && idx !== d.activeServiceNameTab) d.handleServiceNameTabChange(NO_EVENT, idx);

    d.setSelectedScenario(chart.scenario ?? null);
    d.setSelectedTransaction(chart.transaction ?? null);
    d.setSelectedSampler(chart.sampler ?? null);
    d.setMinDuration(chart.minDuration ?? '');
    d.setMaxDuration(chart.maxDuration ?? '');
    d.setTimeWindow(at(chart.timeWindowSeconds));

    const diffTab = chart.view === 'diff' && d.isTracesDiffSupported && Boolean(chart.scenario && chart.transaction);
    d.setViewModeTab(diffTab ? 1 : 0);
    if (!diffTab) {
      restoreDiff(null);
      return;
    }
    const windows = chart.baselineWindowSeconds && chart.currentWindowSeconds
      ? { baseline: chart.baselineWindowSeconds, current: chart.currentWindowSeconds }
      : null;
    restoreDiff({
      key: request.key,
      value: {
        compareMode: windows ? 'within' : 'run',
        baselineTestRunId: windows ? null : (chart.baselineTestRunId ?? null),
        windows,
        runRanges: windows ? null : { current: at(chart.currentRangeSeconds), baseline: at(chart.baselineRangeSeconds) },
      },
    });
  }, [request]);
}
