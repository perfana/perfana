import { miniaturePaths } from '../miniature';
import type { MetricDataPoint, SeriesConfig } from '../../../graphs/types';

const series = (id: string, over: Partial<SeriesConfig> = {}): SeriesConfig => ({
  id, dashboardId: 'd', dashboardLabel: 'D', panelId: 1, panelTitle: 'P', metricName: id, source: 'grafana', ...over,
});
const points = (...values: number[]): MetricDataPoint[] =>
  values.map((value, i) => ({ time: new Date(i * 1000).toISOString(), metric_name: '', value, timestep: i }));

describe('miniaturePaths', () => {
  it('scales each unit family to its own range, from zero', () => {
    const paths = miniaturePaths(
      [series('cpu', { yAxisFormat: 'percent' }), series('heap', { yAxisFormat: 'bytes' })],
      new Map([['cpu', points(0, 50)], ['heap', points(1e9, 2e9)]]),
      'line',
    );
    expect(paths.map((p) => p.d)).toEqual(['M0 100L1000 0', 'M0 50L1000 0']);
  });

  it('puts two units of one family on one scale', () => {
    const paths = miniaturePaths(
      [series('a', { yAxisFormat: 's' }), series('b', { yAxisFormat: 'ms' })],
      new Map([['a', points(1, 1)], ['b', points(500, 500)]]),
      'line',
    );
    expect(paths.map((p) => p.d)).toEqual(['M0 0L1000 0', 'M0 50L1000 50']);
  });

  it('skips hidden and empty series but keeps their place for the colour', () => {
    const paths = miniaturePaths(
      [series('a', { hidden: true }), series('b'), series('c')],
      new Map([['a', points(1, 2)], ['c', points(1, 2)]]),
      'line',
    );
    expect(paths.map((p) => p.index)).toEqual([2]);
  });

  it('draws one point as a dot, a run mean as bars, and an all-zero series on the baseline', () => {
    expect(miniaturePaths([series('a')], new Map([['a', points(5)]]), 'line')[0]).toMatchObject({ kind: 'dot', d: 'M500 0h0.01' });
    expect(miniaturePaths([series('a')], new Map([['a', points(2, 4)]]), 'summary')[0]).toMatchObject({ kind: 'bar', d: 'M500 100V0' });
    expect(miniaturePaths([series('a')], new Map([['a', points(0, 0)]]), 'line')[0]!.d).toBe('M0 100L1000 100');
  });

  it('answers nothing when no series has data', () => {
    expect(miniaturePaths([series('a')], new Map(), 'line')).toEqual([]);
  });
});

it('uses the data\'s own range when not drawn from zero, with a constant in the middle', () => {
  const paths = miniaturePaths(
    [series('cpu', { yAxisFormat: 'percent' }), series('heap', { yAxisFormat: 'bytes' })],
    new Map([['cpu', points(80, 82)], ['heap', points(5, 5)]]), 'line', false,
  );
  expect(paths.map((p) => p.d)).toEqual(['M0 100L1000 0', 'M0 50L1000 50']);
});

describe('draws the graph type', () => {
  it('bars: side by side per moment, from zero', () => {
    const paths = miniaturePaths(
      [series('a'), series('b')], new Map([['a', points(2, 4)], ['b', points(1, 2)]]), 'bars',
    );
    expect(paths.map((p) => p.kind)).toEqual(['bars', 'bars']);
    expect(paths.map((p) => p.d)).toEqual([
      'M210 100V50h40V100ZM710 100V0h40V100Z',
      'M250 100V75h40V100ZM750 100V50h40V100Z',
    ]);
  });

  it('bars: keeps a peak when samples share a bar', () => {
    const values = Array.from({ length: 1000 }, (_, i) => (i === 501 ? 10 : 1));
    const [path] = miniaturePaths([series('a')], new Map([['a', points(...values)]]), 'bars');
    expect(path!.d.match(/M/g)).toHaveLength(120);
    expect(path!.d).toContain('V0h');
  });

  it('area: shades under the line', () => {
    const [path] = miniaturePaths([series('a')], new Map([['a', points(2, 4)]]), 'area');
    expect(path).toMatchObject({ kind: 'line', d: 'M0 50L1000 0', area: 'M0 50L1000 0V100H0Z' });
  });

  it('step: holds each value until the next', () => {
    expect(miniaturePaths([series('a')], new Map([['a', points(2, 4)]]), 'step')[0]!.d).toBe('M0 50H1000V0');
  });
});
