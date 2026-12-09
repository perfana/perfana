// Lives OUTSIDE src/database/migrations: that directory is globbed as migrations.
import { QueryRunner } from 'typeorm';
import { AddSplunkLogFieldsPerSystem1854000000000 } from '../migrations/1854000000000-AddSplunkLogFieldsPerSystem';

const sqlOf = async (dir: 'up' | 'down'): Promise<string> => {
  const out: string[] = [];
  const runner = { query: async (q: string) => (out.push(q), []) } as unknown as QueryRunner;
  const m = new AddSplunkLogFieldsPerSystem1854000000000();
  await (dir === 'up' ? m.up(runner) : m.down(runner));
  return out.join('\n');
};

describe('AddSplunkLogFieldsPerSystem (1854)', () => {
  // NULL means "use the connection's", so the columns must not get a default: existing systems keep today's fields.
  it('adds two nullable columns with no default', async () => {
    const sql = await sqlOf('up');
    expect(sql).toContain('ADD COLUMN IF NOT EXISTS splunk_level_field varchar(100),');
    expect(sql).toContain('ADD COLUMN IF NOT EXISTS splunk_service_field varchar(100);');
    expect(sql).not.toMatch(/NOT NULL|DEFAULT/);
  });

  it('drops both on down', async () => {
    const sql = await sqlOf('down');
    expect(sql).toContain('DROP COLUMN IF EXISTS splunk_level_field');
    expect(sql).toContain('DROP COLUMN IF EXISTS splunk_service_field');
  });

  it.each(['up', 'down'] as const)('bounds its lock wait and uses no SAVEPOINT on %s', async (dir) => {
    const sql = await sqlOf(dir);
    expect(sql).toContain("set_config('lock_timeout', '3s', true)");
    expect(sql).toContain('prev_lock_timeout');
    expect(sql).not.toMatch(/SAVEPOINT/i);
  });
});
