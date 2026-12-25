import { useState, useEffect, useCallback } from 'react';
import { useSearchParams } from 'next/navigation';
import { authenticatedFetch } from '@/lib/api';
import { notifyAttentionChanged } from '@/lib/attention-events';
import { TestRun } from '@/types/test-runs';
import { useTestRunRealtime } from '@/hooks/useTestRunRealtime';
import { EditingState } from '../types';

/**
 * Fetch a single test run with optional query parameters
 */
async function fetchTestRun(id: string, searchParams: URLSearchParams): Promise<TestRun> {
  const system = searchParams.get('system');
  const environment = searchParams.get('environment');
  const workload = searchParams.get('workload');
  const organizationId = searchParams.get('organizationId');

  let url = `/test-runs/${id}`;
  if (system && environment && workload) {
    const params: Record<string, string> = { system, environment, workload };
    if (organizationId) {
      params.organizationId = organizationId;
    }
    const queryParams = new URLSearchParams(params);
    url += `?${queryParams.toString()}`;
  }

  const response = await authenticatedFetch(url);
  if (!response.ok) {
    throw new Error('Failed to fetch test run');
  }
  notifyAttentionChanged(); // the server has just recorded that this user opened the run
  return response.json();
}

/**
 * Normalize field names from camelCase to snake_case for compatibility
 */
function normalizeTestRun(updatedTestRun: TestRun): TestRun {
  // The API may return camelCase field names; cast to access them safely
  const rawTestRun = updatedTestRun as unknown as Partial<{
    testRunId: string;
    testEnvironment: string;
    systemUnderTestId: string;
    startTime: string;
    endTime: string;
    plannedDuration: number;
    analysisStartOffset: number;
    analysisEndOffset: number;
    consolidatedResult: TestRun['consolidated_result'];
    applicationRelease: string;
    ciBuildResultsUrl: string;
    deepLinks: TestRun['deep_links'];
    createdAt: string;
    updatedAt: string;
    reasonsNotValid: string[];
    dataWarnings: string[];
    adaptConfig: TestRun['adapt_config'];
    isChangepoint: boolean;
    isControlGroup: boolean;
    systemUnderTest: TestRun['systems_under_test'];
    samplesPurgedAt: string;
    metricsPurgedAt: string;
  }>;
  return {
    ...updatedTestRun,
    test_run_id: rawTestRun.testRunId ?? updatedTestRun.test_run_id,
    test_environment: rawTestRun.testEnvironment ?? updatedTestRun.test_environment,
    system_under_test_id: rawTestRun.systemUnderTestId ?? updatedTestRun.system_under_test_id,
    start_time: rawTestRun.startTime ?? updatedTestRun.start_time,
    end_time: rawTestRun.endTime ?? updatedTestRun.end_time,
    planned_duration: rawTestRun.plannedDuration ?? updatedTestRun.planned_duration,
    analysis_start_offset: rawTestRun.analysisStartOffset ?? updatedTestRun.analysis_start_offset,
    analysis_end_offset: rawTestRun.analysisEndOffset ?? updatedTestRun.analysis_end_offset,
    consolidated_result: rawTestRun.consolidatedResult ?? updatedTestRun.consolidated_result,
    application_release: rawTestRun.applicationRelease ?? updatedTestRun.application_release,
    ci_build_results_url: rawTestRun.ciBuildResultsUrl ?? updatedTestRun.ci_build_results_url,
    deep_links: rawTestRun.deepLinks ?? updatedTestRun.deep_links,
    created_at: rawTestRun.createdAt ?? updatedTestRun.created_at,
    updated_at: rawTestRun.updatedAt ?? updatedTestRun.updated_at,
    reasons_not_valid: rawTestRun.reasonsNotValid ?? updatedTestRun.reasons_not_valid,
    data_warnings: rawTestRun.dataWarnings ?? updatedTestRun.data_warnings,
    adapt_config: rawTestRun.adaptConfig ?? updatedTestRun.adapt_config,
    is_changepoint: rawTestRun.isChangepoint ?? updatedTestRun.is_changepoint,
    is_control_group: rawTestRun.isControlGroup ?? updatedTestRun.is_control_group,
    systems_under_test: rawTestRun.systemUnderTest ?? updatedTestRun.systems_under_test,
    samples_purged_at: rawTestRun.samplesPurgedAt ?? updatedTestRun.samples_purged_at,
    metrics_purged_at: rawTestRun.metricsPurgedAt ?? updatedTestRun.metrics_purged_at,
  };
}

/**
 * Check if two test runs are equal based on key fields
 * This prevents unnecessary re-renders when real-time updates send the same data
 */
function areTestRunsEqual(a: TestRun | null, b: TestRun | null): boolean {
  if (a === b) return true;
  if (!a || !b) return false;

  // Compare key primitive fields that would trigger UI changes
  return (
    a.id === b.id &&
    a.test_run_id === b.test_run_id &&
    a.completed === b.completed &&
    a.abort === b.abort &&
    a.is_stale === b.is_stale &&
    a.start_time === b.start_time &&
    a.end_time === b.end_time &&
    a.duration === b.duration &&
    a.completion_percentage === b.completion_percentage &&
    a.analysis_start_offset === b.analysis_start_offset &&
    a.analysis_end_offset === b.analysis_end_offset &&
    JSON.stringify(a.status) === JSON.stringify(b.status) &&
    JSON.stringify(a.consolidated_result) === JSON.stringify(b.consolidated_result) &&
    a.application_release === b.application_release &&
    a.is_changepoint === b.is_changepoint &&
    a.is_control_group === b.is_control_group &&
    a.samples_purged_at === b.samples_purged_at &&
    a.metrics_purged_at === b.metrics_purged_at &&
    JSON.stringify(a.tags || []) === JSON.stringify(b.tags || []) &&
    JSON.stringify(a.annotations || []) === JSON.stringify(b.annotations || []) &&
    JSON.stringify(a.deep_links || {}) === JSON.stringify(b.deep_links || {}) &&
    JSON.stringify(a.reasons_not_valid || []) === JSON.stringify(b.reasons_not_valid || []) &&
    JSON.stringify(a.data_warnings || []) === JSON.stringify(b.data_warnings || [])
  );
}

interface UseTestRunDataOptions {
  testRunId: string;
  onLoadComplete?: (testRun: TestRun) => void;
}

interface UseTestRunDataReturn {
  testRun: TestRun | null;
  loading: boolean;
  error: string | null;
  setTestRun: React.Dispatch<React.SetStateAction<TestRun | null>>;
  refreshTestRun: () => Promise<void>;
  editingState: EditingState;
  setEditingState: React.Dispatch<React.SetStateAction<EditingState>>;
}

/**
 * Hook for managing test run data loading and real-time updates
 */
export function useTestRunData({ testRunId, onLoadComplete }: UseTestRunDataOptions): UseTestRunDataReturn {
  const searchParams = useSearchParams();

  const [testRun, setTestRun] = useState<TestRun | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [editingState, setEditingState] = useState<EditingState>({
    isEditingTags: false,
    editingTags: [],
    allAvailableTags: [],
    tagsSaving: false,
    isEditingAnnotations: false,
    editingAnnotations: '',
    annotationsSaving: false,
  });

  // Real-time updates subscription
  useTestRunRealtime({
    enabled: true,
    onTestRunUpdated: (updatedTestRun: TestRun) => {
      const matchesCurrentRun =
        updatedTestRun.id === testRun?.id ||
        (updatedTestRun as unknown as Record<string, unknown>).testRunId === testRunId ||
        updatedTestRun.test_run_id === testRunId;

      if (matchesCurrentRun) {
        const normalizedTestRun = normalizeTestRun(updatedTestRun);

        // Only update state if data actually changed to prevent unnecessary re-renders
        if (!areTestRunsEqual(testRun, normalizedTestRun)) {
          setTestRun(normalizedTestRun);
        }
      }
    },
  });

  // Extract primitive values from searchParams for stable dependencies
  const system = searchParams.get('system') ?? '';
  const environment = searchParams.get('environment') ?? '';
  const workload = searchParams.get('workload') ?? '';
  const organizationId = searchParams.get('organizationId') ?? '';

  // Refresh test run data
  const refreshTestRun = useCallback(async () => {
    try {
      const data = await fetchTestRun(testRunId, searchParams);
      setTestRun(data);
      setEditingState(prev => ({
        ...prev,
        editingTags: [...(data.tags || [])],
        editingAnnotations: (data.annotations || []).join(', '),
      }));
    } catch (err) {
      const errorMessage = err && typeof err === 'object' && 'message' in err
        ? (err as Error).message
        : 'Failed to refresh test run';
      console.error('Failed to refresh test run:', errorMessage);
    }
  }, [testRunId, searchParams]);

  // Load test run data on mount
  useEffect(() => {
    const loadTestRun = async () => {
      try {
        setLoading(true);
        setError(null);
        const data = await fetchTestRun(testRunId, searchParams);

        setTestRun(data);
        setEditingState(prev => ({
          ...prev,
          editingTags: [...(data.tags || [])],
          editingAnnotations: (data.annotations || []).join(', '),
        }));

        onLoadComplete?.(data);
      } catch (err) {
        console.error('Failed to load test run:', err);
        setError(
          err && typeof err === 'object' && 'message' in err
            ? (err as Error).message
            : 'Failed to load test run details'
        );
      } finally {
        setLoading(false);
      }
    };

    if (testRunId) {
      loadTestRun();
    }
  // Use primitive param values instead of searchParams object to prevent spurious refetches
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [testRunId, system, environment, workload, organizationId, onLoadComplete]);

  return {
    testRun,
    loading,
    error,
    setTestRun,
    refreshTestRun,
    editingState,
    setEditingState,
  };
}
