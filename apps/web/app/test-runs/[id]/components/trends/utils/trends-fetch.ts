import { authenticatedFetch } from '@/lib/api';
import { fetchAggregatedStatistics, getAggregateSpec } from '@/lib/aggregated-perf-series';
import type { TestRun } from '@/types/test-runs';
import { queued } from '../../shared/metric-options';
import type { MetricStatistic, TimeRange, TrendsSeries } from '../types';
import { buildAggregatedTrendsStatistics } from './trends-utils';

export interface TrendsFetchOptions {
  /** Answers to share between reads. The owner drops them when the run changes. */
  cache?: Map<string, Promise<unknown>>;
  /** Something could not be read, as opposed to having no data. Its series come back empty. */
  onError?: () => void;
}

type RelatedRun = { test_run_id: string; created_at: string; version?: string | null };

/**
 * Every series' value per run in the window: one row per (series, run), tagged with the series id.
 *
 * One request per panel, because the endpoint answers with all of a panel's metrics: a select-all
 * adds tens of series on one panel. The run-wide "All aggregated" series have no stored
 * statistics; they take one batch request per metric over the related runs.
 */
export async function fetchTrendsStatistics(
  run: TestRun | null,
  testRunId: string,
  list: TrendsSeries[],
  evaluateType: string,
  range: TimeRange,
  { cache, onError }: TrendsFetchOptions = {},
): Promise<MetricStatistic[]> {
  /** `null` means it could not be read. */
  const read = async <T,>(key: string, job: () => Promise<T>): Promise<T | null> => {
    const answer = (cache?.get(key) as Promise<T> | undefined) ?? queued(job);
    cache?.set(key, answer);
    try {
      return await answer;
    } catch (error) {
      console.warn('Failed to fetch trends data:', error);
      cache?.delete(key); // a failure is retried, not remembered
      onError?.();
      return null;
    }
  };
  const readJson = <T,>(url: string) => read<T>(url, async () => {
    const response = await authenticatedFetch(url, { headers: { 'Content-Type': 'application/json' } });
    if (!response.ok) throw new Error(`${url}: ${response.statusText}`);
    return response.json();
  });
  const scope: Record<string, string> = {
    ...(run?.systems_under_test?.name ? { system: run.systems_under_test.name } : {}),
    ...(run?.test_environment ? { environment: run.test_environment } : {}),
    ...(run?.workload ? { workload: run.workload } : {}),
  };
  const from = range.from.toISOString();
  const to = range.to.toISOString();

  const panels = new Map<string, TrendsSeries[]>();
  const aggregated: TrendsSeries[] = [];
  for (const series of list) {
    if (series.isAggregated) {
      aggregated.push(series);
    } else if (series.panelId == null || series.dashboardId == null) {
      console.warn('Skipping a series without a dashboard or panel:', series);
    } else {
      const key = `${series.dashboardId}|${series.panelId}`;
      panels.set(key, [...(panels.get(key) ?? []), series]);
    }
  }

  const readPanel = async (group: TrendsSeries[]): Promise<MetricStatistic[]> => {
    const { dashboardId, panelId, metricsSourceId } = group[0]!;
    const params = new URLSearchParams({
      applicationDashboardId: dashboardId, panelId: String(panelId), evaluateType, from, to,
      ...(metricsSourceId ? { metricsSourceId } : {}),
      ...scope,
    });
    const rows = (await readJson<MetricStatistic[]>(`/metrics/ds-metric-statistics?${params}`)) ?? [];
    const idOf = new Map(group.map((s) => [s.metricName, s.id]));
    return rows.flatMap((row) => {
      const id = idOf.get(row.metric_name);
      return id ? [{ ...row, series_id: id }] : [];
    });
  };

  const readAggregated = async (): Promise<MetricStatistic[]> => {
    if (aggregated.length === 0 || !run) return [];
    const query = new URLSearchParams(scope).toString();
    const related = (await readJson<RelatedRun[]>(`/test-runs/${testRunId}/related${query ? `?${query}` : ''}`)) ?? [];
    const own: RelatedRun = {
      test_run_id: run.test_run_id, created_at: run.created_at, version: (run as { version?: string | null }).version ?? null,
    };
    // This run may also be among the related ones.
    const runs = [...new Map([...related, own].map((r) => [r.test_run_id, r])).values()].filter((r) => {
      const t = new Date(r.created_at).getTime();
      return t >= range.from.getTime() && t <= range.to.getTime();
    });
    const ids = runs.map((r) => r.test_run_id);
    if (ids.length === 0) return [];
    const specced = aggregated.flatMap((series) => {
      const spec = getAggregateSpec(series.panelId);
      return spec ? [{ series, spec }] : [];
    });
    // `stat` does not change the request, so two series on one metric share it.
    const byMetric = new Map(specced.map(({ spec }) => [spec.metric, spec]));
    const answers = new Map(await Promise.all([...byMetric].map(async ([metric, spec]) =>
      [metric, await read(`aggregated|${metric}|${ids.join()}`, () => fetchAggregatedStatistics(run.test_run_id, ids, spec))] as const)));
    return specced.flatMap(({ series, spec }) => buildAggregatedTrendsStatistics(series, answers.get(spec.metric) ?? [], runs));
  };

  return (await Promise.all([...[...panels.values()].map(readPanel), readAggregated()])).flat();
}

/** After a refresh that partly failed: keep what is drawn for the series that came back empty. */
export function keepDrawn(drawn: MetricStatistic[], fresh: MetricStatistic[]): MetricStatistic[] {
  const answered = new Set(fresh.map((row) => row.series_id));
  return [...drawn.filter((row) => !answered.has(row.series_id)), ...fresh];
}
