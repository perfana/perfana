// Value: protects=the Summary tab describes only this test run (no baseline in the request) and shows the
// counts, percentiles, self-time ranking and error names the API returns; fails_when=a baseline is sent, the
// request is made without a scenario and transaction, or a stale reply overwrites a newer one; why_new=the
// summary tab did not exist; seam=summarizeTraces mocked (the API and Tempo are not reached); no_claim=the
// numbers matching what the API computes from the traces (covered by the API service spec)
import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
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

describe('TraceSummaryPanel', () => {
  beforeEach(() => mocked.mockReset());

  it('summarises this run only: the request carries no baseline and the run window', async () => {
    mocked.mockResolvedValue(summary as never);
    render(panel());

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

  it('asks for a scenario and transaction instead of calling the API', () => {
    render(panel({ scenario: null }));

    expect(screen.getByText(/Choose a scenario and transaction/)).toBeInTheDocument();
    expect(mocked).not.toHaveBeenCalled();
  });

  it('says so when the run has no traces for the request', async () => {
    mocked.mockResolvedValue({ ...summary, totalCount: 0, analyzedCount: 0, durationMs: null, topSpans: [], topErrors: [], warnings: ['No traces found for the specified criteria'] } as never);
    render(panel());

    expect(await screen.findByText('No traces found for this request in this run.')).toBeInTheDocument();
    expect(screen.getByText('No traces found for the specified criteria')).toBeInTheDocument();
  });

  it('drops a reply for filters that have since changed', async () => {
    let resolveFirst: (v: unknown) => void = () => {};
    const withError = (name: string) => ({ ...summary, topSpans: [], topErrors: [{ spanName: name, count: 1 }] });
    mocked
      .mockImplementationOnce(() => new Promise((r) => { resolveFirst = r; }) as never)
      .mockResolvedValueOnce(withError('second-error') as never);

    const { rerender } = render(panel({ transaction: 'Pay' }));
    await waitFor(() => expect(mocked).toHaveBeenCalledTimes(1));
    rerender(panel({ transaction: 'Browse' }));
    expect(await screen.findByText('second-error: 1')).toBeInTheDocument();

    // The first request answers late with another reply: it must not replace the second.
    resolveFirst(withError('first-error'));
    await Promise.resolve();
    expect(screen.queryByText('first-error: 1')).not.toBeInTheDocument();
    expect(screen.getByText('second-error: 1')).toBeInTheDocument();
  });

  it('aborts the request a filter change replaces, so its reply is never waited for', async () => {
    mocked
      .mockImplementationOnce(() => new Promise(() => {}) as never)
      .mockResolvedValueOnce(summary as never);

    const { rerender } = render(panel({ sampler: null }));
    await waitFor(() => expect(mocked).toHaveBeenCalledTimes(1));
    const firstSignal = mocked.mock.calls[0][1] as AbortSignal;
    expect(firstSignal.aborted).toBe(false);

    rerender(panel({ sampler: 'GET /pay' }));
    expect(firstSignal.aborted).toBe(true);
    expect(mocked.mock.calls[1][1]).toBeInstanceOf(AbortSignal);
    expect(await screen.findByText('5 of 7')).toBeInTheDocument();
  });

  it('asks for the sample size the tracing service is configured with', async () => {
    mocked.mockResolvedValue(summary as never);
    render(panel({ sampleSize: 50 }));

    await screen.findByText('5 of 7');
    expect(mocked.mock.calls[0][0]).toMatchObject({ sampleSize: 50 });
  });

  it('runs a running run\'s window to now, and sends nothing without a start time', async () => {
    mocked.mockResolvedValue(summary as never);
    const before = Date.now();
    const { unmount } = render(panel({ endTime: null }));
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
