/**
 * Pure rules behind SplunkService.runSummary: what the test run page's Splunk card reports. Kept out
 * of the service so they can be tested without a database. The shape mirrors the Elasticsearch
 * card's helpers (elasticsearch.service.ts), with Splunk's field names and series naming.
 */
import { isSplunkErrorLevel, NO_SERVICE, splunkSeriesBase } from '@perfana/shared/services/splunk/client';

/** How many baseline runs' pattern and application snapshots decide whether a pattern is new. */
export const NEW_PATTERN_BASELINE_RUNS = 5;

/** The bucket of a panel's Splunk Web link: one minute, the card's resolution. */
export const PANEL_LINK_BUCKET_SECONDS = 60;

/** What the card's "vs baseline" figures were compared against. */
export interface SplunkBaseline {
  kind: 'control-group' | 'run' | 'previous-runs' | 'none';
  /** The runs whose pattern and application snapshots are compared with. */
  testRunIds: string[];
  /** The runs the error rate is pooled over: the whole control group, else `testRunIds`. */
  errorRateRunIds: string[];
}

/** One ds_metrics row of a panel's series over a run's whole window, as fullRunSeries reads it. */
export interface FullRunSeriesRow {
  test_run_id: string;
  application_dashboard_id: string;
  panel_id: number;
  metric_name: string;
  mean: number | null;
  max_value: number | null;
  total: number | null;
}

/** A count or a sum adds up over a run, so its total is meaningful; an average or a rate is not. */
export function isAdditiveAggregation(aggregation: string): boolean {
  const a = aggregation.trim();
  return a === 'count' || a.startsWith('sum(');
}

/**
 * Error lines over all lines of a level panel, one run's series: null when the run has no lines.
 * A series name is `<application> / <level>` (or the bare level), so the level is its base.
 */
export function levelRatio(rows: Array<{ metric_name: string; total: number | null }>): number | null {
  let all = 0;
  let errors = 0;
  for (const r of rows) {
    if (r.total === null) continue;
    all += r.total;
    if (isSplunkErrorLevel(splunkSeriesBase(r.metric_name))) errors += r.total;
  }
  return all > 0 ? errors / all : null;
}

/** Per-connection level lines of one application, added up; null when no row carries them. */
export function mergeLevelLines(rows: ReadonlyArray<Record<string, number> | null | undefined>): Record<string, number> | null {
  const out: Record<string, number> = {};
  let any = false;
  for (const r of rows) {
    if (!r || typeof r !== 'object') continue;
    for (const [level, n] of Object.entries(r)) {
      const v = Number(n);
      if (!Number.isFinite(v)) continue;
      out[level] = (out[level] ?? 0) + v;
      any = true;
    }
  }
  return any ? out : null;
}

/**
 * A level panel whose every series is `(none)`: the level field is on none of the run's events, so
 * its "0 errors" cannot be told from "no errors" and the card shows no error rate.
 */
export function levelLabelMissing(series: Array<{ name: string }>): boolean {
  return series.length > 0 && series.every((s) => splunkSeriesBase(s.name) === NO_SERVICE);
}

/**
 * The per-application snapshot counted every line under level `(none)`: the connection's level field
 * is on none of the run's events. Without a level panel this is the only evidence, and the error rate
 * it would otherwise give is a 0% that means "unknown". Snapshots without level lines (older rows)
 * cannot tell, so they are not called missing.
 */
export function serviceLevelsMissing(services: Array<{ levels: Record<string, number> | null }>): boolean {
  const levels = services.flatMap((s) => Object.keys(s.levels ?? {}));
  return levels.length > 0 && levels.every((l) => l === NO_SERVICE);
}

/** Lines and error lines summed over a level panel's series totals; null when none has a total. */
export function levelTotals(series: Array<{ name: string; total: number | null }>): { total: number; errors: number } | null {
  let total = 0;
  let errors = 0;
  let any = false;
  for (const s of series) {
    if (s.total === null) continue;
    any = true;
    total += s.total;
    if (isSplunkErrorLevel(splunkSeriesBase(s.name))) errors += s.total;
  }
  return any ? { total, errors } : null;
}

/**
 * The run's error rate from its per-application snapshot, for a workload with no level panel. The
 * baseline is pooled over the applications that have one, each weighted by its lines in this run.
 */
export function errorRateFromServices(
  services: Array<{ totalLines: number; errorLines: number; baseline: { errorRatePct: number; runs: number } | null }>,
): { totalLines: number; errorLines: number; errorRatePct: number; baseline: { errorRatePct: number; runs: number } | null } | null {
  const total = services.reduce((n, s) => n + s.totalLines, 0);
  if (total === 0) return null;
  const errors = services.reduce((n, s) => n + s.errorLines, 0);
  const withBaseline = services.filter((s) => s.baseline);
  const bTotal = withBaseline.reduce((n, s) => n + s.totalLines, 0);
  const bErrors = withBaseline.reduce((n, s) => n + (s.baseline!.errorRatePct / 100) * s.totalLines, 0);
  return {
    totalLines: total,
    errorLines: errors,
    errorRatePct: (errors / total) * 100,
    baseline: bTotal > 0
      ? { errorRatePct: (bErrors / bTotal) * 100, runs: Math.max(...withBaseline.map((s) => s.baseline!.runs)) }
      : null,
  };
}

/** The mapping's SPL selector text (`index=… sourcetype=… host=…`), in the format the web card renders verbatim. */
export function describeMapping(m: { indexName: string; sourcetype?: string | null; hostPattern?: string | null; eventFilter?: string | null }): string {
  return [
    `index=${m.indexName}`,
    m.sourcetype ? `sourcetype=${m.sourcetype}` : null,
    m.hostPattern ? `host=${m.hostPattern}` : null,
    m.eventFilter?.trim() ? `(${m.eventFilter.trim()})` : null,
  ]
    .filter((part): part is string => part !== null)
    .join(' ');
}

/** Some application's lines carry a real level (anything but `(none)`). */
export function serviceLevelsKnown(services: Array<{ levels: Record<string, number> | null }>): boolean {
  return services.some((s) => Object.keys(s.levels ?? {}).some((l) => l !== NO_SERVICE));
}
