'use client';

import { useState, useEffect, useCallback, useRef } from 'react';
import { authenticatedFetch } from '@/lib/api';
import type { StoredTimeRange } from '@/lib/trends-presets';
import { readFromStorage, writeToStorage } from '@/lib/safe-storage';
import { fetchDynatraceDashboards, DynatraceDashboard } from '@/lib/dynatrace';
import {
  ApplicationDashboard,
  Panel,
  TimeRange,
  MetricStatistic,
  TrendsSeries,
  DataSource,
  TIME_RANGE_OPTIONS,
} from '../types';
import { TestRun } from '@/types/test-runs';
import { isGrafana, isPerformanceTest, isSplunk, isLoki, isElasticsearch } from '@/lib/metrics-source-utils';
import { nextFreeSlot } from '@/lib/charts';
import {
  ALL_AGGREGATED_OPTION,
  isAllAggregatedDashboard,
  getAggregateSpec,
  buildAggregatedMetricName,
  fetchAggregatedStatistics,
} from '@/lib/aggregated-perf-series';
import { buildAggregatedTrendsStatistics, rangeAnchorOf, resolveTimeRange } from '../utils/trends-utils';
import { mapLimit, OPTION_FETCH_CONCURRENCY, type SeriesPick } from '../../shared/metric-options';
import { useTestRunChange } from '../../../hooks/useTestRunChange';

// The time range picked on the Trends card is remembered per browser, like the Performance Analysis
// refresh period. Stored by label, not value: "Last day" and "Last month" are both value 1.
const TIME_RANGE_STORAGE_KEY = 'perfana.trends.timeRange';
const DEFAULT_TIME_RANGE = TIME_RANGE_OPTIONS[3]; // Last week

function readStoredTimeRange(): { range: typeof TIME_RANGE_OPTIONS[number]; custom: TimeRange } {
  const stored = readFromStorage<{ label?: unknown; from?: unknown; to?: unknown } | null>(TIME_RANGE_STORAGE_KEY, null);
  const range = TIME_RANGE_OPTIONS.find((o) => o.label === stored?.label) ?? DEFAULT_TIME_RANGE;
  const from = typeof stored?.from === 'string' ? new Date(stored.from) : null;
  const to = typeof stored?.to === 'string' ? new Date(stored.to) : null;
  const storedCustom = from && to && !Number.isNaN(from.getTime()) && !Number.isNaN(to.getTime()) ? { from, to } : null;
  return {
    range,
    custom: storedCustom ?? { from: new Date(Date.now() - 7 * 24 * 60 * 60 * 1000), to: new Date() },
  };
}

interface UseTrendsDataProps {
  testRun: TestRun | null;
  testRunId: string;
  trendsExpanded: boolean;
}

export function useTrendsData({ testRun, testRunId, trendsExpanded }: UseTrendsDataProps) {
  // Source and selection state. selectedDashboard/selectedMetric are the FIRST dashboard
  // and panel picked in the cascade — a preset stores one of each and names itself after
  // them; the cascade holds the actual multi-selection.
  const [selectedSource, setSelectedSource] = useState<DataSource>('grafana');
  const [selectedDashboard, setSelectedDashboard] = useState<ApplicationDashboard | null>(null);
  const [selectedMetric, setSelectedMetric] = useState<Panel | null>(null);

  // Time range state. A relative range ends at the viewed run (rangeAnchorOf), so an older run
  // is on its own chart; a run still going ends it at now, read at fetch time.
  const [storedTimeRange] = useState(readStoredTimeRange);
  const [timeRange, setTimeRange] = useState<typeof TIME_RANGE_OPTIONS[number]>(storedTimeRange.range); // Default to "Last week"
  const anchorEnd = testRun?.end_time ?? null;
  const anchorStart = testRun?.start_time ?? null;
  const anchorCreated = testRun?.created_at ?? null;
  const rangeAnchor = useCallback(
    () => rangeAnchorOf({ end_time: anchorEnd, start_time: anchorStart, created_at: anchorCreated }),
    [anchorEnd, anchorStart, anchorCreated],
  );
  const [customTimeRange, setCustomTimeRange] = useState<TimeRange>(storedTimeRange.custom);
  // Until the user edits a date, switching to Custom starts from the window on screen.
  const customTouched = useRef(false);
  useEffect(() => {
    writeToStorage(TIME_RANGE_STORAGE_KEY, timeRange.value === 'custom'
      ? { label: timeRange.label, from: customTimeRange.from.toISOString(), to: customTimeRange.to.toISOString() }
      : { label: timeRange.label });
  }, [timeRange, customTimeRange]);
  const [evaluateType, setEvaluateType] = useState<string>('avg');

  // Grafana data state
  const [dashboards, setDashboards] = useState<ApplicationDashboard[]>([]);
  const [dashboardsLoading, setDashboardsLoading] = useState(false);

  // Dynatrace data state
  const [dynatraceDashboards, setDynatraceDashboards] = useState<DynatraceDashboard[]>([]);
  const [dynatraceDashboardsLoading, setDynatraceDashboardsLoading] = useState(false);

  // Series and chart data state
  const [addedSeries, setAddedSeries] = useState<TrendsSeries[]>([]);
  const [metricsData, setMetricsData] = useState<MetricStatistic[]>([]);
  const [metricsLoading, setMetricsLoading] = useState(false);
  // The loaded preset's name, which titles the chart. A Trends preset has no title of its own.
  const [presetName, setPresetName] = useState<string | null>(null);
  // The latest run, read by the fetch. The request whose reply may write the series is the latest one.
  const testRunRef = useRef(testRun);
  testRunRef.current = testRun;
  const metricsRequestRef = useRef(0);

  // Load Grafana dashboards
  const fetchApplicationDashboards = useCallback(async (): Promise<ApplicationDashboard[]> => {
    if (!testRun) return [];

    try {
      setDashboardsLoading(true);
      // hasData: a dashboard no run ever recorded metrics for has no panels to pick — same
      // filter the compare card and the report pickers use. Run-agnostic, so it is still
      // right for a trend spanning many runs.
      const url = `/grafana/application-dashboards?systemId=${encodeURIComponent(testRun.system_under_test_id || '')}&environment=${encodeURIComponent(testRun.test_environment)}&hasData=true`;

      const response = await authenticatedFetch(url, {
        headers: { 'Content-Type': 'application/json' },
      });

      if (response.ok) {
        const dashboardsData = await response.json();
        setDashboards(dashboardsData);
        return dashboardsData;
      } else {
        console.warn('Failed to fetch application dashboards:', response.statusText);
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

  // Load metrics data for all added series. `silent` refreshes in place: no loading flag, so the
  // chart keeps its points until the reply lands.
  const fetchMetricsData = useCallback(async ({ silent = false }: { silent?: boolean } = {}) => {
    // The run is read through a ref: its identity changes on every realtime update, and a fetch
    // keyed on it reloaded the chart each time.
    const run = testRunRef.current;
    const request = ++metricsRequestRef.current;
    const isStale = () => request !== metricsRequestRef.current;
    if (addedSeries.length === 0) {
      setMetricsData([]);
      return;
    }

    try {
      if (!silent) setMetricsLoading(true);

      // Calculate time range
      const { from: fromDate, to: toDate } = resolveTimeRange(timeRange, customTimeRange, rangeAnchorOf(run));

      const aggregatedSeries = addedSeries.filter(s => s.isAggregated);
      const normalSeries = addedSeries.filter(s => !s.isAggregated);

      // Group series by dashboard/panel to minimize API calls
      const seriesByDashboardPanel = normalSeries.reduce((acc, series) => {
        const key = `${series.dashboardId}-${series.panelId}`;
        if (!acc[key]) {
          acc[key] = {
            dashboardId: series.dashboardId,
            panelId: series.panelId,
            metricsSourceId: series.metricsSourceId,
            seriesByMetricName: new Map<string, TrendsSeries>()
          };
        }
        acc[key].seriesByMetricName.set(series.metricName, series);
        return acc;
      }, {} as Record<string, { dashboardId: string; panelId: number; metricsSourceId?: string; seriesByMetricName: Map<string, TrendsSeries> }>);

      // One request per dashboard/panel group, a bounded number in flight: a select-all
      // adds tens of panels at once, and serially that was tens of round trips.
      const allData: MetricStatistic[] = [];
      const groups = Object.values(seriesByDashboardPanel).filter(({ dashboardId, panelId }) => {
        if (panelId == null || dashboardId == null) {
          console.warn('Skipping series group with missing dashboardId or panelId:', { dashboardId, panelId });
          return false;
        }
        return true;
      });
      const perGroup = await mapLimit(groups, OPTION_FETCH_CONCURRENCY, async ({ dashboardId, panelId, metricsSourceId, seriesByMetricName }) => {
        const queryParams = new URLSearchParams({
          applicationDashboardId: dashboardId,
          panelId: panelId.toString(),
          evaluateType,
          from: fromDate.toISOString(),
          to: toDate.toISOString()
        });
        if (metricsSourceId) queryParams.set('metricsSourceId', metricsSourceId);
        if (run?.systems_under_test?.name) queryParams.set('system', run.systems_under_test.name);
        if (run?.test_environment) queryParams.set('environment', run.test_environment);
        if (run?.workload) queryParams.set('workload', run.workload);

        const response = await authenticatedFetch(
          `/metrics/ds-metric-statistics?${queryParams.toString()}`,
          { headers: { 'Content-Type': 'application/json' } }
        );
        if (!response.ok) {
          console.warn('Failed to fetch metrics data for panel:', panelId, response.statusText);
          return [] as MetricStatistic[];
        }
        const data: MetricStatistic[] = await response.json();
        const tagged: MetricStatistic[] = [];
        for (const item of data) {
          const series = seriesByMetricName.get(item.metric_name);
          if (series) tagged.push({ ...item, series_id: series.id });
        }
        return tagged;
      });
      allData.push(...perGroup.flat());

      // Aggregated series: one batch call each across all related runs in range.
      if (aggregatedSeries.length > 0 && run) {
        const relatedUrl = (() => {
          const p = new URLSearchParams();
          if (run.systems_under_test?.name) p.set('system', run.systems_under_test.name);
          if (run.test_environment) p.set('environment', run.test_environment);
          if (run.workload) p.set('workload', run.workload);
          const qs = p.toString();
          return `/test-runs/${testRunId}/related${qs ? `?${qs}` : ''}`;
        })();
        const relatedRes = await authenticatedFetch(relatedUrl, { headers: { 'Content-Type': 'application/json' } });
        const related: Array<{ test_run_id: string; created_at: string; version?: string | null }> =
          relatedRes.ok ? await relatedRes.json() : [];
        const runs = [
          { test_run_id: run.test_run_id, created_at: run.created_at, version: (run as { version?: string | null }).version ?? null },
          ...related,
        ];
        // De-dupe (the anchor run may also appear in related) and clip to time range.
        const seen = new Set<string>();
        const runsInRange = runs.filter(r => {
          if (seen.has(r.test_run_id)) return false;
          seen.add(r.test_run_id);
          const t = new Date(r.created_at).getTime();
          return t >= fromDate.getTime() && t <= toDate.getTime();
        });
        const ids = runsInRange.map(r => r.test_run_id);

        // Same shape as useCompareData: one request per DISTINCT metric, fetched in
        // parallel. `stat` no longer changes the SQL — every statistic comes off the
        // merged sketch — so two series sharing a metric were issuing byte-identical
        // requests, one after the other.
        if (ids.length > 0) {
          const specced = aggregatedSeries
            .map(series => ({ series, spec: getAggregateSpec(series.panelId) }))
            .filter((e): e is { series: typeof e.series; spec: NonNullable<typeof e.spec> } =>
              e.spec !== null,
            );

          const specByMetric = new Map(specced.map(e => [e.spec.metric, e.spec]));
          const fetched = await Promise.all(
            [...specByMetric.values()].map(async spec => {
              const values = await fetchAggregatedStatistics(run.test_run_id, ids, spec);
              return [spec.metric, values] as const;
            }),
          );
          const valuesByMetric = new Map(fetched);

          for (const { series, spec } of specced) {
            const values = valuesByMetric.get(spec.metric);
            if (!values) continue;
            allData.push(...buildAggregatedTrendsStatistics(series, values, runsInRange));
          }
        }
      }

      if (!isStale()) setMetricsData(allData);

    } catch (error) {
      console.error('Error fetching metrics data:', error);
      if (!isStale()) setMetricsData([]);
    } finally {
      // The latest request owns the loading flag, so a superseded one never clears it early.
      if (!isStale()) setMetricsLoading(false);
    }
  }, [addedSeries, evaluateType, timeRange, customTimeRange, testRunId]);

  // Load dashboards when expanded and no data is available
  useEffect(() => {
    if (trendsExpanded && testRun) {
      if (dashboards.length === 0) {
        fetchApplicationDashboards();
      }
      if (dynatraceDashboards.length === 0) {
        fetchDynatraceDashboardsList();
      }
    }
  }, [trendsExpanded, testRun, dashboards.length, dynatraceDashboards.length, fetchApplicationDashboards, fetchDynatraceDashboardsList]);

  // Fetch metrics data when addedSeries, evaluateType, or timeRange changes
  useEffect(() => {
    if (addedSeries.length > 0) {
      fetchMetricsData();
    }
  }, [addedSeries, evaluateType, timeRange, customTimeRange, fetchMetricsData]);

  // A realtime change refetches the series in place: the chart keeps its points until the
  // reply lands, and a live run's chart gains them as they arrive.
  useTestRunChange(testRun, () => {
    fetchMetricsData({ silent: true });
  });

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
    } as ApplicationDashboard));
    return [...grafanaOnly, ...perfTestOnly, ...splunkOnly, ...lokiOnly, ...esOnly, ...dynatraceAsDashboards];
  }, [dashboards, dynatraceDashboards]);

  // The cascade's first pick, kept as preset-save context.
  const handlePrimaryChange = useCallback((dashboard: ApplicationDashboard | null, panel: Panel | null) => {
    setSelectedDashboard(dashboard);
    setSelectedMetric(panel);
  }, []);

  // Add the picked series. Each pick carries its own dashboard and panel, so one click can
  // add series from several panels across several dashboards.
  const handleAddSeries = useCallback((picks: SeriesPick[]) => {
    const newSeries: TrendsSeries[] = picks.map(({ dashboard, panel, metricName }) => {
      const isAggregated = metricName === ALL_AGGREGATED_OPTION
        && !isAllAggregatedDashboard(dashboard.dashboard_label);
      return {
        id: `${dashboard.id}-${panel.id}-${metricName}-${Date.now()}-${Math.random()}`,
        dashboardId: panel.applicationDashboardId || dashboard.id,
        dashboardLabel: dashboard.dashboard_label,
        panelId: panel.id,
        panelTitle: panel.title,
        metricName: isAggregated ? buildAggregatedMetricName(panel.title) : metricName,
        source: panel.source,
        yAxisFormat: panel.yAxesFormat,
        panelYAxisFormat: panel.yAxesFormat,
        metricsSourceId: panel.metricsSourceId || dashboard.metrics_source_id,
        isAggregated,
      };
    });

    const filteredNewSeries = newSeries.filter(newS =>
      !addedSeries.some(
        existing =>
          existing.dashboardId === newS.dashboardId &&
          existing.panelId === newS.panelId &&
          existing.metricName === newS.metricName
      )
    );

    if (filteredNewSeries.length > 0) {
      // Lowest free colour slot each, so removing one never recolours the others.
      const taken = addedSeries.map(s => s.colorSlot);
      for (const series of filteredNewSeries) {
        series.colorSlot = nextFreeSlot(taken);
        taken.push(series.colorSlot);
      }
      setSelectedSource(filteredNewSeries[0]!.source);
      // Preset saving needs one dashboard/panel; the cascade may have been cleared since.
      setSelectedDashboard(prev => prev ?? picks[0]!.dashboard);
      setSelectedMetric(prev => prev ?? picks[0]!.panel);
      setAddedSeries(prev => [...prev, ...filteredNewSeries]);
    }
    return filteredNewSeries.length;
  }, [addedSeries]);

  // Handle removing a series
  const handleRemoveSeries = useCallback((seriesId: string) => {
    setAddedSeries(prev => prev.filter(s => s.id !== seriesId));
    // The preset's name titled these series, so it goes with the last of them.
    if (addedSeries.every(s => s.id === seriesId)) setPresetName(null);
  }, [addedSeries]);

  // Handle clearing all series
  const handleClearAllSeries = useCallback(() => {
    setAddedSeries([]);
    setMetricsData([]);
    setPresetName(null);
  }, []);

  // Handle updating series unit
  const handleToggleSeriesVisibility = useCallback((seriesId: string) => {
    setAddedSeries(prev => prev.map(series =>
      series.id === seriesId ? { ...series, hidden: !series.hidden } : series
    ));
  }, []);

  const handleUpdateSeriesUnit = useCallback((seriesId: string, newUnit: string | null) => {
    setAddedSeries(prev => prev.map(series =>
      series.id === seriesId
        ? { ...series, yAxisFormat: newUnit || undefined }
        : series
    ));
  }, []);

  // Handle time range change
  const handleTimeRangeChange = useCallback((newRange: typeof TIME_RANGE_OPTIONS[number]) => {
    // Custom opens on the window the chart was showing, not on a week back from the clock.
    if (newRange.value === 'custom' && timeRange.value !== 'custom' && !customTouched.current) {
      setCustomTimeRange(resolveTimeRange(timeRange, customTimeRange, rangeAnchor()));
    }
    setTimeRange(newRange);
  }, [timeRange, customTimeRange, rangeAnchor]);

  // Handle custom time range change
  const handleCustomTimeRangeChange = useCallback((field: 'from' | 'to', date: Date | null) => {
    if (!date || Number.isNaN(date.getTime())) return;
    customTouched.current = true;
    setCustomTimeRange(prev => ({ ...prev, [field]: date }));
  }, []);

  // Restore the range a preset was saved with. A relative range the option list does not
  // offer, or a custom range without both dates, leaves the card's range as it is.
  const restoreTimeRange = useCallback((stored: StoredTimeRange) => {
    if (stored.time_range_unit === 'custom') {
      const from = stored.time_range_from ? new Date(stored.time_range_from) : null;
      const to = stored.time_range_to ? new Date(stored.time_range_to) : null;
      const custom = TIME_RANGE_OPTIONS.find((o) => o.value === 'custom');
      if (!from || !to || !custom || Number.isNaN(from.getTime()) || Number.isNaN(to.getTime())) return;
      customTouched.current = true;
      setCustomTimeRange({ from, to });
      setTimeRange(custom);
      return;
    }
    const option = TIME_RANGE_OPTIONS.find((o) => o.type === stored.time_range_unit && o.value === stored.time_range_value);
    if (option) setTimeRange(option);
  }, []);

  // Handle evaluate type change
  const handleEvaluateTypeChange = useCallback((newType: string) => {
    setEvaluateType(newType);
  }, []);

  return {
    // State
    selectedSource,
    selectedDashboard,
    selectedMetric,
    timeRange,
    customTimeRange,
    rangeAnchor,
    evaluateType,
    presetName,
    dashboards,
    dashboardsLoading,
    dynatraceDashboards,
    dynatraceDashboardsLoading,
    addedSeries,
    metricsData,
    metricsLoading,

    // State setters (for preset application)
    setSelectedSource,
    setSelectedDashboard,
    setSelectedMetric,
    setEvaluateType,
    setPresetName,
    setAddedSeries,

    // Fetch functions
    fetchApplicationDashboards,
    fetchDynatraceDashboardsList,
    fetchMetricsData,

    // Handlers
    getAllDashboardsMerged,
    handlePrimaryChange,
    handleAddSeries,
    handleRemoveSeries,
    handleClearAllSeries,
    handleUpdateSeriesUnit,
    handleToggleSeriesVisibility,
    handleTimeRangeChange,
    handleCustomTimeRangeChange,
    restoreTimeRange,
    handleEvaluateTypeChange,
  };
}
