import { TraceSummary } from '../../dto/trace-analysis.dto';
import { HierarchyBuilderService, HierarchyInfo } from './hierarchy-builder.service';
import { RootCauseAnalyzer } from './root-cause.analyzer';
import { SpanAggregation } from './span-aggregation.service';

// Per-call averages are totalDuration / callCount, so every fixture uses callCount 10 and
// totals in tens: avg duration = total / 10, avg own time = self / 10.
const span = (
  spanName: string,
  totalDuration: number,
  selfDuration: number,
  callCount = 10,
): SpanAggregation => ({
  spanName,
  serviceName: 'svc',
  totalDuration,
  selfDuration,
  callCount,
  errorCount: 0,
  minDuration: 0,
  maxDuration: 0,
  avgStartDelay: 0,
});

const noHierarchy: HierarchyInfo = {
  parentMap: new Map(),
  childrenMap: new Map(),
  depthMap: new Map(),
  allKeys: new Set(),
};

const summary = (avgDurationChange: number) => ({ avgDurationChange }) as TraceSummary;

describe('RootCauseAnalyzer.analyzeRootCauses', () => {
  const analyzer = new RootCauseAnalyzer({} as HierarchyBuilderService);

  it('returns nothing when the trace did not get slower', () => {
    const current = new Map([['a', span('a', 200, 80)]]);
    const baseline = new Map([['a', span('a', 100, 40)]]);

    expect(analyzer.analyzeRootCauses(current, baseline, summary(0), noHierarchy)).toEqual([]);
  });

  it('gives shares that sum to 100 across the slowed spans, from own-time growth', () => {
    // a: own +4ms/call, b: own +4ms/call, c: not slower at all.
    const current = new Map([
      ['a', span('a', 200, 80)],
      ['b', span('b', 90, 90)],
      ['c', span('c', 20, 20)],
    ]);
    const baseline = new Map([
      ['a', span('a', 100, 40)],
      ['b', span('b', 50, 50)],
      ['c', span('c', 20, 20)],
    ]);

    const causes = analyzer.analyzeRootCauses(current, baseline, summary(14), noHierarchy);
    const shares = Object.fromEntries(causes.map((c) => [c.spanName, c.contributionToTotalIncrease]));

    expect(shares).toEqual({ a: 50, b: 50 });
    expect(causes.reduce((sum, c) => sum + c.contributionToTotalIncrease, 0)).toBeCloseTo(100, 5);
  });

  it('gives a span whose own time did not grow a zero share, even though its duration grew', () => {
    // parent: duration +3ms/call, all of it from its child. child: own +3ms/call.
    const current = new Map([
      ['parent', span('parent', 130, 0)],
      ['child', span('child', 80, 80)],
    ]);
    const baseline = new Map([
      ['parent', span('parent', 100, 0)],
      ['child', span('child', 50, 50)],
    ]);

    const causes = analyzer.analyzeRootCauses(current, baseline, summary(3), noHierarchy);
    const byName = Object.fromEntries(causes.map((c) => [c.spanName, c]));

    expect(byName.parent.contributionToTotalIncrease).toBe(0);
    expect(byName.parent.selfDurationIncrease).toBe(0);
    expect(byName.child.contributionToTotalIncrease).toBe(100);
  });

  it('still scores confidence on the duration share, not the displayed own-time share', () => {
    // Only span: duration +10ms/call of a +20ms trace (50% of the slowdown), own time +200%, 10 calls.
    const current = new Map([['x', span('x', 200, 30)]]);
    const baseline = new Map([['x', span('x', 100, 10)]]);

    const [cause] = analyzer.analyzeRootCauses(current, baseline, summary(20), noHierarchy);

    expect(cause.contributionToTotalIncrease).toBe(100);
    expect(cause.confidence).toBe('high');
  });
});
