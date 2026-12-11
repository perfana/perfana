'use client';

import { useState, useEffect, useCallback } from 'react';
import { fetchEventsByTestRun, PerfanaEvent } from '@/lib/events';
import type { TestRun } from '@/types/test-runs';
import { useTestRunChange } from '../../../hooks/useTestRunChange';

interface UseEventsDataReturn {
  events: PerfanaEvent[];
  loading: boolean;
  error: string | null;
  refetch: () => void;
}

export function useEventsData(testRunId: string, testRun?: TestRun | null): UseEventsDataReturn {
  const [events, setEvents] = useState<PerfanaEvent[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // A silent load keeps the list on screen while a live run's analysis moves on.
  const loadEvents = useCallback(async (silent = false) => {
    if (!testRunId) return;

    if (!silent) setLoading(true);
    setError(null);

    try {
      const data = await fetchEventsByTestRun(testRunId);
      setEvents(data);
    } catch (err) {
      const message = err && typeof err === 'object' && 'message' in err
        ? (err as Error).message
        : 'Failed to load events';
      setError(message);
    } finally {
      if (!silent) setLoading(false);
    }
  }, [testRunId]);

  useEffect(() => {
    loadEvents();
  }, [loadEvents]);

  useTestRunChange(testRun, () => {
    loadEvents(true);
  });

  return { events, loading, error, refetch: () => loadEvents() };
}
