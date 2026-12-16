import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * How many traces the distributed-tracing summary and comparison analyse per request, set per
 * tracing service (the system's per-environment, per-workload tracing mapping). NULL means the
 * default of 20, so every existing row keeps today's behaviour. Bounds mirror
 * TRACE_SAMPLE_SIZE in packages/shared/src/entities/tracing-service.entity.ts.
 *
 * Numbered above 1791 (root CLAUDE.md #64): no SAVEPOINT, no COMMIT. A nullable column with no
 * default and a CHECK are catalog-only changes, and tracing_services is a handful of rows, so a
 * short lock_timeout is enough to keep the deploy from queueing behind a long transaction.
 */
export class AddTracingServiceSampleSize1861000000000 implements MigrationInterface {
  name = 'AddTracingServiceSampleSize1861000000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`SET LOCAL lock_timeout = '10s'`);
    await queryRunner.query(`
      ALTER TABLE public.tracing_services
        ADD COLUMN IF NOT EXISTS sample_size integer NULL
    `);
    await queryRunner.query(`
      ALTER TABLE public.tracing_services
        DROP CONSTRAINT IF EXISTS ck_tracing_services_sample_size
    `);
    await queryRunner.query(`
      ALTER TABLE public.tracing_services
        ADD CONSTRAINT ck_tracing_services_sample_size
        CHECK (sample_size IS NULL OR sample_size BETWEEN 5 AND 100)
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE public.tracing_services
        DROP CONSTRAINT IF EXISTS ck_tracing_services_sample_size
    `);
    await queryRunner.query(`
      ALTER TABLE public.tracing_services
        DROP COLUMN IF EXISTS sample_size
    `);
  }
}
