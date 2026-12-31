import type { FlamegraphAnalysisResponseDto, FlamegraphDiffDto } from './dto/pyroscope-analysis.dto';
import { hottestCallers, type CallerLimits, type Flamebearer } from './flamegraph-callers';

/** One side of a comparison: a profile and the length of the window it covers. */
export interface ProfileWindow {
  flamebearer: Flamebearer;
  /** Self samples per function. */
  samples: Map<string, number>;
  seconds: number;
}

/** A function that stays under this share of both profiles is noise, not a change. */
const MIN_SHARE = 1;
/** Percentage points a function's share has to move. Two good runs of one version differ by up to about half a point. */
const MIN_POINTS = 1;
/**
 * How much a function's use per second has to move the same way as its share. Shares add up to 100, so
 * one function that grows pushes every other share down; without this those would all be listed as
 * decreases although they use exactly what they used before.
 */
const MIN_RATE_CHANGE = 0.1;
const MAX_LISTED = 20;
const CALLERS: CallerLimits = { functions: Number.MAX_SAFE_INTEGER, depth: 6 };

const sum = (samples: Map<string, number>): number => Array.from(samples.values()).reduce((a, b) => a + b, 0);
const change = (from: number, to: number): number => (from > 0 ? ((to - from) / from) * 100 : 0);

function withCallers(diffs: FlamegraphDiffDto[], profile: ProfileWindow): FlamegraphDiffDto[] {
  if (diffs.length === 0) return diffs;
  const callers = new Map(
    hottestCallers(profile.flamebearer, profile.samples, CALLERS).map(c => [c.function, c.calledFrom]),
  );
  return diffs.map(diff => ({ ...diff, calledFrom: callers.get(diff.function) ?? [] }));
}

function markdownTable(diffs: FlamegraphDiffDto[]): string {
  const types = { regression: 'Increase', new: 'New', improvement: 'Decrease', removed: 'Removed', stable: 'Stable' };
  const rows = diffs.map(
    d =>
      `| ${d.function} | ${types[d.changeType]} | ${d.baselinePercent.toFixed(1)}% | ${d.currentPercent.toFixed(1)}% | ` +
      `${d.deltaPoints > 0 ? '+' : ''}${d.deltaPoints.toFixed(1)} |`,
  );
  return ['| Function | Type | Baseline share | Current share | Points |', '|---|---|---|---|---|', ...rows].join('\n');
}

/**
 * Compare two profiles function by function, on each function's share of its profile. A share does not
 * depend on how long the window was or how much load it had, so windows of different length compare fairly.
 */
export function compareProfiles(
  baseline: ProfileWindow,
  current: ProfileWindow,
  unit: string,
): FlamegraphAnalysisResponseDto {
  const baselineTotal = sum(baseline.samples);
  const currentTotal = sum(current.samples);
  const diffs: FlamegraphDiffDto[] = [];

  // A side without samples has no shares to compare: everything would read as new or removed.
  if (baselineTotal > 0 && currentTotal > 0) {
    for (const fn of new Set([...baseline.samples.keys(), ...current.samples.keys()])) {
      const baselineSamples = baseline.samples.get(fn) ?? 0;
      const currentSamples = current.samples.get(fn) ?? 0;
      const baselinePercent = (baselineSamples / baselineTotal) * 100;
      const currentPercent = (currentSamples / currentTotal) * 100;
      const deltaPoints = currentPercent - baselinePercent;
      if (Math.max(baselinePercent, currentPercent) < MIN_SHARE || Math.abs(deltaPoints) < MIN_POINTS) continue;

      const baselinePerSecond = baselineSamples / baseline.seconds;
      const currentPerSecond = currentSamples / current.seconds;
      const grew = deltaPoints > 0;
      const rateMovedToo = grew
        ? currentPerSecond > baselinePerSecond * (1 + MIN_RATE_CHANGE)
        : currentPerSecond < baselinePerSecond * (1 - MIN_RATE_CHANGE);
      if (!rateMovedToo) continue;

      const points = Math.abs(deltaPoints);
      diffs.push({
        function: fn,
        baselineSamples,
        currentSamples,
        delta: currentSamples - baselineSamples,
        deltaPercent: change(baselineSamples, currentSamples),
        baselinePercent,
        currentPercent,
        deltaPoints,
        baselinePerSecond,
        currentPerSecond,
        significance: points >= 5 ? 'high' : 'medium',
        changeType: grew
          ? baselineSamples === 0 ? 'new' : 'regression'
          : currentSamples === 0 ? 'removed' : 'improvement',
        calledFrom: [],
      });
    }
  }

  diffs.sort((a, b) => Math.abs(b.deltaPoints) - Math.abs(a.deltaPoints));
  // Callers come from the side where the function is larger; a removed function has none in the other.
  const regressions = withCallers(diffs.filter(d => d.deltaPoints > 0).slice(0, MAX_LISTED), current);
  const improvements = withCallers(diffs.filter(d => d.deltaPoints < 0).slice(0, MAX_LISTED), baseline);
  const topFunctionChanges = [...regressions, ...improvements]
    .sort((a, b) => Math.abs(b.deltaPoints) - Math.abs(a.deltaPoints))
    .slice(0, MAX_LISTED);

  const baselinePerSecond = baselineTotal / baseline.seconds;
  const currentPerSecond = currentTotal / current.seconds;
  return {
    summary: {
      baselineTotal,
      currentTotal,
      totalDelta: currentTotal - baselineTotal,
      totalDeltaPercent: change(baselineTotal, currentTotal),
      unit,
      baselinePerSecond,
      currentPerSecond,
      perSecondDeltaPercent: change(baselinePerSecond, currentPerSecond),
    },
    topFunctionChanges,
    regressions,
    improvements,
    newHotspots: regressions.filter(d => d.changeType === 'new').map(d => d.function),
    improvedFunctions: improvements.map(d => d.function),
    tableReport: markdownTable(topFunctionChanges),
  };
}
