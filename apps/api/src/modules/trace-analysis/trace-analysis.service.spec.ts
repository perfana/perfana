import { TraceAnalysisService } from './trace-analysis.service';
import { TraceAnalyzerService } from './services/trace-analyzer.service';
import { SpanAggregationService } from './services/analyzers/span-aggregation.service';
import { ErrorAnalyzer } from './services/analyzers/error.analyzer';
import type { OTelSpan, OTelTrace } from '../tempo/dto/tempo.dto';

/**
 * Summary of one run's traces is the compare pipeline without a baseline. These cases pin the
 * numbers the Summary tab shows: nearest-rank percentiles, self time (not total) for the span
 * ranking, and the error count taken from the analyzer the compare endpoint uses.
 */
const span = (
  spanId: string,
  name: string,
  durationMs: number,
  opts: { parent?: string; error?: boolean; service?: string } = {},
): OTelSpan => ({
  traceId: 't',
  spanId,
  parentSpanId: opts.parent,
  operationName: name,
  serviceName: opts.service ?? 'orders',
  startTimeUnixNano: '0',
  endTimeUnixNano: String(durationMs * 1_000_000),
  durationNanos: durationMs * 1_000_000,
  status: opts.error ? { code: 2, message: 'boom' } : { code: 1 },
});

const trace = (durationMs: number, spans: OTelSpan[]): OTelTrace => ({
  traceId: 't',
  spans,
  durationMs,
  spanCount: spans.length,
});

const dto = {
  testRunId: 'Shop-acc-load-00009',
  tracingInstanceId: 'ti-1',
  serviceName: 'orders',
  scenario: 'Checkout',
  transaction: 'Pay',
  startTime: '2026-11-25T10:00:00.000Z',
  endTime: '2026-11-25T10:30:00.000Z',
} as never;

describe('TraceAnalysisService.summarizeTraces', () => {
  // `traces` is the fetched sample; `candidates` is every trace the search found (only durationMs is read from them)
  const build = (
    traces: OTelTrace[],
    totalCount = traces.length,
    warnings: string[] = [],
    candidates: OTelTrace[] = traces,
  ) => {
    const query = {
      searchAndFetchTraces: jest.fn().mockResolvedValue({
        searchResult: { totalCount, traces: candidates },
        traces,
        warnings,
      }),
    };
    const analyzer = new TraceAnalyzerService(
      new SpanAggregationService(),
      null as never,
      null as never,
      null as never,
      null as never,
      null as never,
      null as never,
      new ErrorAnalyzer(),
      null as never,
    );
    return new TraceAnalysisService(query as never, analyzer);
  };

  it('takes duration percentiles from every trace found, and counts analysed traces separately', async () => {
    // Seven candidates; only five were fetched. The two left out (150 and 900) must still count.
    const sampled = [100, 200, 300, 400, 1000].map((d) => trace(d, [span(`s${d}`, 'Pay', d)]));
    const found = [100, 150, 200, 300, 400, 900, 1000].map((d) => ({ durationMs: d }) as never as OTelTrace);
    const summary = await build(sampled, 7, [], found).summarizeTraces(dto);

    expect(summary.totalCount).toBe(7);
    expect(summary.analyzedCount).toBe(5);
    // nearest-rank over the seven: p50 is the 4th value, p95 the 7th
    expect(summary.durationMs).toMatchObject({ min: 100, p50: 300, p95: 1000, max: 1000 });
    expect(summary.durationMs?.avg).toBeCloseTo(3050 / 7);
  });

  it('plots the analysed traces, not every candidate the search found', async () => {
    // Five candidates, two fetched. The plot must show the two that the summary's spans and errors describe.
    // The start comes from the root span, as Tempo reports it; a trace with no start is not plotted.
    const fetched = [
      { ...trace(100, [span('a', 'Pay', 100)]), traceId: 'fetched-a', rootSpan: { startTimeUnixNano: '1764064800000000000' } as never },
      { ...trace(200, [span('b', 'Pay', 200)]), traceId: 'fetched-b', rootSpan: { startTimeUnixNano: '1764064900000000000' } as never },
    ];
    const found = [100, 150, 200, 300, 900].map((d) => ({ traceId: `found-${d}`, durationMs: d }) as never as OTelTrace);
    const summary = await build(fetched, 5, [], found).summarizeTraces(dto);

    expect(summary.samples?.map((s) => s.traceId)).toEqual(['fetched-a', 'fetched-b']);
    expect(summary.samples?.map((s) => s.durationMs)).toEqual([100, 200]);
  });

  it('ranks spans by self time, so a parent is not credited with its child', async () => {
    // Root 1000 ms wrapping a 600 ms child: the root's own work is 400 ms.
    const t = trace(1000, [
      span('root', 'Pay', 1000),
      span('child', 'charge', 600, { parent: 'root', service: 'psp' }),
    ]);
    const summary = await build([t]).summarizeTraces(dto);

    expect(summary.topSpans.map((s) => [s.spanName, s.totalSelfMs])).toEqual([
      ['charge', 600],
      ['Pay', 400],
    ]);
    expect(summary.topSpans[0]).toMatchObject({ serviceName: 'psp', callCount: 1, avgSelfMs: 600 });
  });

  it('counts error spans and names the most frequent ones', async () => {
    const t = trace(300, [
      span('root', 'Pay', 300),
      span('a', 'charge', 100, { parent: 'root', error: true, service: 'psp' }),
      span('b', 'charge', 100, { parent: 'root', error: true, service: 'psp' }),
    ]);
    const summary = await build([t]).summarizeTraces(dto);

    expect(summary.errorSpanCount).toBe(2);
    // service::operation, the key the Error Analysis card uses
    expect(summary.topErrors).toEqual([{ spanName: 'psp::charge', count: 2 }]);
  });

  it('returns no durations, and passes the search warnings through, when nothing was analysed', async () => {
    const summary = await build([], 0, ['No traces found for the specified criteria']).summarizeTraces(dto);

    expect(summary).toMatchObject({ totalCount: 0, analyzedCount: 0, durationMs: null, topSpans: [], topErrors: [], samples: [] });
    expect(summary.warnings).toEqual(['No traces found for the specified criteria']);
  });
});

describe('TraceAnalysisService duration filter', () => {
  const durations = { minDurationMs: 100, maxDurationMs: 500 };

  it('reaches both sides of a comparison, the summary and its run-wide hint', async () => {
    const query = {
      searchAndFetchComparisonTraces: jest.fn().mockResolvedValue({ currentTraces: [], baselineTraces: [], warnings: [] }),
      searchAndFetchTraces: jest.fn().mockResolvedValue({ searchResult: { totalCount: 0, traces: [] }, traces: [], warnings: [] }),
      searchTraces: jest.fn().mockResolvedValue({ traces: [], totalCount: 0 }),
    };
    const service = new TraceAnalysisService(query as never, { createEmptyAnalysis: () => ({}) } as never);
    const base = dto as object;

    await service.compareTraces({ ...base, ...durations } as never);
    await service.summarizeTraces({
      ...base, ...durations, runStartTime: '2026-11-25T10:00:00.000Z', runEndTime: '2026-11-25T10:30:00.000Z',
    } as never);

    const [current, baseline] = query.searchAndFetchComparisonTraces.mock.calls[0];
    expect(current).toMatchObject(durations);
    expect(baseline).toMatchObject(durations);
    expect(query.searchAndFetchTraces.mock.calls[0][0]).toMatchObject(durations);
    expect(query.searchTraces.mock.calls[0][0]).toMatchObject(durations);
  });
});
