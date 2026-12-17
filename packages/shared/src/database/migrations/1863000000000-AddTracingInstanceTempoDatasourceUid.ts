import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * The Grafana datasource UID of a Tempo tracing instance, so a point on the distributed-tracing
 * graph can open that trace in Grafana Explore. NULL means not set: the point is not a link.
 *
 * Numbered above 1791 (root CLAUDE.md #64): no SAVEPOINT, no COMMIT. A nullable column with no
 * default is a catalog-only change, so a short lock_timeout is enough.
 */
export class AddTracingInstanceTempoDatasourceUid1863000000000 implements MigrationInterface {
  name = 'AddTracingInstanceTempoDatasourceUid1863000000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`SET LOCAL lock_timeout = '10s'`);
    await queryRunner.query(`
      ALTER TABLE public.tracing_instances
        ADD COLUMN IF NOT EXISTS tempo_datasource_uid varchar(255) NULL
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE public.tracing_instances
        DROP COLUMN IF EXISTS tempo_datasource_uid
    `);
  }
}
