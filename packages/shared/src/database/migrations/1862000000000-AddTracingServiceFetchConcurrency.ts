import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * How many trace bodies the distributed-tracing summary and comparison fetch from Tempo at once,
 * set per tracing service. NULL means the default of 5, so every existing row keeps today's
 * behaviour. Bounds mirror TRACE_FETCH_CONCURRENCY in packages/shared/src/entities/tracing-service.entity.ts.
 *
 * Numbered above 1791 (root CLAUDE.md #64): no SAVEPOINT, no COMMIT. A nullable column with no
 * default and a CHECK are catalog-only changes on a handful of rows, so a short lock_timeout is
 * enough to keep the deploy from queueing behind a long transaction.
 */
export class AddTracingServiceFetchConcurrency1862000000000 implements MigrationInterface {
  name = 'AddTracingServiceFetchConcurrency1862000000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`SET LOCAL lock_timeout = '10s'`);
    await queryRunner.query(`
      ALTER TABLE public.tracing_services
        ADD COLUMN IF NOT EXISTS fetch_concurrency integer NULL
    `);
    await queryRunner.query(`
      ALTER TABLE public.tracing_services
        DROP CONSTRAINT IF EXISTS ck_tracing_services_fetch_concurrency
    `);
    await queryRunner.query(`
      ALTER TABLE public.tracing_services
        ADD CONSTRAINT ck_tracing_services_fetch_concurrency
        CHECK (fetch_concurrency IS NULL OR fetch_concurrency BETWEEN 1 AND 20)
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE public.tracing_services
        DROP CONSTRAINT IF EXISTS ck_tracing_services_fetch_concurrency
    `);
    await queryRunner.query(`
      ALTER TABLE public.tracing_services
        DROP COLUMN IF EXISTS fetch_concurrency
    `);
  }
}
