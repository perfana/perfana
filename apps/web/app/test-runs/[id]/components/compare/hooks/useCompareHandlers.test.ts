/**
 * Tests for useCompareHandlers.handleAddSeries.
 *
 * Covers what the multi-select cascade made possible and what it must not break:
 * - one click adds series from several panels across several dashboards, each row
 *   keeping its own dashboard id, panel and metrics source
 * - a series already in the comparison is not added twice
 * - "All aggregated" is stored under its aggregated metric name, flagged as such
 */

import { renderHook } from '@testing-library/react';
import { useCompareHandlers } from './useCompareHandlers';
import { ApplicationDashboard, CompareSeries } from '../types';
import type { PanelOption } from '../utils/metric-options';
import { ALL_AGGREGATED_OPTION } from '@/lib/aggregated-perf-series';

jest.mock('@/lib/api', () => ({ authenticatedFetch: jest.fn() }));

const testRun = { test_run_id: 'run-1' } as never;

const perfDashboard: ApplicationDashboard = {
  id: 'dash-1', dashboard_label: 'Perf', dashboard_name: 'Perf',
  dashboard_uid: 'perf-uid', source_type: 'performance_test', metrics_source_id: 'ms-1',
};
const jvmDashboard: ApplicationDashboard = {
  id: 'dash-2', dashboard_label: 'JVM', dashboard_name: 'JVM',
  dashboard_uid: 'jvm-uid', source_type: 'grafana', metrics_source_id: 'ms-2',
};

const panelOf = (dashboard: ApplicationDashboard, id: number, title: string): PanelOption => ({
  id, title, type: 'timeseries',
  applicationDashboardId: dashboard.id,
  metricsSourceId: dashboard.metrics_source_id,
  dashboard,
  dashboardLabel: dashboard.dashboard_label,
  source: dashboard.source_type === 'performance_test' ? 'performance-metrics' : 'grafana',
});

function setup(addedSeries: CompareSeries[] = []) {
  const setAddedSeries = jest.fn();
  const showToast = jest.fn();
  const { result } = renderHook(() => useCompareHandlers({
    testRun,
    testRunId: 'run-1',
    showToast,
    addedSeries,
    selectedTestRun: null,
    showGraphs: {},
    setAddedSeries,
    setMetricComparisons: jest.fn(),
    setCurrentMetrics: jest.fn(),
    setSelectedMetrics: jest.fn(),
    setShowGraphs: jest.fn(),
    setGraphData: jest.fn(),
    setGraphLoading: jest.fn(),
  }));
  return { result, setAddedSeries, showToast };
}

/** The array handleAddSeries hands to setAddedSeries, which is called with an updater. */
const added = (setAddedSeries: jest.Mock): CompareSeries[] =>
  setAddedSeries.mock.calls[0]![0]([]);

beforeEach(() => jest.clearAllMocks());

it('adds series from several panels across several dashboards in one go', () => {
  const { result, setAddedSeries, showToast } = setup();

  result.current.handleAddSeries([
    { dashboard: perfDashboard, panel: panelOf(perfDashboard, 201, 'Request RT'), metricName: 'login' },
    { dashboard: jvmDashboard, panel: panelOf(jvmDashboard, 5, 'Heap'), metricName: 'used' },
  ]);

  const series = added(setAddedSeries);
  expect(series).toHaveLength(2);
  expect(series[0]).toMatchObject({
    dashboardId: 'dash-1', dashboardLabel: 'Perf', panelId: 201, panelTitle: 'Request RT',
    metricName: 'login', source: 'performance-metrics', metricsSourceId: 'ms-1',
  });
  expect(series[1]).toMatchObject({
    dashboardId: 'dash-2', dashboardLabel: 'JVM', panelId: 5, panelTitle: 'Heap',
    metricName: 'used', source: 'grafana', metricsSourceId: 'ms-2',
  });
  expect(showToast).toHaveBeenCalledWith('Added 2 series to comparison');
});

it('does not add a series that is already in the comparison', () => {
  const { result, setAddedSeries, showToast } = setup([
    { id: 'x', dashboardId: 'dash-2', dashboardLabel: 'JVM', panelId: 5,
      panelTitle: 'Heap', metricName: 'used', source: 'grafana' } as CompareSeries,
  ]);

  result.current.handleAddSeries([
    { dashboard: jvmDashboard, panel: panelOf(jvmDashboard, 5, 'Heap'), metricName: 'used' },
  ]);

  expect(setAddedSeries).not.toHaveBeenCalled();
  expect(showToast).toHaveBeenCalledWith('Selected series already added');
});

it('stores "All aggregated" under its aggregated name and flags it', () => {
  const { result, setAddedSeries } = setup();

  result.current.handleAddSeries([
    { dashboard: perfDashboard, panel: panelOf(perfDashboard, 201, 'Request RT'), metricName: ALL_AGGREGATED_OPTION },
  ]);

  const series = added(setAddedSeries);
  expect(series[0]!.isAggregated).toBe(true);
  expect(series[0]!.metricName).toContain('Request RT');
  expect(series[0]!.metricName).not.toBe(ALL_AGGREGATED_OPTION);
});

it('does NOT flag "All aggregated" on the all-aggregated dashboard — it is a real series there', () => {
  // The perf-test pipeline writes a real ds_metrics series named "All aggregated" on
  // this dashboard. Flagging it aggregated routes it to /aggregated-metric-*, which
  // knows ten panel ids only and returns nothing for the rest.
  const allAggDashboard: ApplicationDashboard = {
    id: 'dash-3', dashboard_label: 'Performance test metrics all aggregated',
    dashboard_name: 'Performance test metrics all aggregated',
    dashboard_uid: 'performance-test-metrics-all-aggregated',
    source_type: 'performance_test', metrics_source_id: 'ms-1',
  };
  const { result, setAddedSeries } = setup();

  result.current.handleAddSeries([
    { dashboard: allAggDashboard, panel: panelOf(allAggDashboard, 201, 'Request RT'), metricName: ALL_AGGREGATED_OPTION },
  ]);

  const series = added(setAddedSeries);
  expect(series[0]!.isAggregated).toBe(false);
  expect(series[0]!.metricName).toBe(ALL_AGGREGATED_OPTION);
});

it('does not flag it on a panel the aggregate endpoint has no spec for', () => {
  // Panel 301 (scenario error count) is not in AGGREGATABLE_PERF_PANELS, but the
  // all-aggregated dashboard carries a real "All aggregated" series on it.
  const allAggDashboard: ApplicationDashboard = {
    id: 'dash-3', dashboard_label: 'Performance test metrics all aggregated',
    dashboard_name: 'Performance test metrics all aggregated',
    dashboard_uid: 'performance-test-metrics-all-aggregated',
    source_type: 'performance_test', metrics_source_id: 'ms-1',
  };
  const { result, setAddedSeries } = setup();

  result.current.handleAddSeries([
    { dashboard: allAggDashboard, panel: panelOf(allAggDashboard, 301, 'Error Count'), metricName: ALL_AGGREGATED_OPTION },
  ]);

  expect(added(setAddedSeries)[0]).toMatchObject({
    isAggregated: false, metricName: ALL_AGGREGATED_OPTION, panelId: 301,
  });
});

// "Open in…" from Graphs or Trends hands series straight to handleAddSeries, past the cascade
// that otherwise reports the first dashboard/panel — and Save Preset needs both, so it stayed
// disabled with a full comparison on screen.
describe('preset context for series added without the cascade', () => {
  function setupWithSelection() {
    const setSelectedDashboard = jest.fn();
    const setSelectedMetric = jest.fn();
    const { result } = renderHook(() => useCompareHandlers({
      testRun, testRunId: 'run-1', showToast: jest.fn(), addedSeries: [], selectedTestRun: null,
      showGraphs: {}, setAddedSeries: jest.fn(), setMetricComparisons: jest.fn(),
      setCurrentMetrics: jest.fn(), setSelectedMetrics: jest.fn(), setShowGraphs: jest.fn(),
      setGraphData: jest.fn(), setGraphLoading: jest.fn(), setSelectedDashboard, setSelectedMetric,
    }));
    return { result, setSelectedDashboard, setSelectedMetric };
  }

  it('fills an empty dashboard/panel selection from the first pick', () => {
    const { result, setSelectedDashboard, setSelectedMetric } = setupWithSelection();
    const heap = panelOf(jvmDashboard, 5, 'Heap');
    result.current.handleAddSeries([
      { dashboard: jvmDashboard, panel: heap, metricName: 'used' },
      { dashboard: perfDashboard, panel: panelOf(perfDashboard, 201, 'Request RT'), metricName: 'login' },
    ]);
    expect(setSelectedDashboard.mock.calls[0]![0](null)).toBe(jvmDashboard);
    expect(setSelectedMetric.mock.calls[0]![0](null)).toBe(heap);
  });

  it('keeps a selection the cascade already made', () => {
    const { result, setSelectedDashboard, setSelectedMetric } = setupWithSelection();
    const picked = panelOf(perfDashboard, 201, 'Request RT');
    result.current.handleAddSeries([{ dashboard: jvmDashboard, panel: panelOf(jvmDashboard, 5, 'Heap'), metricName: 'used' }]);
    expect(setSelectedDashboard.mock.calls[0]![0](perfDashboard)).toBe(perfDashboard);
    expect(setSelectedMetric.mock.calls[0]![0](picked)).toBe(picked);
  });
});
