// Started as a port of apps/api/src/modules/reports/renderers/comparison-bands.ts
// (bandColor/gatedDiffPercent) + REPORT_COLORS.dot palette. `gatedDiffPercent` still
// mirrors it; `bandOf` has since learned the metric's direction (see below), which the
// report's `bandColor` has not (TODOS.md).

import { toUnitScale } from '@/lib/units';

export interface DiffThresholds {
  good: number;
  warning: number;
  /** Min absolute change before a cell is flagged, in the units the TABLE prints. */
  minAbsolute?: number;
}

export type Band = 'good' | 'warn' | 'bad' | 'neutral';

export const BAND_COLORS: Record<Band, string> = {
  good: '#43a047',
  warn: '#f59e0b',
  bad: '#e04944',
  neutral: '#bdbdbd',
};

/**
 * If |current-baseline| < minAbsolute, collapse the percentage to 0.
 *
 * `unit` is the panel's yAxesFormat, and both sides are scaled to display units
 * before the comparison: the threshold is a number the user typed while looking at
 * the table, where a `percentunit` pair stored 0.42/0.40 is printed `42` and `40`.
 * Gating on the raw pair hid every percentunit row unless minAbsolute was under
 * 0.01. Mirrors gatedDiffPercent in the report renderer.
 */
export function gatedDiffPercent(
  current: number | null,
  baseline: number | null,
  diffPercent: number | null,
  minAbsolute?: number,
  unit?: string,
): number | null {
  if (minAbsolute != null && minAbsolute > 0 && current != null && baseline != null
      && Math.abs(toUnitScale(current, unit) - toUnitScale(baseline, unit)) < minAbsolute) {
    return 0;
  }
  return diffPercent;
}

/**
 * The absolute change between the two values, in the units the cells print: a percentunit pair
 * is scaled to 0-100 first, so `0.585` vs `0.44` reads as `+14.5`, not `+0.145`. Null when either
 * side is missing. The gate on the percentage (`gatedDiffPercent`) decides whether it is shown.
 */
export function absoluteDelta(
  current: number | null,
  baseline: number | null,
  unit?: string,
): number | null {
  if (current == null || baseline == null) return null;
  return toUnitScale(current, unit) - toUnitScale(baseline, unit);
}

/**
 * A metric's direction preference: `false` lower is better (response times, errors),
 * `true` higher is better (throughput, Apdex), `null`/`undefined` unknown. Read from the
 * series' `ds_compare_config` (`metricClassification.higherIsBetter`), the same field ADAPT
 * judges with.
 */
export type HigherIsBetter = boolean | null | undefined;

/**
 * Band for a percentage diff. Inclusive boundaries.
 *
 * A change in the metric's good direction is "good" however large. A change in the bad
 * direction is banded by magnitude. With no known direction the band is magnitude only, so
 * the colour says "this moved a lot", never "this got better": treating every decrease as
 * good called a throughput or hit-count collapse an improvement.
 */
export function bandOf(
  diffPercent: number | null | undefined,
  thresholds: DiffThresholds,
  higherIsBetter?: HigherIsBetter,
): Band {
  if (diffPercent == null) return 'neutral';
  if (diffPercent === 0) return 'good';
  if (higherIsBetter === false && diffPercent < 0) return 'good';
  if (higherIsBetter === true && diffPercent > 0) return 'good';
  const abs = Math.abs(diffPercent);
  if (abs <= thresholds.good) return 'good';
  if (abs <= thresholds.warning) return 'warn';
  return 'bad';
}

export function rankOf(band: Band): 0 | 1 | 2 {
  return band === 'bad' ? 2 : band === 'warn' ? 1 : 0;
}

/** Worst band across a row's diffs (drives row accent + group summary counts). */
export function worstBand(
  diffPercents: (number | null | undefined)[],
  thresholds: DiffThresholds,
  higherIsBetter?: HigherIsBetter,
): Band {
  let worst: Band = 'good';
  for (const d of diffPercents) {
    const b = bandOf(d, thresholds, higherIsBetter);
    if (rankOf(b) > rankOf(worst)) worst = b;
  }
  return worst;
}

/** `metricClassification.higherIsBetter` out of a stored compare config, or null when it has none. */
export function higherIsBetterOf(configData: unknown): boolean | null {
  if (!configData || typeof configData !== 'object') return null;
  const mc = (configData as { metricClassification?: unknown }).metricClassification;
  if (!mc || typeof mc !== 'object') return null;
  const v = (mc as { higherIsBetter?: unknown }).higherIsBetter;
  return typeof v === 'boolean' ? v : null;
}
