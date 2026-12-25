// Lives OUTSIDE src/database/migrations: that directory is globbed as migrations.
import { QueryRunner } from 'typeorm';
import { AddAgentSkills1865000000000 as M } from '../migrations/1865000000000-AddAgentSkills';

const run = async (dir: 'up' | 'down'): Promise<string> => {
  const out: string[] = [];
  const runner = { query: async (q: string) => (out.push(q), []) } as unknown as QueryRunner;
  await new M()[dir](runner);
  return out.join('\n');
};

describe('AddAgentSkills (1865)', () => {
  it('forces row level security and creates all four policies', async () => {
    const sql = await run('up');
    expect(sql).toContain('ALTER TABLE public.agent_skills FORCE ROW LEVEL SECURITY');
    for (const action of ['select', 'insert', 'update', 'delete']) {
      expect(sql).toContain(`CREATE POLICY rls_agent_skills_${action}`);
    }
  });

  it('bounds the lock wait and uses no SAVEPOINT (numbered above 1791)', async () => {
    const sql = (await run('up')) + (await run('down'));
    expect(sql).toContain("set_config('lock_timeout', '3s', true)");
    expect(sql).not.toMatch(/SAVEPOINT/i);
  });

  it('down() drops the table', async () => {
    expect(await run('down')).toContain('DROP TABLE IF EXISTS public.agent_skills');
  });
});
