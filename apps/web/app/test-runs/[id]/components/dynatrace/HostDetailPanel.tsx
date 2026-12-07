'use client';

import { useState, useEffect } from 'react';
import { Box, CircularProgress, Alert } from '@mui/material';
import {
  fetchHostProperties,
  fetchHostMetrics,
  fetchHostProblems,
  storeHostProperties,
  HostPropertiesResponse,
  HostMetricsResponse,
  HostProblemResponse,
  DynatraceConfig
} from '@/lib/dynatrace';
import { TestRun } from '@/types/test-runs';
import HostPropertiesSection from './HostPropertiesSection';
import HostPerformanceGraphs from './HostPerformanceGraphs';
import HostProblemsSection from './HostProblemsSection';

interface DynatraceEntityMapping {
  id: string;
  entityId: string;
  entityDisplayName: string;
  entityType: string;
  systemUnderTestId: string;
  testEnvironment?: string;
  workload?: string;
  level: string;
  createdAt: string;
  updatedAt: string;
}

interface HostDetailPanelProps {
  host: DynatraceEntityMapping;
  testRun: TestRun;
  config: DynatraceConfig;
}

function errorMessage(err: unknown, fallback: string): string {
  return err && typeof err === 'object' && 'message' in err
    ? (err as Error).message
    : fallback;
}

/**
 * Properties, metrics and problems are three independent Dynatrace calls. They
 * used to share one Promise.all, so a single failing call (a problems API the
 * token cannot read, a metrics timeout) blanked the whole panel. Each section now
 * settles on its own and shows its own error; the others still render.
 */
export default function HostDetailPanel({
  host,
  testRun,
  config
}: HostDetailPanelProps) {
  const [loading, setLoading] = useState(true);

  const [properties, setProperties] = useState<HostPropertiesResponse | null>(null);
  const [metrics, setMetrics] = useState<HostMetricsResponse | null>(null);
  const [problems, setProblems] = useState<HostProblemResponse[]>([]);

  const [propertiesError, setPropertiesError] = useState<string | null>(null);
  const [metricsError, setMetricsError] = useState<string | null>(null);
  const [problemsError, setProblemsError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;

    const fetchHostData = async () => {
      setLoading(true);
      setPropertiesError(null);
      setMetricsError(null);
      setProblemsError(null);

      const { start_time: start, end_time: end } = testRun;
      const [propertiesResult, metricsResult, problemsResult] = await Promise.allSettled([
        fetchHostProperties(host.entityId, config.id),
        start && end
          ? fetchHostMetrics(host.entityId, start, end, config.id)
          : Promise.resolve(null),
        start && end
          ? fetchHostProblems(host.entityId, start, end, config.id)
          : Promise.resolve([] as HostProblemResponse[]),
      ]);
      if (cancelled) return;

      if (propertiesResult.status === 'fulfilled') {
        setProperties(propertiesResult.value);
      } else {
        console.error('Error fetching host properties:', propertiesResult.reason);
        setProperties(null);
        setPropertiesError(errorMessage(propertiesResult.reason, 'Failed to fetch host properties'));
      }

      if (metricsResult.status === 'fulfilled') {
        setMetrics(metricsResult.value);
      } else {
        console.error('Error fetching host metrics:', metricsResult.reason);
        setMetrics(null);
        setMetricsError(errorMessage(metricsResult.reason, 'Failed to fetch host metrics'));
      }

      if (problemsResult.status === 'fulfilled') {
        setProblems(problemsResult.value ?? []);
      } else {
        console.error('Error fetching host problems:', problemsResult.reason);
        setProblems([]);
        setProblemsError(errorMessage(problemsResult.reason, 'Failed to fetch host problems'));
      }

      setLoading(false);

      // Auto-store properties to test_run_configs
      const propertiesData = propertiesResult.status === 'fulfilled' ? propertiesResult.value : null;
      if (propertiesData && testRun.id) {
        try {
          await storeHostProperties(
            host.entityId,
            testRun.id,
            host.entityDisplayName,
            propertiesData.properties
          );
        } catch (storeError) {
          console.warn('Failed to store host properties:', storeError);
          // Don't fail the whole component if storage fails
        }
      }
    };

    fetchHostData();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [host.entityId, testRun.id]);

  if (loading) {
    return (
      <Box textAlign="center" py={4}>
        <CircularProgress size={32} />
      </Box>
    );
  }

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
      {/* Host Properties Section */}
      {propertiesError ? (
        <Alert severity="error" data-testid="host-properties-error">
          Host properties could not be loaded: {propertiesError}
        </Alert>
      ) : properties && (
        <HostPropertiesSection
          properties={properties}
          hostId={host.entityId}
          config={config}
          startTime={testRun.start_time}
          endTime={testRun.end_time}
        />
      )}

      {/* Performance Graphs Section */}
      {metricsError ? (
        <Alert severity="error" data-testid="host-metrics-error">
          Host performance metrics could not be loaded: {metricsError}
        </Alert>
      ) : metrics && testRun.start_time && testRun.end_time && (
        <HostPerformanceGraphs
          metrics={metrics}
          startTime={testRun.start_time}
          endTime={testRun.end_time}
          hostDisplayName={host.entityDisplayName}
        />
      )}

      {/* Problems Section */}
      {problemsError ? (
        <Alert severity="error" data-testid="host-problems-error">
          Host problems could not be loaded: {problemsError}
        </Alert>
      ) : (
        <HostProblemsSection problems={problems} />
      )}
    </Box>
  );
}
