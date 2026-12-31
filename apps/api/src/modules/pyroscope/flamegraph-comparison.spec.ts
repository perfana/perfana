import { compareProfiles, type ProfileWindow } from './flamegraph-comparison';

/** A profile of `caller > function` pairs, with the self samples of each function. */
function profile(functions: Record<string, number>, seconds = 100, caller = 'Controller.handle'): ProfileWindow {
  const entries = Object.entries(functions);
  const total = entries.reduce((a, [, n]) => a + n, 0);
  return {
    flamebearer: {
      names: ['total', caller, ...entries.map(([name]) => name)],
      levels: [[0, total, 0, 0], [0, total, 0, 1], entries.flatMap(([, n], i) => [0, n, n, i + 2])],
    },
    samples: new Map(entries),
    seconds,
  };
}

const names = (diffs: Array<{ function: string }> | undefined) => (diffs ?? []).map(d => d.function);

describe('compareProfiles', () => {
  it('finds no change between runs that differ only in length', () => {
    const result = compareProfiles(profile({ a: 600, b: 400 }, 100), profile({ a: 6000, b: 4000 }, 1000), 'nanoseconds');

    expect(result.topFunctionChanges).toEqual([]);
    expect(result.summary).toMatchObject({ baselinePerSecond: 10, currentPerSecond: 10, perSecondDeltaPercent: 0 });
  });

  it('does not list a function whose share shrank only because another one grew', () => {
    const result = compareProfiles(profile({ hot: 100, steady: 900 }), profile({ hot: 2000, steady: 900 }), 'nanoseconds');

    expect(names(result.regressions)).toEqual(['hot']);
    expect(result.improvements).toEqual([]);
  });

  it('gives share, points and use per second, and names the caller', () => {
    const [hot] = compareProfiles(profile({ hot: 100, rest: 900 }), profile({ hot: 600, rest: 400 }), 'nanoseconds').regressions!;

    expect(hot).toMatchObject({
      baselinePercent: 10,
      currentPercent: 60,
      deltaPoints: 50,
      baselinePerSecond: 1,
      currentPerSecond: 6,
      changeType: 'regression',
      significance: 'high',
      calledFrom: [{ percentage: 100, path: 'Controller.handle' }],
    });
  });

  it('leaves out functions under 1% of both profiles, a stray new sample included', () => {
    const result = compareProfiles(profile({ rest: 9990, small: 10 }), profile({ rest: 9905, small: 90, stray: 5 }), 'nanoseconds');

    expect(result.topFunctionChanges).toEqual([]);
    expect(result.newHotspots).toEqual([]);
  });

  it('leaves out a share that moved less than a point, as between two good runs', () => {
    const result = compareProfiles(profile({ multiply: 90, rest: 910 }), profile({ multiply: 76, rest: 834 }), 'nanoseconds');

    expect(result.topFunctionChanges).toEqual([]);
  });

  it('marks new and removed functions, and reads the callers of a removed one from the baseline', () => {
    const result = compareProfiles(
      profile({ rest: 900, old: 100 }, 100, 'Old.caller'),
      profile({ rest: 900, fresh: 100 }, 100, 'New.caller'),
      'nanoseconds',
    );

    expect(result.regressions).toMatchObject([{ function: 'fresh', changeType: 'new', calledFrom: [{ path: 'New.caller' }] }]);
    expect(result.improvements).toMatchObject([{ function: 'old', changeType: 'removed', calledFrom: [{ path: 'Old.caller' }] }]);
  });

  it('lists nothing when one side has no samples', () => {
    const result = compareProfiles(profile({}), profile({ a: 10 }), 'nanoseconds');

    expect(result.topFunctionChanges).toEqual([]);
    expect(result.summary).toMatchObject({ baselineTotal: 0, currentTotal: 10, perSecondDeltaPercent: 0 });
  });
});
