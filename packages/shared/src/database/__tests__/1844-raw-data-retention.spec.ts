// Lives OUTSIDE src/database/migrations: that directory is globbed as migrations.
// Value: protects=1844's perfana_drop_chunks stays narrow (four raw tables, 14-day floor, perfana_system only) and adds both purge markers; fails_when=the allowlist widens, the floor drops below the 7-day CAGG refresh window plus margin, perfana_app keeps EXECUTE, or a SAVEPOINT appears; why_new=new migration; seam=none; no_claim=execution against Postgres (run by hand on TimescaleDB 2.30.2 in a rolled-back transaction, see the PR)
import { QueryRunner } from 'typeorm';
import { RawDataRetention1844000000000 as M } from '../migrations/1844000000000-RawDataRetention';

const run = async (dir: 'up' | 'down'): Promise<string> => {
  const out: string[] = [];
  const runner = { query: async (q: string) => (out.push(q), []) } as unknown as QueryRunner;
  await new M()[dir](runner);
  return out.join('\n');
};

describe('RawDataRetention (1844)', () => {
  it('adds both purge markers, nullable, with a bounded lock wait', async () => {
    const sql = await run('up');
    expect(sql).toContain('ADD COLUMN IF NOT EXISTS samples_purged_at timestamp with time zone DEFAULT NULL');
    expect(sql).toContain('ADD COLUMN IF NOT EXISTS metrics_purged_at timestamp with time zone DEFAULT NULL');
    expect(sql).toContain("set_config('lock_timeout', '3s', true)");
  });

  it('lets the wrapper drop only the four raw hypertables', async () => {
    const sql = await run('up');
    const allow = sql.slice(sql.indexOf('IF target NOT IN'), sql.indexOf('THEN', sql.indexOf('IF target NOT IN')));
    const tables = [...allow.matchAll(/'public\.(\w+)'::regclass/g)].map((m) => m[1]);
    expect(tables).toEqual(['ds_metrics', 'requests_raw', 'transactions', 'requests_error']);
  });

  it('refuses any cutoff within 14 days, clear of the 7-day CAGG refresh window', async () => {
    expect(await run('up')).toContain("older_than IS NULL OR older_than > now() - INTERVAL '14 days'");
  });

  it('refuses a cutoff past the watermark of an aggregate built on the target', async () => {
    const sql = await run('up');
    expect(sql).toContain('_timescaledb_functions.cagg_watermark(ca.mat_hypertable_id)');
    expect(sql).toContain("WHERE format('%I.%I', h.schema_name, h.table_name)::regclass = target");
    expect(sql).toContain('IF older_than > materialized_to THEN');
  });

  it('grants EXECUTE to perfana_system only', async () => {
    const sql = await run('up');
    expect(sql).toContain('REVOKE ALL ON FUNCTION public.perfana_drop_chunks(regclass, timestamptz) FROM PUBLIC');
    expect(sql).toContain('REVOKE ALL ON FUNCTION public.perfana_drop_chunks(regclass, timestamptz) FROM perfana_app');
    expect(sql).toContain('GRANT EXECUTE ON FUNCTION public.perfana_drop_chunks(regclass, timestamptz) TO perfana_system');
    expect(sql).toContain('SECURITY DEFINER SET search_path = pg_catalog, public');
  });

  it('opens no SAVEPOINT, since it runs after 1791 ends the batch transaction', async () => {
    expect(`${await run('up')}\n${await run('down')}`).not.toMatch(/\bSAVEPOINT\b/i);
  });
});
