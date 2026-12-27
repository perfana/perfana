'use client';

import { useCallback, useRef } from 'react';
import { authenticatedFetch } from '@/lib/api';
import type React from 'react';
import {
  GraphData,
  CompareSeries,
  RelatedTestRun,
  MetricComparison,
  ApplicationDashboard,
  Panel,
} from '../types';
import { TestRun } from '@/types/test-runs';
import {
  ALL_AGGREGATED_OPTION,
  buildAggregatedMetricName,
  isAllAggregatedDashboard,
} from '@/lib/aggregated-perf-series';
import { graphKeyOf, isControlGroupOption } from '../utils/compare-utils';
import type { SeriesPick } from '../components/CompareSelectionPanel';

interface UseCompareHandlersProps {
  testRun: TestRun | null;
  testRunId: string;
  showToast: (message: string) => void;

  // State
  addedSeries: CompareSeries[];
  selectedTestRun: RelatedTestRun | null;
  showGraphs: Record<string, boolean>;

  // State setters
  setAddedSeries: (series: CompareSeries[] | ((prev: CompareSeries[]) => CompareSeries[])) => void;
  setMetricComparisons: React.Dispatch<React.SetStateAction<MetricComparison[]>>;
  setShowGraphs: (graphs: Record<string, boolean> | ((prev: Record<string, boolean>) => Record<string, boolean>)) => void;
  setGraphData: (data: Record<string, GraphData> | ((prev: Record<string, GraphData>) => Record<string, GraphData>)) => void;
  setGraphLoading: (loading: Record<string, boolean> | ((prev: Record<string, boolean>) => Record<string, boolean>)) => void;
  /**
   * The cascade's first dashboard/panel, which "Save Preset" needs. Series that arrive
   * without the cascade ("Open in…" from another card) set them here, or the button stays
   * disabled with a full comparison on screen. Same fallback as Trends' handleAddSeries.
   */
  setSelectedDashboard?: React.Dispatch<React.SetStateAction<ApplicationDashboard | null>>;
  setSelectedMetric?: React.Dispatch<React.SetStateAction<Panel | null>>;
}

type GraphProps = Pick<UseCompareHandlersProps,
  'testRun' | 'testRunId' | 'showToast' | 'selectedTestRun' | 'showGraphs' | 'setShowGraphs' | 'setGraphData' | 'setGraphLoading'>;

/** The graph under each row of a comparison: read when it is opened. */
export function useCompareGraphs({
  testRun, testRunId, showToast, selectedTestRun, showGraphs, setShowGraphs, setGraphData, setGraphLoading,
}: GraphProps) {
  // The baseline a graph answer belongs to. useCompareData closes every open graph when the
  // baseline changes; an answer still in flight then must not write its data or reopen the row
  // under the new baseline (it drew "Baseline (null)" after leaving the control group).
  const baselineIdRef = useRef(selectedTestRun?.test_run_id);
  baselineIdRef.current = selectedTestRun?.test_run_id;

  // Fetch graph data for a specific row (dashboard+panel+metric).
  // Resolves true when the answer is still for the current baseline.
  const fetchGraphData = useCallback(async (row: { dashboardId: string; panelId: number; metricName: string }): Promise<boolean> => {
    if (!selectedTestRun) return false;
    const startedFor = selectedTestRun.test_run_id;
    const isCurrent = () => baselineIdRef.current === startedFor;
    const graphKey = graphKeyOf(row.dashboardId, row.panelId, row.metricName);
    setGraphLoading(prev => ({ ...prev, [graphKey]: true }));

    try {
      const params = new URLSearchParams({
        currentTestRunId: testRun?.test_run_id || testRunId,
        applicationDashboardId: row.dashboardId,
        panelId: row.panelId.toString(),
        metricName: row.metricName,
      });
      // A control group has no time series of its own: ask for the current run alone, and the
      // plot draws the group's pooled mean as a flat line (see ComparisonPlot).
      if (!isControlGroupOption(selectedTestRun)) {
        params.set('baselineTestRunId', selectedTestRun.test_run_id);
      }

      const response = await authenticatedFetch(`/metrics/ds-metrics-comparison?${params.toString()}`);
      if (!isCurrent()) return false;
      if (response.ok) {
        const data: GraphData = await response.json();
        if (!isCurrent()) return false;
        setGraphData(prev => ({ ...prev, [graphKey]: data }));
      } else {
        showToast('Failed to load graph data');
      }
      return true;
    } catch (error) {
      if (!isCurrent()) return false;
      console.error('Error fetching graph data:', error);
      showToast('Error loading graph data');
      return true;
    } finally {
      setGraphLoading(prev => ({ ...prev, [graphKey]: false }));
    }
  }, [selectedTestRun, testRun?.test_run_id, testRunId, showToast, setGraphLoading, setGraphData]);

  // Toggle graph visibility for a row.
  const toggleGraph = useCallback(async (row: { dashboardId: string; panelId: number; metricName: string }) => {
    const graphKey = graphKeyOf(row.dashboardId, row.panelId, row.metricName);
    const isCurrentlyShown = showGraphs[graphKey];
    if (!isCurrentlyShown && !(await fetchGraphData(row))) return; // baseline changed meanwhile
    setShowGraphs(prev => ({ ...prev, [graphKey]: !isCurrentlyShown }));
  }, [showGraphs, fetchGraphData, setShowGraphs]);

  return { fetchGraphData, toggleGraph };
}

export function useCompareHandlers({
  testRun,
  testRunId,
  showToast,
  addedSeries,
  selectedTestRun,
  showGraphs,
  setAddedSeries,
  setMetricComparisons,
  setShowGraphs,
  setGraphData,
  setGraphLoading,
  setSelectedDashboard,
  setSelectedMetric,
}: UseCompareHandlersProps) {
  const { fetchGraphData, toggleGraph } = useCompareGraphs({
    testRun, testRunId, showToast, selectedTestRun, showGraphs, setShowGraphs, setGraphData, setGraphLoading,
  });

  // Add the picked series to the comparison. The picks carry their own dashboard and panel,
  // so one click can add series from several panels across several dashboards.
  const handleAddSeries = useCallback((picks: SeriesPick[]) => {
    if (picks.length === 0) return;

    const newSeries: CompareSeries[] = picks
      .map(({ dashboard, panel, metricName }) => {
        const isAggregated = metricName === ALL_AGGREGATED_OPTION
          && !isAllAggregatedDashboard(dashboard.dashboard_label);
        return {
          id: `${dashboard.id}-${panel.id}-${metricName}-${Date.now()}`,
          dashboardId: panel.applicationDashboardId || dashboard.id,
          dashboardLabel: dashboard.dashboard_label,
          panelId: panel.id,
          panelTitle: panel.title,
          metricName: isAggregated ? buildAggregatedMetricName(panel.title) : metricName,
          source: panel.source,
          metricsSourceId: panel.metricsSourceId || dashboard.metrics_source_id,
          yAxesFormat: panel.yAxesFormat,
          isAggregated,
          hostLabels: dashboard.hostLabels,
        };
      })
      .filter(newS => !addedSeries.some(
        existing =>
          existing.dashboardId === newS.dashboardId &&
          existing.panelId === newS.panelId &&
          existing.metricName === newS.metricName
      ));

    // Preset saving needs one dashboard/panel. The cascade sets them when it is used; a
    // hand-off from another card bypasses it, and the cascade may have been cleared since.
    setSelectedDashboard?.(prev => prev ?? picks[0]!.dashboard);
    setSelectedMetric?.(prev => prev ?? (picks[0]!.panel as Panel));

    if (newSeries.length > 0) {
      setAddedSeries(prev => [...prev, ...newSeries]);
      showToast(`Added ${newSeries.length} series to comparison`);
    } else {
      showToast('Selected series already added');
    }
  }, [addedSeries, setAddedSeries, setSelectedDashboard, setSelectedMetric, showToast]);

  // Remove a series from the comparison
  const handleRemoveSeries = useCallback((seriesId: string) => {
    setAddedSeries(prev => prev.filter(s => s.id !== seriesId));
  }, [setAddedSeries]);

  // Clear all added series
  const handleClearAllSeries = useCallback(() => {
    setAddedSeries([]);
    setMetricComparisons([]);
    setShowGraphs({});
    setGraphData({});
  }, [
    setAddedSeries, setMetricComparisons, setShowGraphs, setGraphData
  ]);

  return {
    handleAddSeries,
    handleRemoveSeries,
    handleClearAllSeries,
    fetchGraphData,
    toggleGraph,
  };
}
