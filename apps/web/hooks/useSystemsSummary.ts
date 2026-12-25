import { useCallback, useEffect, useRef, useState } from 'react';
import { fetchDashboardSystemsSummary, SystemSummary } from '@/lib/api';
import { useTestRunRealtime } from './useTestRunRealtime';

/** A live run sends an update every few seconds; the summary is refetched at most this often. */
const REFRESH_INTERVAL_MS = 5000;

/**
 * The systems under test with their run summary, kept current by the test-run websocket events.
 * A failed background refresh keeps the last good list.
 */
export function useSystemsSummary({ organizationId, enabled }: { organizationId?: string | null; enabled: boolean }) {
  const [systems, setSystems] = useState<SystemSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const latestRequest = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const load = useCallback(async () => {
    const request = ++latestRequest.current;
    try {
      const data = await fetchDashboardSystemsSummary(organizationId || undefined);
      if (request !== latestRequest.current) return;
      setSystems(data);
      setError(null);
    } catch (err) {
      if (request !== latestRequest.current) return;
      setError(err && typeof err === 'object' && 'message' in err ? (err as Error).message : 'Failed to load systems');
    }
  }, [organizationId]);

  useEffect(() => {
    if (!enabled) return;
    setSystems(null);
    setError(null);
    load();
    return () => {
      latestRequest.current++;
      if (timer.current) clearTimeout(timer.current);
      timer.current = null;
    };
  }, [enabled, load]);

  const scheduleRefresh = useCallback(() => {
    if (timer.current) return;
    timer.current = setTimeout(() => {
      timer.current = null;
      load();
    }, REFRESH_INTERVAL_MS);
  }, [load]);

  useTestRunRealtime({
    enabled,
    onTestRunCreated: scheduleRefresh,
    onTestRunUpdated: scheduleRefresh,
    onTestRunDeleted: scheduleRefresh,
  });

  return { systems, error: systems ? null : error, loading: enabled && !systems && !error, retry: load };
}
