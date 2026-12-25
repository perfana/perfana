import { useCallback, useEffect, useRef } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { fetchAttention } from '@/lib/api';
import { onAttentionChanged } from '@/lib/attention-events';
import { useOrganizationContext } from '@/lib/contexts/organization-context';
import { socketManager } from '@/lib/socket';
import { useTestRunRealtime } from './useTestRunRealtime';

const QUERY_KEY = 'attention';

/** A live run sends an update every few seconds; the summary is refetched at most this often. */
const REFRESH_INTERVAL_MS = 5000;

/** What the user has not looked at. Home and the sidebar's badge share one cached request. */
export function useAttention() {
  const { currentOrganizationId, isReady, isSelectorReadOnly, hasNoOrganizations } = useOrganizationContext();
  const enabled = Boolean(isReady || isSelectorReadOnly) && !hasNoOrganizations;
  const query = useQuery({
    queryKey: [QUERY_KEY, currentOrganizationId],
    queryFn: () => fetchAttention(currentOrganizationId || undefined),
    enabled,
    staleTime: 60_000,
    refetchOnWindowFocus: true,
  });
  const count = query.data ? query.data.unreviewedFailures.count + query.data.unreadComments.count : 0;
  return { ...query, count, enabled };
}

/** Keeps `useAttention` current. Mounted once, with the sidebar's badge. */
export function useAttentionRefresh(enabled: boolean) {
  const queryClient = useQueryClient();
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const refresh = useCallback(() => {
    queryClient.invalidateQueries({ queryKey: [QUERY_KEY] });
  }, [queryClient]);

  const scheduleRefresh = useCallback(() => {
    if (timer.current) return;
    timer.current = setTimeout(() => {
      timer.current = null;
      refresh();
    }, REFRESH_INTERVAL_MS);
  }, [refresh]);

  useEffect(() => {
    if (!enabled) return;
    const stopLocal = onAttentionChanged(refresh);
    const stopBadge = socketManager.on('comment:badge', scheduleRefresh);
    return () => {
      stopLocal();
      stopBadge();
      if (timer.current) clearTimeout(timer.current);
      timer.current = null;
    };
  }, [enabled, refresh, scheduleRefresh]);

  useTestRunRealtime({
    enabled,
    fallbackToPolling: false,
    onTestRunCreated: scheduleRefresh,
    onTestRunUpdated: scheduleRefresh,
    onTestRunDeleted: scheduleRefresh,
  });
}
