// Value: protects=the range helpers the chart and the summary share: which samples fall inside a range and the
// avg / p90 / max read off them; fails_when=the window boundary is inclusive at the end, or p90 is not nearest-rank;
// why_new=the chart is new in this change; seam=none (pure functions); no_claim=the plot and slider rendering
import { samplesInWindow, windowStats } from '../components/TraceDurationChart';

const at = (min: number, durationMs: number) => ({ startMs: Date.parse('2026-11-25T10:00:00Z') + min * 60_000, durationMs });

describe('samplesInWindow', () => {
  it('keeps samples whose start is in [from, to): the end instant belongs to the next range', () => {
    const samples = [at(0, 1), at(5, 2), at(10, 3)];
    const window: [number, number] = [Date.parse('2026-11-25T10:00:00Z'), Date.parse('2026-11-25T10:10:00Z')];
    expect(samplesInWindow(samples, window).map((s) => s.durationMs)).toEqual([1, 2]);
  });
});

describe('windowStats', () => {
  it('is null when there are no samples', () => {
    expect(windowStats([])).toBeNull();
  });

  it('reads avg, nearest-rank p90 and max from the durations', () => {
    const samples = [100, 200, 300, 400, 500, 600, 700, 800, 900, 1000].map((d, i) => at(i, d));
    expect(windowStats(samples)).toEqual({ count: 10, avg: 550, p90: 900, max: 1000 });
  });
});
