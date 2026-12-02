import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Hands the 11 continuous aggregates migration 1843 keeps from their native 90-day
 * `add_retention_policy` to the worker's `DataRetentionManager`, so aggregate retention becomes
 * `AGGREGATE_RETENTION_DAYS` (default 90, never below `SAMPLES_RETENTION_DAYS`). With the native
 * policy, a samples retention above 90 days emptied the 5 s graphs while the raw rows they
 * summarise still existed.
 *
 * `perfana_drop_aggregate_chunks(view regclass, older_than timestamptz)` is a separate wrapper
 * rather than a wider `perfana_drop_chunks` (1844): the raw wrapper's watermark check covers raw
 * data no aggregate holds yet, which does not apply to an aggregate. It keeps the same 14-day
 * floor, because aggregate chunks past the 7-day refresh window are never re-materialised. Its
 * allowlist is the 11 views by name. EXECUTE goes to perfana_system only.
 *
 * The native policies are removed only where perfana_system exists, i.e. where the worker can
 * call the wrapper. Removing them anywhere else would let the aggregates grow without bound.
 * Numbered above 1791: plpgsql blocks, no SAVEPOINT.
 */
export const AGGREGATE_VIEWS = [
  'requests_raw_5s',
  'requests_raw_1m',
  'requests_raw_5m',
  'requests_raw_passed_5s',
  'transactions_5s',
  'transactions_1m',
  'transactions_5m',
  'transactions_passed_5s',
  'requests_error_5s',
  'requests_error_1m',
  'requests_error_5m',
] as const;

const viewArray = `ARRAY[${AGGREGATE_VIEWS.map((v) => `'${v}'`).join(', ')}]`;

export class AggregateRetention1845000000000 implements MigrationInterface {
  name = 'AggregateRetention1845000000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      DO $$
      DECLARE
        v text;
      BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'timescaledb') THEN
          RAISE NOTICE 'timescaledb not installed, skipping perfana_drop_aggregate_chunks';
          RETURN;
        END IF;

        CREATE OR REPLACE FUNCTION public.perfana_drop_aggregate_chunks(target regclass, older_than timestamptz) RETURNS int
          LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public
          AS $fn$
          DECLARE
            dropped int;
          BEGIN
            IF target IS NULL OR NOT (target::text = ANY (${viewArray})) THEN
              RAISE EXCEPTION 'perfana_drop_aggregate_chunks: % is not a Perfana continuous aggregate', target;
            END IF;
            IF older_than IS NULL THEN
              RAISE EXCEPTION 'perfana_drop_aggregate_chunks: older_than is NULL';
            END IF;
            -- Chunks older than the 7-day refresh window are never re-materialised, so the wrapper
            -- holds the worker's 14-day floor itself rather than trusting the caller.
            IF older_than > now() - interval '14 days' THEN
              RAISE EXCEPTION 'perfana_drop_aggregate_chunks: older_than % is within 14 days', older_than;
            END IF;
            SELECT count(*) INTO dropped FROM drop_chunks(target, older_than => older_than);
            RETURN dropped;
          END
          $fn$;

        REVOKE ALL ON FUNCTION public.perfana_drop_aggregate_chunks(regclass, timestamptz) FROM PUBLIC;
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'perfana_app') THEN
          REVOKE ALL ON FUNCTION public.perfana_drop_aggregate_chunks(regclass, timestamptz) FROM perfana_app;
        END IF;
        IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'perfana_system') THEN
          RAISE NOTICE 'perfana_system missing: the native CAGG retention policies stay in place';
          RETURN;
        END IF;
        GRANT EXECUTE ON FUNCTION public.perfana_drop_aggregate_chunks(regclass, timestamptz) TO perfana_system;

        FOREACH v IN ARRAY ${viewArray} LOOP
          IF to_regclass(v) IS NOT NULL THEN
            PERFORM remove_retention_policy(v::regclass, if_exists => TRUE);
          END IF;
        END LOOP;
      END $$;
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      DO $$
      DECLARE
        v text;
      BEGIN
        IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'timescaledb') THEN
          FOREACH v IN ARRAY ${viewArray} LOOP
            IF to_regclass(v) IS NOT NULL THEN
              PERFORM add_retention_policy(v::regclass, drop_after => INTERVAL '90 days', if_not_exists => TRUE);
            END IF;
          END LOOP;
        END IF;
      END $$;
    `);
    await queryRunner.query(`DROP FUNCTION IF EXISTS public.perfana_drop_aggregate_chunks(regclass, timestamptz)`);
  }
}
