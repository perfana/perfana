'use client';

import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { authenticatedFetch } from '@/lib/api';
import { fetchDynatraceDashboards, DynatraceDashboard } from '@/lib/dynatrace';
import {
  ApplicationDashboard,
  Panel,
  MetricComparison,
  GraphData,
  CompareSeries,
  DataSource,
  RelatedTestRun,
  ComparisonStatus,
} from '../types';
import {
  controlGroupOption,
  DEFAULT_DISPLAY_CONFIG,
  DisplayConfig,
} from '../utils/compare-utils';
import { fetchControlGroup, type ControlGroup } from '@/lib/control-group-baseline';
import { TestRun } from '@/types/test-runs';
import { isGrafana, isPerformanceTest, isSplunk, isLoki, isElasticsearch } from '@/lib/metrics-source-utils';
import { fetchComparison } from '../utils/compare-fetch';
import type { CompareView } from '../utils/preset-view';
import { useTestRunChange } from '../../../hooks/useTestRunChange';

interface UseCompareDataProps {
  testRun: TestRun | null;
  testRunId: string;
  compareExpanded: boolean;
}

export function useCompareData({ testRun, testRunId, compareExpanded }: UseCompareDataProps) {
  // Related test runs state
  const [relatedTestRuns, setRelatedTestRuns] = useState<RelatedTestRun[]>([]);
  const [loading, setLoading] = useState(false);
  /** True once the related runs have answered (or failed); a replayed baseline waits for it. */
  const [relatedTestRunsLoaded, setRelatedTestRunsLoaded] = useState(false);
  const [comparisonStatus, setComparisonStatus] = useState<ComparisonStatus | null>(null);
  const [selectedTestRun, setSelectedTestRun] = useState<RelatedTestRun | null>(null);
  // The run's control group, offered as a baseline. `undefined` until asked for, `null` when
  // the run has none — kept apart so a run with no group is not re-asked on every render.
  const [controlGroup, setControlGroup] = useState<ControlGroup | null | undefined>(undefined);

  // Source and selection state
  const [selectedSource, setSelectedSource] = useState<DataSource>('grafana');
  const [availableSources, setAvailableSources] = useState<DataSource[]>([]);

  // Dashboard state
  const [dashboards, setDashboards] = useState<ApplicationDashboard[]>([]);
  const [dashboardsLoading, setDashboardsLoading] = useState(false);
  const [selectedDashboard, setSelectedDashboard] = useState<ApplicationDashboard | null>(null);

  // Panel state
  const [selectedMetric, setSelectedMetric] = useState<Panel | null>(null);

  // Dynatrace state
  const [dynatraceDashboards, setDynatraceDashboards] = useState<DynatraceDashboard[]>([]);
  const [dynatraceDashboardsLoading, setDynatraceDashboardsLoading] = useState(false);

  // Series selection state
  const [addedSeries, setAddedSeries] = useState<CompareSeries[]>([]);

  // Metrics comparison state
  const [metricsLoading, setMetricsLoading] = useState(false);
  const [metricComparisons, setMetricComparisons] = useState<MetricComparison[]>([]);

  // Filter state
  const [seriesSearchText, setSeriesSearchText] = useState<string>('');
  const [showPercentiles, setShowPercentiles] = useState<boolean>(false);
  const [displayConfig, setDisplayConfig] = useState<DisplayConfig>(DEFAULT_DISPLAY_CONFIG);

  // Graph state
  const [showGraphs, setShowGraphs] = useState<{ [key: string]: boolean }>({});
  const [graphData, setGraphData] = useState<{ [key: string]: GraphData }>({});
  const [graphLoading, setGraphLoading] = useState<{ [key: string]: boolean }>({});

  // Load related test runs for comparison
  const fetchRelatedTestRuns = useCallback(async () => {
    if (!testRun) return;

    try {
      setLoading(true);
      const system = testRun.systems_under_test?.name;
      const environment = testRun.test_environment;
      const workload = testRun.workload;

      let url = `/test-runs/${testRunId}/related`;
      if (system && environment && workload) {
        const queryParams = new URLSearchParams({ system, environment, workload });
        url += `?${queryParams.toString()}`;
      }

      const response = await authenticatedFetch(url);
      if (response.ok) {
        const data = await response.json();
        setRelatedTestRuns(data || []);

        setComparisonStatus({
          hasBaseline: data.length > 0,
          totalComparisons: Math.min(data.length, 5),
          differences: 0,
          status: data.length > 0 ? 'success' : 'info'
        });
      } else {
        setRelatedTestRuns([]);
        setComparisonStatus({ hasBaseline: false, totalComparisons: 0, differences: 0, status: 'info' });
      }
    } catch (error) {
      console.error('Error fetching related test runs:', error);
      setRelatedTestRuns([]);
      setComparisonStatus({ hasBaseline: false, totalComparisons: 0, differences: 0, status: 'info' });
    } finally {
      setLoading(false);
      setRelatedTestRunsLoaded(true);
    }
  }, [testRun, testRunId]);

  // Load Grafana dashboards
  const fetchApplicationDashboards = useCallback(async (): Promise<ApplicationDashboard[]> => {
    if (!testRun) return [];

    try {
      setDashboardsLoading(true);
      const url = `/grafana/application-dashboards?systemId=${encodeURIComponent(testRun.system_under_test_id || '')}&environment=${encodeURIComponent(testRun.test_environment)}&hasData=true`;

      const response = await authenticatedFetch(url, {
        headers: { 'Content-Type': 'application/json' },
      });

      if (response.ok) {
        const dashboardsData = await response.json();
        setDashboards(dashboardsData);
        return dashboardsData;
      } else {
        setDashboards([]);
        return [];
      }
    } catch (error) {
      console.error('Error fetching application dashboards:', error);
      setDashboards([]);
      return [];
    } finally {
      setDashboardsLoading(false);
    }
  }, [testRun]);

  // Load Dynatrace dashboards
  const fetchDynatraceDashboardsList = useCallback(async () => {
    if (!testRun) return;

    try {
      setDynatraceDashboardsLoading(true);
      const systemId = testRun.system_under_test_id;
      const environment = testRun.test_environment;
      const workload = testRun.workload;

      if (!systemId || !environment || !workload) {
        setDynatraceDashboards([]);
        return;
      }

      const dashboardsData = await fetchDynatraceDashboards(systemId, environment, workload);
      setDynatraceDashboards(dashboardsData);
    } catch (error) {
      console.error('Error fetching Dynatrace dashboards:', error);
      setDynatraceDashboards([]);
    } finally {
      setDynatraceDashboardsLoading(false);
    }
  }, [testRun]);

  // Only the latest comparison request may write state. Switching baseline while one is out
  // (control group <-> run, run <-> run) would otherwise let whichever answers last win, pairing
  // one baseline's numbers with the other's legend; the control-group call waits on an extra
  // request per panel, so it routinely answers last.
  const comparisonRequestRef = useRef(0);
  // The latest run, read by the fetch: its identity changes on every realtime update, and a fetch
  // keyed on it reloaded the table each time.
  const testRunRef = useRef(testRun);
  testRunRef.current = testRun;

  // Fetch metrics comparison. `silent` refreshes in place: the table keeps its rows until the
  // reply lands, and only the latest request may write state.
  const fetchMetricsComparison = useCallback(async ({ silent = false }: { silent?: boolean } = {}) => {
    const run = testRunRef.current;
    if (!selectedTestRun || !run || addedSeries.length === 0) return;
    const request = ++comparisonRequestRef.current;
    const isStale = () => request !== comparisonRequestRef.current;

    if (!silent) setMetricsLoading(true);
    let failed = false;
    const comparisons = await fetchComparison(run, selectedTestRun, addedSeries, { onError: () => { failed = true; } });
    if (isStale()) return;
    // A refresh that could not read everything leaves the table as it is.
    if (!(silent && failed)) setMetricComparisons(comparisons);
    setMetricsLoading(false);
  }, [selectedTestRun, addedSeries]);

  // A series handed over from Graphs or Trends carries no Dynatrace host labels (those cards
  // never store them), and it can arrive before these dashboards load: fill them in here.
  useEffect(() => {
    if (dynatraceDashboards.length === 0) return;
    const hosts = new Map(dynatraceDashboards.map((d) => [d.dashboardLabel, d.hostLabels]));
    setAddedSeries((prev) => {
      const missing = (s: CompareSeries) => !s.hostLabels?.length && hosts.get(s.dashboardLabel)?.length;
      return prev.some(missing) ? prev.map((s) => (missing(s) ? { ...s, hostLabels: hosts.get(s.dashboardLabel) } : s)) : prev;
    });
  }, [dynatraceDashboards, addedSeries.length]);

  // Get all dashboards merged for the grouped dropdown
  const getAllDashboardsMerged = useCallback((): ApplicationDashboard[] => {
    const grafanaOnly = dashboards.filter(d => isGrafana(d));
    const perfTestOnly = dashboards.filter(d => isPerformanceTest(d));
    const splunkOnly = dashboards.filter(d => isSplunk(d));
    const lokiOnly = dashboards.filter(d => isLoki(d));
    const esOnly = dashboards.filter(d => isElasticsearch(d));
    const dynatraceAsDashboards: ApplicationDashboard[] = dynatraceDashboards.map((d, index) => ({
      id: `dynatrace-${index}`,
      dashboard_label: d.dashboardLabel,
      dashboard_name: d.dashboardLabel,
      dashboard_uid: `dynatrace-${d.dashboardLabel}`,
      source_type: 'dynatrace',
      hostLabels: d.hostLabels,
    } as ApplicationDashboard));
    return [...grafanaOnly, ...perfTestOnly, ...splunkOnly, ...lokiOnly, ...esOnly, ...dynatraceAsDashboards];
  }, [dashboards, dynatraceDashboards]);

  // Get dashboards filtered by selected source (kept for backward compatibility)
  const getFilteredDashboards = useCallback((): ApplicationDashboard[] => {
    if (selectedSource === 'grafana') {
      return dashboards.filter(d => isGrafana(d));
    } else if (selectedSource === 'performance-metrics') {
      return dashboards.filter(d => isPerformanceTest(d));
    } else if (selectedSource === 'dynatrace') {
      return dynatraceDashboards.map((d, index) => ({
        id: `dynatrace-${index}`,
        dashboard_label: d.dashboardLabel,
        dashboard_name: d.dashboardLabel,
        dashboard_uid: `dynatrace-${d.dashboardLabel}`,
        source_type: 'dynatrace',
        hostLabels: d.hostLabels,
      } as ApplicationDashboard));
    }
    return dashboards;
  }, [selectedSource, dashboards, dynatraceDashboards]);

  // Compute available sources based on dashboards
  useEffect(() => {
    const sources: DataSource[] = [];

    const hasGrafana = dashboards.some(d => isGrafana(d));
    if (hasGrafana) sources.push('grafana');

    if (dynatraceDashboards.length > 0) sources.push('dynatrace');

    const hasPerformanceMetrics = dashboards.some(d => isPerformanceTest(d));
    if (hasPerformanceMetrics) sources.push('performance-metrics');

    setAvailableSources(sources);

    if (sources.length > 0 && !sources.includes(selectedSource)) {
      setSelectedSource(sources[0]);
    }
  }, [dashboards, dynatraceDashboards, selectedSource]);

  // Load data when expanded. Keyed on whether the run and the list exist, not on the run object:
  // every realtime update hands it a new identity, which re-ran this and blanked the body.
  const hasTestRun = !!testRun;
  const relatedRunsEmpty = relatedTestRuns.length === 0;
  const fetchRelatedRef = useRef(fetchRelatedTestRuns);
  fetchRelatedRef.current = fetchRelatedTestRuns;
  useEffect(() => {
    if (compareExpanded && relatedRunsEmpty && hasTestRun) {
      fetchRelatedRef.current();
    }
  }, [compareExpanded, relatedRunsEmpty, hasTestRun]);

  // The control group is asked for once per run, on first expand.
  const anchorRunId = testRun?.test_run_id;
  useEffect(() => {
    if (!compareExpanded || !anchorRunId || controlGroup !== undefined) return;
    let cancelled = false;
    fetchControlGroup(anchorRunId).then((group) => {
      if (!cancelled) setControlGroup(group);
    });
    return () => { cancelled = true; };
  }, [compareExpanded, anchorRunId, controlGroup]);

  // A different run has a different control group.
  useEffect(() => {
    setControlGroup(undefined);
  }, [anchorRunId]);

  /** What the baseline picker offers: the control group first, when the run has one, then the runs. */
  const baselineOptions = useMemo<RelatedTestRun[]>(
    () => (controlGroup ? [controlGroupOption(controlGroup), ...relatedTestRuns] : relatedTestRuns),
    [controlGroup, relatedTestRuns],
  );

  // Undo calls this later, so it reads the options it finds then.
  const baselineOptionsRef = useRef(baselineOptions);
  baselineOptionsRef.current = baselineOptions;
  /** Replaces the whole comparison. */
  const loadView = useCallback((view: CompareView) => {
    setAddedSeries(view.series);
    setSelectedTestRun(baselineOptionsRef.current.find((b) => b.test_run_id === view.baselineId) ?? null);
    setDisplayConfig(view.displayConfig);
    setSeriesSearchText(view.searchText);
    // They name the previous comparison's panel, and a preset is saved with them.
    setSelectedDashboard(null);
    setSelectedMetric(null);
  }, []);

  // Load dashboards when component mounts
  useEffect(() => {
    if (dashboards.length === 0 && testRun) {
      fetchApplicationDashboards();
    }
    if (dynatraceDashboards.length === 0 && testRun) {
      fetchDynatraceDashboardsList();
    }
  }, [testRun, dashboards.length, dynatraceDashboards.length, fetchApplicationDashboards, fetchDynatraceDashboardsList]);

  // Auto-trigger metrics comparison when test run or added series change
  useEffect(() => {
    if (selectedTestRun && addedSeries.length > 0) {
      fetchMetricsComparison();
    } else {
      comparisonRequestRef.current++; // a request still out must not repopulate the cleared table
      setMetricsLoading(false);
      setMetricComparisons([]);
      setShowGraphs({});
      setGraphData({});
      setGraphLoading({});
    }
  }, [selectedTestRun, addedSeries, fetchMetricsComparison]);

  // A realtime change refetches the comparison in place, keeping the rows until the reply lands.
  useTestRunChange(testRun, () => {
    if (selectedTestRun && addedSeries.length > 0) fetchMetricsComparison({ silent: true });
  });

  // An open graph was fetched against the previous baseline. Collapse it rather than draw it
  // under the new one: leaving the control group for a run otherwise kept the group's graph
  // data and drew it as "Baseline (null)". Re-opening refetches (toggleGraph).
  const baselineId = selectedTestRun?.test_run_id;
  useEffect(() => {
    setShowGraphs({});
    setGraphData({});
    setGraphLoading({});
  }, [baselineId]);

  return {
    // State
    relatedTestRuns,
    controlGroup: controlGroup ?? null,
    baselineOptions,
    /** Both halves of baselineOptions have answered, so a missing baseline really is missing. */
    baselineOptionsLoaded: relatedTestRunsLoaded && controlGroup !== undefined,
    loading,
    comparisonStatus,
    selectedTestRun,
    selectedSource,
    availableSources,
    dashboards,
    dashboardsLoading,
    selectedDashboard,
    selectedMetric,
    dynatraceDashboards,
    dynatraceDashboardsLoading,
    addedSeries,
    metricsLoading,
    metricComparisons,
    seriesSearchText,
    showPercentiles,
    displayConfig,
    showGraphs,
    graphData,
    graphLoading,

    // State setters
    setSelectedTestRun,
    setSelectedSource,
    setSelectedDashboard,
    setSelectedMetric,
    setAddedSeries,
    setMetricComparisons,
    setSeriesSearchText,
    setShowPercentiles,
    setDisplayConfig,
    setShowGraphs,
    setGraphData,
    setGraphLoading,

    loadView,

    // Fetch functions
    fetchRelatedTestRuns,
    fetchApplicationDashboards,
    fetchDynatraceDashboardsList,
    fetchMetricsComparison,
    getAllDashboardsMerged,
    getFilteredDashboards,
  };
}
