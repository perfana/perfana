'use client';

import { useState, useEffect, useCallback, useRef } from 'react';
import { authenticatedFetch } from '@/lib/api';
import { fetchDynatraceDashboards, DynatraceDashboard } from '@/lib/dynatrace';
import {
  ApplicationDashboard,
  ChartTimeRange,
  SeriesConfig,
  MetricDataPoint,
} from '../types';
import { generateChartName } from '../utils';
import {
  ALL_AGGREGATED_OPTION,
  isAllAggregatedDashboard,
  getAggregateSpec,
  buildAggregatedMetricName,
} from '@/lib/aggregated-perf-series';
import { aggregatedYAxisFormat } from '../utils/aggregated-series';
import { fetchSeriesBatch } from '../utils/series-fetch';
import { isGrafana, isPerformanceTest, isSplunk, isLoki, isElasticsearch } from '@/lib/metrics-source-utils';
import { nextFreeSlot } from '@/lib/charts';
import type { AxisDisplayMode } from '@/components/charts';
import type { GraphChartType } from '@/lib/graph-presets';
import { TestRun } from '@/types/test-runs';
import type { SeriesPick } from '../../shared/metric-options';
import { useTestRunChange } from '../../../hooks/useTestRunChange';

interface UseGraphsDataProps {
  testRun: TestRun | null;
  testRunId: string;
  graphsExpanded: boolean;
}

/**
 * The toast after an add. "with data" was said of every added series, including the ones
 * whose fetch came back empty.
 */
export function addedSeriesMessage(added: number, withData: number): string {
  const noun = (n: number) => (n === 1 ? 'metric' : 'metrics');
  if (withData >= added) return `Added ${added} ${noun(added)} with data`;
  if (withData === 0) return `Added ${added} ${noun(added)}; none has data for this run`;
  return `Added ${added} ${noun(added)}; ${added - withData} without data for this run`;
}

export function useGraphsData({ testRun, testRunId }: UseGraphsDataProps) {
  // Dashboard state — the cascade (MetricSeriesCascade) holds the panel/series selection.
  const [dashboards, setDashboards] = useState<ApplicationDashboard[]>([]);
  const [dashboardsLoading, setDashboardsLoading] = useState(false);
  const [dynatraceDashboards, setDynatraceDashboards] = useState<DynatraceDashboard[]>([]);
  const [dynatraceDashboardsLoading, setDynatraceDashboardsLoading] = useState(false);

  // Added series state
  const [addedSeries, setAddedSeries] = useState<SeriesConfig[]>([]);

  // A title of the chart's own, typed or restored from a preset. Null means there is none and
  // the name follows the series, so adding or removing one never overwrites a chosen title.
  const [customChartName, setChartName] = useState<string | null>(null);
  const chartName = customChartName ?? generateChartName(addedSeries);

  // Overlay, or one lane per unit family. Saved with the preset.
  const [axisMode, setAxisMode] = useState<AxisDisplayMode>('overlay');

  // How the series are drawn (line, step, area, bars, points). Saved with the preset too.
  const [chartType, setChartType] = useState<GraphChartType>('line');

  // Series data state for chart visualization
  const [seriesData, setSeriesData] = useState<Map<string, MetricDataPoint[]>>(new Map());
  const [chartDataLoading, setChartDataLoading] = useState(false);

  // The window a chart zoom narrowed the fetches to, or null for the whole run. Held here
  // rather than in the chart so a series added while zoomed is fetched for the same window.
  const [zoomRange, setZoomRange] = useState<ChartTimeRange | null>(null);
  // Which zoom the in-flight refetch belongs to. A zoom is one gesture but N requests, and
  // a narrow window answers faster than a wide one — so without this a zoom-out issued
  // after a zoom-in can be overwritten by the zoom-in's later reply.
  const zoomRequestRef = useRef(0);
  // Read by the silent refresh, which runs from a realtime change rather than from a user action.
  const addedSeriesRef = useRef(addedSeries);
  addedSeriesRef.current = addedSeries;
  const zoomRangeRef = useRef(zoomRange);
  zoomRangeRef.current = zoomRange;

  /**
   * Fetch application dashboards for the test run's system and environment
   */
  const fetchApplicationDashboards = useCallback(async (): Promise<ApplicationDashboard[]> => {
    if (!testRun) {
      return [];
    }

    try {
      setDashboardsLoading(true);
      const systemId = testRun.system_under_test_id;
      const environment = testRun.test_environment;

      const url = `/grafana/application-dashboards?systemId=${encodeURIComponent(systemId || '')}&environment=${encodeURIComponent(environment)}`;

      const response = await authenticatedFetch(url, {
        headers: {
          'Content-Type': 'application/json',
        },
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

  /**
   * Fetch Dynatrace dashboards for the test run
   */
  const fetchDynatraceDashboardsList = useCallback(async () => {
    if (!testRun) {
      return;
    }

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

  // The realtime id once the run is loaded, else the one from the URL.
  const runId = testRun?.test_run_id || testRunId;
  const fetchBatch = useCallback(
    (list: SeriesConfig[], range: ChartTimeRange | null) => fetchSeriesBatch(runId, list, range),
    [runId],
  );

  /**
   * Narrow every series to a zoom window, or widen back to the whole run with `null`.
   *
   * The point is resolution, not filtering: the API spends its 4000-point LTTB budget on
   * the range it is given, divided across the panel's series, so a window a tenth the
   * length of the run comes back with up to ten times the detail — down to the bucket size
   * the data was stored at, which no zoom can go below.
   */
  const applyZoomRange = useCallback(async (range: ChartTimeRange | null) => {
    setZoomRange(range);
    if (addedSeries.length === 0) return;

    const request = ++zoomRequestRef.current;
    setChartDataLoading(true);
    try {
      const fetched = await fetchBatch(addedSeries, range);
      // Replaced wholesale, not merged: a narrowed window is the new truth for every series,
      // so a leftover entry would draw outside it. Which is why the stale guard is needed.
      if (request === zoomRequestRef.current) setSeriesData(new Map(fetched));
    } catch (error) {
      console.error('Error refetching series data for the zoom range:', error);
    } finally {
      if (request === zoomRequestRef.current) setChartDataLoading(false);
    }
  }, [addedSeries, fetchBatch]);

  /**
   * Replace the whole view: series, zoom window, axis mode and title, then fetch every series
   * for that window. Used by a marker's "Restore view" and by its Undo. Answers how many series
   * came back with no points (a series that no longer resolves, design Open Question 6).
   */
  const loadView = useCallback(async (view: {
    series: SeriesConfig[];
    range: ChartTimeRange | null;
    axisMode: AxisDisplayMode;
    title: string | null;
    /** Absent means `line`, as a view from before the chart type was recorded. */
    chartType?: GraphChartType;
  }): Promise<number> => {
    const request = ++zoomRequestRef.current;
    setAddedSeries(view.series);
    setZoomRange(view.range);
    setAxisMode(view.axisMode);
    setChartName(view.title);
    setChartType(view.chartType ?? 'line');
    setSeriesData(new Map());
    if (view.series.length === 0) return 0;
    setChartDataLoading(true);
    try {
      const fetched = await fetchBatch(view.series, view.range);
      if (request === zoomRequestRef.current) setSeriesData(new Map(fetched));
      const withData = new Set(fetched.filter(([, points]) => points.length > 0).map(([id]) => id));
      return view.series.filter((s) => !withData.has(s.id)).length;
    } finally {
      if (request === zoomRequestRef.current) setChartDataLoading(false);
    }
  }, [fetchBatch]);

  /**
   * Re-read every added series for the window on screen, without the loading flag: the chart
   * keeps its points until the reply lands. This is how a live run's chart gains points.
   */
  const refreshSeriesSilently = useCallback(async () => {
    const series = addedSeriesRef.current;
    if (series.length === 0) return;
    // The zoom's counter, so a zoom started meanwhile supersedes this reply and this reply
    // supersedes an older zoom's.
    const request = ++zoomRequestRef.current;
    try {
      const fetched = await fetchBatch(series, zoomRangeRef.current);
      if (request !== zoomRequestRef.current) return;
      // Merged over the chart's points rather than replaced: a series added while this was out
      // keeps its points, and one removed meanwhile is dropped.
      setSeriesData((prev) => {
        const live = new Set(addedSeriesRef.current.map((s) => s.id));
        const next = new Map([...prev].filter(([id]) => live.has(id)));
        for (const [id, points] of fetched) if (live.has(id)) next.set(id, points);
        return next;
      });
    } catch (error) {
      console.error('Error refreshing series data:', error);
    } finally {
      // A zoom this superseded would otherwise leave the spinner on with no reply to clear it.
      if (request === zoomRequestRef.current) setChartDataLoading(false);
    }
  }, [fetchBatch]);

  /**
   * Add the picked series and fetch their data. Each pick carries its own dashboard and
   * panel, so one click can add series from several panels across several dashboards.
   */
  const handleAddSeries = useCallback(async (picks: SeriesPick[], showToast: (message: string) => void) => {
    // Colour slots are handed out as the LOWEST free one, not by list position: a series
    // removed frees its slot for the next one added, and every line that stays keeps the
    // colour the reader has been following.
    const taken = addedSeries.map(s => s.colorSlot);
    const newSeriesList: SeriesConfig[] = picks.map(({ dashboard, panel, metricName }) => {
      const isAggregated = metricName === ALL_AGGREGATED_OPTION
        && !isAllAggregatedDashboard(dashboard.dashboard_label);
      const spec = isAggregated ? getAggregateSpec(panel.id) : null;
      const unit = isAggregated && spec ? aggregatedYAxisFormat(spec.metric) : panel.yAxesFormat;
      const slot = nextFreeSlot(taken);
      taken.push(slot);
      return {
        id: `${dashboard.id}-${panel.id}-${isAggregated ? 'aggregated' : metricName}-${Date.now()}-${Math.random()}`,
        dashboardId: panel.applicationDashboardId || dashboard.id,
        dashboardLabel: dashboard.dashboard_label,
        panelId: panel.id,
        panelTitle: panel.title,
        metricName: isAggregated ? buildAggregatedMetricName(panel.title) : metricName,
        source: panel.source,
        yAxisFormat: unit,
        // Kept alongside, so the series table can show that a changed unit is an
        // override of the panel's own and offer a reset.
        panelYAxisFormat: unit,
        metricsSourceId: panel.metricsSourceId || dashboard.metrics_source_id,
        colorSlot: slot,
      };
    });

    // Filter out duplicates
    const filteredNewSeries = newSeriesList.filter(newSeries =>
      !addedSeries.some(
        existing => existing.dashboardId === newSeries.dashboardId &&
          existing.panelId === newSeries.panelId &&
          existing.metricName === newSeries.metricName
      )
    );

    if (filteredNewSeries.length === 0) {
      showToast('All selected metrics are already added');
      return 0;
    }

    setAddedSeries(prev => [...prev, ...filteredNewSeries]);

    // Fetch data for new series. Bounded, and one request per PANEL rather than per
    // series — a select-all across dashboards is hundreds of series off a handful of
    // panels. Merged functionally so a second add landing while this one is in flight
    // cannot overwrite it from a stale copy of the map.
    setChartDataLoading(true);
    try {
      const fetched = await fetchBatch(filteredNewSeries, zoomRange);
      setSeriesData(prev => new Map([...prev, ...fetched]));
      showToast(addedSeriesMessage(filteredNewSeries.length, fetched.filter(([, rows]) => rows.length > 0).length));
      return filteredNewSeries.length;
    } catch (error) {
      console.error('Error fetching series data:', error);
      showToast('Added metrics but failed to load data');
      return filteredNewSeries.length;
    } finally {
      setChartDataLoading(false);
    }
  }, [addedSeries, fetchBatch, zoomRange]);

  /**
   * Remove a series from the list
   */
  const handleRemoveSeries = useCallback((seriesId: string, showToast: (message: string) => void) => {
    setAddedSeries(prev => prev.filter(s => s.id !== seriesId));
    // A custom title named these series, so it goes with the last of them.
    if (addedSeries.every(s => s.id === seriesId)) setChartName(null);

    // Also remove the series data
    setSeriesData(prev => {
      const newMap = new Map(prev);
      newMap.delete(seriesId);
      return newMap;
    });

    showToast('Series removed');
  }, [addedSeries]);

  /**
   * Empty the chart: both the series list and the fetched points behind it.
   *
   * Looping handleRemoveSeries would fire one toast and one render per series — 17 of
   * each on the chart this was asked for — so it is its own handler.
   *
   * axisMode is deliberately kept. A custom title is not: it named the chart being cleared.
   */
  const handleClearAllSeries = useCallback((showToast: (message: string) => void) => {
    // Read the count from this render, NOT from inside the setState updater: the updater
    // has not run by the time the toast fires, so that reported "0 series removed".
    const cleared = addedSeries.length;
    setAddedSeries([]);
    setSeriesData(new Map());
    setChartName(null);
    showToast(cleared === 1 ? 'Series removed' : `${cleared} series removed`);
  }, [addedSeries.length]);

  /**
   * Handle updating the unit for a series
   */
  const handleUpdateSeriesUnit = useCallback((seriesId: string, newUnit: string | null) => {
    setAddedSeries(prev => prev.map(series =>
      series.id === seriesId
        ? { ...series, yAxisFormat: newUnit || undefined }
        : series
    ));
  }, []);

  /**
   * Hide or show a series. It stays in the list (and in the preset) either way — the
   * swatch is a toggle, not a delete.
   */
  const handleToggleSeriesVisibility = useCallback((seriesId: string) => {
    setAddedSeries(prev => prev.map(series =>
      series.id === seriesId ? { ...series, hidden: !series.hidden } : series
    ));
  }, []);

  /**
   * Load dashboards when component mounts (needed for collapsed view)
   */
  useEffect(() => {
    if (testRun) {
      if (dashboards.length === 0) {
        fetchApplicationDashboards();
      }
      if (dynatraceDashboards.length === 0) {
        fetchDynatraceDashboardsList();
      }
    }
  }, [testRun, dashboards.length, dynatraceDashboards.length, fetchApplicationDashboards, fetchDynatraceDashboardsList]);

  // A realtime change re-reads the series in place, so a live run's chart gains its points.
  useTestRunChange(testRun, () => {
    refreshSeriesSilently();
  });

  /**
   * Get all dashboards merged (grafana + performance-test + dynatrace) for the grouped dropdown
   */
  const getAllDashboardsMerged = useCallback((): ApplicationDashboard[] => {
    // Split regular dashboards by source type (they include artificial dynatrace/perf-test records)
    const grafanaOnly = dashboards.filter(d => isGrafana(d));
    const perfTestOnly = dashboards.filter(d => isPerformanceTest(d));
    const splunkOnly = dashboards.filter(d => isSplunk(d));
    const lokiOnly = dashboards.filter(d => isLoki(d));
    const esOnly = dashboards.filter(d => isElasticsearch(d));

    // Dynatrace dashboards come from a separate API — convert to ApplicationDashboard shape
    const dynatraceAsDashboards: ApplicationDashboard[] = dynatraceDashboards.map((d, index) => ({
      id: `dynatrace-${index}`,
      dashboard_label: d.dashboardLabel,
      dashboard_name: d.dashboardLabel,
      dashboard_uid: `dynatrace-${d.dashboardLabel}`,
      source_type: 'dynatrace',
    } as ApplicationDashboard));

    return [...grafanaOnly, ...perfTestOnly, ...splunkOnly, ...lokiOnly, ...esOnly, ...dynatraceAsDashboards];
  }, [dashboards, dynatraceDashboards]);

  return {
    // State
    dashboards,
    dashboardsLoading,
    dynatraceDashboards,
    dynatraceDashboardsLoading,
    addedSeries,
    chartName,
    customChartName,
    seriesData,
    chartDataLoading,
    axisMode,
    chartType,
    setChartType,
    zoomRange,

    // State setters
    setChartName,
    setAxisMode,

    // Handlers
    getAllDashboardsMerged,
    handleAddSeries,
    handleRemoveSeries,
    handleClearAllSeries,
    handleUpdateSeriesUnit,
    handleToggleSeriesVisibility,
    applyZoomRange,
    loadView,
  };
}
