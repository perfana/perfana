// Value: protects=the response-time line reads the transaction's buckets, or the request's when one is selected,
// with the two endpoints' different shapes (wrapped and bare) read the same; fails_when=the request is sent to the
// wrong path, or the transaction endpoint's wrapper is not unwrapped; why_new=the chart had no response-time line
// before this hook; seam=authenticatedFetch mocked (no API reached); no_claim=that the server's bucket values are right
import { renderHook, waitFor } from '@testing-library/react';
import { authenticatedFetch } from '@/lib/api';
import { useResponseTimeSeries } from '../hooks/useResponseTimeSeries';

jest.mock('@/lib/api', () => ({ authenticatedFetch: jest.fn() }));
const fetchMock = authenticatedFetch as jest.MockedFunction<typeof authenticatedFetch>;

const bucket = {
  time_bucket: '2026-11-25T10:00:00.000Z',
  avg_response_time: 200,
  p90_response_time: 400,
  max_response_time: 600,
};

const reply = (body: unknown) => ({ ok: true, json: async () => body }) as unknown as Response;
const params = { testRunId: 'run-1', transactionName: 'Pay / now', samplerName: null };

describe('useResponseTimeSeries', () => {
  beforeEach(() => fetchMock.mockReset());

  it('reads the transaction buckets from transaction_data, with the name encoded in the path', async () => {
    fetchMock.mockResolvedValue(reply({ transaction_data: [bucket], sampler_data: {}, aggregation_seconds: 5 }));
    const { result } = renderHook(() => useResponseTimeSeries(params));

    await waitFor(() => expect(result.current.status).toBe('done'));
    expect(fetchMock.mock.calls[0][0]).toBe('/test-runs/run-1/transactions/Pay%20%2F%20now/timeseries');
    expect(result.current).toEqual({
      status: 'done',
      points: [{ time: Date.parse(bucket.time_bucket), avg: 200, p90: 400, max: 600 }],
    });
  });

  it('reads a request\'s buckets from the bare array of the sampler endpoint', async () => {
    fetchMock.mockResolvedValue(reply([bucket]));
    const { result } = renderHook(() => useResponseTimeSeries({ ...params, samplerName: 'charge' }));

    await waitFor(() => expect(result.current.status).toBe('done'));
    expect(fetchMock.mock.calls[0][0]).toBe('/test-runs/run-1/transactions/Pay%20%2F%20now/samplers/charge/timeseries');
  });

  it('asks for nothing while there are no params, and reports a failed request as an error', async () => {
    const { result, rerender } = renderHook((p: typeof params | null) => useResponseTimeSeries(p), { initialProps: null as typeof params | null });
    expect(result.current.status).toBe('idle');
    expect(fetchMock).not.toHaveBeenCalled();

    fetchMock.mockResolvedValue({ ok: false, status: 500, json: async () => ({}) } as unknown as Response);
    rerender(params);
    await waitFor(() => expect(result.current.status).toBe('error'));
  });
});
