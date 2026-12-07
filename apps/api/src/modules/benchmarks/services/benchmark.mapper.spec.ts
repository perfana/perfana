import { BenchmarkMapper } from './benchmark.mapper';
import { Benchmark as BenchmarkEntity } from '../../../entities';

/**
 * The mapper is the API's read-side contract for Apdex SLOs. Rows written before
 * migration 1808 have no apdex_min_samples in memory (the column default only
 * applies on INSERT), so the mapper has to hand the web the same 50 the worker uses.
 */
describe('BenchmarkMapper.mapEntityToBenchmark — apdex_min_samples', () => {
  const baseEntity = (overrides: Partial<BenchmarkEntity>): BenchmarkEntity =>
    ({
      id: 'bm-1',
      system_under_test_id: 'sut-1',
      test_environment: 'production',
      workload: 'loadTest',
      source: 'custom',
      benchmark_type: 'apdex',
      min_apdex_score: '0.85',
      enabled: true,
      valid: true,
      tags: [],
      configuration: { type: 'apdex' },
      metadata: {},
      created_at: new Date('2026-09-17T00:00:00Z'),
      updated_at: new Date('2026-09-17T00:00:00Z'),
      ...overrides,
    }) as unknown as BenchmarkEntity;

  it('passes an explicit apdex_min_samples through', () => {
    const mapped = BenchmarkMapper.mapEntityToBenchmark(baseEntity({ apdex_min_samples: 25 }));

    expect(mapped.apdex_min_samples).toBe(25);
  });

  it('defaults apdex_min_samples to 50 when the entity carries none', () => {
    const mapped = BenchmarkMapper.mapEntityToBenchmark(
      baseEntity({ apdex_min_samples: undefined as unknown as number }),
    );

    expect(mapped.apdex_min_samples).toBe(50);
  });

  it('does not treat a null column as 0', () => {
    const mapped = BenchmarkMapper.mapEntityToBenchmark(
      baseEntity({ apdex_min_samples: null as unknown as number }),
    );

    expect(mapped.apdex_min_samples).toBe(50);
  });
});

/** The SUT edit dialog reads the evaluation options from these, not from `configuration`. */
describe('BenchmarkMapper.mapEntityToBenchmark — evaluation option columns', () => {
  const entity = (overrides: Partial<BenchmarkEntity>): BenchmarkEntity =>
    ({
      id: 'bm-2',
      benchmark_type: 'metric',
      enabled: true,
      valid: true,
      tags: [],
      configuration: { averageAll: false },
      metadata: {},
      created_at: new Date('2026-12-01T00:00:00Z'),
      updated_at: new Date('2026-12-01T00:00:00Z'),
      ...overrides,
    }) as unknown as BenchmarkEntity;

  it('emits the columns, with the numeric default value as a number', () => {
    const mapped = BenchmarkMapper.mapEntityToBenchmark(
      entity({
        average_all: true,
        validate_with_default_if_no_data: true,
        validate_with_default_if_no_data_value: '0.5' as unknown as number,
      }),
    );
    expect(mapped.average_all).toBe(true);
    expect(mapped.validate_with_default_if_no_data).toBe(true);
    expect(mapped.validate_with_default_if_no_data_value).toBe(0.5);
  });

  it('keeps a null default value null rather than 0', () => {
    const mapped = BenchmarkMapper.mapEntityToBenchmark(entity({ validate_with_default_if_no_data_value: undefined }));
    expect(mapped.validate_with_default_if_no_data_value).toBeNull();
    expect(mapped.average_all).toBe(false);
  });
});
