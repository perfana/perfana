// Lives OUTSIDE src/database/migrations: that directory is globbed as migrations.
import { QueryRunner } from 'typeorm';
import { AddSutJiraProjectConfluenceSpace1868000000000 } from '../migrations/1868000000000-AddSutJiraProjectConfluenceSpace';

const sqlOf = async (dir: 'up' | 'down'): Promise<string> => {
  const out: string[] = [];
  const runner = { query: async (q: string) => (out.push(q), []) } as unknown as QueryRunner;
  const m = new AddSutJiraProjectConfluenceSpace1868000000000();
  await (dir === 'up' ? m.up(runner) : m.down(runner));
  return out.join('\n');
};

describe('AddSutJiraProjectConfluenceSpace (1868)', () => {
  it('adds and drops both maps, NOT NULL with a constant default so existing systems read as {}', async () => {
    const [up, down] = [await sqlOf('up'), await sqlOf('down')];
    for (const column of ['jira_project_keys', 'confluence_space_keys']) {
      expect(up).toContain(`ADD COLUMN IF NOT EXISTS ${column} jsonb NOT NULL DEFAULT '{}'::jsonb`);
      expect(down).toContain(`DROP COLUMN IF EXISTS ${column}`);
    }
  });

  // Root CLAUDE.md #64: numbered above 1791, so no SAVEPOINT and a bounded lock wait that restores lock_timeout.
  it.each(['up', 'down'] as const)('bounds its lock wait, restores lock_timeout and uses no SAVEPOINT on %s', async (dir) => {
    const sql = await sqlOf(dir);
    expect(sql).toContain("set_config('lock_timeout', '3s', true)");
    expect(sql).toContain('EXCEPTION WHEN lock_not_available');
    expect(sql.match(/set_config\('lock_timeout', prev_lock_timeout, true\)/g)).toHaveLength(2);
    expect(sql).not.toMatch(/SAVEPOINT/i);
  });
});
