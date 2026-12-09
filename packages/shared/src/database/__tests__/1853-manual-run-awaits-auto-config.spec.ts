// Lives OUTSIDE src/database/migrations: that directory is globbed as migrations.
import { QueryRunner } from 'typeorm';
import { ManualRunAwaitsAutoConfig1853000000000 } from '../migrations/1853000000000-ManualRunAwaitsAutoConfig';

const sqlOf = async (dir: 'up' | 'down'): Promise<string> => {
  const out: string[] = [];
  const runner = { query: async (q: string) => (out.push(q), []) } as unknown as QueryRunner;
  const m = new ManualRunAwaitsAutoConfig1853000000000();
  await (dir === 'up' ? m.up(runner) : m.down(runner));
  return out.join('\n');
};

describe('ManualRunAwaitsAutoConfig (1853)', () => {
  it('adds a NOT NULL boolean defaulting to false, so existing runs keep today\'s behaviour', async () => {
    const sql = await sqlOf('up');
    expect(sql).toContain('ADD COLUMN IF NOT EXISTS auto_config_pending boolean NOT NULL DEFAULT false');
  });

  it('drops the column on down', async () => {
    expect(await sqlOf('down')).toContain('DROP COLUMN IF EXISTS auto_config_pending');
  });

  // Root CLAUDE.md #64: numbered above 1791, so no SAVEPOINT and a bounded lock wait that restores lock_timeout.
  it.each(['up', 'down'] as const)('bounds its lock wait and uses no SAVEPOINT on %s', async (dir) => {
    const sql = await sqlOf(dir);
    expect(sql).toContain("set_config('lock_timeout', '3s', true)");
    expect(sql).toContain('prev_lock_timeout');
    expect(sql).not.toMatch(/SAVEPOINT/i);
  });
});
