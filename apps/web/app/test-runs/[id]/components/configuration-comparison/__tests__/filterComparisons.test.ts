import { filterComparisons, isIgnoredComparison } from '../utils/comparison-formatters';
import type { ConfigComparison, ConfigComparisonStatus } from '../types';

const item = (
  key: string,
  status: ConfigComparisonStatus,
  overrides: Partial<ConfigComparison> = {},
): ConfigComparison => ({
  key,
  currentValue: 'v',
  currentTags: ['github'],
  previousValue: 'v',
  previousTags: ['github'],
  status,
  isExpected: false,
  ...overrides,
});

const keysOf = (rows: ConfigComparison[]) => rows.map(r => r.key);

const rows: ConfigComparison[] = [
  item('a.changed', 'changed'),
  item('b.new', 'new'),
  item('c.removed', 'removed'),
  item('d.same', 'same'),
  item('e.ignored-changed', 'expected', { isExpected: true }),
  item('f.ignored-new', 'new', { isExpected: true }),
];

describe('filterComparisons', () => {
  it('the default view shows what needs attention and hides ignored items and unchanged items', () => {
    expect(keysOf(filterComparisons(rows, 'attention', false, [], ''))).toEqual([
      'a.changed',
      'b.new',
      'c.removed',
    ]);
  });

  it('keeps removed items in the default view, which the old default silently hid', () => {
    expect(keysOf(filterComparisons(rows, 'attention', false, [], ''))).toContain('c.removed');
  });

  it('All hides ignored items until the toggle is on', () => {
    expect(keysOf(filterComparisons(rows, 'all', false, [], ''))).toEqual([
      'a.changed',
      'b.new',
      'c.removed',
      'd.same',
    ]);
    expect(keysOf(filterComparisons(rows, 'all', true, [], ''))).toEqual([
      'a.changed',
      'b.new',
      'c.removed',
      'd.same',
      'e.ignored-changed',
      'f.ignored-new',
    ]);
  });

  it('each single-status view shows only its own status', () => {
    expect(keysOf(filterComparisons(rows, 'changed', false, [], ''))).toEqual(['a.changed']);
    expect(keysOf(filterComparisons(rows, 'new', false, [], ''))).toEqual(['b.new']);
    expect(keysOf(filterComparisons(rows, 'removed', false, [], ''))).toEqual(['c.removed']);
    expect(keysOf(filterComparisons(rows, 'same', false, [], ''))).toEqual(['d.same']);
  });

  it('the ignored toggle shows each ignored row in its own status view', () => {
    expect(keysOf(filterComparisons(rows, 'changed', true, [], ''))).toEqual(['a.changed', 'e.ignored-changed']);
    expect(keysOf(filterComparisons(rows, 'new', true, [], ''))).toEqual(['b.new', 'f.ignored-new']);
    expect(keysOf(filterComparisons(rows, 'attention', true, [], ''))).toContain('f.ignored-new');
    expect(keysOf(filterComparisons(rows, 'removed', true, [], ''))).toEqual(['c.removed']);
    expect(keysOf(filterComparisons(rows, 'same', true, [], ''))).toEqual(['d.same']);
  });

  it('a flagged unchanged item is not ignored, so it stays visible in Unchanged', () => {
    const flaggedSame = [item('g.same-flagged', 'same', { isExpected: true })];
    expect(isIgnoredComparison(flaggedSame[0])).toBe(false);
    expect(keysOf(filterComparisons(flaggedSame, 'same', false, [], ''))).toEqual(['g.same-flagged']);
  });

  it('applies the key and tag filters on top of the view', () => {
    expect(keysOf(filterComparisons(rows, 'all', false, [], 'DOT'))).toEqual([]);
    expect(keysOf(filterComparisons(rows, 'all', false, [], 'CHANGED'))).toEqual(['a.changed']);
    const tagged = [item('x', 'changed', { currentTags: ['github'], previousTags: ['github'] }), item('y', 'changed', { currentTags: [], previousTags: [] })];
    expect(keysOf(filterComparisons(tagged, 'attention', false, ['github'], ''))).toEqual(['x']);
  });
});

describe('isIgnoredComparison', () => {
  it('treats a flagged change as ignored, whatever its status', () => {
    expect(isIgnoredComparison(item('a', 'expected', { isExpected: true }))).toBe(true);
    expect(isIgnoredComparison(item('a', 'new', { isExpected: true }))).toBe(true);
    expect(isIgnoredComparison(item('a', 'changed'))).toBe(false);
  });
});
