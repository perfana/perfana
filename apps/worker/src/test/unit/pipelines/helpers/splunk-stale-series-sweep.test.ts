/**
 * After a Splunk force re-fetch, a series the re-fetch no longer produces must go, and nothing else.
 *
 * ds_metrics is upserted, so a renamed series (`checkout / (none)` -> `checkout / ERROR` once the level
 * is read from the text) kept its old rows beside the new ones and the card counted the same lines
 * twice. The rule is SQL semantics (a correlated EXISTS on panel and timestamp), which a mocked query
 * cannot check, so this runs the real statements against Postgres, inside a rolled-back transaction,
 * on TEMP tables that shadow ds_metrics and splunk_queries (pg_temp is searched first). Skips when no
 * database is reachable.
 *
 * Value: protects=a re-fetch removes only rows whose panel+timestamp it rewrote under another name;
 * fails_when=the EXISTS loses its panel or time key, the updated_at cut flips, or the sweep reaches
 * another run, dashboard or an un-rewritten (retention-dropped) bucket; why_new=no test covered the
 * leftover series; seam=TEMP shadow tables; no_claim=the re-fetch itself and the decompression bound.
 */
import { describe, it, expect, afterAll, beforeEach, afterEach } from 'vitest';
import { DataSource, type QueryRunner } from 'typeorm';
import { sweepStaleSplunkSeries } from '../../../../pipelines/helpers/incremental/splunk-collector.js';

const CONFIG = '00000000-0000-4000-8000-0000000000c1';
const OTHER_CONFIG = '00000000-0000-4000-8000-0000000000c2';
const DASH = '00000000-0000-4000-8000-0000000000d1';
const OTHER_DASH = '00000000-0000-4000-8000-0000000000d2';
const SUT = '00000000-0000-4000-8000-0000000000a1';
const RUN = 'run-1';
const from = new Date('2026-12-09T13:00:00Z');
const to = new Date('2026-12-09T14:00:00Z');
const t1 = new Date('2026-12-09T13:10:00Z');
const t2 = new Date('2026-12-09T13:11:00Z');
const since = new Date('2026-12-09T20:00:00Z');
const OLD = new Date('2026-12-09T15:55:00Z');
const FRESH = new Date('2026-12-09T20:00:05Z');

// The local dev database, as the other live tests connect. Not DB_*: src/test/setup.ts overwrites those.
let dataSource: DataSource | null = null;
try {
  const ds = new DataSource({ type: 'postgres', host: 'localhost', port: 5432, username: 'perfana', password: 'perfana', database: 'perfana', synchronize: false, logging: false });
  await ds.initialize();
  dataSource = ds;
} catch {
  dataSource = null;
}

describe.skipIf(!dataSource)('sweepStaleSplunkSeries (live Postgres)', () => {
  let qr: QueryRunner;

  afterAll(async () => {
    await dataSource?.destroy();
  });

  beforeEach(async () => {
    qr = dataSource!.createQueryRunner();
    await qr.startTransaction();
    await qr.query(`CREATE TEMP TABLE ds_metrics (LIKE public.ds_metrics INCLUDING DEFAULTS) ON COMMIT DROP`);
    await qr.query(`CREATE TEMP TABLE splunk_queries (LIKE public.splunk_queries INCLUDING DEFAULTS) ON COMMIT DROP`);
    for (const [config, dash] of [[CONFIG, DASH], [OTHER_CONFIG, OTHER_DASH]]) {
      await qr.query(
        `INSERT INTO splunk_queries (splunk_config_id, system_under_test_id, test_environment, workload, panel_title, panel_id, spl, organization_id, application_dashboard_id)
         VALUES ($1, $2, 'env', 'wl', 'Log events by level', 1, '$entities', $2, $3)`,
        [config, SUT, dash],
      );
    }
  });
  afterEach(async () => {
    await qr.rollbackTransaction();
    await qr.release();
  });

  const row = (metric: string, time: Date, updatedAt: Date, o: { run?: string; dash?: string; panel?: number } = {}) =>
    qr.query(
      `INSERT INTO ds_metrics (test_run_id, application_dashboard_id, dashboard_uid, panel_id, time, metric_name, value, updated_at)
       VALUES ($1, $2, 'splunk-x', $3, $4, $5, 1, $6)`,
      [o.run ?? RUN, o.dash ?? DASH, o.panel ?? 1, time, metric, updatedAt],
    );
  const names = async () =>
    (await qr.query(`SELECT test_run_id || '|' || application_dashboard_id || '|' || panel_id || '|' || to_char(time AT TIME ZONE 'UTC', 'HH24:MI') || '|' || metric_name AS k FROM ds_metrics ORDER BY 1`))
      .map((r: { k: string }) => r.k);
  const sweep = () => sweepStaleSplunkSeries(qr.manager, { testRunId: RUN, splunkConfigId: CONFIG, since, from, to });

  it('removes a renamed series where its panel was rewritten, and keeps everything it cannot prove stale', async () => {
    // Rewritten bucket t1: the old name goes, the new names stay.
    await row('checkout / (none)', t1, OLD);
    await row('checkout / ERROR', t1, FRESH);
    await row('checkout / INFO', t1, FRESH);
    // Bucket t2 was not rewritten (aged out of Splunk): the old row is the only copy and stays.
    await row('checkout / (none)', t2, OLD);
    // Another panel of the same dashboard, not rewritten at t1: stays.
    await row('checkout / (none)', t1, OLD, { panel: 2 });
    // Another run, and another connection's dashboard, both rewritten-looking: untouched.
    await row('checkout / (none)', t1, OLD, { run: 'run-2' });
    await row('checkout / ERROR', t1, FRESH, { run: 'run-2' });
    await row('x / (none)', t1, OLD, { dash: OTHER_DASH });
    await row('x / ERROR', t1, FRESH, { dash: OTHER_DASH });

    expect(await sweep()).toBe(1);
    expect(await names()).toEqual([
      `${RUN}|${DASH}|1|13:10|checkout / ERROR`,
      `${RUN}|${DASH}|1|13:10|checkout / INFO`,
      `${RUN}|${DASH}|1|13:11|checkout / (none)`,
      `${RUN}|${DASH}|2|13:10|checkout / (none)`,
      `${RUN}|${OTHER_DASH}|1|13:10|x / (none)`,
      `${RUN}|${OTHER_DASH}|1|13:10|x / ERROR`,
      `run-2|${DASH}|1|13:10|checkout / (none)`,
      `run-2|${DASH}|1|13:10|checkout / ERROR`,
    ].sort());
  });

  it('keeps a bucket the re-fetch skipped even when buckets on both sides were rewritten', async () => {
    // Only the per-timestamp key protects t2 here: it lies inside the rewritten span t1..t3.
    const t3 = new Date('2026-12-09T13:12:00Z');
    await row('checkout / ERROR', t1, FRESH);
    await row('checkout / (none)', t2, OLD);
    await row('checkout / ERROR', t3, FRESH);
    expect(await sweep()).toBe(0);
    expect(await names()).toContain(`${RUN}|${DASH}|1|13:11|checkout / (none)`);
  });

  it('deletes nothing when the re-fetch wrote nothing (the whole window aged out of Splunk)', async () => {
    await row('checkout / (none)', t1, OLD);
    await row('checkout / (none)', t2, OLD);
    expect(await sweep()).toBe(0);
    expect(await names()).toHaveLength(2);
  });
});
