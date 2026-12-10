// Lives OUTSIDE src/database/migrations: that directory is globbed as migrations.
import { QueryRunner } from 'typeorm';
import { AddSplunkMappingEventFilter1855000000000 } from '../migrations/1855000000000-AddSplunkMappingEventFilter';

const sqlOf = async (dir: 'up' | 'down'): Promise<string> => {
  const out: string[] = [];
  const runner = { query: async (q: string) => (out.push(q), []) } as unknown as QueryRunner;
  const m = new AddSplunkMappingEventFilter1855000000000();
  await (dir === 'up' ? m.up(runner) : m.down(runner));
  return out.join('\n');
};

describe('AddSplunkMappingEventFilter (1855)', () => {
  // NULL means "every event of the source", so no default: existing mappings keep reading what they read.
  it('adds one nullable column with no default', async () => {
    const sql = await sqlOf('up');
    expect(sql).toContain('ALTER TABLE public.splunk_entity_mappings ADD COLUMN IF NOT EXISTS event_filter text;');
    expect(sql).not.toMatch(/NOT NULL|DEFAULT/);
  });

  it('drops it on down', async () => {
    expect(await sqlOf('down')).toContain('DROP COLUMN IF EXISTS event_filter');
  });

  it.each(['up', 'down'] as const)('bounds its lock wait and uses no SAVEPOINT on %s', async (dir) => {
    const sql = await sqlOf(dir);
    expect(sql).toContain("set_config('lock_timeout', '3s', true)");
    expect(sql).toContain('prev_lock_timeout');
    expect(sql).not.toMatch(/SAVEPOINT/i);
  });
});
