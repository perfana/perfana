/**
 * ADAPT must find a metric-level compare config whatever characters the metric name holds.
 *
 * The configs used to reach the temp table through a JS Map keyed `dashboard:panel:metric`
 * and split back on ':', so `pod: api (count)` arrived as `pod` and matched nothing: every
 * metric-level config on a name with a colon was ignored and the panel's config applied.
 * A mocked `manager.query` cannot see that, so the live half runs the real fill and the
 * PRODUCTION with_compare_config CTE, cut out of each ADAPT SQL builder's own output,
 * against Postgres. Everything happens inside a rolled-back transaction, against a TEMP
 * `ds_compare_config` that shadows the real one (pg_temp is searched first), so no fixture
 * rows are needed. The live half skips when no database is reachable; the wiring half
 * (which table each ResultsProcessor call site fills) always runs.
 *
 * Value: protects=metric-level config applies to a colon-named series in both ADAPT builders;
 * fails_when=names are re-keyed/truncated, a builder's join drifts, or a caller fills a table
 * its builder does not read; why_new=mocked ADAPT tests assert nothing on the fill or join;
 * seam=none; no_claim=the rest of the ADAPT statement (thresholds, conclusion labels)
 */
import { describe, it, expect, afterAll, beforeEach, afterEach, vi } from 'vitest';
import { DataSource, type EntityManager, type QueryRunner } from 'typeorm';
import pino from 'pino';
import { CompareConfigCache } from '../../../pipelines/helpers/adapt/compare-config-cache.js';
import { ControlGroupProcessor } from '../../../pipelines/helpers/adapt/control-group-processor.js';
import { ResultsProcessor } from '../../../pipelines/helpers/adapt/results-processor.js';
import { AdaptResultsSQLBuilder } from '../../../pipelines/helpers/adapt/results/sql-builder.js';
import { TrackedResultsSQLBuilder } from '../../../pipelines/helpers/adapt/results/tracked-results-sql-builder.js';

const SUT = '00000000-0000-4000-8000-000000000001';
const DASH = '00000000-0000-4000-8000-000000000002';
const ENV = 'acc';
const WORKLOAD = 'loadTest';
const PANEL = 7;
const silent = pino({ level: 'silent' });

/**
 * The production with_compare_config body (SELECT ... last LEFT JOIN), as the builder emits
 * it. The builder is asked for 3 run ids so its default-config fallback is bound as $4.
 */
const BUILDERS = [
  { table: 'temp_config_cache', sql: new AdaptResultsSQLBuilder().buildAdaptResultsSQL('$1, $2, $3', '', 3) },
  { table: 'temp_tracked_config_cache', sql: new TrackedResultsSQLBuilder().buildTrackedResultsSQL('$1, $2, $3', 3) },
].map(({ table, sql }) => {
  const m = sql.match(/SELECT\s+wc\.\*,\s+COALESCE\([\s\S]*?FROM with_control wc[\s\S]*?cfg_global\.metric_name IS NULL\s*\)/);
  if (!m) throw new Error(`with_compare_config not found in the ${table} builder's SQL`);
  return { table, cte: m[0] };
});

// The local dev database, as adapt-real-golden.test.ts connects. Not DB_*: src/test/setup.ts
// overwrites those with dummy values for the mocked unit suite.
let dataSource: DataSource | null = null;
try {
  const ds = new DataSource({
    type: 'postgres',
    host: 'localhost',
    port: 5432,
    username: 'perfana',
    password: 'perfana',
    database: 'perfana',
    synchronize: false,
    logging: false,
  });
  await ds.initialize();
  dataSource = ds;
} catch {
  dataSource = null;
}

const cfg = (classification: string) => ({ metricClassification: { classification, higherIsBetter: null } });

describe.skipIf(!dataSource)('ADAPT compare-config lookup (live Postgres)', () => {
  const cache = new CompareConfigCache(silent);
  let qr: QueryRunner;

  afterAll(async () => {
    await dataSource?.destroy();
  });

  beforeEach(async () => {
    qr = dataSource!.createQueryRunner();
    await qr.startTransaction();
    await qr.query(`CREATE TEMP TABLE ds_compare_config (LIKE public.ds_compare_config INCLUDING DEFAULTS) ON COMMIT DROP`);
  });
  afterEach(async () => {
    await qr.rollbackTransaction();
    await qr.release();
  });

  const addConfig = (metricName: string | null, classification: string, env = ENV) =>
    qr.query(
      `INSERT INTO ds_compare_config (system_under_test_id, test_environment, workload, application_dashboard_id,
                                      panel_id, metric_name, config_data, organization_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $1)`,
      [SUT, env, WORKLOAD, DASH, PANEL, metricName, JSON.stringify(cfg(classification))]
    );

  /** Fill each builder's table and resolve the names through its own CTE: builder table -> name -> [classifications]. */
  const resolve = async (names: string[]) => {
    const out: Record<string, Record<string, string[]>> = {};
    for (const { table, cte } of BUILDERS) {
      await cache.createTempConfigCache(qr.manager, SUT, ENV, WORKLOAD, table);
      const rows: Array<{ metric_name: string; cls: string }> = await qr.query(
        `WITH with_control AS (SELECT $1::uuid AS application_dashboard_id, $2::text AS panel_id, unnest($3::text[]) AS metric_name),
              r AS (${cte})
         SELECT metric_name, compare_config->'metricClassification'->>'classification' AS cls FROM r`,
        [DASH, String(PANEL), names, JSON.stringify(cfg('default'))]
      );
      const byName: Record<string, string[]> = (out[table] = {});
      for (const row of rows) (byName[row.metric_name] ??= []).push(row.cls);
    }
    return out;
  };

  /** Every builder resolved `name` to exactly `[classification]`. */
  const expectEverywhere = (got: Record<string, Record<string, string[]>>, name: string, classification: string) => {
    for (const { table } of BUILDERS) expect(got[table]?.[name], `${table}: ${name}`).toEqual([classification]);
  };

  it('applies a metric-level config to a name containing colons, over the panel config', async () => {
    const name = 'api, class: com.example.Resource, method: search (count)';
    await addConfig(null, 'RED_rate');
    await addConfig(name, 'none');
    await addConfig('pod: api name: scavenge (sum)', 'none');

    const got = await resolve([name, 'pod: api name: scavenge (sum)', 'api (avg)']);

    expectEverywhere(got, name, 'none');
    expectEverywhere(got, 'pod: api name: scavenge (sum)', 'none');
    expectEverywhere(got, 'api (avg)', 'RED_rate'); // no row of its own: the panel's
  });

  it("prefers the run's own environment over the '' fallback for the same key", async () => {
    await addConfig('a:b', 'fallback', '');
    await addConfig('a:b', 'exact');

    expectEverywhere(await resolve(['a:b']), 'a:b', 'exact');
  });

  it("reads a '' metric_name row as the panel-level config", async () => {
    await addConfig('', 'RED_rate');

    expectEverywhere(await resolve(['anything']), 'anything', 'RED_rate');
  });

  it('falls back to the bound default when the workload has no configs', async () => {
    expectEverywhere(await resolve(['x']), 'x', 'default');
  });

  it('does not duplicate rows when filled twice in one transaction', async () => {
    await addConfig(null, 'RED_rate');
    await cache.createTempConfigCache(qr.manager, SUT, ENV, WORKLOAD);

    expectEverywhere(await resolve(['x']), 'x', 'RED_rate'); // one row, not two
  });
});

describe('ADAPT call sites fill the table their builder reads', () => {
  const runInfo = [{ system_under_test_id: SUT, test_environment: ENV, workload: WORKLOAD }];

  const run = async (call: (p: ResultsProcessor, m: EntityManager) => Promise<number>) => {
    const fill = vi.spyOn(ControlGroupProcessor.prototype, 'createTempConfigCache').mockResolvedValue({ entriesInserted: 0, tableName: '' });
    const query = vi.fn().mockResolvedValueOnce(runInfo).mockResolvedValue([]);
    const manager = { query } as unknown as EntityManager;
    await call(new ResultsProcessor(silent), manager);
    const adaptSql: string = query.mock.calls.at(-1)?.[0] ?? '';
    const args = fill.mock.calls[0];
    fill.mockRestore();
    return { args, adaptSql };
  };

  it.each([
    { name: 'processAdaptResults', table: 'temp_config_cache', call: (p: ResultsProcessor, m: EntityManager) => p.processAdaptResults(m, ['run-1']) },
    { name: 'storeTrackedResults', table: 'temp_tracked_config_cache', call: (p: ResultsProcessor, m: EntityManager) => p.storeTrackedResults(m, ['run-1']) },
  ])('$name fills $table for the run workload, and its SQL joins that table', async ({ call, table }) => {
    const { args, adaptSql } = await run(call);

    expect(args?.slice(1)).toEqual([SUT, ENV, WORKLOAD, table]);
    expect(adaptSql).toContain(`LEFT JOIN ${table} cfg_metric`);
  });
});
