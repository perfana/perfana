import { authenticatedFetch } from '@/lib/api';
import { ALL_AGGREGATED_OPTION, isAllAggregatedDashboard } from '@/lib/aggregated-perf-series';
import type { ChartTimeRange, MetricDataPoint, SeriesConfig } from '../types';
import { queued } from '../../shared/metric-options';
import { fetchAggregatedSeriesData } from './aggregated-series';

/**
 * One retry of a failed panel request, and only one.
 *
 * This request is shared by every series on the panel (see `fetchSeriesBatch`), which is
 * what collapses hundreds of identical fetches into one — but it also widens the blast
 * radius of a failure from one series to the whole group. A deterministic failure (404,
 * 403, a consistent 500) would have taken every series with it under the old per-series
 * fan-out too; a one-off blip would not have, because each series carried its own request.
 * A single retry buys back that robustness without buying back the N requests.
 */
const PANEL_FETCH_ATTEMPTS = 2;

/** The API's bounds on `maxPoints` and `metricName` (metrics.controller.ts). */
const MAX_POINTS = { min: 100, max: 4000 };
const MAX_METRIC_NAMES = 50;
/** Encoded length of all names together. A longer address is refused by proxies (8 KB) or Node (16 KB of headers). */
const MAX_NAMES_LENGTH = 6000;

export type SeriesPoints = Array<readonly [string, MetricDataPoint[]]>;

export interface SeriesFetchOptions {
  /** A miniature's read: only the named series, about this many points each. */
  pointsPerSeries?: number;
  /** Panel answers to share between reads. The owner drops them when the run changes. */
  cache?: Map<string, Promise<MetricDataPoint[] | null>>;
  /** A panel that could not be read, as opposed to one without data. Its series come back empty. */
  onPanelError?: () => void;
}

/**
 * A synthetic run-wide aggregate, which has its own endpoint — NOT the identically named
 * stored series on the real `Performance test metrics all aggregated` dashboard, where the
 * name is an ordinary metric on every panel.
 */
function isSyntheticAggregated(series: SeriesConfig): boolean {
  return series.metricName.startsWith(ALL_AGGREGATED_OPTION)
    && !isAllAggregatedDashboard(series.dashboardLabel);
}

/** Read one panel. An empty answer (the API says 404) is `[]`; `null` means it could not be read. */
async function readPanel(url: string, attempt = 1): Promise<MetricDataPoint[] | null> {
  let failed: null | [] = null;
  try {
    const response = await authenticatedFetch(url, { headers: { 'Content-Type': 'application/json' } });
    if (response.ok) {
      const body = await response.json();
      // Always an array out, whatever came back: the callers `.filter` this, outside this try.
      return Array.isArray(body) ? body : [];
    }
    if (response.status === 404) failed = [];
    console.warn('Failed to fetch panel data:', response.statusText);
  } catch (error) {
    console.error('Error fetching panel data:', error);
  }
  return attempt < PANEL_FETCH_ATTEMPTS ? readPanel(url, attempt + 1) : failed;
}

/**
 * The series a miniature asks for by name, or none. Past either limit the whole panel is read
 * instead, at the full budget so each series keeps some points.
 */
function namesToAsk(group: SeriesConfig[], opts: SeriesFetchOptions): string[] {
  const names = [...new Set(group.map((s) => s.metricName))];
  const encoded = new URLSearchParams(names.map((name) => ['metricName', name])).toString();
  return opts.pointsPerSeries && names.length <= MAX_METRIC_NAMES && encoded.length <= MAX_NAMES_LENGTH ? names : [];
}

function panelUrl(
  testRunId: string,
  group: SeriesConfig[],
  range: ChartTimeRange | null,
  opts: SeriesFetchOptions & { members?: boolean },
): string {
  const series = group[0]!;
  const params = new URLSearchParams({
    applicationDashboardId: series.dashboardId,
    panelId: series.panelId.toString(),
  });
  if (series.metricsSourceId) params.set('metricsSourceId', series.metricsSourceId);
  if (range) {
    params.set('from', range.from);
    params.set('to', range.to);
  }
  // Raw per-pod series: without it a grouped panel answers with its groups only.
  if (opts.members) params.set('members', 'true');
  const names = namesToAsk(group, opts);
  if (opts.pointsPerSeries && names.length > 0) {
    names.forEach((name) => params.append('metricName', name));
    const points = opts.pointsPerSeries * names.length;
    params.set('maxPoints', String(Math.min(MAX_POINTS.max, Math.max(MAX_POINTS.min, points))));
  }
  return `/metrics/ds-metrics/${testRunId}/${series.panelId}?${params.toString()}`;
}

/**
 * Each series' rows from one panel answer. A grouped panel answers with its group series
 * and leaves the pods out, while the Graphs picker lists pods. So a series missing from the
 * grouped answer is looked up in the raw one (`members=true`); a group name is found in the
 * first. The client cannot tell a grouped panel from here, so the second read also fires
 * for a series that is merely empty in the window while others on its panel are not.
 * An empty first answer (no data, or every attempt failed) skips it: groups are built
 * from their pods, so the raw answer would be empty too. A read by name skips it as well:
 * the API answers pods and groups alike there.
 */
async function fetchPanelSeries(
  testRunId: string,
  group: SeriesConfig[],
  range: ChartTimeRange | null,
  opts: SeriesFetchOptions,
): Promise<MetricDataPoint[][]> {
  const read = async (members = false): Promise<MetricDataPoint[]> => {
    const url = panelUrl(testRunId, group, range, { ...opts, members });
    let answer = opts.cache?.get(url);
    if (!answer) {
      answer = queued(() => readPanel(url));
      opts.cache?.set(url, answer);
    }
    const rows = await answer;
    if (rows) return rows;
    opts.cache?.delete(url); // a failure is retried, not remembered
    opts.onPanelError?.();
    return [];
  };
  const pick = (from: MetricDataPoint[], s: SeriesConfig) => from.filter((m) => m.metric_name === s.metricName);
  const rows = await read();
  const picked = group.map((s) => pick(rows, s));
  const byName = namesToAsk(group, opts).length > 0;
  if (byName || rows.length === 0 || picked.every((p) => p.length > 0)) return picked;
  const raw = await read(true);
  return picked.map((p, i) => (p.length > 0 ? p : pick(raw, group[i]!)));
}

async function fetchAggregated(
  testRunId: string,
  series: SeriesConfig,
  range: ChartTimeRange | null,
  opts: SeriesFetchOptions,
): Promise<MetricDataPoint[]> {
  let points: MetricDataPoint[];
  try {
    points = await queued(() => fetchAggregatedSeriesData(testRunId, series));
  } catch (error) {
    console.error('Error fetching aggregated data:', error);
    opts.onPanelError?.();
    return [];
  }
  // The aggregated endpoint has no window parameter (it is fixed at 60s buckets), so
  // the window is applied here — otherwise this one series keeps the whole run's
  // timestamps and the chart's index axis spans the run again.
  if (!range) return points;
  // Parsed, not compared as strings: these two series' timestamps come from different
  // endpoints and only agree once they are instants.
  const fromMs = Date.parse(range.from);
  const toMs = Date.parse(range.to);
  return points.filter((p) => {
    const ms = Date.parse(p.time);
    return ms >= fromMs && ms <= toMs;
  });
}

/**
 * Fetch a list of series, ONE request per panel rather than one per series.
 *
 * The panel endpoint returns every metric on the panel unless told otherwise, so
 * a per-series fan-out fetches the same payload once per line: a select-all over a
 * perf-test dashboard is one series per transaction (hundreds), and a zoom repeats the
 * whole fan-out on every drag. Grouping on (dashboard, panel, source) — the three fields
 * that decide the request — collapses that to one request per panel, and each series
 * picks its own metric out of the shared answer.
 *
 * The synthetic "All aggregated" series keep their own endpoint, which is per series.
 */
export async function fetchSeriesBatch(
  testRunId: string,
  list: SeriesConfig[],
  range: ChartTimeRange | null,
  opts: SeriesFetchOptions = {},
): Promise<SeriesPoints> {
  const panels = new Map<string, SeriesConfig[]>();
  const aggregated: SeriesConfig[] = [];
  for (const series of list) {
    if (isSyntheticAggregated(series)) {
      aggregated.push(series);
      continue;
    }
    const key = `${series.dashboardId}|${series.panelId}|${series.metricsSourceId ?? ''}`;
    const group = panels.get(key);
    if (group) group.push(series);
    else panels.set(key, [series]);
  }

  const fetched = await Promise.all([
    ...[...panels.values()].map(async (group): Promise<SeriesPoints> => {
      const rows = await fetchPanelSeries(testRunId, group, range, opts);
      return group.map((series, i) => [series.id, rows[i] ?? []] as const);
    }),
    ...aggregated.map(async (series): Promise<SeriesPoints> => [
      [series.id, await fetchAggregated(testRunId, series, range, opts)],
    ]),
  ]);
  return fetched.flat();
}
