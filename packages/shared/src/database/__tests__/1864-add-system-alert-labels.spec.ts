// Lives OUTSIDE src/database/migrations: that directory is globbed as migrations.
import { QueryRunner } from 'typeorm';
import { AddSystemAlertLabels1864000000000 as M } from '../migrations/1864000000000-AddSystemAlertLabels';

const run = async (dir: 'up' | 'down'): Promise<string> => {
  const out: string[] = [];
  const runner = { query: async (q: string) => (out.push(q), []) } as unknown as QueryRunner;
  await new M()[dir](runner);
  return out.join('\n');
};

describe('AddSystemAlertLabels (1864)', () => {
  it('adds both columns nullable, so existing systems keep the default labels', async () => {
    const sql = await run('up');
    expect(sql).toContain('ALTER TABLE public.systems_under_test ADD COLUMN IF NOT EXISTS alert_system_labels text[];');
    expect(sql).toContain('ALTER TABLE public.systems_under_test ADD COLUMN IF NOT EXISTS alert_environment_labels text[];');
  });

  it('bounds the lock wait and uses no SAVEPOINT (numbered above 1791)', async () => {
    const sql = (await run('up')) + (await run('down'));
    expect(sql).toContain("set_config('lock_timeout', '3s', true)");
    expect(sql).not.toMatch(/SAVEPOINT/i);
  });

  it('down() drops both', async () => {
    const sql = await run('down');
    expect(sql).toContain('DROP COLUMN IF EXISTS alert_system_labels');
    expect(sql).toContain('DROP COLUMN IF EXISTS alert_environment_labels');
  });
});
