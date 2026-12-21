import { TempoService } from '../../tempo/tempo.service';
import {
  TraceQueryService,
  fetchShortfallWarning,
  sampleSizeOf,
  sliceWindow,
  spreadSample,
  TraceSearchQuery,
} from './trace-query.service';

const WINDOW = { startTime: '2026-12-01T00:00:00Z', endTime: '2026-12-01T01:00:00Z' };
const SLICES = sliceWindow(WINDOW.startTime, WINDOW.endTime, 8);

const query: TraceSearchQuery = {
  tracingInstanceId: 'ti-1',
  serviceName: 'orders',
  testRunId: 'run-1',
  scenario: 'Checkout',
  transaction: 'Pay',
  ...WINDOW,
};

// Slice i returns 50 traces whose durations run i*50+1 .. i*50+50, so the whole window holds
// durations 1..400, and the fastest and slowest traces sit in the first and last slices.
// The list is reversed so a pass cannot come from Tempo's order happening to be sorted.
const sliceResponse = (startTime: string, extra: { traceId: string; durationMs: number }[]) => {
  const index = SLICES.findIndex((s) => s.startTime === startTime);
  const own = Array.from({ length: 50 }, (_, k) => ({ traceId: `s${index}-${k}`, durationMs: index * 50 + k + 1 }));
  const traces = [...own.reverse(), ...extra];
  return { traces, totalCount: traces.length };
};

describe('spreadSample', () => {
  it('returns everything when there are no more items than the sample size', () => {
    expect(spreadSample([1, 2, 3], 20)).toEqual([1, 2, 3]);
  });

  it('picks k items spread across the list, including the first and the last', () => {
    const sorted = Array.from({ length: 200 }, (_, i) => i);
    const picked = spreadSample(sorted, 20);

    expect(picked).toHaveLength(20);
    expect(picked[0]).toBe(0);
    expect(picked[19]).toBe(199);
    expect(new Set(picked).size).toBe(20);
  });

  it('returns the first item for a sample of one, without dividing by zero', () => {
    expect(spreadSample([5, 6, 7], 1)).toEqual([5]);
  });
});

describe('sliceWindow', () => {
  it('cuts the window into contiguous slices that cover it exactly', () => {
    expect(SLICES).toHaveLength(8);
    expect(Date.parse(SLICES[0].startTime)).toBe(Date.parse(WINDOW.startTime));
    expect(Date.parse(SLICES[7].endTime)).toBe(Date.parse(WINDOW.endTime));
    for (let i = 0; i < 7; i++) {
      expect(SLICES[i].endTime).toBe(SLICES[i + 1].startTime);
    }
  });

  it('returns an inverted or unreadable window whole rather than inventing slices', () => {
    const inverted = { startTime: WINDOW.endTime, endTime: WINDOW.startTime };
    expect(sliceWindow(inverted.startTime, inverted.endTime, 8)).toEqual([inverted]);
    expect(sliceWindow('not a date', WINDOW.endTime, 8)).toEqual([
      { startTime: 'not a date', endTime: WINDOW.endTime },
    ]);
  });
});

describe('TraceQueryService time-slice sampling', () => {
  let tempo: { searchTraces: jest.Mock; getMultipleTraces: jest.Mock; fetchTraces: jest.Mock };
  let service: TraceQueryService;

  // Every slice answers with its own traces, plus any `extra` a test adds to each one
  const mockSlices = (extra: { traceId: string; durationMs: number }[] = []) => {
    tempo.searchTraces.mockImplementation((dto: { startTime: string }) =>
      Promise.resolve(sliceResponse(dto.startTime, extra)),
    );
  };

  beforeEach(() => {
    tempo = {
      searchTraces: jest.fn(),
      // Echo one trace per requested id, so the fetched count equals the sample size
      getMultipleTraces: jest.fn((_: string, ids: string[]) =>
        Promise.resolve(ids.map((traceId) => ({ traceId }))),
      ),
      fetchTraces: jest.fn((_: string, ids: string[]) =>
        Promise.resolve({
          traces: ids.map((traceId) => ({ traceId })),
          requested: ids.length,
          rateLimited: 0,
          failed: 0,
        }),
      ),
    };
    service = new TraceQueryService(tempo as unknown as TempoService);
  });

  it('passes the duration filter to the search of every slice', async () => {
    mockSlices();

    await service.searchAndFetchTraces({ ...query, minDurationMs: 100, maxDurationMs: 500 });

    for (const call of tempo.searchTraces.mock.calls) {
      expect(call[0]).toMatchObject({ minDurationMs: 100, maxDurationMs: 500 });
    }
  });

  it('searches each of the eight slices with its own limit, in window order', async () => {
    mockSlices();

    await service.searchAndFetchTraces(query);

    expect(tempo.searchTraces).toHaveBeenCalledTimes(8);
    for (const call of tempo.searchTraces.mock.calls) {
      expect(call[0]).toMatchObject({ limit: 50 });
    }
    expect(tempo.searchTraces.mock.calls.map((call) => call[0].startTime)).toEqual(
      SLICES.map((s) => s.startTime),
    );
  });

  it('samples across the whole window, so the fastest and slowest slices both reach the sample', async () => {
    mockSlices();

    const result = await service.searchAndFetchTraces(query);

    const ids: string[] = tempo.getMultipleTraces.mock.calls[0][1];
    expect(ids).toHaveLength(20);
    expect(ids).toContain('s0-0'); // fastest, from the first slice
    expect(ids).toContain('s7-49'); // slowest, from the last slice
    expect(result.searchResult.totalCount).toBe(400);
  });

  it('warns that the sample came from the traces found across the slices', async () => {
    mockSlices();

    const result = await service.searchAndFetchTraces(query);

    expect(result.warnings).toEqual([
      'Analyzed a sample of 20 from the 400 traces found across 8 time slices',
    ]);
  });

  it('counts a trace that two slices both return once', async () => {
    mockSlices([{ traceId: 'shared', durationMs: 500 }]);

    const result = await service.searchAndFetchTraces(query);

    expect(result.searchResult.totalCount).toBe(401);
    expect(result.searchResult.traces.filter((t) => t.traceId === 'shared')).toHaveLength(1);
  });

  it('samples both sides of a comparison across their own eight slices each', async () => {
    mockSlices();

    await service.searchAndFetchComparisonTraces(query, { ...query, testRunId: 'run-0' });

    expect(tempo.searchTraces).toHaveBeenCalledTimes(16);
    expect(tempo.fetchTraces).toHaveBeenCalledTimes(2);
    for (const call of tempo.fetchTraces.mock.calls) {
      expect(call[1]).toHaveLength(20);
      expect(call[1]).toContain('s0-0');
      expect(call[1]).toContain('s7-49');
    }
  });

  it('fetches the configured sample size, still spread from the fastest to the slowest trace', async () => {
    mockSlices();

    await service.searchAndFetchTraces({ ...query, sampleSize: 8 });

    const ids: string[] = tempo.getMultipleTraces.mock.calls[0][1];
    expect(ids).toHaveLength(8);
    expect(ids).toContain('s0-0');
    expect(ids).toContain('s7-49');
  });

  it('sizes each side of a comparison from its own query', async () => {
    mockSlices();

    await service.searchAndFetchComparisonTraces(
      { ...query, sampleSize: 5 },
      { ...query, testRunId: 'run-0', sampleSize: 50 },
    );

    const sizes = tempo.fetchTraces.mock.calls.map((call) => call[1].length);
    expect(sizes.sort((a, b) => a - b)).toEqual([5, 50]);
  });

  it('falls back to the default of 20 when no sample size is set', async () => {
    mockSlices();

    await service.searchAndFetchTraces(query);

    expect(tempo.getMultipleTraces.mock.calls[0][1]).toHaveLength(20);
  });

  it('fetches the two sides one after the other, not in a burst', async () => {
    mockSlices();
    let inFlight = 0;
    let maxInFlight = 0;
    tempo.fetchTraces.mockImplementation(async (_: string, ids: string[]) => {
      inFlight++;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await Promise.resolve();
      await Promise.resolve();
      inFlight--;
      return { traces: ids.map((traceId) => ({ traceId })), requested: ids.length, rateLimited: 0, failed: 0 };
    });

    await service.searchAndFetchComparisonTraces(query, { ...query, testRunId: 'run-0' });

    expect(tempo.fetchTraces).toHaveBeenCalledTimes(2);
    // Never both sides at once: that doubled burst is what Tempo throttles
    expect(maxInFlight).toBe(1);
  });

  it('names the rate limit, against the sample, when Tempo throttles a side', async () => {
    mockSlices();
    tempo.fetchTraces
      .mockResolvedValueOnce({ traces: [{ traceId: 'a' }, { traceId: 'b' }, { traceId: 'c' }], requested: 20, rateLimited: 17, failed: 0 })
      .mockResolvedValueOnce({ traces: [], requested: 20, rateLimited: 20, failed: 0 });

    const result = await service.searchAndFetchComparisonTraces(query, { ...query, testRunId: 'run-0' });

    expect(result.warnings).toEqual([
      'Analyzed 3 of 20 sampled current traces (400 found): 17 rate-limited (HTTP 429)',
      'Analyzed 0 of 20 sampled baseline traces (400 found): 20 rate-limited (HTTP 429)',
    ]);
  });

  it('still returns the traces of one side when the other has none', async () => {
    tempo.searchTraces.mockImplementation((dto: { startTime: string; testRunId: string }) =>
      Promise.resolve(dto.testRunId === 'run-0' ? { traces: [], totalCount: 0 } : sliceResponse(dto.startTime, [])),
    );

    const result = await service.searchAndFetchComparisonTraces(query, { ...query, testRunId: 'run-0' });

    expect(result.currentTraces).toHaveLength(20);
    expect(result.baselineTraces).toEqual([]);
    expect(result.warnings).toEqual(['No traces found for baseline test run']);
  });

  it('reports a full success with no shortfall warning, even when the search found far more', async () => {
    mockSlices();

    const result = await service.searchAndFetchComparisonTraces(query, { ...query, testRunId: 'run-0' });

    expect(result.warnings).toEqual([]);
  });
});

describe('fetchShortfallWarning', () => {
  it('returns null when every requested trace came back', () => {
    expect(fetchShortfallWarning('current', { traces: [{ traceId: 'a' }] as never, requested: 1, rateLimited: 0, failed: 0 }, 9)).toBeNull();
  });

  it('separates failures from rate limits', () => {
    expect(
      fetchShortfallWarning('baseline', { traces: [], requested: 4, rateLimited: 1, failed: 3 }, 150),
    ).toBe('Analyzed 0 of 4 sampled baseline traces (150 found): 1 rate-limited (HTTP 429), 3 failed');
  });
});

describe('sampleSizeOf', () => {
  it('uses the default when unset', () => {
    expect(sampleSizeOf({})).toBe(20);
  });

  it('keeps an in-range size', () => {
    expect(sampleSizeOf({ sampleSize: 50 })).toBe(50);
  });

  it('clamps out-of-range sizes to the bounds', () => {
    expect(sampleSizeOf({ sampleSize: 500 })).toBe(100);
    expect(sampleSizeOf({ sampleSize: 1 })).toBe(5);
  });

  it('falls back to the default for a non-finite size', () => {
    expect(sampleSizeOf({ sampleSize: Number.NaN })).toBe(20);
  });
});
