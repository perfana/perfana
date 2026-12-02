// Lives OUTSIDE src/database/migrations: that directory is globbed as migrations.
// Value: protects=1843 drops only the four _passed 1m/5m CAGGs, never a view the Grafana templates read, and keeps compression clear of the refresh window; fails_when=a 1m/5m view the dashboards use is dropped, the drop order breaks the hierarchy, compress_after falls to the 7-day refresh start_offset or below, or a SAVEPOINT appears; why_new=new migration; seam=none; no_claim=execution against Postgres (run by hand on TimescaleDB 2.30.2 in a rolled-back transaction, see the PR)
import { QueryRunner } from 'typeorm';
import { CaggDiet1843000000000 as M } from '../migrations/1843000000000-CaggDiet';

const run = async (dir: 'up' | 'down'): Promise<string> => {
  const out: string[] = [];
  const runner = { query: async (q: string) => (out.push(q), []) } as unknown as QueryRunner;
  await new M()[dir](runner);
  return out.join('\n');
};

describe('CaggDiet (1843)', () => {
  it('drops the four _passed 1m/5m views, 5m before the 1m it is built on, and nothing else', async () => {
    const sql = await run('up');
    const drops = [...sql.matchAll(/DROP MATERIALIZED VIEW IF EXISTS (\w+)/g)].map((m) => m[1]);
    expect(drops).toEqual(['requests_raw_passed_5m', 'requests_raw_passed_1m', 'transactions_passed_5m', 'transactions_passed_1m']);
  });

  // perfana-demo grafana/dashboards/template-timescaledb-*.json: a cagg_suffix dropdown (5s,1m,5m)
  // plus four stat panels pinned to requests_raw_5m / transactions_5m.
  it('compresses every view the Grafana templates read instead of dropping it', async () => {
    const sql = await run('up');
    for (const family of ['requests_raw', 'transactions', 'requests_error']) {
      for (const tier of ['5s', '1m', '5m']) {
        expect(sql).toContain(`ALTER MATERIALIZED VIEW ${family}_${tier} SET (`);
      }
    }
    expect(sql.match(/add_compression_policy\('/g)).toHaveLength(11);
  });

  it('compresses only past the 7-day refresh window', async () => {
    const after = [...(await run('up')).matchAll(/compress_after => INTERVAL '(\d+) days'/g)].map((m) => Number(m[1]));
    expect(after).toHaveLength(11);
    for (const d of after) expect(d).toBeGreaterThan(7);
  });

  it('opens no SAVEPOINT, since it runs after 1791 ends the batch transaction', async () => {
    expect(`${await run('up')}\n${await run('down')}`).not.toMatch(/\bSAVEPOINT\b/i);
  });

  it('down() recreates the four views 1m first, so the 5m tier has its source', async () => {
    const created = [...(await run('down')).matchAll(/CREATE MATERIALIZED VIEW IF NOT EXISTS (\w+)/g)].map((m) => m[1]);
    expect(created).toEqual(['transactions_passed_1m', 'transactions_passed_5m', 'requests_raw_passed_1m', 'requests_raw_passed_5m']);
  });
});
