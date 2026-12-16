import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Credentials for a tracing instance's Tempo API. Until now Perfana called Tempo with no
 * Authorization header at all, so a Tempo reached through Grafana's datasource proxy (or any
 * authenticating gateway) answered 401 to every trace search.
 *
 * api_key and password hold ciphertext (encryptedColumnTransformer, ENCRYPTION_KEY).
 *
 * Numbered above 1791 (root CLAUDE.md #64): no SAVEPOINT, no COMMIT. Nullable columns with no
 * default are a catalog-only change, and tracing_instances is a handful of rows, so a short
 * lock_timeout is enough to keep the deploy from queueing behind a long transaction.
 */
export class AddTracingInstanceCredentials1859000000000 implements MigrationInterface {
  name = 'AddTracingInstanceCredentials1859000000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`SET LOCAL lock_timeout = '10s'`);
    await queryRunner.query(`
      ALTER TABLE public.tracing_instances
        ADD COLUMN IF NOT EXISTS api_key text NULL,
        ADD COLUMN IF NOT EXISTS username character varying(255) NULL,
        ADD COLUMN IF NOT EXISTS password text NULL
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE public.tracing_instances
        DROP COLUMN IF EXISTS password,
        DROP COLUMN IF EXISTS username,
        DROP COLUMN IF EXISTS api_key
    `);
  }
}
