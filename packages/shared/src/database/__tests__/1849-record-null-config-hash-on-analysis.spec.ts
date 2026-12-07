// Lives OUTSIDE src/database/migrations: that directory is globbed as migrations.
// Value: protects=1849 makes an analysis record the hash of the config it used (NULL when none), so a
// result computed under the defaults after a revert is marked outdated when the same settings are saved
// again; fails_when=the fresh trigger keeps the previous hash again, down() loses the original body, or a
// SAVEPOINT appears; seam=none; no_claim=execution against Postgres (run by hand on PG18, see the PR)
import { QueryRunner } from 'typeorm';
import { RecordNullConfigHashOnAnalysis1849000000000 as M } from '../migrations/1849000000000-RecordNullConfigHashOnAnalysis';

const run = async (dir: 'up' | 'down'): Promise<string> => {
  const out: string[] = [];
  const runner = { query: async (q: string) => (out.push(q), []) } as unknown as QueryRunner;
  await new M()[dir](runner);
  return out.join('\n');
};

describe('RecordNullConfigHashOnAnalysis (1849)', () => {
  it('records the hash of the config an analysis used, NULL when it has none, never the previous one', async () => {
    const sql = await run('up');
    expect(sql).toMatch(/CREATE OR REPLACE FUNCTION public\.mark_results_fresh_on_analysis\(\)/);
    expect(sql).toMatch(/NEW\.config_hash_used\s*=\s*NEW\.compare_config->>'config_hash';\s*RETURN NEW;/);
    expect(sql).not.toMatch(/IF NEW\.compare_config \? 'config_hash'/);
  });

  it('down() restores the keep-the-old-hash analysis update', async () => {
    expect(await run('down')).toMatch(/IF NEW\.compare_config \? 'config_hash' THEN/);
  });

  it('uses no SAVEPOINT (it runs above 1791)', async () => {
    expect(`${await run('up')}\n${await run('down')}`).not.toMatch(/SAVEPOINT/i);
  });
});
