// Lives OUTSIDE src/database/migrations: that directory is globbed as migrations.
import { QueryRunner } from 'typeorm';
import { PyroscopeBasicAuth1847000000000 as M } from '../migrations/1847000000000-PyroscopeBasicAuth';

const run = async (dir: 'up' | 'down'): Promise<string> => {
  const out: string[] = [];
  const runner = { query: async (q: string) => (out.push(q), []) } as unknown as QueryRunner;
  await new M()[dir](runner);
  return out.join('\n');
};

describe('PyroscopeBasicAuth (1847)', () => {
  it('adds both columns nullable and idempotently', async () => {
    const sql = await run('up');
    expect(sql).toContain('ALTER TABLE public.pyroscope_instances ADD COLUMN IF NOT EXISTS username character varying(255);');
    expect(sql).toContain('ALTER TABLE public.pyroscope_instances ADD COLUMN IF NOT EXISTS password text;');
    expect(sql).not.toMatch(/NOT NULL|DEFAULT/);
  });

  it('bounds the lock wait and uses no SAVEPOINT (numbered above 1791)', async () => {
    const sql = (await run('up')) + (await run('down'));
    expect(sql).toContain("set_config('lock_timeout', '3s', true)");
    expect(sql).not.toMatch(/SAVEPOINT/i);
  });

  it('down() drops both columns', async () => {
    const sql = await run('down');
    expect(sql).toContain('DROP COLUMN IF EXISTS password');
    expect(sql).toContain('DROP COLUMN IF EXISTS username');
  });
});
