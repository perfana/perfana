import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * pyroscope_instances.username / password: optional basic auth for the server-side Pyroscope calls
 * (the flame graph analysis, the MCP flame graph and hotspot tools, and Test Connection). Covers a
 * Pyroscope behind a login, such as Grafana Cloud Pyroscope. `password` holds the AES-256-GCM value
 * written by `encryptedColumnTransformer`, never plaintext, and the API never returns it.
 *
 * Both nullable with no default, so catalog-only; pyroscope_instances holds a handful of rows.
 * **Numbered above 1791** (root CLAUDE.md #64): no SAVEPOINT, idempotent, lock wait bounded.
 */

const UP_DDL = `
  ALTER TABLE public.pyroscope_instances ADD COLUMN IF NOT EXISTS username character varying(255);
  ALTER TABLE public.pyroscope_instances ADD COLUMN IF NOT EXISTS password text;
`;

const DOWN_DDL = `
  ALTER TABLE public.pyroscope_instances DROP COLUMN IF EXISTS password;
  ALTER TABLE public.pyroscope_instances DROP COLUMN IF EXISTS username;
`;

const withBoundedLockWait = (label: string, ddl: string): string => `
  DO $pyroscope_basic_auth$
  DECLARE
    attempt int := 0;
    prev_lock_timeout text := current_setting('lock_timeout');
  BEGIN
    PERFORM set_config('lock_timeout', '3s', true);
    LOOP
      attempt := attempt + 1;
      BEGIN
        ${ddl}
        PERFORM set_config('lock_timeout', prev_lock_timeout, true);
        RETURN;
      EXCEPTION WHEN lock_not_available THEN
        IF attempt >= 10 THEN
          PERFORM set_config('lock_timeout', prev_lock_timeout, true);
          RAISE EXCEPTION
            'could not ${label}: pyroscope_instances stayed locked across % attempts. Find the long-running transaction (pg_stat_activity) and retry the deploy.', attempt;
        END IF;
        PERFORM pg_sleep(3);
      END;
    END LOOP;
  END
  $pyroscope_basic_auth$;
`;

export class PyroscopeBasicAuth1846000000000 implements MigrationInterface {
  name = 'PyroscopeBasicAuth1846000000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(withBoundedLockWait('add pyroscope_instances.username/password', UP_DDL));
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(withBoundedLockWait('drop pyroscope_instances.username/password', DOWN_DDL));
  }
}
