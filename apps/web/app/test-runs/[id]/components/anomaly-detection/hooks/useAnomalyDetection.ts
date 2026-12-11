'use client';

import { useState, useEffect, useCallback, useMemo, useRef, MutableRefObject } from 'react';
import { useRouter } from 'next/navigation';
import { TestRun } from '@/types/test-runs';
import { authenticatedFetch } from '@/lib/api';
import { generateConfigHash } from '@/lib/config-hash';
import { deleteAnomalyData, DeleteAnomalyRequest } from '@/lib/anomaly-api';
import { AnomalyData, AnomalySummary, MetricTrendData, ConfigFormData, AdaptConclusion, DrawerData, ConfigScope } from '../types';
import { useUpdateAdaptConfig } from './useUpdateAdaptConfig';
import { anomalyItemKey, collectPanelTargets } from '../utils';
import { useTestRunChange } from '../../../hooks/useTestRunChange';

// Known classification values - anything not in this list shows as "Unclassified"
const KNOWN_CLASSIFICATIONS = new Set([
  'red_duration', 'red_rate', 'red_errors',
  'use_saturation', 'use_utilization', 'use_errors',
  'business_metric', 'infrastructure_metric', 'application_metric'
]);

function matchesSearchPredicate(item: AnomalyData, searchQuery: string): boolean {
  if (!searchQuery?.trim()) return true;
  const searchWords = searchQuery.toLowerCase().split(/\s+/).filter(w => w.length > 0);
  const searchableText = [item.metric_name, item.dashboard_label, item.panel_title, item.conclusion_label, item.classification]
    .filter(Boolean).join(' ').toLowerCase();
  return searchWords.every(w => searchableText.includes(w));
}

function matchesConclusionPredicate(item: AnomalyData, filter: string): boolean {
  return filter === 'all' || (!!item.conclusion_label && item.conclusion_label.toLowerCase() === filter.toLowerCase());
}

function matchesClassificationPredicate(item: AnomalyData, filter: string): boolean {
  if (filter === 'all' || filter === 'higher-is-better' || filter === 'lower-is-better') return true;
  const itemClass = item.classification?.toLowerCase();
  const normalized = itemClass && KNOWN_CLASSIFICATIONS.has(itemClass) ? itemClass : 'unclassified';
  return normalized === filter.toLowerCase();
}

function matchesDashboardPredicate(item: AnomalyData, filter: string): boolean {
  return filter === 'all' || item.dashboard_label === filter;
}

function matchesPanelPredicate(item: AnomalyData, filter: string): boolean {
  return filter === 'all' || item.panel_title === filter;
}

function normalizeItemClassification(item: AnomalyData): string {
  const classification = item.classification?.toLowerCase();
  return classification && KNOWN_CLASSIFICATIONS.has(classification) ? classification : 'unclassified';
}

export type AnomalySortKey =
  | 'dashboard_label'
  | 'panel_title'
  | 'metric_name'
  | 'classification'
  | 'conclusion_label'
  | 'test_value'
  | 'control_group_value'
  | 'difference';

export type SortDirection = 'asc' | 'desc';
export type DiffSortMode = 'absolute' | 'percentage';

const NUMERIC_SORT_KEYS: ReadonlySet<AnomalySortKey> = new Set([
  'test_value',
  'control_group_value',
  'difference',
]);

function toNumberOrNaN(value: string | null | undefined): number {
  if (value === null || value === undefined || value === '') return NaN;
  return parseFloat(value);
}

function getDifferencePercentage(item: AnomalyData): number {
  const diff = toNumberOrNaN(item.difference);
  const control = toNumberOrNaN(item.control_group_value);
  if (isNaN(diff) || isNaN(control) || control === 0) return NaN;
  return (diff / control) * 100;
}

interface UseAnomalyDetectionProps {
  testRun: TestRun | null;
  testRunId: string;
  anomalyExpanded: boolean;
  onAnomalyExpand: (tabIndex?: number) => void;
  parentActiveTab?: number;
  onActiveTabChange?: (tabIndex: number) => void;
  conclusionFilter: string;
  setConclusionFilter: (value: string) => void;
  showToast: (message: string) => void;
  onTestRunUpdate?: (updatedTestRun: TestRun) => void;
  cardRef: MutableRefObject<HTMLDivElement | null>;
}

interface UseAnomalyDetectionReturn {
  // Data state
  anomalyData: AnomalyData[];
  summary: AnomalySummary | null;
  summaryLoading: boolean;
  loading: boolean;
  error: string | undefined;
  dsAdaptConclusion: AdaptConclusion | null;
  trackedCount: number;

  // Tab state
  activeTab: number;
  setActiveTab: (tab: number) => void;

  // Filter & pagination state
  page: number;
  setPage: (page: number) => void;
  rowsPerPage: number;
  setRowsPerPage: (rows: number) => void;
  searchQuery: string;
  setSearchQuery: (query: string) => void;
  classificationFilter: string;
  setClassificationFilter: (filter: string) => void;
  dashboardFilter: string;
  setDashboardFilter: (filter: string) => void;
  panelFilter: string;
  setPanelFilter: (filter: string) => void;

  // Sort state
  sortBy: AnomalySortKey | null;
  sortDirection: SortDirection;
  diffSortMode: DiffSortMode;
  handleSortChange: (key: AnomalySortKey) => void;
  handleDiffSortModeChange: (mode: DiffSortMode) => void;

  // Row state
  expandedRows: Set<string>;
  trendsData: Record<string, MetricTrendData[]>;
  trendsLoading: Record<string, boolean>;

  // Drawer state
  drawerOpen: Record<string, boolean>;
  /** null = the fetch failed for that row; the drawer renders an empty state. */
  drawerData: Record<string, DrawerData | null>;
  drawerLoading: Record<string, boolean>;
  chartKey: Record<string, number>;

  // Config form state
  showConfigForm: Record<string, boolean>;
  configFormData: Record<string, unknown>;

  // Derived data
  filteredData: AnomalyData[];
  paginatedData: AnomalyData[];
  conclusionsForDropdown: string[];
  classificationsForDropdown: string[];
  dashboardsForDropdown: string[];
  panelsForDropdown: string[];

  // Ref for pending conclusion
  pendingConclusionRef: MutableRefObject<string | null>;

  hasActiveFilters: boolean;

  // Handlers
  handleExpand: (tabIndex?: number) => void;
  handleCollapse: () => void;
  handleRowToggle: (rowKey: string) => void;
  handleDrawerToggle: (rowKey: string) => void;
  handleConfigFormToggle: (rowKey: string) => void;
  /**
   * Writes the config and resolves with a one-line summary of what landed, which the caller folds
   * into the single toast it shows after its own re-analysis step. Rejects when nothing was saved;
   * it shows no toast itself.
   */
  handleConfigSave: (rowKey: string, configData: ConfigFormData, scope: ConfigScope) => Promise<string>;
  /** Deletes the stored config at `scope` for the row, handing it back to a template or the defaults. */
  handleConfigRevert: (rowKey: string, scope: 'metric' | 'panel') => Promise<void>;
  handleDeleteAnomaly: (anomaly: AnomalyData, options: { scope: 'metric' | 'panel'; range: 'current-test-run' | 'all-test-runs' }) => Promise<void>;
  handleAcceptResults: () => void;
  handleDenyResults: () => void;
  updateAdaptConfig: (differencesAccepted: 'ACCEPTED' | 'DENIED' | 'TBD') => Promise<void>;
  disableBaselineMode: () => Promise<void>;
  fetchAnomalyData: (options?: { silent?: boolean }) => Promise<void>;
  handleConclusionFilterChange: (newFilter: string) => void;
  handleSearchChange: (e: React.ChangeEvent<HTMLInputElement>) => void;
  handleConclusionFilterForForm: (e: { target: { value: string } }) => void;
  handleClassificationFilterChange: (e: { target: { value: string } }) => void;
  handleDashboardFilterChange: (e: { target: { value: string } }) => void;
  handlePanelFilterChange: (e: { target: { value: string } }) => void;
  handleClearAllFilters: () => void;
  /** Comment focus: show and expand one row by its anchor key; false until it exists. */
  focusAnomalyRow: (itemKey: string) => boolean;
}

export function useAnomalyDetection({
  testRun,
  testRunId,
  anomalyExpanded,
  onAnomalyExpand,
  parentActiveTab,
  onActiveTabChange,
  conclusionFilter,
  setConclusionFilter,
  showToast,
  onTestRunUpdate,
  cardRef,
}: UseAnomalyDetectionProps): UseAnomalyDetectionReturn {
  const router = useRouter();
  const pendingConclusionRef = useRef<string | null>(null);

  // Use shared hook for updating adapt config
  const { updateAdaptConfig: updateAdaptConfigHook } = useUpdateAdaptConfig({
    testRun,
    showToast,
    onTestRunUpdate
  });

  // Main data state
  const [anomalyData, setAnomalyData] = useState<AnomalyData[]>([]);
  const [summary, setSummary] = useState<AnomalySummary | null>(null);
  const [summaryLoading, setSummaryLoading] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string>();
  const [dsAdaptConclusion, setDsAdaptConclusion] = useState<AdaptConclusion | null>(null);

  // Tab and tracking state
  const [localActiveTab, setLocalActiveTab] = useState<number>(0);
  const activeTab = parentActiveTab !== undefined ? parentActiveTab : localActiveTab;
  const setActiveTab = onActiveTabChange || setLocalActiveTab;
  const [trackedCount, setTrackedCount] = useState<number>(0);

  // Filter and pagination state
  const [page, setPage] = useState(0);
  const [rowsPerPage, setRowsPerPage] = useState(10);
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [classificationFilter, setClassificationFilter] = useState<string>('all');
  const [dashboardFilter, setDashboardFilter] = useState<string>('all');
  const [panelFilter, setPanelFilter] = useState<string>('all');

  // Sort state
  const [sortBy, setSortBy] = useState<AnomalySortKey | null>(null);
  const [sortDirection, setSortDirection] = useState<SortDirection>('asc');
  const [diffSortMode, setDiffSortMode] = useState<DiffSortMode>('absolute');

  // Row interaction state
  const [expandedRows, setExpandedRows] = useState<Set<string>>(new Set());
  const [trendsData, setTrendsData] = useState<Record<string, MetricTrendData[]>>({});
  const [trendsLoading, setTrendsLoading] = useState<Record<string, boolean>>({});

  // Drawer state
  const [drawerOpen, setDrawerOpen] = useState<Record<string, boolean>>({});
  const [drawerData, setDrawerData] = useState<Record<string, DrawerData | null>>({});
  const [drawerLoading, setDrawerLoading] = useState<Record<string, boolean>>({});
  const [chartKey, setChartKey] = useState<Record<string, number>>({});

  // Config form state
  const [showConfigForm, setShowConfigForm] = useState<Record<string, boolean>>({});
  const configFormData: Record<string, unknown> = {};

  // API Functions
  // A silent fetch keeps the rows on screen while a live run's status moves.
  const fetchAnomalyData = useCallback(async (options: { silent?: boolean } = {}) => {
    const silent = options.silent ?? false;
    if (!silent) setLoading(true);
    setError(undefined);
    try {
      const response = await authenticatedFetch(`/test-runs/${testRunId}/anomaly-detection`);
      if (response.ok) {
        const data = await response.json();
        setAnomalyData(data);
      } else {
        const errorMsg = 'Failed to load anomaly detection data';
        setError(errorMsg);
        // A silent refresh runs on every realtime status move, so a failure there must not toast each time.
        if (!silent) showToast(errorMsg);
      }
    } catch (err) {
      const errorMsg = 'Error loading anomaly detection data';
      setError(errorMsg);
      if (!silent) showToast(errorMsg);
    } finally {
      if (!silent) setLoading(false);
    }
  }, [testRunId, showToast]);

  // The collapsed card needs counts only. The full row list is 20k+ rows with configs on a
  // large run, so it is fetched on expand, never on page load.
  const fetchSummary = useCallback(async (options: { silent?: boolean } = {}) => {
    const silent = options.silent ?? false;
    if (!silent) setSummaryLoading(true);
    try {
      const response = await authenticatedFetch(`/test-runs/${testRunId}/anomaly-detection/summary`);
      if (response.ok) setSummary(await response.json());
      else if (!silent) setSummary(null);
    } catch (err) {
      if (!silent) setSummary(null);
    } finally {
      if (!silent) setSummaryLoading(false);
    }
  }, [testRunId]);

  const fetchTrackedRegressionsCount = useCallback(async () => {
    try {
      const response = await authenticatedFetch(`/adapt/tracked-regressions/count?testRunId=${testRunId}`);
      if (response.ok) {
        const data = await response.json();
        setTrackedCount(data.count || 0);
      }
    } catch (err) {
      // Silently fail for count fetch
    }
  }, [testRunId]);

  const fetchDsAdaptConclusion = useCallback(async () => {
    try {
      const response = await authenticatedFetch(`/adapt/conclusion/${testRunId}`);
      if (response.ok) {
        const text = await response.text();
        if (text.trim()) {
          const data = JSON.parse(text);
          setDsAdaptConclusion(data);
        }
      }
    } catch (err) {
      // Silently fail for conclusion fetch
    }
  }, [testRunId]);

  const fetchTrendsData = useCallback(async (rowKey: string, item: AnomalyData) => {
    if (!item.application_dashboard_id || !item.panel_id || !item.metric_name) {
      return;
    }

    setTrendsLoading(prev => ({ ...prev, [rowKey]: true }));

    try {
      const queryParams = new URLSearchParams({
        applicationDashboardId: item.application_dashboard_id,
        panelId: item.panel_id,
        metricName: item.metric_name
      });
      if (item.metrics_source_id) {
        queryParams.set('metricsSourceId', item.metrics_source_id);
      }

      const response = await authenticatedFetch(
        `/metrics/control-group-trends/${testRunId}?${queryParams.toString()}`
      );

      if (response.ok) {
        const data: MetricTrendData[] = await response.json();
        data.sort((a, b) => new Date(a.test_run_start).getTime() - new Date(b.test_run_start).getTime());
        setTrendsData(prev => ({ ...prev, [rowKey]: data }));
      } else {
        setTrendsData(prev => ({ ...prev, [rowKey]: [] }));
      }
    } catch (err) {
      setTrendsData(prev => ({ ...prev, [rowKey]: [] }));
    } finally {
      setTrendsLoading(prev => ({ ...prev, [rowKey]: false }));
    }
  }, [testRunId]);

  const fetchDrawerData = useCallback(async (rowKey: string, item: AnomalyData) => {
    if (!item.application_dashboard_id || !item.panel_id || !item.metric_name) {
      return;
    }

    setDrawerLoading(prev => ({ ...prev, [rowKey]: true }));

    try {
      const dsAdaptParams = new URLSearchParams({
        applicationDashboardId: item.application_dashboard_id,
        panelId: item.panel_id,
        metricName: item.metric_name,
      });
      if (item.metrics_source_id) {
        dsAdaptParams.set('metricsSourceId', item.metrics_source_id);
      }

      const response = await authenticatedFetch(
        `/test-runs/${testRunId}/ds-adapt-result?${dsAdaptParams.toString()}`
      );

      if (response.ok) {
        const data = await response.json();
        setDrawerData(prev => ({ ...prev, [rowKey]: data }));
      } else {
        setDrawerData(prev => ({ ...prev, [rowKey]: null }));
      }
    } catch (err) {
      setDrawerData(prev => ({ ...prev, [rowKey]: null }));
    } finally {
      setDrawerLoading(prev => ({ ...prev, [rowKey]: false }));
    }
  }, [testRunId]);

  // Data filtering
  const getFilteredData = useCallback(() => {
    return anomalyData.filter(item =>
      matchesSearchPredicate(item, searchQuery) &&
      matchesConclusionPredicate(item, conclusionFilter) &&
      matchesClassificationPredicate(item, classificationFilter) &&
      matchesDashboardPredicate(item, dashboardFilter) &&
      matchesPanelPredicate(item, panelFilter)
    );
  }, [anomalyData, searchQuery, conclusionFilter, classificationFilter, dashboardFilter, panelFilter]);

  const filteredData = useMemo(() => getFilteredData(), [getFilteredData]);

  const sortedData = useMemo(() => {
    if (!sortBy) return filteredData;
    const multiplier = sortDirection === 'asc' ? 1 : -1;
    const isNumeric = NUMERIC_SORT_KEYS.has(sortBy);

    const getNumericValue = (item: AnomalyData): number => {
      if (sortBy === 'difference' && diffSortMode === 'percentage') {
        return getDifferencePercentage(item);
      }
      return toNumberOrNaN(item[sortBy as 'test_value' | 'control_group_value' | 'difference']);
    };

    const getStringValue = (item: AnomalyData): string => {
      const raw = item[sortBy as Exclude<AnomalySortKey, 'test_value' | 'control_group_value' | 'difference'>];
      return (raw ?? '').toString().toLowerCase();
    };

    return [...filteredData].sort((a, b) => {
      if (isNumeric) {
        const aVal = getNumericValue(a);
        const bVal = getNumericValue(b);
        const aNaN = isNaN(aVal);
        const bNaN = isNaN(bVal);
        if (aNaN && bNaN) return 0;
        if (aNaN) return 1;  // NaN always sorts to the end
        if (bNaN) return -1;
        return (aVal - bVal) * multiplier;
      }
      const aVal = getStringValue(a);
      const bVal = getStringValue(b);
      if (aVal < bVal) return -1 * multiplier;
      if (aVal > bVal) return 1 * multiplier;
      return 0;
    });
  }, [filteredData, sortBy, sortDirection, diffSortMode]);

  const paginatedData = useMemo(() => sortedData.slice(page * rowsPerPage, page * rowsPerPage + rowsPerPage), [sortedData, page, rowsPerPage]);

  const handleSortChange = useCallback((key: AnomalySortKey) => {
    if (sortBy === key) {
      setSortDirection(d => (d === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortBy(key);
      setSortDirection('asc');
    }
    setPage(0);
  }, [sortBy]);

  const handleDiffSortModeChange = useCallback((mode: DiffSortMode) => {
    setDiffSortMode(mode);
    if (sortBy === 'difference') {
      setPage(0);
    }
  }, [sortBy]);

  // Dropdown options — faceted: each dropdown shows values available given all OTHER active filters
  const dashboardsForDropdown = useMemo(() => {
    const filtered = anomalyData.filter(item =>
      matchesSearchPredicate(item, searchQuery) &&
      matchesConclusionPredicate(item, conclusionFilter) &&
      matchesClassificationPredicate(item, classificationFilter)
    );
    return [...new Set(filtered.map(item => item.dashboard_label).filter((v): v is string => !!v))].sort();
  }, [anomalyData, searchQuery, conclusionFilter, classificationFilter]);

  const panelsForDropdown = useMemo(() => {
    const filtered = anomalyData.filter(item =>
      matchesSearchPredicate(item, searchQuery) &&
      matchesConclusionPredicate(item, conclusionFilter) &&
      matchesClassificationPredicate(item, classificationFilter) &&
      matchesDashboardPredicate(item, dashboardFilter)
    );
    return [...new Set(filtered.map(item => item.panel_title).filter((v): v is string => !!v))].sort();
  }, [anomalyData, searchQuery, conclusionFilter, classificationFilter, dashboardFilter]);

  const conclusionsForDropdown = useMemo(() => {
    const filtered = anomalyData.filter(item =>
      matchesSearchPredicate(item, searchQuery) &&
      matchesClassificationPredicate(item, classificationFilter) &&
      matchesDashboardPredicate(item, dashboardFilter) &&
      matchesPanelPredicate(item, panelFilter)
    );
    return [...new Set(filtered.map(item => item.conclusion_label).filter((v): v is string => !!v))];
  }, [anomalyData, searchQuery, classificationFilter, dashboardFilter, panelFilter]);

  const classificationsForDropdown = useMemo(() => {
    const filtered = anomalyData.filter(item =>
      matchesSearchPredicate(item, searchQuery) &&
      matchesConclusionPredicate(item, conclusionFilter) &&
      matchesDashboardPredicate(item, dashboardFilter) &&
      matchesPanelPredicate(item, panelFilter)
    );
    return [...new Set(filtered.map(item => normalizeItemClassification(item)))];
  }, [anomalyData, searchQuery, conclusionFilter, dashboardFilter, panelFilter]);

  // Wrapper function for adapt config
  const updateAdaptConfig = useCallback(async (differencesAccepted: 'ACCEPTED' | 'DENIED' | 'TBD') => {
    const success = await updateAdaptConfigHook(testRunId, differencesAccepted);
    if (success && !onTestRunUpdate) {
      router.refresh();
    }
  }, [updateAdaptConfigHook, testRunId, onTestRunUpdate, router]);

  // Switch from BASELINE mode to DEFAULT mode
  const disableBaselineMode = useCallback(async () => {
    const success = await updateAdaptConfigHook(testRunId, 'TBD', 'DEFAULT');
    if (success && !onTestRunUpdate) {
      router.refresh();
    }
  }, [updateAdaptConfigHook, testRunId, onTestRunUpdate, router]);

  // Event Handlers
  const handleExpand = useCallback((tabIndex?: number) => {
    const wasExpanded = anomalyExpanded;
    onAnomalyExpand(tabIndex);

    if (!wasExpanded) {
      if (anomalyData.length === 0) {
        fetchAnomalyData();
        fetchTrackedRegressionsCount();
        fetchDsAdaptConclusion();
      }
      setTimeout(() => {
        if (cardRef.current) {
          cardRef.current.focus({ preventScroll: true });
        }
      }, 300);
    }

    if (pendingConclusionRef.current) {
      setTimeout(() => {
        const targetConclusion = pendingConclusionRef.current;
        setConclusionFilter(targetConclusion!);
        setPage(0);
        pendingConclusionRef.current = null;
      }, 300);
    }
  }, [anomalyExpanded, onAnomalyExpand, anomalyData.length, fetchAnomalyData, fetchTrackedRegressionsCount, fetchDsAdaptConclusion, cardRef, setConclusionFilter]);

  const handleCollapse = useCallback(() => {
    onAnomalyExpand();
  }, [onAnomalyExpand]);

  const handleRowToggle = useCallback((rowKey: string) => {
    setExpandedRows(prev => {
      const newSet = new Set(prev);
      if (newSet.has(rowKey)) {
        newSet.delete(rowKey);
        setDrawerOpen(prevDrawer => ({ ...prevDrawer, [rowKey]: false }));
      } else {
        newSet.add(rowKey);
        setDrawerOpen(prevDrawer => ({ ...prevDrawer, [rowKey]: true }));
        const rowIndex = parseInt(rowKey.split('_').pop() || '0');
        const item = paginatedData[rowIndex];
        if (item) {
          fetchTrendsData(rowKey, item);
        }
        if (!drawerData[rowKey] && !drawerLoading[rowKey]) {
          fetchDrawerData(rowKey, item);
        }
      }
      return newSet;
    });
  }, [paginatedData, fetchTrendsData, fetchDrawerData, drawerData, drawerLoading]);

  const handleDrawerToggle = useCallback((rowKey: string) => {
    setDrawerOpen(prev => {
      const newState = { ...prev, [rowKey]: !prev[rowKey] };
      if (newState[rowKey] && !drawerData[rowKey] && !drawerLoading[rowKey]) {
        const rowIndex = parseInt(rowKey.split('_').pop() || '0');
        const item = paginatedData[rowIndex];
        if (item) {
          fetchDrawerData(rowKey, item);
        }
      }
      setTimeout(() => {
        setChartKey(prevKeys => ({
          ...prevKeys,
          [rowKey]: (prevKeys[rowKey] || 0) + 1
        }));
      }, 350);
      return newState;
    });
  }, [paginatedData, fetchDrawerData, drawerData, drawerLoading]);

  const handleConfigFormToggle = useCallback((rowKey: string) => {
    setShowConfigForm(prev => ({ ...prev, [rowKey]: !prev[rowKey] }));
  }, []);

  const handleConfigSave = useCallback(async (rowKey: string, configData: ConfigFormData, scope: ConfigScope): Promise<string> => {
    const rowIndex = parseInt(rowKey.split('_').pop() || '0');
    const item = paginatedData[rowIndex];

    if (!item) {
      throw new Error('Could not find metric data for configuration');
    }

    // A null or empty percentage would be stored as `null/100 = 0`: every deviation then counts.
    // The form refuses an empty field; this guards any other caller.
    const percentageThreshold = configData.thresholds.percentageThreshold;
    if (typeof percentageThreshold !== 'number' || !Number.isFinite(percentageThreshold) || percentageThreshold < 0) {
      throw new Error('A percentage threshold of 0 or more is required');
    }
    const minSampleCount = configData.thresholds.minSampleCount;

    // Stored as a panel-level config either way — `all-dashboards` only decides how
    // many dashboards get one, not what kind of row it is.
    const configDataPayload = {
      source: scope === 'metric' ? 'metric' : 'panel',
      ignore: configData.ignore,
      metricClassification: {
        classification: configData.metricClassification.classification,
        // null is "no direction"; absent from an older caller reads the same.
        higherIsBetter: configData.metricClassification.higherIsBetter ?? null
      },
      thresholds: {
        aggregation: configData.thresholds.aggregation,
        percentageThreshold: percentageThreshold / 100,
        iqrThreshold: configData.thresholds.iqrThreshold,
        absoluteThreshold: configData.thresholds.absoluteThreshold,
        // Only an explicit whole number is written; absent means the deployment default.
        ...(typeof minSampleCount === 'number' && Number.isInteger(minSampleCount) && minSampleCount >= 1
          ? { minSampleCount }
          : {})
      },
      // Only an explicit number is written. ADAPT reads the key since v0.2.97.66, so a default
      // of 0 would judge every series with no baseline against zero.
      ...(typeof configData.defaultValueIfControlGroupMissing === 'number' &&
      Number.isFinite(configData.defaultValueIfControlGroupMissing)
        ? { defaultValueIfControlGroupMissing: configData.defaultValueIfControlGroupMissing }
        : {})
    };

    const configHash = generateConfigHash(configDataPayload);

    const targets = scope === 'all-dashboards'
      ? collectPanelTargets(anomalyData, item.panel_title)
      : [item];

    // allSettled, not all: the server writes each target independently and nothing rolls back, so
    // a rejection partway through leaves a subset written. `all` would report that as one opaque
    // error and hide how much landed.
    const results = await Promise.allSettled(targets.map(async (target) => {
      const payload = {
        systemUnderTestId: testRun?.system_under_test_id,
        testEnvironment: testRun?.test_environment,
        workload: testRun?.workload,
        applicationDashboardId: target.application_dashboard_id,
        ...(target.metrics_source_id && { metricsSourceId: target.metrics_source_id }),
        panelId: target.panel_id.toString(),
        metricName: scope === 'metric' ? item.metric_name : undefined,
        configData: {
          ...configDataPayload,
          config_hash: configHash
        }
      };

      const response = await authenticatedFetch('/test-runs/ds-compare-config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });

      if (!response.ok) {
        const errorData = await response.json().catch(() => ({}));
        throw new Error(errorData.message || `Failed to save configuration: ${response.status}`);
      }
    }));

    const failed = results.filter((r): r is PromiseRejectedResult => r.status === 'rejected');
    const saved = results.length - failed.length;

    // A total failure is an error, not a partial success — and a single-target save (metric or
    // panel scope) only ever has one result, so it reports through this same branch.
    if (saved === 0) {
      const reason = failed[0]?.reason;
      throw reason instanceof Error ? reason : new Error('Failed to save configuration');
    }

    setShowConfigForm(prev => ({ ...prev, [rowKey]: false }));
    // Name the count that landed and the count that did not: re-saving is safe (each target is
    // an upsert), so the user needs to know a retry is worth it rather than guessing.
    const summary = failed.length > 0
      ? `Configuration saved on ${saved} of ${results.length} dashboards — ${failed.length} failed: ${
          failed[0]?.reason instanceof Error ? failed[0].reason.message : 'unknown error'
        }`
      : scope === 'all-dashboards'
        ? `Configuration saved for panel "${item.panel_title}" on ${targets.length} dashboard${targets.length === 1 ? '' : 's'}`
        : `Configuration saved (${scope} level)`;

    if (drawerData[rowKey]) {
      setTimeout(() => {
        fetchDrawerData(rowKey, item);
      }, 500);
    }

    setChartKey(prev => ({ ...prev, [rowKey]: (prev[rowKey] || 0) + 1 }));
    return summary;
  }, [paginatedData, anomalyData, testRun, drawerData, fetchDrawerData]);

  const handleConfigRevert = useCallback(async (rowKey: string, scope: 'metric' | 'panel') => {
    const rowIndex = parseInt(rowKey.split('_').pop() || '0');
    const item = paginatedData[rowIndex];
    if (!item) {
      throw new Error('Could not find metric data for configuration');
    }
    if (!testRun?.system_under_test_id || !testRun.test_environment || !testRun.workload) {
      throw new Error('Missing system, environment or workload for this test run');
    }
    if (scope === 'metric' && !item.metric_name) {
      throw new Error('This row has no series name to revert');
    }

    const params = new URLSearchParams({
      systemUnderTestId: testRun.system_under_test_id,
      testEnvironment: testRun.test_environment,
      workload: testRun.workload,
      applicationDashboardId: item.application_dashboard_id,
      panelId: String(item.panel_id),
    });
    if (scope === 'metric') params.set('metricName', item.metric_name);

    const found = await authenticatedFetch(`/test-runs/ds-compare-config?${params.toString()}`);
    // The lookup falls back from the metric row to the panel row; a metric revert must never
    // delete the panel's, which every other series on the panel reads too.
    const row = found.ok
      ? (await found.json()) as { id?: string; metricName?: string | null; configData?: { source?: unknown } | null }
      : null;
    const matches = row?.id && (scope === 'metric' ? row.metricName === item.metric_name : row.metricName == null);
    if (found.status !== 404 && !found.ok) {
      throw new Error(`Failed to look up the configuration: ${found.status}`);
    }
    if (!row || !matches) {
      showToast(scope === 'metric'
        ? 'This series has no setting of its own to revert'
        : 'This panel has no setting of its own to revert');
      setShowConfigForm(prev => ({ ...prev, [rowKey]: false }));
      return;
    }
    // Mapping a Dynatrace host writes this row once and nothing writes it again, so deleting it
    // would lose the classification for good. A hand save rebuilds config_data without `source`.
    if (row.configData?.source === 'dynatrace-host') {
      showToast(
        'This setting comes from the Dynatrace host mapping and nothing would recreate it. ' +
        'Edit and save it instead, or remap the host.'
      );
      return;
    }

    const deleted = await authenticatedFetch(`/test-runs/ds-compare-config/${encodeURIComponent(row.id!)}`, {
      method: 'DELETE',
    });
    if (!deleted.ok) {
      const errorData = await deleted.json().catch(() => ({}));
      throw new Error(errorData.message || `Failed to revert the configuration: ${deleted.status}`);
    }

    setShowConfigForm(prev => ({ ...prev, [rowKey]: false }));
    showToast(
      `Reverted the ${scope === 'metric' ? 'series' : 'panel'} setting. Results are marked outdated; ` +
      're-evaluate to apply the template or defaults now.'
    );
    if (drawerData[rowKey]) {
      setTimeout(() => {
        fetchDrawerData(rowKey, item);
      }, 500);
    }
  }, [paginatedData, testRun, showToast, drawerData, fetchDrawerData]);

  const handleDeleteAnomaly = useCallback(async (
    anomaly: AnomalyData,
    options: { scope: 'metric' | 'panel'; range: 'current-test-run' | 'all-test-runs' }
  ) => {
    try {
      const deleteRequest: DeleteAnomalyRequest = {
        dashboardLabel: anomaly.dashboard_label,
        panelTitle: anomaly.panel_title,
        metricName: options.scope === 'metric' ? anomaly.metric_name : undefined,
        panelId: String(anomaly.panel_id),
        applicationDashboardId: anomaly.application_dashboard_id,
        ...(anomaly.metrics_source_id && { metricsSourceId: anomaly.metrics_source_id }),
        scope: options.scope,
        range: options.range,
      };

      const result = await deleteAnomalyData(testRunId, deleteRequest);

      const scopeText = options.scope === 'metric' ? `metric "${anomaly.metric_name}"` : `all metrics in panel "${anomaly.panel_title}"`;
      const rangeText = options.range === 'current-test-run' ? 'this test run' : 'all test runs';
      showToast(`Successfully deleted ${scopeText} for ${rangeText} (${result.deletedCount} records)`);

      await fetchAnomalyData();
    } catch (err) {
      const errorMessage = err && typeof err === 'object' && 'message' in err
        ? (err as Error).message
        : 'Failed to delete anomaly data';
      showToast(errorMessage);
      throw err;
    }
  }, [testRunId, showToast, fetchAnomalyData]);

  const handleAcceptResults = useCallback(() => updateAdaptConfig('ACCEPTED'), [updateAdaptConfig]);
  const handleDenyResults = useCallback(() => updateAdaptConfig('DENIED'), [updateAdaptConfig]);

  const hasActiveFilters = useMemo(() =>
    searchQuery !== '' || conclusionFilter !== 'all' || classificationFilter !== 'all' ||
    dashboardFilter !== 'all' || panelFilter !== 'all',
    [searchQuery, conclusionFilter, classificationFilter, dashboardFilter, panelFilter]
  );

  const handleClearAllFilters = useCallback(() => {
    setSearchQuery('');
    setConclusionFilter('all');
    setClassificationFilter('all');
    setDashboardFilter('all');
    setPanelFilter('all');
    setPage(0);
  }, [setConclusionFilter]);

  /**
   * Comment focus: show one metric row and expand it, keeping the user's sort. Switches to the
   * Anomaly Detection tab and clears every filter, then an effect pages to the row once the
   * filtered list contains it and expands it. False until the data has loaded or when the run
   * has no such row.
   */
  const pendingFocusRef = useRef<string | null>(null);
  const [focusSeq, setFocusSeq] = useState(0);
  const focusAnomalyRow = useCallback((itemKey: string): boolean => {
    if (!anomalyData.some((r) => anomalyItemKey(r) === itemKey)) return false;
    setActiveTab(0);
    handleClearAllFilters();
    // Row keys carry their page position, so expanded keys from another page are stale.
    setExpandedRows(new Set());
    pendingFocusRef.current = itemKey;
    setFocusSeq((n) => n + 1);
    return true;
  }, [anomalyData, setActiveTab, handleClearAllFilters]);

  useEffect(() => {
    const itemKey = pendingFocusRef.current;
    if (!itemKey) return;
    const idx = sortedData.findIndex((r) => anomalyItemKey(r) === itemKey);
    if (idx < 0) return; // filters not cleared yet
    const targetPage = Math.floor(idx / rowsPerPage);
    if (targetPage !== page) {
      setPage(targetPage);
      return;
    }
    const pos = idx % rowsPerPage;
    const row = paginatedData[pos];
    if (!row) return;
    pendingFocusRef.current = null;
    const rowKey = `${row.dashboard_label}-${row.panel_title}-${row.metric_name}_${pos}`;
    if (!expandedRows.has(rowKey)) handleRowToggle(rowKey);
  }, [focusSeq, sortedData, paginatedData, page, rowsPerPage, expandedRows, handleRowToggle]);

  const handleConclusionFilterChange = useCallback((newFilter: string) => {
    if (!anomalyExpanded) {
      pendingConclusionRef.current = newFilter;
      handleExpand();
    } else {
      setConclusionFilter(newFilter);
      setPage(0);
    }
  }, [anomalyExpanded, handleExpand, setConclusionFilter]);

  const handleSearchChange = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    setSearchQuery(e.target.value);
    setPage(0);
  }, []);

  const handleConclusionFilterForForm = useCallback((e: { target: { value: string } }) => {
    setConclusionFilter(e.target.value);
    setPage(0);
  }, [setConclusionFilter]);

  const handleClassificationFilterChange = useCallback((e: { target: { value: string } }) => {
    setClassificationFilter(e.target.value);
    setPage(0);
  }, []);

  const handleDashboardFilterChange = useCallback((e: { target: { value: string } }) => {
    setDashboardFilter(e.target.value);
    setPanelFilter('all'); // Reset panel when dashboard changes
    setPage(0);
  }, []);

  const handlePanelFilterChange = useCallback((e: { target: { value: string } }) => {
    setPanelFilter(e.target.value);
    setPage(0);
  }, []);

  // Effects
  // Read through a ref so an expand/collapse does not re-run the load effect; the rows are
  // refetched on a status move only when the card is already open.
  const expandedRef = useRef(anomalyExpanded);
  expandedRef.current = anomalyExpanded;
  useEffect(() => {
    if (testRunId) {
      fetchSummary();
      fetchTrackedRegressionsCount();
      fetchDsAdaptConclusion();
      if (expandedRef.current) fetchAnomalyData();
    }
  }, [testRunId, fetchSummary, fetchAnomalyData, fetchTrackedRegressionsCount, fetchDsAdaptConclusion]);

  // Also refresh when the worker's ADAPT status moves or the run completes (the realtime update),
  // so the collapsed card follows a re-evaluate like the SLO card does. Silent: no loading flags.
  useTestRunChange(testRun, () => {
    fetchSummary({ silent: true });
    fetchTrackedRegressionsCount();
    fetchDsAdaptConclusion();
    if (expandedRef.current) fetchAnomalyData({ silent: true });
  });

  useEffect(() => {
    if (anomalyExpanded && testRunId && anomalyData.length === 0) {
      fetchAnomalyData();
    }
  }, [anomalyExpanded, testRunId, anomalyData.length, fetchAnomalyData]);

  return {
    // Data state
    anomalyData,
    summary,
    summaryLoading,
    loading,
    error,
    dsAdaptConclusion,
    trackedCount,

    // Tab state
    activeTab,
    setActiveTab,

    // Filter & pagination state
    page,
    setPage,
    rowsPerPage,
    setRowsPerPage,
    searchQuery,
    setSearchQuery,
    classificationFilter,
    setClassificationFilter,
    dashboardFilter,
    setDashboardFilter,
    panelFilter,
    setPanelFilter,

    // Sort state
    sortBy,
    sortDirection,
    diffSortMode,
    handleSortChange,
    handleDiffSortModeChange,

    // Row state
    expandedRows,
    trendsData,
    trendsLoading,

    // Drawer state
    drawerOpen,
    drawerData,
    drawerLoading,
    chartKey,

    // Config form state
    showConfigForm,
    configFormData,

    // Derived data
    filteredData,
    paginatedData,
    conclusionsForDropdown,
    classificationsForDropdown,
    dashboardsForDropdown,
    panelsForDropdown,

    // Ref
    pendingConclusionRef,

    // Handlers
    handleExpand,
    handleCollapse,
    handleRowToggle,
    handleDrawerToggle,
    handleConfigFormToggle,
    handleConfigSave,
    handleConfigRevert,
    handleDeleteAnomaly,
    handleAcceptResults,
    handleDenyResults,
    updateAdaptConfig,
    disableBaselineMode,
    fetchAnomalyData,
    hasActiveFilters,
    handleConclusionFilterChange,
    handleSearchChange,
    handleConclusionFilterForForm,
    handleClassificationFilterChange,
    handleDashboardFilterChange,
    handlePanelFilterChange,
    handleClearAllFilters,
    focusAnomalyRow,
  };
}
