// Value: protects=clicking a plotted trace opens that trace's own link in a new tab, and a click with no link opens nothing;
// fails_when=the click resolves the wrong sample after markers are split into in-range and outside groups, or a point
// with no link still opens a tab; seam=Plotly mocked (jsdom cannot draw it), window.open spied; no_claim=that the Explore
// page renders the trace from the URL it is given
import React from 'react';
import { render } from '@testing-library/react';
import { TraceDurationChart, type TraceSample } from '../components/TraceDurationChart';

const mockPlot = jest.fn((_props: unknown) => <div data-testid="plot" />);
jest.mock('@/components/ResponsivePlot', () => ({
  __esModule: true,
  default: (props: unknown) => mockPlot(props),
}));

type ClickProps = { onClick: (event: { points?: Array<{ customdata?: unknown }> }) => void };
const plotClickHandler = (): ClickProps['onClick'] => (mockPlot.mock.calls.at(-1)?.[0] as ClickProps).onClick;
type HoverProps = { onHover: (event: { points?: Array<{ customdata?: unknown }> }) => void; onUnhover: () => void };
const plotHover = (): HoverProps => mockPlot.mock.calls.at(-1)?.[0] as HoverProps;

const t0 = Date.parse('2026-11-25T10:00:00Z');
const samples: TraceSample[] = [
  { traceId: '0000000000000000aa31cad43fa52031', startMs: t0 + 60_000, durationMs: 120 },
  { traceId: '000000000000000011112222333344ff', startMs: t0 + 120_000, durationMs: 340 },
];

const renderChart = (traceLink?: (sample: TraceSample) => string | null) =>
  render(
    <TraceDurationChart
      samples={samples}
      responseTimes={[]}
      runStartMs={t0}
      runEndMs={t0 + 3_600_000}
      window={[t0, t0 + 3_600_000]}
      onWindowChange={() => {}}
      traceLink={traceLink}
    />,
  );

describe('TraceDurationChart point click', () => {
  let open: jest.SpyInstance;
  beforeEach(() => {
    mockPlot.mockClear();
    open = jest.spyOn(globalThis, 'open').mockImplementation(() => null);
  });
  afterEach(() => open.mockRestore());

  it('opens the link of the clicked trace, not the first one, in a new tab', () => {
    renderChart((s) => `https://grafana.example/explore?trace=${s.traceId}`);

    plotClickHandler()({ points: [{ customdata: 1 }] });

    expect(open).toHaveBeenCalledTimes(1);
    expect(open).toHaveBeenCalledWith(
      'https://grafana.example/explore?trace=000000000000000011112222333344ff',
      '_blank',
      'noopener,noreferrer',
    );
  });

  it('opens nothing when the trace has no link', () => {
    renderChart(() => null);

    plotClickHandler()({ points: [{ customdata: 0 }] });

    expect(open).not.toHaveBeenCalled();
  });

  it('marks the chart for a pointer while a linkable trace point is hovered, and clears it on leave', () => {
    const { container } = renderChart((s) => `https://grafana.example/explore?trace=${s.traceId}`);
    const root = container.firstChild as HTMLElement;

    plotHover().onHover({ points: [{ customdata: 0 }] });
    expect(root.getAttribute('data-point-hover')).toBe('true');

    plotHover().onUnhover();
    expect(root.getAttribute('data-point-hover')).toBe('false');
  });

  it('keeps the default cursor for a trace with no link', () => {
    const { container } = renderChart(() => null);

    plotHover().onHover({ points: [{ customdata: 0 }] });

    expect((container.firstChild as HTMLElement).getAttribute('data-point-hover')).toBe('false');
  });

  it('keeps the default cursor when the hovered point is not a trace marker', () => {
    const { container } = renderChart((s) => `https://grafana.example/explore?trace=${s.traceId}`);

    plotHover().onHover({ points: [{ customdata: undefined }] });

    expect((container.firstChild as HTMLElement).getAttribute('data-point-hover')).toBe('false');
  });

  it('opens nothing for a click that is not on a trace marker', () => {
    renderChart((s) => `https://grafana.example/explore?trace=${s.traceId}`);

    plotClickHandler()({ points: [{ customdata: undefined }] });
    plotClickHandler()({});

    expect(open).not.toHaveBeenCalled();
  });
});
