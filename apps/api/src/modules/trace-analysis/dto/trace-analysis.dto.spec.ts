import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { SummarizeTracesDto, CompareTracesDto } from './trace-analysis.dto';

const base = {
  testRunId: 'run-1',
  tracingInstanceId: '550e8400-e29b-41d4-a716-446655440000',
  serviceName: 'checkout',
  scenario: 'browse',
  transaction: 'GET /cart',
  startTime: '2026-01-01T10:00:00.000Z',
  endTime: '2026-01-01T11:00:00.000Z',
};

const compareBase = {
  currentTestRunId: 'run-1',
  baselineTestRunId: 'run-0',
  tracingInstanceId: '550e8400-e29b-41d4-a716-446655440000',
  serviceName: 'checkout',
  scenario: 'browse',
  transaction: 'GET /cart',
  currentStartTime: base.startTime,
  currentEndTime: base.endTime,
  baselineStartTime: base.startTime,
  baselineEndTime: base.endTime,
};

async function errorsFor<T extends object>(cls: new () => T, body: object): Promise<string[]> {
  const errors = await validate(plainToInstance(cls, body));
  return errors.map((e) => e.property);
}

describe('sampleSize on the trace analysis request bodies', () => {
  it.each([
    ['summary', SummarizeTracesDto, base],
    ['compare', CompareTracesDto, compareBase],
  ] as const)('accepts an omitted size on %s', async (_name, cls, body) => {
    expect(await errorsFor(cls, body)).toEqual([]);
  });

  it.each([
    ['summary', SummarizeTracesDto, base],
    ['compare', CompareTracesDto, compareBase],
  ] as const)('accepts the bounds on %s', async (_name, cls, body) => {
    expect(await errorsFor(cls, { ...body, sampleSize: 5 })).toEqual([]);
    expect(await errorsFor(cls, { ...body, sampleSize: 100 })).toEqual([]);
  });

  it.each([
    ['summary', SummarizeTracesDto, base],
    ['compare', CompareTracesDto, compareBase],
  ] as const)('rejects a size outside 5-100 on %s', async (_name, cls, body) => {
    expect(await errorsFor(cls, { ...body, sampleSize: 4 })).toEqual(['sampleSize']);
    expect(await errorsFor(cls, { ...body, sampleSize: 101 })).toEqual(['sampleSize']);
  });

  it('rejects a fraction', async () => {
    expect(await errorsFor(SummarizeTracesDto, { ...base, sampleSize: 20.5 })).toEqual([
      'sampleSize',
    ]);
  });
});

describe('attribute names on the trace analysis request bodies', () => {
  it.each([
    ['summary', SummarizeTracesDto, base],
    ['compare', CompareTracesDto, compareBase],
  ] as const)('accepts an attribute name and refuses one that could leave the query on %s', async (_name, cls, body) => {
    expect(await errorsFor(cls, { ...body, testRunIdAttribute: 'messaging.header.perfana_test_run_id' })).toEqual([]);
    for (const bad of ['a" = "x" || ."b', 'a b', 'a\\', '', 'x'.repeat(256)]) {
      expect(await errorsFor(cls, { ...body, testRunIdAttribute: bad })).toEqual(['testRunIdAttribute']);
      expect(await errorsFor(cls, { ...body, requestNameAttribute: bad })).toEqual(['requestNameAttribute']);
    }
  });
});

describe('fetchConcurrency on the trace analysis request bodies', () => {
  it.each([
    ['summary', SummarizeTracesDto, base],
    ['compare', CompareTracesDto, compareBase],
  ] as const)('accepts an omitted value on %s', async (_name, cls, body) => {
    expect(await errorsFor(cls, body)).toEqual([]);
  });

  it.each([
    ['summary', SummarizeTracesDto, base],
    ['compare', CompareTracesDto, compareBase],
  ] as const)('accepts the bounds on %s', async (_name, cls, body) => {
    expect(await errorsFor(cls, { ...body, fetchConcurrency: 1 })).toEqual([]);
    expect(await errorsFor(cls, { ...body, fetchConcurrency: 20 })).toEqual([]);
  });

  it.each([
    ['summary', SummarizeTracesDto, base],
    ['compare', CompareTracesDto, compareBase],
  ] as const)('rejects a value outside 1-20 on %s', async (_name, cls, body) => {
    expect(await errorsFor(cls, { ...body, fetchConcurrency: 0 })).toEqual(['fetchConcurrency']);
    expect(await errorsFor(cls, { ...body, fetchConcurrency: 21 })).toEqual(['fetchConcurrency']);
  });
});
