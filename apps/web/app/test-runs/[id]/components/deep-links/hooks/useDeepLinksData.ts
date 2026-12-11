'use client';

import { useState, useEffect, useCallback, useRef } from 'react';
import { authenticatedFetch } from '@/lib/api';
import type { TestRun } from '@/types/test-runs';
import { DeepLink, ResolvedDeepLink } from '../types';
import { useTestRunChange } from '../../../hooks/useTestRunChange';

interface UseDeepLinksDataProps {
  testRunId: string;
  systemUnderTestId: string;
  testEnvironment: string;
  workload: string;
  testRun?: TestRun | null;
}

interface UseDeepLinksDataReturn {
  loading: boolean;
  error: string | null;
  resolvedLinks: ResolvedDeepLink[];
  validCount: number;
  invalidCount: number;
}

export function useDeepLinksData({
  testRunId,
  systemUnderTestId,
  testEnvironment,
  workload,
  testRun,
}: UseDeepLinksDataProps): UseDeepLinksDataReturn {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [resolvedLinks, setResolvedLinks] = useState<ResolvedDeepLink[]>([]);
  // The latest request is the only one that may write, so a reply for an older scope cannot land last.
  const requestIdRef = useRef(0);

  // A silent resolve (a live run moved) keeps the links on screen until the new answers land.
  const fetchAndResolve = useCallback(async (silent: boolean) => {
    const requestId = ++requestIdRef.current;
    const isCurrent = () => requestId === requestIdRef.current;
    try {
      if (!silent) setLoading(true);
      setError(null);

      const response = await authenticatedFetch(
        `/deep-links?systemUnderTestId=${systemUnderTestId}&testEnvironment=${encodeURIComponent(testEnvironment)}&workload=${encodeURIComponent(workload)}`,
        { method: 'GET', headers: { 'Content-Type': 'application/json' } },
      );

      if (!response.ok) throw new Error('Failed to fetch deep links');
      const links: DeepLink[] = await response.json() ?? [];

      if (links.length === 0) {
        if (isCurrent()) setResolvedLinks([]);
        return;
      }

      // Resolve all links in parallel
      const resolved = await Promise.all(
        links.map(async (link) => {
          try {
            const res = await authenticatedFetch(
              `/deep-links/${link.id}/resolve?testRunId=${testRunId}`,
              { method: 'GET', headers: { 'Content-Type': 'application/json' } },
            );
            if (res.ok) return res.json() as Promise<ResolvedDeepLink>;
            return { id: link.id, name: link.name, url: link.url, isValid: false, unresolvedVariables: ['Resolution failed'], tags: link.tags ?? [] };
          } catch {
            return { id: link.id, name: link.name, url: link.url, isValid: false, unresolvedVariables: ['Resolution error'], tags: link.tags ?? [] };
          }
        }),
      );

      if (isCurrent()) setResolvedLinks(resolved);
    } catch (err) {
      if (!isCurrent()) return;
      setError(err && typeof err === 'object' && 'message' in err ? (err as Error).message : 'Failed to fetch deep links');
      if (!silent) setResolvedLinks([]);
    } finally {
      // Only the latest request clears the flag: a superseded one would otherwise hide a load still in flight.
      if (isCurrent()) setLoading(false);
    }
  }, [testRunId, systemUnderTestId, testEnvironment, workload]);

  useEffect(() => {
    if (!systemUnderTestId || !testEnvironment || !workload) return;
    fetchAndResolve(false);
  }, [systemUnderTestId, testEnvironment, workload, fetchAndResolve]);

  useTestRunChange(testRun, () => {
    if (systemUnderTestId && testEnvironment && workload) fetchAndResolve(true);
  });

  const validCount = resolvedLinks.filter((l) => l.isValid).length;
  const invalidCount = resolvedLinks.filter((l) => !l.isValid).length;

  return { loading, error, resolvedLinks, validCount, invalidCount };
}
