import { fireEvent, render, screen } from '@testing-library/react';
import { WithinRunRangesPanel } from '../components/WithinRunRangesPanel';
import { useResponseTimeSeries } from '../hooks/useResponseTimeSeries';
import { defaultRunWindows, type RunWindows } from '../../shared/WithinRunWindowsPicker';

jest.mock('../hooks/useResponseTimeSeries', () => ({ useResponseTimeSeries: jest.fn() }));

const mockPlot = jest.fn((_props: unknown) => null);
jest.mock('@/components/ResponsivePlot', () => ({
  __esModule: true,
  default: (props: unknown) => mockPlot(props),
}));

const mockedSeries = useResponseTimeSeries as jest.Mock;

const startTime = '2026-11-25T10:00:00.000Z';
const endTime = '2026-11-25T11:00:00.000Z';
// A one-hour run: first third against last third, as the diff tab opens on.
const value: RunWindows = defaultRunWindows(3600);

function panel(overrides: Partial<Parameters<typeof WithinRunRangesPanel>[0]> = {}) {
  const props = {
    testRunId: 'Shop-acc-load-00009',
    startTime,
    endTime,
    transaction: 'Checkout',
    sampler: null,
    value,
    onChange: jest.fn(),
    currentLabel: 'Current range',
    baselineSamples: [],
    currentSamples: [],
    ...overrides,
  };
  render(<WithinRunRangesPanel {...props} />);
  return props;
}

describe('WithinRunRangesPanel', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockedSeries.mockReturnValue({
      status: 'done',
      points: [{ time: Date.parse(startTime), avg: 100, p90: 150, max: 200 }],
    });
  });

  it('loads the transaction response times when no sampler is picked', () => {
    panel();
    expect(mockedSeries).toHaveBeenLastCalledWith({
      testRunId: 'Shop-acc-load-00009',
      transactionName: 'Checkout',
      samplerName: null,
    });
  });

  it('loads the sampler response times when one is picked', () => {
    panel({ sampler: 'Pay' });
    expect(mockedSeries).toHaveBeenLastCalledWith({
      testRunId: 'Shop-acc-load-00009',
      transactionName: 'Checkout',
      samplerName: 'Pay',
    });
  });

  it('shows one slider per range', () => {
    panel();
    expect(screen.getAllByRole('slider', { name: 'Baseline range' })).toHaveLength(2);
    expect(screen.getAllByRole('slider', { name: 'Current range' })).toHaveLength(2);
  });

  it('commits a released slider as the new ranges', () => {
    const props = panel();
    const [lowerThumb] = screen.getAllByRole('slider', { name: 'Baseline range' });
    fireEvent.keyDown(lowerThumb, { key: 'ArrowRight' });
    fireEvent.keyUp(lowerThumb, { key: 'ArrowRight' });
    expect(props.onChange).toHaveBeenCalledWith({ baseline: [7, 1200], current: value.current });
  });

  it('plots the compared traces of both ranges, and a click opens the one clicked', () => {
    const open = jest.spyOn(globalThis, 'open').mockImplementation(() => null);
    const at = (s: number) => Date.parse(startTime) + s * 1000;
    panel({
      baselineSamples: [{ traceId: 'b1', startMs: at(60), durationMs: 120 }],
      currentSamples: [{ traceId: 'c1', startMs: at(3000), durationMs: 340 }],
      traceLink: (s) => `https://viewer.example/${s.traceId}`,
    });
    const { data, onClick } = mockPlot.mock.calls.at(-1)![0] as {
      data: Array<{ name: string; y: number[]; customdata: number[] }>;
      onClick: (e: unknown) => void;
    };
    const current = data.find((d) => d.name === 'Current range traces')!;
    expect(data.find((d) => d.name === 'Baseline range traces')!.y).toEqual([120]);
    expect(current.y).toEqual([340]);

    onClick({ points: [{ customdata: current.customdata[0] }] });
    expect(open).toHaveBeenCalledWith('https://viewer.example/c1', '_blank', 'noopener,noreferrer');
    open.mockRestore();
  });

  it('draws the events of the run inside the plot, and leaves out one outside it', () => {
    const event = (title: string, timestamp: string) => ({ id: title, title, timestamp, source: 'manual' }) as never;
    panel({
      events: [
        event('late', '2026-11-25T10:50:00.000Z'),
        event('early', '2026-11-25T10:05:00.000Z'),
        event('next day', '2026-11-26T10:05:00.000Z'),
      ],
    });
    const { layout } = mockPlot.mock.calls.at(-1)![0] as {
      layout: { shapes: Array<{ type: string }>; annotations: Array<Record<string, unknown>> };
    };
    // The two shaded ranges stay, with one line per event in the run.
    expect(layout.shapes.map((s) => s.type)).toEqual(['rect', 'rect', 'line', 'line']);
    expect(layout.annotations.map((a) => [a.text, a.xanchor, a.yanchor])).toEqual([
      ['early', 'left', 'top'],
      ['late', 'right', 'top'],
    ]);
  });

  it('shades both ranges on the graph', () => {
    panel();
    const lastCall = mockPlot.mock.calls[mockPlot.mock.calls.length - 1];
    const layout = lastCall[0] as { layout: { shapes: Array<{ x0: Date; x1: Date }> } };
    const [baseline, current] = layout.layout.shapes;
    expect(baseline.x0.getTime()).toBe(Date.parse(startTime));
    expect(baseline.x1.getTime()).toBe(Date.parse(startTime) + value.baseline[1] * 1000);
    expect(current.x0.getTime()).toBe(Date.parse(startTime) + value.current[0] * 1000);
    expect(current.x1.getTime()).toBe(Date.parse(endTime));
  });
});
