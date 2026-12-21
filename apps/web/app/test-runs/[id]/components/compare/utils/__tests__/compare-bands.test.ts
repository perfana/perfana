import { bandOf, rankOf, worstBand, gatedDiffPercent, higherIsBetterOf, absoluteDelta, DiffThresholds } from '../compare-bands';
import { DEFAULT_DISPLAY_CONFIG, getMetricColumns, toDiffThresholds, graphKeyOf } from '../compare-utils';

const T: DiffThresholds = { good: 10, warning: 50 };

describe('compare-bands', () => {
  it('treats a decrease as good when lower is better', () => {
    expect(bandOf(-80, T, false)).toBe('good');
    expect(bandOf(0, T, false)).toBe('good');
    expect(bandOf(60, T, false)).toBe('bad');
  });
  // Throughput and hit counts: a collapse used to read as an improvement.
  it('treats a decrease as bad when higher is better, and an increase as good', () => {
    expect(bandOf(-80, T, true)).toBe('bad');
    expect(bandOf(-20, T, true)).toBe('warn');
    expect(bandOf(-5, T, true)).toBe('good');
    expect(bandOf(300, T, true)).toBe('good');
  });
  it('bands by magnitude alone when the direction is unknown', () => {
    expect(bandOf(-80, T)).toBe('bad');
    expect(bandOf(80, T, null)).toBe('bad');
    expect(bandOf(-20, T)).toBe('warn');
    expect(bandOf(-5, T)).toBe('good');
    expect(bandOf(0, T)).toBe('good');
  });
  it('reads the direction out of a stored compare config', () => {
    expect(higherIsBetterOf({ metricClassification: { higherIsBetter: true } })).toBe(true);
    expect(higherIsBetterOf({ metricClassification: { higherIsBetter: false } })).toBe(false);
    expect(higherIsBetterOf({ metricClassification: { higherIsBetter: null } })).toBeNull();
    expect(higherIsBetterOf({ metricClassification: { higherIsBetter: 'true' } })).toBeNull();
    expect(higherIsBetterOf({})).toBeNull();
    expect(higherIsBetterOf(null)).toBeNull();
  });
  it('uses inclusive band boundaries', () => {
    expect(bandOf(10, T)).toBe('good');   // <= good
    expect(bandOf(10.01, T)).toBe('warn');
    expect(bandOf(50, T)).toBe('warn');   // <= warning
    expect(bandOf(50.01, T)).toBe('bad');
  });
  it('returns neutral for null diff', () => {
    expect(bandOf(null, T)).toBe('neutral');
  });
  it('gates small absolute changes to 0', () => {
    // 1 -> 2 is +100% but only 1 absolute; minAbsolute 5 suppresses it
    expect(gatedDiffPercent(2, 1, 100, 5)).toBe(0);
    expect(gatedDiffPercent(20, 10, 100, 5)).toBe(100); // 10 absolute >= 5, keep
    expect(gatedDiffPercent(2, 1, 100, undefined)).toBe(100); // no gate
  });

  // Mirrors the report renderer: minAbsolute is typed against the numbers the table
  // prints, and a percentunit pair stored 0.42/0.40 prints as 42 and 40.
  it('gates a percentunit pair on the scaled change', () => {
    expect(gatedDiffPercent(0.42, 0.4, 5, 1, 'percentunit')).toBe(5);
    expect(gatedDiffPercent(0.42, 0.4, 5, 1)).toBe(0); // unit omitted = old behaviour
    expect(gatedDiffPercent(0.401, 0.4, 0.25, 1, 'percentunit')).toBe(0);
  });
  it('leaves a non-percentunit pair alone', () => {
    expect(gatedDiffPercent(2, 1, 100, 5, 'ms')).toBe(0);
    expect(gatedDiffPercent(20, 10, 100, 5, 'ms')).toBe(100);
  });
  it('worstBand picks the most severe of a row', () => {
    expect(worstBand([2, 60, -5], T)).toBe('bad');
    expect(worstBand([2, 20], T)).toBe('warn');
    expect(worstBand([2, -30], T, false)).toBe('good');
    expect(worstBand([2, -30], T, true)).toBe('warn');
    expect(worstBand([2, -30], T)).toBe('warn');
    expect(rankOf('bad')).toBe(2);
  });
});

describe('display-config helpers', () => {
  it('default columns are avg + p95 + p99 (p90 off)', () => {
    expect(getMetricColumns(DEFAULT_DISPLAY_CONFIG)).toEqual(['avg', 'q95', 'q99']);
  });
  it('enabling p90 inserts it before p95/p99', () => {
    const cfg = { ...DEFAULT_DISPLAY_CONFIG, percentiles: { p90: true, p95: true, p99: true } };
    expect(getMetricColumns(cfg)).toEqual(['avg', 'q90', 'q95', 'q99']);
  });
  it('maps UI thresholds onto band-logic fields', () => {
    const t = toDiffThresholds({ ...DEFAULT_DISPLAY_CONFIG, warningThreshold: 10, regressionThreshold: 50, minAbsolute: 0 });
    expect(t).toEqual({ good: 10, warning: 50, minAbsolute: undefined });
    expect(toDiffThresholds({ ...DEFAULT_DISPLAY_CONFIG, minAbsolute: 5 }).minAbsolute).toBe(5);
  });
  it('graphKeyOf is unique per dashboard+panel+metric', () => {
    expect(graphKeyOf('d1', 3, 'cpu')).toBe('d1::3::cpu');
  });
  // The Δ toggle's absolute figure: the difference of the two values as the cells print them.
  it('is the difference of the two values, in display units', () => {
    expect(absoluteDelta(5.85, 4.4)).toBeCloseTo(1.45);
    expect(absoluteDelta(0.585, 0.44, 'percentunit')).toBeCloseTo(14.5);
    expect(absoluteDelta(null, 4)).toBeNull();
    expect(absoluteDelta(5, null)).toBeNull();
  });
});
