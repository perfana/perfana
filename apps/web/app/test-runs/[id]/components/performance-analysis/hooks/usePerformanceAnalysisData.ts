'use client';

import { TRANSACTION_NO_SCENARIO_GROUP, transactionScenarioGroup } from '@perfana/shared/constants/comment-cards';
import { useState, useEffect, useCallback, useRef, useContext } from 'react';
import { TabActiveContext } from '../../../context/TabActiveContext';
import { authenticatedFetch } from '@/lib/api';
import { TestRun } from '@/types/test-runs';
import {
  TransactionStat,
  SamplerStat,
  VirtualUserStats,
  ThroughputStats,
  SortField,
  SortOrder,
  RollupPendingState,
} from '../types/performance-analysis.types';
import { ApdexRating, apdexRating, calculateScenarioMetrics } from '../utils/performance-formatters';
import { useTestRunChange } from '../../../hooks/useTestRunChange';

/**
 * Type guard for the `progress` field on the API's 202 rollup-pending response body.
 * Guards against backend schema drift (e.g. `progress: "string"` or
 * `progress: { stageIndex: "1" }`) which would render "stage 1 of undefined: undefined".
 */
const isValidRollupProgress = (p: unknown): p is RollupPendingState['progress'] => {
  if (!p || typeof p !== 'object') return false;
  const o = p as Record<string, unknown>;
  return (
    typeof o.stageName === 'string' &&
    typeof o.stageIndex === 'number' &&
    typeof o.totalStages === 'number'
  );
};

// Auto-refresh periods offered in the card header while a test is running; 0 = off.
export const REFRESH_OPTIONS: { label: string; value: number }[] = [
  { label: 'Off', value: 0 },
  { label: '10s', value: 10_000 },
  { label: '30s', value: 30_000 },
  { label: '1m', value: 60_000 },
  { label: '5m', value: 300_000 },
];
const DEFAULT_REFRESH_INTERVAL_MS = 30_000;
const REFRESH_STORAGE_KEY = 'perfana.performanceAnalysis.refreshIntervalMs';

// The chosen period is a per-browser convenience: storage can be missing or throw
// (private window, blocked site data), and a value the dropdown no longer offers
// would render the Select blank, so both fall back to the default.
// Off is never remembered: the collapsed card shows no refresh state, so a stored Off
// would freeze it silently on every later run. A stored 0 from an older build reads as
// nothing stored, and so does a blank value (Number('') is 0).
const readStoredRefreshInterval = (): number => {
  try {
    const raw = window.localStorage.getItem(REFRESH_STORAGE_KEY);
    const value = raw === null || raw.trim() === '' ? NaN : Number(raw);
    return value > 0 && REFRESH_OPTIONS.some((o) => o.value === value) ? value : DEFAULT_REFRESH_INTERVAL_MS;
  } catch {
    return DEFAULT_REFRESH_INTERVAL_MS;
  }
};

export interface UsePerformanceAnalysisDataProps {
  testRunId: string;
  /** Full test run object — used to determine running state and elapsed duration */
  testRun?: TestRun | null;
}

export interface UsePerformanceAnalysisDataReturn {
  // Core data
  transactions: TransactionStat[];
  loading: boolean;
  error: string | null;
  rollupPending: RollupPendingState | null;

  // Additional stats
  testLevelThreshold: number;
  virtualUserStats: VirtualUserStats | null;
  throughputStats: ThroughputStats | null;
  hasExplicitThreshold: boolean;

  // Ramp-up filter
  excludeRampUp: boolean;
  setExcludeRampUp: (value: boolean) => void;

  // Live window (only active when test is running)
  isRunning: boolean;
  elapsedMinutes: number;
  sinceMinutes: number | null;
  setSinceMinutes: (value: number | null) => void;

  // Auto-refresh paused — true when the latest fetch took ≥5 s; a fast manual refresh
  // or picking a period (even the one shown) resumes it
  autoRefreshDisabled: boolean;
  // Live auto-refresh period in ms; 0 = off
  refreshIntervalMs: number;
  setRefreshIntervalMs: (value: number) => void;
  // When the transaction figures were last fetched successfully
  lastUpdatedAt: Date | null;

  // Sorting
  sortField: SortField;
  sortOrder: SortOrder;
  handleSort: (field: SortField) => void;
  sortedTransactions: TransactionStat[];

  // Scenario grouping
  scenarioGroups: [string, TransactionStat[]][];

  // Expandable rows
  expandedRows: Set<string>;
  rowSamples: Record<string, SamplerStat[]>;
  loadingSamples: Record<string, boolean>;
  samplesError: Record<string, string>;
  handleRowClick: (transactionName: string) => void;

  // Scenario expansion
  expandedScenarios: Set<string>;
  handleToggleScenario: (scenarioName: string) => void;
  expandScenario: (scenarioName: string) => void;

  // Calculated metrics
  totalRequests: number;
  overallApdexScore: number;
  /** Rating for `overallApdexScore`, or why it is not one. */
  overallApdex: ApdexRating;
  poorApdexTransactions: TransactionStat[];

  // Refresh functions
  fetchTransactions: () => Promise<void>;
  fetchTestLevelThreshold: () => Promise<void>;
  refreshAll: () => void;
}

export function usePerformanceAnalysisData({
  testRunId,
  testRun,
}: UsePerformanceAnalysisDataProps): UsePerformanceAnalysisDataReturn {
  // Core state
  const [loading, setLoading] = useState(false);
  const [transactions, setTransactions] = useState<TransactionStat[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [rollupPending, setRollupPending] = useState<RollupPendingState | null>(null);

  // Additional stats
  const [testLevelThreshold, setTestLevelThreshold] = useState<number>(500);
  const [virtualUserStats, setVirtualUserStats] = useState<VirtualUserStats | null>(null);
  const [throughputStats, setThroughputStats] = useState<ThroughputStats | null>(null);
  const [hasExplicitThreshold, setHasExplicitThreshold] = useState(false);

  // Ramp-up filter
  const [excludeRampUp, setExcludeRampUp] = useState(true);

  // Live window state — null means "complete test", a number means "last N minutes"
  const [sinceMinutes, setSinceMinutes] = useState<number | null>(null);

  // Auto-refresh: disabled when the last fetchTransactions call took ≥5 s
  const [autoRefreshDisabled, setAutoRefreshDisabled] = useState(false);
  // Live auto-refresh period, user-selectable in the card header; 0 = off
  const [refreshIntervalMs, setRefreshIntervalMsState] = useState(readStoredRefreshInterval);
  const [lastUpdatedAt, setLastUpdatedAt] = useState<Date | null>(null);

  // Picking a period also lifts a slow-fetch pause. LiveWindowSelector calls this for
  // a re-pick of the shown period too, which a Select's onChange alone would not.
  const setRefreshIntervalMs = useCallback((value: number) => {
    setAutoRefreshDisabled(false);
    setRefreshIntervalMsState(value);
    if (value <= 0) return; // Off lasts until the card remounts; see readStoredRefreshInterval
    try {
      window.localStorage.setItem(REFRESH_STORAGE_KEY, String(value));
    } catch {
      // Storage unavailable: the choice lasts until the card remounts.
    }
  }, []);

  // Derive running state and elapsed duration from the testRun prop
  const isRunning = !!testRun && !testRun.completed;
  const elapsedMinutes = (() => {
    if (!testRun?.start_time) return 0;
    const startMs = new Date(testRun.start_time).getTime();
    const endMs = (testRun.end_time && testRun.completed) ? new Date(testRun.end_time).getTime() : Date.now();
    return Math.floor((endMs - startMs) / 60000);
  })();

  // Sorting
  const [sortField, setSortField] = useState<SortField>('transaction_name');
  const [sortOrder, setSortOrder] = useState<SortOrder>('asc');

  // Expandable rows
  const [expandedRows, setExpandedRows] = useState<Set<string>>(new Set());
  const [rowSamples, setRowSamples] = useState<Record<string, SamplerStat[]>>({});
  const [loadingSamples, setLoadingSamples] = useState<Record<string, boolean>>({});
  const [samplesError, setSamplesError] = useState<Record<string, string>>({});

  // Scenario expansion
  const [expandedScenarios, setExpandedScenarios] = useState<Set<string>>(new Set());

  // Fetch transactions. A user-driven fetch (window or filter change, manual refresh,
  // run completion) can overtake one still out, and the two may answer out of order,
  // so only the latest may write state. Background callers (the live timer and the
  // rollup poll) instead wait while the latest is out: if they overtook it too, an
  // answer slower than their period would always be stale and never land.
  const transactionsSeqRef = useRef(0);
  const latestTransactionsSettledRef = useRef(true);
  // A realtime change that lands while a request is out is remembered and refreshed once it
  // settles, instead of being dropped by the settled rule below.
  const changedWhileFetchingRef = useRef(false);
  const refreshAllRef = useRef<() => void>(() => undefined);
  const fetchTransactions = useCallback(async () => {
    const seq = ++transactionsSeqRef.current;
    const isStale = () => seq !== transactionsSeqRef.current;
    latestTransactionsSettledRef.current = false;
    const fetchStartMs = Date.now();
    try {
      setLoading(true);
      setError(null);
      // Note: do NOT optimistically clear rollupPending here. Clearing it before
      // the response arrives causes a flash-of-empty-state on every auto-refresh
      // refetch (pending Alert -> spinner -> pending Alert). We clear it on the
      // 200 success path below and in the catch block instead.

      const params = new URLSearchParams({ excludeRampUp: String(excludeRampUp) });
      if (sinceMinutes != null) params.set('sinceMinutes', String(sinceMinutes));

      const response = await authenticatedFetch(
        `/test-runs/${testRunId}/transactions?${params.toString()}`,
        {
          method: 'GET',
          headers: {
            'Content-Type': 'application/json',
          },
        }
      );
      if (isStale()) return;

      if (response.status === 202) {
        const body = await response.json().catch(() => null) as { progress?: unknown } | null;
        if (isStale()) return;
        setRollupPending({
          status: 'rollup-pending',
          stage: 'transaction-stats-rollup',
          progress: isValidRollupProgress(body?.progress) ? body!.progress : undefined,
        });
        setTransactions([]);
        return;
      }

      if (!response.ok) {
        throw new Error('Failed to fetch transaction data');
      }

      // 200: clear any prior pending state and store the data.
      const data = await response.json();
      if (isStale()) return;
      setRollupPending(null);
      setTransactions(data || []);
      setLastUpdatedAt(new Date());
    } catch (err) {
      if (isStale()) return;
      console.error('Error fetching transactions:', err);
      // Clear pending state on error so a transient failure doesn't keep the
      // pending UI on screen indefinitely; the user sees the error instead.
      setRollupPending(null);
      setError(err && typeof err === 'object' && 'message' in err ? (err as Error).message : 'Failed to fetch transaction data');
      setTransactions([]);
    } finally {
      if (!isStale()) {
        latestTransactionsSettledRef.current = true;
        setLoading(false);
        setAutoRefreshDisabled(Date.now() - fetchStartMs >= 5000);
        if (changedWhileFetchingRef.current) {
          changedWhileFetchingRef.current = false;
          refreshAllRef.current();
        }
      }
    }
  }, [testRunId, excludeRampUp, sinceMinutes]);

  // Fetch test-level threshold
  const fetchTestLevelThreshold = useCallback(async () => {
    try {
      const response = await authenticatedFetch(
        `/test-runs/${testRunId}/apdex-threshold`,
        {
          method: 'GET',
          headers: {
            'Content-Type': 'application/json',
          },
        }
      );

      if (response.ok) {
        const data = await response.json();
        setTestLevelThreshold(data.apdex_threshold || 500);
        setHasExplicitThreshold(data.apdex_threshold != null);
      }
    } catch (err) {
      console.error('Error fetching test-level threshold:', err);
      setHasExplicitThreshold(false);
    }
  }, [testRunId]);

  // Fetch virtual user stats
  const fetchVirtualUserStats = useCallback(async () => {
    try {
      const response = await authenticatedFetch(
        `/test-runs/${testRunId}/virtual-users?excludeRampUp=${excludeRampUp}`,
        {
          method: 'GET',
          headers: {
            'Content-Type': 'application/json',
          },
        }
      );

      if (response.ok) {
        const data = await response.json();
        setVirtualUserStats(data);
      }
    } catch (err) {
      console.error('Error fetching virtual user stats:', err);
      setVirtualUserStats(null);
    }
  }, [testRunId, excludeRampUp]);

  // Fetch throughput stats
  const fetchThroughputStats = useCallback(async () => {
    try {
      const response = await authenticatedFetch(
        `/test-runs/${testRunId}/throughput?excludeRampUp=${excludeRampUp}`,
        {
          method: 'GET',
          headers: {
            'Content-Type': 'application/json',
          },
        }
      );

      if (response.ok) {
        const data = await response.json();
        setThroughputStats(data);
      }
    } catch (err) {
      console.error('Error fetching throughput stats:', err);
      setThroughputStats(null);
    }
  }, [testRunId, excludeRampUp]);

  // Initial data fetch
  useEffect(() => {
    if (testRunId) {
      fetchTransactions();
      fetchTestLevelThreshold();
      fetchVirtualUserStats();
      fetchThroughputStats();
    }
  }, [testRunId, excludeRampUp, fetchTransactions, fetchTestLevelThreshold, fetchVirtualUserStats, fetchThroughputStats]);

  // While the rollup-pending gate is active, poll every 5s so the card transitions
  // out of the pending state once the post-test rollup completes — even on completed
  // runs, where the live auto-refresh timer no longer runs.
  // The interval is cleared on unmount AND when rollupPending flips to null
  // (effect re-runs, cleanup tears down the old interval, the new run early-returns).
  // Paused while the Results tab is hidden (it stays mounted). On being shown again it checks at
  // once: the rollup may have finished meanwhile, and the next tick is up to 5s away.
  const tabActive = useContext(TabActiveContext);
  const wasTabActive = useRef(tabActive);
  useEffect(() => {
    const resumed = tabActive && !wasTabActive.current;
    wasTabActive.current = tabActive;
    if (!rollupPending || !tabActive) return;
    if (resumed) fetchTransactions();
    const interval = setInterval(() => {
      if (latestTransactionsSettledRef.current) fetchTransactions();
    }, 5000);
    return () => clearInterval(interval);
  }, [rollupPending, tabActive, fetchTransactions]);

  // When the time window or ramp-up filter changes, invalidate any cached sampler
  // data because it was fetched for different parameters and is now stale. The
  // epoch ref lets in-flight fetches from the old window discard their results.
  const samplesEpochRef = useRef(0);
  useEffect(() => {
    samplesEpochRef.current += 1;
    setRowSamples({});
    setExpandedRows(new Set());
  }, [sinceMinutes, excludeRampUp]);

  // Fetch sampler (request) stats for one transaction. The spinner is only shown
  // on the initial load — live refreshes update the figures in place.
  // In-flight dedup: a refresh (timer tick or manual) arriving while a transaction's previous sampler
  // fetch is still running skips that transaction, so slow queries can't pile up.
  const inFlightSamplesRef = useRef<Set<string>>(new Set());
  const fetchSamplesFor = useCallback(async (transactionName: string, showSpinner: boolean) => {
    if (inFlightSamplesRef.current.has(transactionName)) return;
    inFlightSamplesRef.current.add(transactionName);
    const epoch = samplesEpochRef.current;
    if (showSpinner) setLoadingSamples(prev => ({ ...prev, [transactionName]: true }));
    setSamplesError(prev => (prev[transactionName] ? { ...prev, [transactionName]: '' } : prev));

    try {
      const sampleParams = new URLSearchParams({ excludeRampUp: String(excludeRampUp) });
      if (sinceMinutes != null) sampleParams.set('sinceMinutes', String(sinceMinutes));

      const response = await authenticatedFetch(
        `/test-runs/${testRunId}/transactions/${encodeURIComponent(transactionName)}/samples?${sampleParams.toString()}`,
        {
          method: 'GET',
          headers: {
            'Content-Type': 'application/json',
          },
        }
      );

      if (!response.ok) {
        throw new Error('Failed to fetch request samples');
      }

      const data = await response.json();
      // The window/ramp-up filter changed while this fetch was in flight — its
      // result belongs to the old parameters, so writing it would silently show
      // wrong figures next to the guard in handleRowClick.
      if (epoch !== samplesEpochRef.current) return;
      setRowSamples(prev => ({ ...prev, [transactionName]: data }));
    } catch (err) {
      console.error('Error fetching sampler statistics:', err);
      if (epoch !== samplesEpochRef.current) return;
      // A failed background refresh keeps the last good figures on screen; the
      // error banner is reserved for fetches with nothing to fall back on.
      if (showSpinner) {
        setSamplesError(prev => ({
          ...prev,
          [transactionName]: err && typeof err === 'object' && 'message' in err ? (err as Error).message : 'Failed to fetch sampler statistics'
        }));
      }
    } finally {
      inFlightSamplesRef.current.delete(transactionName);
      if (showSpinner) setLoadingSamples(prev => ({ ...prev, [transactionName]: false }));
    }
  }, [testRunId, excludeRampUp, sinceMinutes]);

  // Refresh all data — including the request figures of any expanded rows, so
  // they update in realtime alongside the transaction figures during a run.
  const refreshAll = useCallback(() => {
    fetchTransactions();
    fetchTestLevelThreshold();
    fetchVirtualUserStats();
    fetchThroughputStats();
    expandedRows.forEach(name => fetchSamplesFor(name, false));
  }, [fetchTransactions, fetchTestLevelThreshold, fetchVirtualUserStats, fetchThroughputStats, expandedRows, fetchSamplesFor]);

  // Auto-refresh: re-fetch every refreshIntervalMs while the run is live, unless
  // the user switched it off or the last fetch was slow (≥5 s). The initial load
  // is handled by the mount effect above. refreshAll is read through a ref so
  // expanding a row or changing a filter does not restart the timer.
  // Like the rollup poll, it stops while the Results tab is hidden and refreshes once when shown:
  // the figures are as old as the time spent on another tab.
  refreshAllRef.current = refreshAll;
  const wasTimerTabActive = useRef(tabActive);
  useEffect(() => {
    const resumed = tabActive && !wasTimerTabActive.current;
    wasTimerTabActive.current = tabActive;
    if (!isRunning || autoRefreshDisabled || refreshIntervalMs <= 0 || !tabActive) return;
    if (resumed && latestTransactionsSettledRef.current) refreshAllRef.current();
    const interval = setInterval(() => {
      if (latestTransactionsSettledRef.current) refreshAllRef.current();
    }, refreshIntervalMs);
    return () => clearInterval(interval);
  }, [isRunning, autoRefreshDisabled, refreshIntervalMs, tabActive]);

  // When the test stops running, show the final figures: the timer stops with it, and
  // with auto-refresh Off or a long period the last fetch can be minutes old. Resetting
  // sinceMinutes to null (complete test) refetches on its own; if it already was null,
  // refetch here.
  const prevIsRunningRef = useRef(isRunning);
  useEffect(() => {
    if (prevIsRunningRef.current && !isRunning) {
      if (sinceMinutes === null) refreshAllRef.current();
      else setSinceMinutes(null);
    }
    prevIsRunningRef.current = isRunning;
  }, [isRunning, sinceMinutes]);

  // A re-evaluate or re-analysis changes the rollup of a run that may already be complete, when
  // no timer runs. Same rule as the timer: no request starts while the latest one is out. The
  // running-to-completed flip is left to the effect above, which already refreshes it.
  const wasRunningRef = useRef(isRunning);
  useTestRunChange(testRun, () => {
    const completedNow = wasRunningRef.current && !isRunning;
    wasRunningRef.current = isRunning;
    if (completedNow) return;
    if (latestTransactionsSettledRef.current) refreshAllRef.current();
    else changedWhileFetchingRef.current = true;
  });

  // Sorting handler
  const handleSort = useCallback((field: SortField) => {
    const isAsc = sortField === field && sortOrder === 'asc';
    setSortOrder(isAsc ? 'desc' : 'asc');
    setSortField(field);
  }, [sortField, sortOrder]);

  // Sorted transactions
  const sortedTransactions = [...transactions].sort((a, b) => {
    let aValue: string | number;
    let bValue: string | number;

    if (sortField === 'error_rate') {
      aValue = a.total_count > 0 ? (a.failed_count / a.total_count) * 100 : 0;
      bValue = b.total_count > 0 ? (b.failed_count / b.total_count) * 100 : 0;
    } else {
      aValue = a[sortField];
      bValue = b[sortField];
    }

    if (typeof aValue === 'string' && typeof bValue === 'string') {
      return sortOrder === 'asc'
        ? aValue.localeCompare(bValue)
        : bValue.localeCompare(aValue);
    }

    return sortOrder === 'asc'
      ? (aValue as number) - (bValue as number)
      : (bValue as number) - (aValue as number);
  });

  // Group transactions by scenario
  const groupedByScenario = sortedTransactions.reduce((groups, transaction) => {
    const scenario = transactionScenarioGroup(transaction.scenario_name);
    if (!groups[scenario]) {
      groups[scenario] = [];
    }
    groups[scenario].push(transaction);
    return groups;
  }, {} as Record<string, TransactionStat[]>);

  const scenarioGroups = Object.entries(groupedByScenario).sort(([a], [b]) => {
    if (a === TRANSACTION_NO_SCENARIO_GROUP) return 1;
    if (b === TRANSACTION_NO_SCENARIO_GROUP) return -1;
    return a.localeCompare(b);
  });

  // Row expansion handler
  const handleRowClick = useCallback(async (transactionName: string) => {
    const newExpandedRows = new Set(expandedRows);

    if (expandedRows.has(transactionName)) {
      newExpandedRows.delete(transactionName);
      setExpandedRows(newExpandedRows);
    } else {
      newExpandedRows.add(transactionName);
      setExpandedRows(newExpandedRows);

      if (!rowSamples[transactionName]) {
        await fetchSamplesFor(transactionName, true);
      }
    }
  }, [expandedRows, rowSamples, fetchSamplesFor]);

  // Scenario toggle handler
  const handleToggleScenario = useCallback((scenarioName: string) => {
    setExpandedScenarios(prev => {
      const newSet = new Set(prev);
      if (newSet.has(scenarioName)) {
        newSet.delete(scenarioName);
      } else {
        newSet.add(scenarioName);
      }
      return newSet;
    });
  }, []);

  const expandScenario = useCallback((scenarioName: string) => {
    setExpandedScenarios(prev => prev.has(scenarioName) ? prev : new Set(prev).add(scenarioName));
  }, []);

  // Calculated metrics
  const totalRequests = transactions.reduce((sum, t) => sum + t.total_count, 0);
  const { weightedApdexScore: overallApdexScore, apdexSampleCount } = calculateScenarioMetrics(transactions);
  const overallApdex = apdexRating(overallApdexScore, apdexSampleCount);
  // A transaction with no scoreable Apdex is not a poor one — it has no score to be poor.
  const poorApdexTransactions = transactions.filter(
    t => apdexRating(t.apdex_score, t.passed_count).reason === null && t.apdex_score < 0.7,
  );

  return {
    // Core data
    transactions,
    loading,
    error,
    rollupPending,

    // Additional stats
    testLevelThreshold,
    virtualUserStats,
    throughputStats,
    hasExplicitThreshold,

    // Ramp-up filter
    excludeRampUp,
    setExcludeRampUp,

    // Live window
    isRunning,
    elapsedMinutes,
    sinceMinutes,
    setSinceMinutes,

    // Auto-refresh
    autoRefreshDisabled,
    refreshIntervalMs,
    setRefreshIntervalMs,
    lastUpdatedAt,

    // Sorting
    sortField,
    sortOrder,
    handleSort,
    sortedTransactions,

    // Scenario grouping
    scenarioGroups,

    // Expandable rows
    expandedRows,
    rowSamples,
    loadingSamples,
    samplesError,
    handleRowClick,

    // Scenario expansion
    expandedScenarios,
    handleToggleScenario,
    expandScenario,

    // Calculated metrics
    totalRequests,
    overallApdexScore,
    overallApdex,
    poorApdexTransactions,

    // Refresh functions
    fetchTransactions,
    fetchTestLevelThreshold,
    refreshAll,
  };
}
