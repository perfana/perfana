// Lives OUTSIDE src/database/migrations: that directory is globbed as migrations.
import { QueryRunner } from 'typeorm';
import { AddSplunkFullParity1852000000000 } from '../migrations/1852000000000-AddSplunkFullParity';

const sqlOf = async (dir: 'up' | 'down'): Promise<string> => {
  const out: string[] = [];
  const runner = { query: async (q: string) => (out.push(q), []) } as unknown as QueryRunner;
  const m = new AddSplunkFullParity1852000000000();
  await (dir === 'up' ? m.up(runner) : m.down(runner));
  return out.join('\n');
};

const RUN_TABLES = ['splunk_run_patterns', 'splunk_run_samples', 'splunk_run_services'];

describe('AddSplunkFullParity (1852)', () => {
  it('adds the two config columns with constant defaults, idempotently', async () => {
    const sql = await sqlOf('up');
    expect(sql).toContain("ALTER TABLE public.splunk_configs ADD COLUMN IF NOT EXISTS service_field character varying(100) NOT NULL DEFAULT 'service';");
    expect(sql).toContain("ALTER TABLE public.splunk_configs ADD COLUMN IF NOT EXISTS level_field character varying(100) NOT NULL DEFAULT 'log_level';");
  });

  it('creates the three run snapshot tables idempotently, each with the four RLS policies', async () => {
    const sql = await sqlOf('up');
    for (const t of RUN_TABLES) {
      expect(sql).toContain(`CREATE TABLE IF NOT EXISTS public.${t} (`);
      expect(sql).toContain(`ALTER TABLE public.${t} FORCE ROW LEVEL SECURITY;`);
      for (const op of ['select', 'insert', 'update', 'delete']) expect(sql).toContain(`CREATE POLICY rls_${t}_${op}`);
    }
  });

  it('gives splunk_run_services the level_lines jsonb column', async () => {
    const sql = await sqlOf('up');
    expect(sql).toMatch(/CREATE TABLE IF NOT EXISTS public\.splunk_run_services \([\s\S]*?level_lines jsonb,/);
  });

  it('indexes test_run_id and system_under_test_id on every snapshot table (root CLAUDE.md #57)', async () => {
    const sql = await sqlOf('up');
    for (const t of RUN_TABLES) {
      expect(sql).toContain(`ON public.${t} (test_run_id)`);
      expect(sql).toContain(`ON public.${t} (system_under_test_id)`);
    }
  });

  it('drops the snapshot tables and the two config columns on down', async () => {
    const sql = await sqlOf('down');
    for (const t of RUN_TABLES) expect(sql).toContain(`DROP TABLE IF EXISTS public.${t};`);
    expect(sql).toContain('ALTER TABLE public.splunk_configs DROP COLUMN IF EXISTS level_field;');
    expect(sql).toContain('ALTER TABLE public.splunk_configs DROP COLUMN IF EXISTS service_field;');
  });

  it.each(['up', 'down'] as const)('bounds its lock wait, restores lock_timeout and uses no SAVEPOINT on %s', async (dir) => {
    const sql = await sqlOf(dir);
    expect(sql).toContain("set_config('lock_timeout', '3s', true)");
    expect(sql).toContain('EXCEPTION WHEN lock_not_available');
    expect(sql.match(/set_config\('lock_timeout', prev_lock_timeout, true\)/g)).toHaveLength(2);
    expect(sql).not.toMatch(/SAVEPOINT/i);
    expect(sql).not.toMatch(/\bCOMMIT\b/i);
  });
});
