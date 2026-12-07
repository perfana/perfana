// Lives OUTSIDE src/database/migrations: that directory is globbed as migrations.
// Value: protects=1846 makes a first compare-config save mark results outdated and compares against the
// hash that is actually stored; fails_when=the trigger loses INSERT, the hash is read from the unwritten
// column only, the '' environment stops matching every environment, down() forgets to restore UPDATE-only,
// or a SAVEPOINT appears; seam=none; no_claim=execution against Postgres (run by hand on PG16, see the PR)
import { QueryRunner } from 'typeorm';
import { MarkStaleOnConfigInsert1846000000000 as M } from '../migrations/1846000000000-MarkStaleOnConfigInsert';

const run = async (dir: 'up' | 'down'): Promise<string> => {
  const out: string[] = [];
  const runner = { query: async (q: string) => (out.push(q), []) } as unknown as QueryRunner;
  await new M()[dir](runner);
  return out.join('\n');
};

describe('MarkStaleOnConfigInsert (1846)', () => {
  it('fires on INSERT as well as UPDATE', async () => {
    expect(await run('up')).toMatch(/AFTER INSERT OR UPDATE ON public\.ds_compare_config/);
  });

  it('skips only an UPDATE that leaves config_data alone (OLD does not exist on INSERT)', async () => {
    expect(await run('up')).toContain("IF TG_OP = 'UPDATE' AND OLD.config_data IS NOT DISTINCT FROM NEW.config_data THEN");
  });

  it('reads the hash from config_data, where the save writes it', async () => {
    const sql = await run('up');
    expect(sql).toContain("new_hash := COALESCE(NEW.config_data->>'config_hash', NEW.config_hash)");
    expect(sql).toContain('config_hash_used IS DISTINCT FROM new_hash');
    expect(sql).not.toMatch(/config_hash_used != NEW\.config_hash/);
  });

  it("lets a row stored for the '' environment reach every environment", async () => {
    expect(await run('up')).toContain("(NEW.test_environment = '' OR tr.test_environment = NEW.test_environment)");
  });

  it('down() restores the UPDATE-only trigger', async () => {
    const sql = await run('down');
    expect(sql).toMatch(/AFTER UPDATE ON public\.ds_compare_config/);
    expect(sql).not.toMatch(/AFTER INSERT OR UPDATE/);
  });

  it('uses no SAVEPOINT (it runs above 1791)', async () => {
    expect(`${await run('up')}\n${await run('down')}`).not.toMatch(/SAVEPOINT/i);
  });
});
