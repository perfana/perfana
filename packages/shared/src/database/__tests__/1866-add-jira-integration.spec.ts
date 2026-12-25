// Lives OUTSIDE src/database/migrations: that directory is globbed as migrations.
import { QueryRunner } from 'typeorm';
import { AddJiraIntegration1866000000000 as M } from '../migrations/1866000000000-AddJiraIntegration';

const run = async (dir: 'up' | 'down'): Promise<string> => {
  const out: string[] = [];
  const runner = { query: async (q: string) => (out.push(q), []) } as unknown as QueryRunner;
  await new M()[dir](runner);
  return out.join('\n');
};

describe('AddJiraIntegration (1866)', () => {
  it('forces row level security and creates all four policies', async () => {
    const sql = await run('up');
    for (const table of ['jira_configs', 'test_run_issues']) {
      expect(sql).toContain(`ALTER TABLE public.${table} FORCE ROW LEVEL SECURITY`);
      for (const action of ['select', 'insert', 'update', 'delete']) {
        expect(sql).toContain(`CREATE POLICY rls_${table}_${action}`);
      }
    }
  });

  it('bounds the lock wait and uses no SAVEPOINT (numbered above 1791)', async () => {
    const sql = (await run('up')) + (await run('down'));
    expect(sql).toContain("set_config('lock_timeout', '3s', true)");
    expect(sql).not.toMatch(/SAVEPOINT/i);
  });

  it('down() drops the child table first', async () => {
    expect(await run('down')).toMatch(/DROP TABLE IF EXISTS public.test_run_issues;\s+DROP TABLE IF EXISTS public.jira_configs/);
  });
});
