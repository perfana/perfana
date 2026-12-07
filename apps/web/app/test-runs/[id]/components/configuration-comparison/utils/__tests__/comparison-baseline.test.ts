// Value: protects=the Environment Configuration KPI is not the total config count when there is
// no baseline, the "ignored" badge counts only ignored keys that changed, and the Ignore toggle's
// scope comes from the test run; fails_when=every "new" row of a baseline-less comparison counts
// as a change, unchanged ignored rows are counted, or the scope is read from the URL only;
// seam=pure helpers; no_claim=the network calls (see useConfigComparison.scope.test.ts).
import {
  countIgnoredChanges,
  createConfigComparisons,
  hasComparisonBaseline,
  resolveConfigScope,
} from '../comparison-formatters';

const cfg = (key: string, value: string) => ({ key, value, tags: [] as string[] });

describe('hasComparisonBaseline', () => {
  it('is false with no run picked, or a picked run that recorded no configs', () => {
    expect(hasComparisonBaseline('', [cfg('a', '1')])).toBe(false);
    expect(hasComparisonBaseline('run-1', [])).toBe(false);
    expect(hasComparisonBaseline('run-1', [cfg('a', '1')])).toBe(true);
  });
});

describe('countIgnoredChanges', () => {
  it('counts ignored keys that differ, not ignored keys that did not change', () => {
    const rows = createConfigComparisons(
      [cfg('heap', '2g'), cfg('threads', '50'), cfg('gc', 'G1')],
      [cfg('heap', '1g'), cfg('threads', '50'), cfg('gc', 'G1')],
      [{ config_key: 'heap' }, { config_key: 'threads' }] as never,
    );
    expect(rows.filter(r => r.isExpected)).toHaveLength(2);
    expect(countIgnoredChanges(rows)).toBe(1);
  });
});

describe('resolveConfigScope', () => {
  const params = (q: string) => new URLSearchParams(q);

  it('takes system, environment and workload from the test run', () => {
    expect(resolveConfigScope(
      { systems_under_test: { name: 'Shop' }, test_environment: 'acc', workload: 'load' },
      params(''),
    )).toEqual({ system: 'Shop', environment: 'acc', workload: 'load' });
  });

  it('prefers the run over stale URL params, and falls back to the URL before the run loads', () => {
    expect(resolveConfigScope(
      { system_under_test: { name: 'Shop' }, test_environment: 'acc', workload: 'load' },
      params('system=Old&environment=old&workload=old'),
    )).toEqual({ system: 'Shop', environment: 'acc', workload: 'load' });
    expect(resolveConfigScope(null, params('system=S&environment=E&workload=W')))
      .toEqual({ system: 'S', environment: 'E', workload: 'W' });
  });

  it('is null while any part is unknown', () => {
    expect(resolveConfigScope({ test_environment: 'acc', workload: 'load' }, params(''))).toBeNull();
  });
});
