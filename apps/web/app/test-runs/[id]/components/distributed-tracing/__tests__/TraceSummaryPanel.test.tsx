// Value: protects=the Summary tab describes only this test run (no baseline in the request), is requested only
// when the user presses Summarise, and shows the counts, percentiles, self-time ranking and error names the API
// returns; fails_when=a baseline is sent, a filter change calls the API, the request is made without a scenario
// and transaction, or a stale reply overwrites a newer one; why_new=the summary tab did not exist and used to call
// the API on every filter change; seam=summarizeTraces mocked (the API and Tempo are not reached); no_claim=the
// numbers matching what the API computes from the traces (covered by the API service spec)
import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { TraceSummaryPanel } from '../components/TraceSummaryPanel';
import { summarizeTraces } from '@/lib/trace-analysis-api';

jest.mock('@/lib/trace-analysis-api', () => ({ summarizeTraces: jest.fn() }));

const mocked = summarizeTraces as jest.MockedFunction<typeof summarizeTraces>;

const summary = {
  totalCount: 7,
  analyzedCount: 5,
  durationMs: { min: 100, p50: 300, p95: 1000, max: 1000, avg: 400 },
  errorRate: 25,
  errorSpanCount: 2,
  topSpans: [{ spanName: 'charge', serviceName: 'psp', callCount: 5, avgSelfMs: 600, totalSelfMs: 3000, errorCount: 2 }],
  topErrors: [{ spanName: 'psp::charge', count: 2 }],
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

describe('TraceSummaryPanel', () => {
  beforeEach(() => mocked.mockReset());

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

  it('does not call the API until the user presses Summarise', () => {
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

  it('says so when the run has no traces for the request', async () => {
    mocked.mockResolvedValue({ ...summary, totalCount: 0, analyzedCount: 0, durationMs: null, topSpans: [], topErrors: [], warnings: ['No traces found for the specified criteria'] } as never);
    render(panel());
    summarise();

    expect(await screen.findByText('No traces found for this request in this run.')).toBeInTheDocument();
    expect(screen.getByText('No traces found for the specified criteria')).toBeInTheDocument();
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
