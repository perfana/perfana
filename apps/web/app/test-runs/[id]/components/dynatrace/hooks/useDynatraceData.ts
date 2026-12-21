'use client';

import { useState, useEffect, useCallback } from 'react';
import { authenticatedFetch } from '@/lib/api';
import { TestRun } from '@/types/test-runs';
import {
  DynatraceConfig,
  DynatraceEntity,
  DynatraceEntityMapping,
  RelatedTestRun,
  DrillDownFilters,
} from '../types';
import { deriveFilterOptions } from '../utils/dynatrace-formatters';
import {
  fetchWorkloadDynatraceMappings,
  hasAnyDynatraceMapping,
  hasDynatraceServiceMapping,
} from '../utils/dynatrace-mappings';
import { useTestRunChange } from '../../../hooks/useTestRunChange';

interface UseDynatraceDataProps {
  testRun: TestRun;
  testRunId: string;
  expanded: boolean;
  initialFilters?: DrillDownFilters;
  onConfigurationStatus?: (hasConfiguration: boolean) => void;
}

export function useDynatraceData({
  testRun,
  testRunId,
  expanded,
  initialFilters,
  onConfigurationStatus,
}: UseDynatraceDataProps) {
  // Loading and error state
  // Starts true: the mount effect fetches immediately, and starting false let the
  // configuration-status effect report "not configured" before the first answer.
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Data state
  const [configs, setConfigs] = useState<DynatraceConfig[]>([]);
  const [entities, setEntities] = useState<DynatraceEntity[]>([]);
  const [entityMappings, setEntityMappings] = useState<DynatraceEntityMapping[]>([]);
  const [metricNames, setMetricNames] = useState<string[]>([]);

  // Filter state
  const [selectedScenario, setSelectedScenario] = useState<string | null>(null);
  const [selectedTransaction, setSelectedTransaction] = useState<string | null>(null);
  const [selectedSampler, setSelectedSampler] = useState<string | null>(null);
  const [minDuration, setMinDuration] = useState<string>('');
  const [maxDuration, setMaxDuration] = useState<string>('');

  // Tab state
  const [tabValue, setTabValue] = useState(0);
  const [primaryTabValue, setPrimaryTabValue] = useState(0);

  // Comparison state
  const [relatedTestRuns, setRelatedTestRuns] = useState<RelatedTestRun[]>([]);
  const [selectedComparisonTestRun, setSelectedComparisonTestRun] = useState<RelatedTestRun | null>(null);
  const [comparisonLoading, setComparisonLoading] = useState(false);

  // Derive filter options from metric names
  const filterOptions = deriveFilterOptions(
    metricNames,
    selectedScenario,
    selectedTransaction,
    selectedSampler
  );

  // Fetch the card's own data: configs + entity mappings, both Perfana rows.
  //
  // `loading` covers ONLY these two. The request-name list is fetched alongside
  // in its own effect below and deliberately not awaited here: it is a distinct
  // scan over the run's requests and on a large run it took seconds, during which
  // the collapsed card sat on a spinner for two counts it already had. The two
  // requests are issued together rather than chained — the mappings query does not
  // need the config list, it only used to be skipped when there were none.
  const fetchDynatraceData = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);

      // Shared with the drill-down gate (useConfigurationStatus) so the two cannot
      // disagree on scoping or on what counts as "configured".
      const { configs: configsData, mappings: mappingsData } = await fetchWorkloadDynatraceMappings({
        system_under_test_id: testRun.system_under_test_id,
        test_environment: testRun.test_environment,
        workload: testRun.workload,
      });
      setConfigs(configsData);
      setEntityMappings(mappingsData);
      setEntities(
        mappingsData.map((mapping: DynatraceEntityMapping) => ({
          entityId: mapping.entityId,
          displayName: mapping.entityDisplayName,
          type: mapping.entityType,
          tags: [],
        }))
      );
    } catch (err) {
      const errorMessage = err && typeof err === 'object' && 'message' in err
        ? (err as Error).message
        : 'Failed to fetch Dynatrace data';
      setError(errorMessage);
      setConfigs([]);
      setEntities([]);
      setEntityMappings([]);
    } finally {
      setLoading(false);
    }
  }, [testRun.system_under_test_id, testRun.test_environment, testRun.workload]);

  // Request names drive the drill-down filter dropdowns only. Slow on a large run,
  // so it never gates the card — the metrics badge just appears when it lands.
  const fetchRequestNames = useCallback(async () => {
    try {
      const response = await authenticatedFetch(`/test-runs/${encodeURIComponent(testRunId)}/request-names`);
      const names: string[] = response.ok ? (await response.json()) || [] : [];
      // Keep the same array when nothing changed: a new one re-runs the drill-down filter below.
      setMetricNames((prev) => (prev.length === names.length && prev.every((n, i) => n === names[i]) ? prev : names));
    } catch {
      setMetricNames([]);
    }
  }, [testRunId]);

  // Mappings are configuration and are not refetched on a change; the request names are.
  useTestRunChange(testRun, fetchRequestNames);

  // Scope read off the run's own fields, not the testRun object, so the callback keeps its
  // identity across realtime updates and the related-runs effect does not re-run on each one.
  const system = testRun.systems_under_test?.name;
  const environment = testRun.test_environment;
  const workload = testRun.workload;

  // Fetch related test runs for comparison
  const fetchRelatedTestRuns = useCallback(async () => {
    try {
      setComparisonLoading(true);

      let url = `/test-runs/${encodeURIComponent(testRunId)}/related`;
      if (system && environment && workload) {
        const queryParams = new URLSearchParams({ system, environment, workload });
        url += `?${queryParams.toString()}`;
      }

      const response = await authenticatedFetch(url);
      if (response.ok) {
        const data = await response.json();
        setRelatedTestRuns(data || []);
      } else {
        setRelatedTestRuns([]);
      }
    } catch {
      setRelatedTestRuns([]);
    } finally {
      setComparisonLoading(false);
    }
  }, [system, environment, workload, testRunId]);

  // Initial data fetch
  useEffect(() => {
    fetchDynatraceData();
  }, [fetchDynatraceData]);

  useEffect(() => {
    fetchRequestNames();
  }, [fetchRequestNames]);

  // Fetch related test runs when expanded
  useEffect(() => {
    if (expanded && relatedTestRuns.length === 0) {
      fetchRelatedTestRuns();
    }
  }, [expanded, relatedTestRuns.length, fetchRelatedTestRuns]);

  // Report the drill-down gate to the parent. This feeds the "View in Dynatrace"
  // menu items, which open the Services tab, so it is the SERVICE check — not the
  // card's own any-mapping visibility rule. It used to report any mapping here and
  // overwrite the page's service-only answer, so a host-only workload offered a
  // drill-down that landed on an empty Services tab.
  const hasServiceMapping = hasDynatraceServiceMapping(entityMappings);
  useEffect(() => {
    if (!loading && onConfigurationStatus) {
      onConfigurationStatus(hasServiceMapping);
    }
  }, [loading, hasServiceMapping, onConfigurationStatus]);

  // Apply initial filters
  useEffect(() => {
    if (initialFilters && metricNames.length > 0) {
      const availableScenarios = [...new Set(metricNames.map(name => name.split('|')[0]))];

      let matchedScenario: string | undefined;
      if (initialFilters.scenario && availableScenarios.includes(initialFilters.scenario)) {
        matchedScenario = initialFilters.scenario;
      } else if (initialFilters.transaction) {
        const matchingMetric = metricNames.find(name => name.split('|')[1] === initialFilters.transaction);
        if (matchingMetric) {
          matchedScenario = matchingMetric.split('|')[0];
        }
      }

      if (matchedScenario) {
        setSelectedScenario(matchedScenario);

        if (initialFilters.transaction) {
          const availableTransactions = [...new Set(metricNames
            .filter(name => name.startsWith(`${matchedScenario}|`))
            .map(name => name.split('|')[1])
            .filter(Boolean)
          )];

          if (availableTransactions.includes(initialFilters.transaction)) {
            setSelectedTransaction(initialFilters.transaction);

            if (initialFilters.sampler) {
              const availableSamplers = [...new Set(metricNames
                .filter(name => name.startsWith(`${matchedScenario}|${initialFilters.transaction}|`))
                .map(name => name.split('|')[2])
                .filter(Boolean)
              )];

              if (availableSamplers.includes(initialFilters.sampler)) {
                setSelectedSampler(initialFilters.sampler);
              }
            }
          }
        }
      }
    }
  }, [initialFilters, metricNames]);

  // Filter entities by type
  const serviceEntities = entityMappings.filter(m => m.entityType === 'SERVICE');
  const hostEntities = entityMappings.filter(m => m.entityType === 'HOST');

  // Default the primary tab. Context-menu drill-downs (view in Dynatrace from
  // performance analysis, anomaly detection, apdex SLO, top-10 lists) carry
  // initialFilters and are service-scoped, so open on Services (index 1).
  // Otherwise default to Hosts (index 0) when hosts exist, else Services — a
  // host-less run must not open on the disabled, empty Hosts tab.
  // Runs once when mappings first arrive; user clicks afterwards are preserved.
  const [primaryTabDefaulted, setPrimaryTabDefaulted] = useState(false);
  useEffect(() => {
    if (primaryTabDefaulted || entityMappings.length === 0) return;
    const preferServices = initialFilters && serviceEntities.length > 0;
    setPrimaryTabValue(preferServices || hostEntities.length === 0 ? 1 : 0);
    setPrimaryTabDefaulted(true);
  }, [primaryTabDefaulted, entityMappings.length, hostEntities.length, serviceEntities.length, initialFilters]);

  // Handle tab changes
  const handleTabChange = (_event: React.SyntheticEvent, newValue: number) => {
    setTabValue(newValue);
  };

  const handlePrimaryTabChange = (_event: React.SyntheticEvent, newValue: number) => {
    setPrimaryTabValue(newValue);
  };

  // Handle scenario change
  const handleScenarioChange = (newValue: string | null) => {
    setSelectedScenario(newValue);
    setSelectedTransaction(null);
    setSelectedSampler(null);
  };

  // Handle transaction change
  const handleTransactionChange = (newValue: string | null) => {
    setSelectedTransaction(newValue);
    setSelectedSampler(null);
  };

  return {
    // State
    loading,
    error,
    configs,
    entities,
    entityMappings,
    metricNames,
    serviceEntities,
    hostEntities,
    hasAnyMapping: hasAnyDynatraceMapping(entityMappings),

    // Filter state
    selectedScenario,
    selectedTransaction,
    selectedSampler,
    minDuration,
    maxDuration,
    filterOptions,

    // Tab state
    tabValue,
    primaryTabValue,

    // Comparison state
    relatedTestRuns,
    selectedComparisonTestRun,
    comparisonLoading,

    // Handlers
    handleTabChange,
    handlePrimaryTabChange,
    handleScenarioChange,
    handleTransactionChange,
    setSelectedSampler,
    setMinDuration,
    setMaxDuration,
    setSelectedComparisonTestRun,
    fetchRelatedTestRuns,
  };
}
