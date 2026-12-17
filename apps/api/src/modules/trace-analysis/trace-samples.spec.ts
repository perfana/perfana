// Value: protects=the trace search's start times reach the summary chart as epoch milliseconds, sorted, and a
// start that will not parse is dropped rather than plotted; fails_when=nanoseconds are not divided down, or a
// garbage start is kept at 1970; why_new=the summary gained per-trace samples for the timeline; seam=none (pure
// function); no_claim=that Tempo reports the start in the unit this assumes (covered by the Tempo search spec)
import { compareTraceSamples, traceSamples } from './trace-analysis.service';

describe('traceSamples', () => {
  it('converts nanosecond starts to epoch milliseconds and sorts them by start', () => {
    const samples = traceSamples([
      { traceId: 'late', startTimeUnixNano: '1764579900000000000', durationMs: 20 }, // 2025-12-01T10:05:00Z
      { traceId: 'early', startTimeUnixNano: '1764579600000000000', durationMs: 10 }, // 2025-12-01T10:00:00Z
    ]);
    expect(samples).toEqual([
      { traceId: 'early', startMs: 1764579600000, durationMs: 10 },
      { traceId: 'late', startMs: 1764579900000, durationMs: 20 },
    ]);
  });

  it('drops a start that is not a number, and the zero placeholder the search mapper falls back to', () => {
    const samples = traceSamples([
      { traceId: 'a', startTimeUnixNano: 'not-a-number', durationMs: 5 },
      { traceId: 'b', startTimeUnixNano: '0', durationMs: 6 },
      { traceId: 'c', startTimeUnixNano: '1764579600000000000', durationMs: 7 },
    ]);
    expect(samples.map((s) => s.durationMs)).toEqual([7]);
  });
});

describe('compareTraceSamples', () => {
  const span = (startTimeUnixNano: string) => ({ startTimeUnixNano }) as never;

  it('takes the start from the root span when there is one', () => {
    const samples = compareTraceSamples([
      {
        traceId: 'a',
        spanCount: 2,
        durationMs: 40,
        spans: [span('1764579700000000000'), span('1764579600000000000')],
        rootSpan: span('1764579650000000000'),
      },
    ]);
    expect(samples).toEqual([{ traceId: 'a', startMs: 1764579650000, durationMs: 40 }]);
  });

  it('falls back to the earliest span when no root span is set', () => {
    const samples = compareTraceSamples([
      {
        traceId: 'b',
        spanCount: 2,
        durationMs: 15,
        spans: [span('1764579700000000000'), span('1764579600000000000')],
      },
    ]);
    expect(samples).toEqual([{ traceId: 'b', startMs: 1764579600000, durationMs: 15 }]);
  });
});
