// Lives OUTSIDE src/database/migrations: that directory is globbed as migrations.
import { QueryRunner } from 'typeorm';
import { AddReportLanguage1851000000000 as M } from '../migrations/1851000000000-AddReportLanguage';

const run = async (dir: 'up' | 'down'): Promise<string> => {
  const out: string[] = [];
  const runner = { query: async (q: string) => (out.push(q), []) } as unknown as QueryRunner;
  await new M()[dir](runner);
  return out.join('\n');
};

describe('AddReportLanguage (1851)', () => {
  it('adds the org default as NOT NULL en and the report override nullable', async () => {
    const sql = await run('up');
    expect(sql).toContain("ADD COLUMN IF NOT EXISTS report_language character varying(8) NOT NULL DEFAULT 'en'");
    expect(sql).toContain('ADD COLUMN IF NOT EXISTS language character varying(8);');
    expect(sql).toContain("CHECK (language IS NULL OR language IN ('en', 'nl'))");
  });

  it('bounds the lock wait and uses no SAVEPOINT (numbered above 1791)', async () => {
    const sql = (await run('up')) + (await run('down'));
    expect(sql).toContain("set_config('lock_timeout', '3s', true)");
    expect(sql).not.toMatch(/SAVEPOINT/i);
  });

  it('down() drops both columns', async () => {
    const sql = await run('down');
    expect(sql).toContain('DROP COLUMN IF EXISTS language');
    expect(sql).toContain('DROP COLUMN IF EXISTS report_language');
  });
});
