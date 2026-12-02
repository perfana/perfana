import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Shrink the continuous aggregates: drop four nobody reads, compress the other eleven, and
 * give them 7-day chunks.
 *
 * Measured on production (2026-12-02): the 15 CAGGs held 82.5 GB, more than the four raw
 * hypertables they aggregate (76 GB), and **none was compressed**. Each materialization
 * hypertable had two chunks, because a CAGG inherits 10x its source's chunk interval (70 days
 * from the old 7-day raw chunks), so the 90-day retention policy could only ever drop a whole
 * 70-day chunk: in practice it kept 90–160 days.
 *
 * ── What is dropped ───────────────────────────────────────────────────────────────────
 *
 * `requests_raw_passed_1m`, `requests_raw_passed_5m`, `transactions_passed_1m`,
 * `transactions_passed_5m` (~8.1 GB on production). Nothing in apps/ or packages/ reads them —
 * Perfana reads only the `_5s` tier — and none of the Grafana templates in perfana-demo
 * (`grafana/dashboards/template-timescaledb-*.json`) does either.
 *
 * The other `_1m`/`_5m` views are **not** unused, although no Perfana code reads them: those
 * Grafana templates offer a `cagg_suffix` dropdown (`5s,1m,5m`) over `requests_raw`,
 * `transactions` and `requests_error`, and four "Total Requests"/"Total errors" stat panels read
 * `requests_raw_5m` / `transactions_5m` regardless of it. Grep the dashboards, not only this repo,
 * before dropping another CAGG.
 *
 * ── Compression ───────────────────────────────────────────────────────────────────────
 *
 * segmentby = every GROUP BY column except the bucket, orderby = bucket. Set explicitly, because
 * the default differs by version (2.30 picks no segmentby at all). Measured on the dev database
 * (TimescaleDB 2.30.2, `requests_raw_5s`, 59 MB): no segmentby 4.1 MB, `(sut, env)` 4.2 MB, the
 * full group key 2.8 MB (21x). The full key is also what the reads filter on (system, environment,
 * scenario, transaction/sampler), so it is the best choice on both counts. Compressed CAGGs stay
 * queryable, real-time aggregation included, so the Grafana templates and the API are unaffected.
 *
 * `compress_after` 14 days, kept above the 7-day refresh `start_offset` (1799): a refresh writes
 * into the window it re-materialises, and TimescaleDB refuses a compression policy that overlaps
 * it. The first run is the next 04:00 UTC, an hour after 1815's raw compression at 03:00, so a
 * deploy does not stack backlog compressions; on production the first eligible chunks are the two
 * 70-day ones, ~17 GB each for `requests_raw_5s`, one `compress_chunk` call each.
 *
 * ── Chunk interval ────────────────────────────────────────────────────────────────────
 *
 * 7 days on every materialization hypertable, so retention drops a week at a time. It applies to
 * chunks created from now on; the existing 70-day chunks stay as they are and age out under the
 * 90-day policy.
 *
 * Each statement is its own plpgsql block, never a SAVEPOINT: see 1799 for why (1791's bare COMMIT
 * leaves a greenfield batch without a transaction). A deploy without TimescaleDB or without these
 * CAGGs logs a WARNING and keeps booting.
 */
export class CaggDiet1843000000000 implements MigrationInterface {
  name = 'CaggDiet1843000000000';

  /** Dependants first: the 5m tier is built on the 1m tier. */
  private static readonly DROPPED = [
    {
      view: 'requests_raw_passed_5m',
      sql: `CREATE MATERIALIZED VIEW IF NOT EXISTS requests_raw_passed_5m
        WITH (timescaledb.continuous) AS
        SELECT time_bucket('5 minutes'::interval, bucket) AS bucket,
          system_under_test, test_environment, scenario_name, sampler_name, transaction_name, location,
          rollup(pct_agg_passed) AS pct_agg_passed
        FROM requests_raw_passed_1m GROUP BY 1,2,3,4,5,6,7 WITH NO DATA`,
      end: '5 minutes',
      schedule: '5 minutes',
    },
    {
      view: 'requests_raw_passed_1m',
      sql: `CREATE MATERIALIZED VIEW IF NOT EXISTS requests_raw_passed_1m
        WITH (timescaledb.continuous) AS
        SELECT time_bucket('1 minute'::interval, bucket) AS bucket,
          system_under_test, test_environment, scenario_name, sampler_name, transaction_name, location,
          rollup(pct_agg_passed) AS pct_agg_passed
        FROM requests_raw_passed_5s GROUP BY 1,2,3,4,5,6,7 WITH NO DATA`,
      end: '2 minutes',
      schedule: '1 minute',
    },
    {
      view: 'transactions_passed_5m',
      sql: `CREATE MATERIALIZED VIEW IF NOT EXISTS transactions_passed_5m
        WITH (timescaledb.continuous) AS
        SELECT time_bucket('5 minutes'::interval, bucket) AS bucket,
          system_under_test, test_environment, scenario_name, transaction_name,
          rollup(pct_agg_passed) AS pct_agg_passed
        FROM transactions_passed_1m GROUP BY 1,2,3,4,5 WITH NO DATA`,
      end: '5 minutes',
      schedule: '5 minutes',
    },
    {
      view: 'transactions_passed_1m',
      sql: `CREATE MATERIALIZED VIEW IF NOT EXISTS transactions_passed_1m
        WITH (timescaledb.continuous) AS
        SELECT time_bucket('1 minute'::interval, bucket) AS bucket,
          system_under_test, test_environment, scenario_name, transaction_name,
          rollup(pct_agg_passed) AS pct_agg_passed
        FROM transactions_passed_5s GROUP BY 1,2,3,4,5 WITH NO DATA`,
      end: '2 minutes',
      schedule: '1 minute',
    },
  ];

  private static readonly REQUESTS_KEY = 'system_under_test, test_environment, scenario_name, sampler_name, transaction_name, location';
  private static readonly TRANSACTIONS_KEY = 'system_under_test, test_environment, scenario_name, transaction_name';
  private static readonly ERRORS_KEY =
    'system_under_test, test_environment, scenario_name, sampler_name, transaction_name, node_name, response_code';

  /** The 11 that stay, with the GROUP BY columns (minus bucket) they segment by. */
  private static readonly KEPT: Array<{ view: string; segmentby: string }> = [
    ...['requests_raw_5s', 'requests_raw_1m', 'requests_raw_5m', 'requests_raw_passed_5s'].map((view) => ({
      view,
      segmentby: CaggDiet1843000000000.REQUESTS_KEY,
    })),
    ...['transactions_5s', 'transactions_1m', 'transactions_5m', 'transactions_passed_5s'].map((view) => ({
      view,
      segmentby: CaggDiet1843000000000.TRANSACTIONS_KEY,
    })),
    ...['requests_error_5s', 'requests_error_1m', 'requests_error_5m'].map((view) => ({
      view,
      segmentby: CaggDiet1843000000000.ERRORS_KEY,
    })),
  ];

  private async guarded(queryRunner: QueryRunner, what: string, body: string): Promise<void> {
    await queryRunner.query(`
      DO $$
      BEGIN
        ${body}
      EXCEPTION WHEN OTHERS THEN
        RAISE WARNING '${what}: %', SQLERRM;
      END $$;
    `);
  }

  /** ponytail: next 04:00 UTC, no env override; add one if a deploy needs a different window. */
  private static nextFourUtc(): string {
    const d = new Date();
    d.setUTCHours(4, 0, 0, 0);
    if (d.getTime() <= Date.now()) d.setUTCDate(d.getUTCDate() + 1);
    return d.toISOString();
  }

  public async up(queryRunner: QueryRunner): Promise<void> {
    for (const { view } of CaggDiet1843000000000.DROPPED) {
      await this.guarded(queryRunner, `could not drop ${view}`, `DROP MATERIALIZED VIEW IF EXISTS ${view};`);
    }

    const initialStart = CaggDiet1843000000000.nextFourUtc();
    for (const { view, segmentby } of CaggDiet1843000000000.KEPT) {
      await this.guarded(
        queryRunner,
        `could not set up compression for ${view}`,
        `
        ALTER MATERIALIZED VIEW ${view} SET (
          timescaledb.compress = true,
          timescaledb.compress_segmentby = '${segmentby}',
          timescaledb.compress_orderby = 'bucket'
        );
        PERFORM add_compression_policy('${view}',
          compress_after => INTERVAL '14 days',
          initial_start  => '${initialStart}'::timestamptz,
          if_not_exists  => TRUE
        );
        PERFORM set_chunk_time_interval(
          (SELECT format('%I.%I', materialization_hypertable_schema, materialization_hypertable_name)::regclass
             FROM timescaledb_information.continuous_aggregates WHERE view_name = '${view}'),
          INTERVAL '7 days'
        );`,
      );
    }
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    for (const { view } of CaggDiet1843000000000.KEPT) {
      await this.guarded(
        queryRunner,
        `could not undo compression for ${view}`,
        `
        PERFORM remove_compression_policy('${view}', if_exists => TRUE);
        PERFORM decompress_chunk(c, if_compressed => TRUE) FROM show_chunks('${view}') c;
        ALTER MATERIALIZED VIEW ${view} SET (timescaledb.compress = false);
        PERFORM set_chunk_time_interval(
          (SELECT format('%I.%I', materialization_hypertable_schema, materialization_hypertable_name)::regclass
             FROM timescaledb_information.continuous_aggregates WHERE view_name = '${view}'),
          INTERVAL '70 days'
        );`,
      );
    }

    // Recreated empty, 1m before 5m, with the refresh and retention policies 1799 / the
    // consolidated schema gave them. History is not restored.
    for (const p of [...CaggDiet1843000000000.DROPPED].reverse()) {
      await this.guarded(
        queryRunner,
        `could not recreate ${p.view}`,
        `
        ${p.sql};
        PERFORM add_continuous_aggregate_policy('${p.view}',
          start_offset => INTERVAL '7 days', end_offset => INTERVAL '${p.end}',
          schedule_interval => INTERVAL '${p.schedule}', if_not_exists => TRUE);
        PERFORM add_retention_policy('${p.view}', drop_after => INTERVAL '90 days', if_not_exists => TRUE);
        GRANT SELECT, INSERT, DELETE, UPDATE ON ${p.view} TO perfana_app, perfana_system;`,
      );
    }
  }
}
