import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * What raw-data retention needs in the database: two purge markers on `test_runs` and a
 * `SECURITY DEFINER` wrapper the worker can drop chunks through. Nothing is dropped by this
 * migration; the worker's `DataRetentionManager` does that, and only once an operator sets
 * `SAMPLES_RETENTION_DAYS` / `METRICS_RETENTION_DAYS`.
 *
 * ── The markers ───────────────────────────────────────────────────────────────────────
 *
 * `samples_purged_at` (requests_raw, transactions, requests_error) and `metrics_purged_at`
 * (ds_metrics): two families with their own retention, so one boolean (the legacy, never
 * written `expired`) cannot say which data is gone. The job sets them BEFORE it drops, on every
 * run that started before the cutoff, and the worker pipelines that delete-then-rebuild a
 * summary from raw data skip a marked run. Without that, a re-analysis of a purged run would
 * delete its `ds_metric_statistics` / transaction rollup and rebuild them from nothing — or from
 * the half of a run that straddled the cutoff. Additive and nullable: catalog-only, with 1818's
 * bounded lock wait.
 *
 * ── perfana_drop_chunks(target regclass, older_than timestamptz) ──────────────────────
 *
 * The worker connects as `perfana_system`, which owns no hypertable, and `drop_chunks` needs the
 * owner (same reason as 1804's compress wrappers). Two guards keep the grant narrow:
 *
 * - **Allowlist**: the four raw hypertables only. Not `virtual_users` (small, out of scope) and
 *   not the continuous aggregates, which keep their native 90-day policy.
 * - **14-day floor**: `older_than` must be at least 14 days ago. The CAGGs re-materialise the last
 *   7 days (`start_offset`, 1799), and a refresh over a range whose raw chunks are gone writes
 *   empty buckets over the aggregate. The floor makes that trap impossible to configure, whatever
 *   the env says.
 *
 * Returns the number of chunks dropped. Numbered above 1791: plpgsql blocks, no SAVEPOINT.
 */
export class RawDataRetention1844000000000 implements MigrationInterface {
  name = 'RawDataRetention1844000000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      DO $add_columns$
      DECLARE
        attempt int := 0;
        prev_lock_timeout text := current_setting('lock_timeout');
      BEGIN
        PERFORM set_config('lock_timeout', '3s', true);
        LOOP
          attempt := attempt + 1;
          BEGIN
            EXECUTE 'ALTER TABLE test_runs
                       ADD COLUMN IF NOT EXISTS samples_purged_at timestamp with time zone DEFAULT NULL,
                       ADD COLUMN IF NOT EXISTS metrics_purged_at timestamp with time zone DEFAULT NULL';
            EXIT;
          EXCEPTION WHEN lock_not_available THEN
            IF attempt >= 10 THEN
              PERFORM set_config('lock_timeout', prev_lock_timeout, true);
              RAISE EXCEPTION
                'could not add test_runs.samples_purged_at/metrics_purged_at: the table stayed locked across % attempts. Find the long-running transaction (pg_stat_activity) and retry the deploy.', attempt;
            END IF;
            PERFORM pg_sleep(3);
          END;
        END LOOP;
        PERFORM set_config('lock_timeout', prev_lock_timeout, true);
      END
      $add_columns$;
    `);

    await queryRunner.query(`
      COMMENT ON COLUMN test_runs.samples_purged_at IS
        'Set by the worker''s data retention job before it drops requests_raw/transactions/requests_error chunks older than SAMPLES_RETENTION_DAYS. NULL = the run''s samples are intact.';
      COMMENT ON COLUMN test_runs.metrics_purged_at IS
        'Set by the worker''s data retention job before it drops ds_metrics chunks older than METRICS_RETENTION_DAYS. NULL = the run''s metric series are intact.';
    `);

    await queryRunner.query(`
      DO $$
      BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'timescaledb') THEN
          RAISE NOTICE 'timescaledb not installed, skipping perfana_drop_chunks';
          RETURN;
        END IF;

        -- Same precondition as 1804: a SECURITY DEFINER wrapper only helps if its definer owns
        -- the hypertables. Fail loudly rather than ship a wrapper that refuses every call.
        IF EXISTS (SELECT 1 FROM timescaledb_information.hypertables WHERE hypertable_name = 'ds_metrics')
           AND NOT (SELECT rolsuper FROM pg_roles WHERE rolname = current_user)
           AND NOT pg_has_role(current_user, (SELECT relowner FROM pg_class WHERE oid = 'public.ds_metrics'::regclass), 'MEMBER') THEN
          RAISE EXCEPTION 'migration 1844 must run as the owner of ds_metrics (%) or a superuser, not %',
            (SELECT pg_get_userbyid(relowner) FROM pg_class WHERE oid = 'public.ds_metrics'::regclass), current_user;
        END IF;

        CREATE OR REPLACE FUNCTION public.perfana_drop_chunks(target regclass, older_than timestamptz) RETURNS int
          LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public
          AS $fn$
          DECLARE
            dropped int;
            materialized_to timestamptz;
          BEGIN
            IF target NOT IN ('public.ds_metrics'::regclass, 'public.requests_raw'::regclass,
                              'public.transactions'::regclass, 'public.requests_error'::regclass) THEN
              RAISE EXCEPTION 'perfana_drop_chunks: % is not a Perfana raw hypertable', target;
            END IF;
            IF older_than IS NULL OR older_than > now() - INTERVAL '14 days' THEN
              RAISE EXCEPTION 'perfana_drop_chunks: older_than % is within 14 days; the continuous aggregates still refresh from that range', older_than;
            END IF;
            -- A starved job scheduler stops the refresh policies silently. Raw data above an
            -- aggregate's watermark exists nowhere else yet, and a refresh 7 days back would
            -- never reach it again. NULL (no aggregate on target, e.g. ds_metrics) passes.
            SELECT min(_timescaledb_functions.to_timestamp(_timescaledb_functions.cagg_watermark(ca.mat_hypertable_id)))
              INTO materialized_to
              FROM _timescaledb_catalog.continuous_agg ca
              JOIN _timescaledb_catalog.hypertable h ON h.id = ca.raw_hypertable_id
             WHERE format('%I.%I', h.schema_name, h.table_name)::regclass = target;
            IF older_than > materialized_to THEN
              RAISE EXCEPTION 'perfana_drop_chunks: older_than % is past the % aggregates'' watermark %; their refresh policies are behind', older_than, target, materialized_to;
            END IF;
            SELECT count(*) INTO dropped FROM drop_chunks(target, older_than => older_than);
            RETURN dropped;
          END
          $fn$;

        -- The consolidated migration's default privileges would hand perfana_app EXECUTE too.
        REVOKE ALL ON FUNCTION public.perfana_drop_chunks(regclass, timestamptz) FROM PUBLIC;
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'perfana_app') THEN
          REVOKE ALL ON FUNCTION public.perfana_drop_chunks(regclass, timestamptz) FROM perfana_app;
        END IF;
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'perfana_system') THEN
          GRANT EXECUTE ON FUNCTION public.perfana_drop_chunks(regclass, timestamptz) TO perfana_system;
        END IF;
      END $$;
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP FUNCTION IF EXISTS public.perfana_drop_chunks(regclass, timestamptz)`);
    await queryRunner.query(
      `ALTER TABLE test_runs DROP COLUMN IF EXISTS samples_purged_at, DROP COLUMN IF EXISTS metrics_purged_at`,
    );
  }
}
