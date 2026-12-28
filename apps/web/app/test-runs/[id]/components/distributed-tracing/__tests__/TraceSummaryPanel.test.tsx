// Value: protects=the Summary tab describes only this test run (no baseline in the request), calls the API only
// when the user presses Summarise, shows the counts, percentiles, self-time ranking and error names the API returns,
// plots the request's response times as soon as the filters are set and the traces of the summarised range once a
// summary lands; fails_when=a baseline is sent, a filter change calls the summary API, the response times are asked
// for without a transaction, or a stale reply overwrites a newer one; why_new=the summary tab did not exist and used
// to call the API on every filter change; seam=summarizeTraces and the response-time hook mocked (the API and Tempo
// are not reached); no_claim=the numbers matching what the API computes from the traces (covered by the API spec)
import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { TraceSummaryPanel } from '../components/TraceSummaryPanel';
import { summarizeTraces } from '@/lib/trace-analysis-api';
import { useResponseTimeSeries } from '../hooks/useResponseTimeSeries';

jest.mock('@/lib/trace-analysis-api', () => ({ summarizeTraces: jest.fn() }));
jest.mock('../hooks/useResponseTimeSeries', () => ({ useResponseTimeSeries: jest.fn() }));
// The chart is Plotly; jsdom cannot draw it. The mock reports how many points it was handed.
jest.mock('@/components/ResponsivePlot', () => ({
  __esModule: true,
  default: (props: { data: Array<{ x: unknown[] }> }) => (
    <div data-testid="trace-plot" data-points={props.data.reduce((n, t) => n + t.x.length, 0)} />
  ),
}));

const mocked = summarizeTraces as jest.MockedFunction<typeof summarizeTraces>;
const seriesMocked = useResponseTimeSeries as jest.MockedFunction<typeof useResponseTimeSeries>;

// Three buckets: avg, p90 and max each have a value in every one of them, so the series contributes 9 points.
const responseTimes = [
  { time: Date.parse('2026-11-25T10:00:00.000Z'), avg: 200, p90: 400, max: 600 },
  { time: Date.parse('2026-11-25T10:15:00.000Z'), avg: 250, p90: 450, max: 700 },
  { time: Date.parse('2026-11-25T10:29:00.000Z'), avg: 300, p90: 500, max: 800 },
];

const summary = {
  totalCount: 7,
  analyzedCount: 5,
  durationMs: { min: 100, p50: 300, p90: 800, p95: 1000, max: 1000, avg: 400 },
  errorRate: 25,
  errorSpanCount: 2,
  topSpans: [{ spanName: 'charge', serviceName: 'psp', callCount: 5, avgSelfMs: 600, totalSelfMs: 3000, errorCount: 2 }],
  topErrors: [{ spanName: 'psp::charge', count: 2 }],
  samples: [
    { startMs: Date.parse('2026-11-25T10:05:00.000Z'), durationMs: 300 },
    { startMs: Date.parse('2026-11-25T10:12:00.000Z'), durationMs: 1000 },
    { startMs: Date.parse('2026-11-25T10:25:00.000Z'), durationMs: 200 },
  ],
};

const panel = (overrides: Partial<React.ComponentProps<typeof TraceSummaryPanel>> = {}) => (
  <TraceSummaryPanel
    testRunId="Shop-acc-load-00009"
    tracingInstanceId="ti-1"
    serviceName="orders"
    scenario="Checkout"
    transaction="Pay"
    sampler={null}
    startTime="2026-11-25T10:00:00.000Z"
    endTime="2026-11-25T10:30:00.000Z"
    {...overrides}
  />
);

// The label reads "Summarise again" once there is a result; both are the same control.
const summarise = () => fireEvent.click(screen.getByRole('button', { name: /^Summarise/ }));

// 9 response-time points (3 series x 3 buckets) before any summary; 3 trace points join them after one.
const RESPONSE_POINTS = 9;
const TRACE_POINTS = 3;

describe('TraceSummaryPanel', () => {
  beforeEach(() => {
    mocked.mockReset();
    seriesMocked.mockReset();
    seriesMocked.mockReturnValue({ status: 'done', points: responseTimes });
  });

  it('says what to configure when a dot opens nothing, and not when it does', async () => {
    mocked.mockResolvedValue(summary as never);
    const hint = 'Set the Tempo datasource UID.';
    const { rerender } = render(panel({ noTraceLinkHint: hint }));
    summarise();
    expect(await screen.findByText(new RegExp(hint))).toBeInTheDocument();
    rerender(panel({ noTraceLinkHint: hint, traceLink: () => 'https://grafana.example/explore' }));
    expect(screen.queryByText(new RegExp(hint))).not.toBeInTheDocument();
    expect(screen.getByText(/Click a dot to open that trace/)).toBeInTheDocument();
  });

  it('summarises this run only: the request carries no baseline and the run window', async () => {
    mocked.mockResolvedValue(summary as never);
    render(panel());
    summarise();

    expect(await screen.findByText('5 of 7')).toBeInTheDocument();
    expect(screen.getByText('300 ms')).toBeInTheDocument();
    expect(screen.getAllByText('1.00 s')).toHaveLength(2); // p95 and max
    expect(screen.getByText('2 (25.0%)')).toBeInTheDocument();
    expect(screen.getByText('psp::charge: 2')).toBeInTheDocument();

    const params = mocked.mock.calls[0][0] as Record<string, unknown>;
    expect(params).toMatchObject({ testRunId: 'Shop-acc-load-00009', startTime: '2026-11-25T10:00:00.000Z', endTime: '2026-11-25T10:30:00.000Z' });
    expect(params).not.toHaveProperty('baselineTestRunId');
    expect(params).not.toHaveProperty('baselineStartTime');
  });

  it('does not call the summary API until the user presses Summarise', () => {
    mocked.mockResolvedValue(summary as never);
    render(panel());

    expect(screen.getByText(/Set the filters, then summarise/)).toBeInTheDocument();
    expect(mocked).not.toHaveBeenCalled();
  });

  it('asks for a scenario and transaction instead of calling the API', () => {
    render(panel({ scenario: null }));

    expect(screen.getByText(/Choose a scenario and transaction/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Summarise traces' })).not.toBeInTheDocument();
    expect(mocked).not.toHaveBeenCalled();
  });

  it('says which traces the durations and the chart dots come from', async () => {
    mocked.mockResolvedValue(summary as never);
    render(panel());
    summarise();

    expect(
      await screen.findByText('Durations are from all 7 traces the search found. Spans, errors and the dots on the chart are from the 5 traces analysed.'),
    ).toBeInTheDocument();
  });

  it('sends the duration filter, says the figures cover only that range, and goes stale when it changes', async () => {
    mocked.mockResolvedValue(summary as never);
    const { rerender } = render(panel({ minDurationMs: 100, maxDurationMs: 500 }));
    summarise();

    const note = /Only traces between 100 and 500 ms\. The percentiles and the error rate describe that selection/;
    expect(await screen.findByText(note)).toBeInTheDocument();
    expect(mocked.mock.calls[0]![0]).toMatchObject({ minDurationMs: 100, maxDurationMs: 500 });

    rerender(panel({ minDurationMs: 200 }));
    expect(screen.getByText(/The filters have changed since this summary/)).toBeInTheDocument();
    // The note keeps describing the summary on screen, not the new filter.
    expect(screen.getByText(note)).toBeInTheDocument();
  });

  it('says one sample when every trace found was analysed', async () => {
    mocked.mockResolvedValue({ ...summary, totalCount: 5, analyzedCount: 5 } as never);
    render(panel());
    summarise();

    expect(
      await screen.findByText('Durations, spans, errors and the dots on the chart are all from the 5 traces analysed.'),
    ).toBeInTheDocument();
  });

  it('says so when the run has no traces for the request', async () => {
    mocked.mockResolvedValue({ ...summary, totalCount: 0, analyzedCount: 0, durationMs: null, topSpans: [], topErrors: [], samples: [], warnings: ['No traces found for the specified criteria'] } as never);
    render(panel());
    summarise();

    expect(await screen.findByText('No traces found for this request in this range.')).toBeInTheDocument();
    expect(screen.getByText('No traces found for the specified criteria')).toBeInTheDocument();
  });

  it('says the run has no traces for the request when the run-wide hint counts none', async () => {
    mocked.mockResolvedValue({ ...summary, totalCount: 0, analyzedCount: 0, durationMs: null, topSpans: [], topErrors: [], samples: [], runTraces: { count: 0, nearestStartMs: null } } as never);
    render(panel());
    summarise();

    expect(await screen.findByText('This request has no traces in this run.')).toBeInTheDocument();
  });

  it('names the run count and how far the nearest trace is from an empty range', async () => {
    const nearest = Date.parse('2026-11-25T09:59:30.000Z');
    mocked.mockResolvedValue({ ...summary, totalCount: 0, analyzedCount: 0, durationMs: null, topSpans: [], topErrors: [], samples: [], runTraces: { count: 7, nearestStartMs: nearest } } as never);
    render(panel());
    summarise();

    expect(await screen.findByText(/No traces in this range\. This request has 7 traces in the run; the nearest starts at .+, 30 s before the range starts\./)).toBeInTheDocument();
    const params = mocked.mock.calls[0][0] as { runStartTime: string; runEndTime: string };
    expect(params).toMatchObject({ runStartTime: '2026-11-25T10:00:00.000Z', runEndTime: '2026-11-25T10:30:00.000Z' });
  });

  it('a filter change calls nothing, and marks the shown summary stale until summarised again', async () => {
    mocked.mockResolvedValue(summary as never);
    const { rerender } = render(panel({ transaction: 'Pay' }));
    summarise();
    expect(await screen.findByText('5 of 7')).toBeInTheDocument();

    rerender(panel({ transaction: 'Browse' }));
    expect(mocked).toHaveBeenCalledTimes(1);
    expect(screen.getByText(/The filters have changed since this summary/)).toBeInTheDocument();
    expect(screen.getByText('5 of 7')).toBeInTheDocument();

    mocked.mockResolvedValueOnce({ ...summary, analyzedCount: 3, totalCount: 3 } as never);
    summarise();
    expect(await screen.findByText('3')).toBeInTheDocument();
    expect(screen.queryByText(/The filters have changed since this summary/)).not.toBeInTheDocument();
  });

  it('cannot send a second request while one is in flight', async () => {
    let resolveFirst: (v: unknown) => void = () => {};
    mocked.mockImplementationOnce(() => new Promise((r) => { resolveFirst = r; }) as never);

    render(panel());
    summarise();
    await waitFor(() => expect(mocked).toHaveBeenCalledTimes(1));
    expect(screen.getByRole('button', { name: /Summarise/ })).toBeDisabled();

    resolveFirst(summary);
    expect(await screen.findByText('5 of 7')).toBeInTheDocument();
    expect(mocked).toHaveBeenCalledTimes(1);
  });

  it('leaving the page aborts the request in flight', async () => {
    mocked.mockImplementationOnce(() => new Promise(() => {}) as never);
    const { unmount } = render(panel());
    summarise();
    await waitFor(() => expect(mocked).toHaveBeenCalledTimes(1));
    const signal = mocked.mock.calls[0][1] as AbortSignal;
    expect(signal.aborted).toBe(false);

    unmount();
    expect(signal.aborted).toBe(true);
  });

  it('asks for the sample size the tracing service is configured with', async () => {
    mocked.mockResolvedValue(summary as never);
    render(panel({ sampleSize: 50 }));
    summarise();

    await screen.findByText('5 of 7');
    expect(mocked.mock.calls[0][0]).toMatchObject({ sampleSize: 50 });
  });

  it('runs a running run\'s window to now, and sends nothing without a start time', async () => {
    mocked.mockResolvedValue(summary as never);
    const before = Date.now();
    const { unmount } = render(panel({ endTime: null }));
    summarise();
    await screen.findByText('5 of 7');
    const params = mocked.mock.calls[0][0] as { endTime: string };
    expect(Date.parse(params.endTime)).toBeGreaterThanOrEqual(before);
    unmount();

    mocked.mockClear();
    render(panel({ startTime: null }));
    expect(screen.getByText(/Choose a scenario and transaction/)).toBeInTheDocument();
    expect(mocked).not.toHaveBeenCalled();
  });
});

describe('TraceSummaryPanel chart', () => {
  beforeEach(() => {
    mocked.mockReset();
    seriesMocked.mockReset();
    seriesMocked.mockReturnValue({ status: 'done', points: responseTimes });
  });

  it('plots the response times as soon as the filters are set, before any summary', async () => {
    render(panel());

    expect(await screen.findByTestId('trace-plot')).toHaveAttribute('data-points', String(RESPONSE_POINTS));
    expect(mocked).not.toHaveBeenCalled();
    // The transaction's series is asked for over the run, with no request selected.
    expect(seriesMocked).toHaveBeenLastCalledWith({ testRunId: 'Shop-acc-load-00009', transactionName: 'Pay', samplerName: null });
  });

  it('asks for the request\'s response times when a request is selected', () => {
    render(panel({ sampler: 'charge' }));

    expect(seriesMocked).toHaveBeenLastCalledWith({ testRunId: 'Shop-acc-load-00009', transactionName: 'Pay', samplerName: 'charge' });
  });

  it('asks for no response times without a scenario, transaction or start time', () => {
    render(panel({ transaction: null }));

    expect(seriesMocked).toHaveBeenLastCalledWith(null);
    expect(screen.queryByTestId('trace-plot')).toBeNull();
  });

  it('plots the traces of the summarised range once a summary lands, replacing the last ones', async () => {
    mocked.mockResolvedValue(summary as never);
    render(panel());
    expect(await screen.findByTestId('trace-plot')).toHaveAttribute('data-points', String(RESPONSE_POINTS));

    summarise();
    await screen.findByText('5 of 7');
    expect(screen.getByTestId('trace-plot')).toHaveAttribute('data-points', String(RESPONSE_POINTS + TRACE_POINTS));

    mocked.mockResolvedValueOnce({ ...summary, samples: [summary.samples[0]] } as never);
    summarise();
    await waitFor(() => expect(screen.getByTestId('trace-plot')).toHaveAttribute('data-points', String(RESPONSE_POINTS + 1)));
  });

  it('a range summary keeps the response times and asks for the range', async () => {
    mocked.mockResolvedValue(summary as never);
    render(panel());
    summarise();
    await screen.findByText('5 of 7');

    // Whole run reset is offered only once a range is picked; nothing is picked here, so it is absent.
    expect(screen.queryByRole('button', { name: 'Whole run' })).toBeNull();
    // A range slider has one thumb per end; both are labelled through getAriaLabel.
    expect(screen.getAllByRole('slider', { name: 'Time range' })).toHaveLength(2);
  });
});
