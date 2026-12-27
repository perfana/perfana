import { authenticatedFetch } from '@/lib/api';
import { fetchAggregatedStatistics, getAggregateSpec } from '@/lib/aggregated-perf-series';
import { CONTROL_GROUP_BASELINE, fetchControlGroupStatistics } from '@/lib/control-group-baseline';
import { fetchSamplerUrlMap, fetchUrlMetricStatistics, getUrlPanelMetric, isRequestPanel, isUrlPanel } from '@/lib/url-perf-panels';
import type { TestRun } from '@/types/test-runs';
import { queued } from '../../shared/metric-options';
import type { CompareSeries, MetricComparison, MetricStatistic, RelatedTestRun } from '../types';
import { directionKeyOf, fetchPanelDirections } from './compare-direction';
import { buildAggregatedComparisons, calculatePercentageDifference, isControlGroupOption } from './compare-utils';

export interface CompareFetchOptions {
  /** Answers to share between reads. The owner drops them when the run changes. */
  cache?: Map<string, Promise<unknown>>;
  /** Something could not be read, as opposed to having no data. Its series are left out. */
  onError?: () => void;
}

const EVALUATE_TYPES = ['avg', 'q90', 'q95', 'q99'] as const;

/**
 * Every series' statistics in `run` against `baseline`: one entry per (series, statistic).
 *
 * Against the control group the baseline is not a run: its values come from the group's pooled
 * statistics, and the series ADAPT does not pool (URL panels, "All aggregated") are shown with
 * the current value only, never with a stand-in.
 */
export async function fetchComparison(
  run: TestRun,
  baseline: RelatedTestRun,
  list: CompareSeries[],
  { cache = new Map(), onError }: CompareFetchOptions = {},
): Promise<MetricComparison[]> {
  const read = <T,>(key: string, job: () => Promise<T>): Promise<T> => {
    const known = cache.get(key) as Promise<T> | undefined;
    if (known) return known;
    const answer = queued(job);
    cache.set(key, answer);
    answer.catch(() => cache.delete(key)); // a failure is retried, not remembered
    return answer;
  };

  const runId = run.test_run_id;
  const againstControlGroup = isControlGroupOption(baseline);
  const runsToRead = againstControlGroup ? [runId] : [runId, baseline.test_run_id];

  // Each panel's direction, so a throughput drop can be told from a response-time drop.
  const directionOf = async ({ dashboardId, panelId }: CompareSeries): Promise<boolean | null> => {
    const key = directionKeyOf(dashboardId, panelId);
    const answer = await read(`direction|${key}`, () => fetchPanelDirections(
      { systemUnderTestId: run.system_under_test_id, testEnvironment: run.test_environment, workload: run.workload },
      [{ dashboardId, panelId }],
    ));
    return answer.get(key) ?? null;
  };
  const contextOf = (s: CompareSeries) => ({
    dashboard_label: s.dashboardLabel,
    panel_title: s.panelTitle,
    dashboardId: s.dashboardId,
    panelId: s.panelId,
    yAxesFormat: s.yAxesFormat,
  });

  /** The panel's rows of this run and of the baseline, or null when they could not be read. */
  const readStatistics = async ({ dashboardId, panelId, metricsSourceId }: CompareSeries) => {
    const rowsOf = (rows: MetricStatistic[], id: string) =>
      new Map(rows.filter((r) => r.test_run_id === id).map((r) => [r.metric_name, r.statistics]));
    if (isUrlPanel(panelId)) {
      const metric = getUrlPanelMetric(panelId);
      if (!metric) return null;
      const rows = await read(`url|${metric}|${runsToRead.join()}`, () => fetchUrlMetricStatistics(runId, runsToRead, metric));
      return { current: rowsOf(rows, runId), baseline: rowsOf(againstControlGroup ? [] : rows, baseline.test_run_id) };
    }
    const params = new URLSearchParams({
      applicationDashboardId: dashboardId,
      panelId: String(panelId),
      system: run.systems_under_test?.name || '',
      environment: run.test_environment || '',
      workload: run.workload || '',
      ...(metricsSourceId ? { metricsSourceId } : {}),
    });
    const url = `/metrics/ds-metric-statistics?${params}`;
    const [rows, control] = await Promise.all([
      read<MetricStatistic[]>(url, async () => {
        const response = await authenticatedFetch(url, { headers: { 'Content-Type': 'application/json' } });
        if (!response.ok) throw new Error(`${url}: ${response.statusText}`);
        return response.json();
      }),
      againstControlGroup
        ? read(`${CONTROL_GROUP_BASELINE}|${dashboardId}|${metricsSourceId ?? ''}|${panelId}`, () =>
            fetchControlGroupStatistics(runId, { applicationDashboardId: dashboardId, metricsSourceId, panelId }))
        : [],
    ]);
    return {
      current: rowsOf(rows, runId),
      baseline: againstControlGroup
        ? new Map(control.map((c) => [c.metric_name, c.statistics as MetricStatistic['statistics']]))
        : rowsOf(rows, baseline.test_run_id),
    };
  };

  const readPanel = async (group: CompareSeries[]): Promise<MetricComparison[]> => {
    const first = group[0]!;
    try {
      const [statistics, higherIsBetter, urls] = await Promise.all([
        readStatistics(first),
        directionOf(first),
        isRequestPanel(first.panelId) ? read(`sampler-urls|${runId}`, () => fetchSamplerUrlMap(runId)) : undefined,
      ]);
      if (!statistics) return [];
      return [...new Set(group.map((s) => s.metricName))].flatMap((name) =>
        EVALUATE_TYPES.map((type) => {
          const current = statistics.current.get(name)?.[type] ?? null;
          const selected = statistics.baseline.get(name)?.[type] ?? null;
          return {
            ...contextOf(first),
            metric_name: name,
            evaluate_type: type,
            current_value: current,
            selected_value: selected,
            percentage_difference: calculatePercentageDifference(current, selected),
            url: urls?.[name],
            higherIsBetter,
          };
        }));
    } catch (error) {
      console.error('Error fetching metrics comparison:', error);
      onError?.();
      return [];
    }
  };

  // `stat` does not change the request, every statistic comes off one merged sketch, so two
  // series on the same metric share it (panels 105 and 205 are both `error_percentage`).
  const readAggregated = async (series: CompareSeries): Promise<MetricComparison[]> => {
    const spec = getAggregateSpec(series.panelId);
    if (!spec) return [];
    try {
      const [values, higherIsBetter] = await Promise.all([
        read(`aggregated|${spec.metric}|${runsToRead.join()}`, () => fetchAggregatedStatistics(runId, runsToRead, spec)),
        directionOf(series),
      ]);
      const byRun = new Map(values.map((v) => [v.testRunId, v]));
      return buildAggregatedComparisons(
        series, byRun.get(runId), againstControlGroup ? undefined : byRun.get(baseline.test_run_id), spec.stat,
      ).map((cell) => ({ ...cell, ...contextOf(series), higherIsBetter }));
    } catch (error) {
      console.error('Error fetching aggregated comparison:', error);
      onError?.();
      return [];
    }
  };

  // One request per panel, because the endpoint answers with all of a panel's metrics.
  const panels = new Map<string, CompareSeries[]>();
  for (const s of list) {
    if (s.isAggregated) continue;
    const key = `${s.dashboardId}-${s.panelId}`;
    panels.set(key, [...(panels.get(key) ?? []), s]);
  }
  return (await Promise.all([
    ...[...panels.values()].map(readPanel),
    ...list.filter((s) => s.isAggregated).map(readAggregated),
  ])).flat();
}
