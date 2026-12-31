import { render, screen } from '@testing-library/react';
import { PyroscopeAnalysis } from '@/app/test-runs/[id]/components/pyroscope/components/PyroscopeAnalysis';
import { directCaller, formatPerSecond } from '@/app/test-runs/[id]/components/pyroscope/utils/pyroscope-formatters';
import type { FlamegraphAnalysis } from '@/app/test-runs/[id]/components/pyroscope/types';

const analysis: FlamegraphAnalysis = {
  summary: {
    baselineTotal: 21_407_893_538,
    currentTotal: 70_263_153_960,
    totalDelta: 48_855_260_422,
    totalDeltaPercent: 228.2,
    unit: 'nanoseconds',
    baselinePerSecond: 35_679_822,
    currentPerSecond: 117_105_256,
    perSecondDeltaPercent: 228.2,
  },
  topFunctionChanges: [],
  regressions: [
    {
      function: 'com/acme/Matrix.multiply',
      baselineSamples: 1,
      currentSamples: 2,
      delta: 1,
      deltaPercent: 100,
      significance: 'high',
      changeType: 'regression',
      baselinePercent: 8.36,
      currentPercent: 71.4,
      deltaPoints: 63.04,
      baselinePerSecond: 2_982_455,
      currentPerSecond: 83_618_416,
      calledFrom: [{ percentage: 100, path: '... > org/spring/Handler.invoke > com/acme/CpuBurner.check' }],
    },
  ],
  improvements: [],
  newHotspots: [],
  improvedFunctions: [],
  tableReport: '',
};

function renderAnalysis(value: FlamegraphAnalysis, symbolFilter = '') {
  return render(
    <PyroscopeAnalysis
      analysis={value}
      loading={false}
      showAnalysis
      onToggleAnalysis={jest.fn()}
      symbolFilter={symbolFilter}
      onSymbolFilterChange={jest.fn()}
      showAllRegressions={false}
      onToggleAllRegressions={jest.fn()}
      showAllImprovements={false}
      onToggleAllImprovements={jest.fn()}
      compareViewUrl={null}
      isLoading={false}
      hasBaseline
      onOpenExternal={jest.fn()}
    />,
  );
}

describe('PyroscopeAnalysis', () => {
  it('shows the share, the use per second and the direct caller of a changed function', () => {
    const { container } = renderAnalysis(analysis);

    expect(container).toHaveTextContent('Share: 8.4% → 71.4% (+63.0 points)');
    expect(container).toHaveTextContent('3.0 ms/s → 83.6 ms/s');
    expect(container).toHaveTextContent('Called from com/acme/CpuBurner.check (100%)');
    expect(screen.getByText('+81.4 ms/s')).toBeInTheDocument();
    expect(screen.getByText('+228.2%')).toBeInTheDocument();
  });

  it('says why the lists are empty', () => {
    const empty = { ...analysis, regressions: [] };
    const { unmount } = renderAnalysis(empty);
    expect(screen.getByText('No single function changed its share of the profile.')).toBeInTheDocument();
    unmount();

    const filtered = renderAnalysis(empty, 'com.other');
    expect(screen.getByText('No changed function matches the filter.')).toBeInTheDocument();
    filtered.unmount();

    renderAnalysis({ ...empty, summary: { ...empty.summary, baselineTotal: 0 } });
    expect(screen.getByText(/no samples for one of the two sides/)).toBeInTheDocument();
  });
});

describe('formatPerSecond', () => {
  it.each([
    [83_618_416, 'nanoseconds', '83.6 ms/s'],
    [1_500_000_000, 'nanoseconds', '1.5 s/s'],
    [-2_000, 'nanoseconds', '-2.0 µs/s'],
    [12 * 1024 ** 2, 'bytes', '12.0 MiB/s'],
    [0, 'nanoseconds', '0/s'],
    [1234, 'count', '1,234/s'],
  ])('formats %d %s', (value, unit, expected) => {
    expect(formatPerSecond(value, unit)).toBe(expected);
  });
});

describe('directCaller', () => {
  it('takes the last function of a path', () => {
    expect(directCaller('... > a > b')).toBe('b');
    expect(directCaller('a')).toBe('a');
  });
});
