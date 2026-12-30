import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * The span attributes that carry the test run id and the request name, set per tracing service.
 * NULL means the backend's default name, so every existing row keeps today's behaviour. A load test
 * over MQ or Kafka needs its own: the OpenTelemetry agent records message headers as
 * `messaging.header.<name>`, and an MQ property name cannot contain a hyphen.
 *
 * Numbered above 1791 (root CLAUDE.md #64): no SAVEPOINT, no COMMIT. Nullable columns with no
 * default are catalog-only, so a short lock_timeout is enough.
 */
export class AddTracingServiceAttributeNames1869000000000 implements MigrationInterface {
  name = 'AddTracingServiceAttributeNames1869000000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`SET LOCAL lock_timeout = '10s'`);
    await queryRunner.query(`
      ALTER TABLE public.tracing_services
        ADD COLUMN IF NOT EXISTS test_run_id_attribute character varying(255) NULL,
        ADD COLUMN IF NOT EXISTS request_name_attribute character varying(255) NULL
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE public.tracing_services
        DROP COLUMN IF EXISTS test_run_id_attribute,
        DROP COLUMN IF EXISTS request_name_attribute
    `);
  }
}
