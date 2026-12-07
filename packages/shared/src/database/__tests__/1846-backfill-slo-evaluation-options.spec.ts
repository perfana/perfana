// Lives OUTSIDE src/database/migrations: that directory is globbed as migrations.
// Value: protects=1846 copies averageAll / validateWithDefaultIfNoData from configuration into the columns the worker reads, for UI-made metric SLOs only, row by row with collisions skipped, SAVEPOINT-free; fails_when=it reaches profile-provisioned rows, turns "use default" on without a value, copies exclude_ramp_up_time, or lets one collision abort the deploy; why_new=new migration; seam=none; no_claim=execution against Postgres (verified by hand on PG16; the SQL is captured here, not run)
import { QueryRunner } from 'typeorm';
import { BackfillSloEvaluationOptions1846000000000 as M } from '../migrations/1846000000000-BackfillSloEvaluationOptions';

const upSql = async (): Promise<string[]> => {
  const out: string[] = [];
  const runner = { query: async (q: string) => (out.push(q), []) } as unknown as QueryRunner;
  await new M().up(runner);
  return out;
};

describe('BackfillSloEvaluationOptions (1846)', () => {
  it('is one plpgsql block with no SAVEPOINT (numbered above 1791)', async () => {
    const sql = await upSql();
    expect(sql).toHaveLength(1);
    expect(sql[0]).toMatch(/^\s*DO \$slo_options\$/);
    expect(sql[0]).not.toMatch(/SAVEPOINT/i);
  });

  it('reads only typed JSON keys, from UI-made metric SLOs', async () => {
    const [body] = await upSql();
    expect(body).toContain('WHERE b.generic_check_id IS NULL');
    expect(body).toContain("COALESCE(b.benchmark_type, 'metric') = 'metric'");
    expect(body).toContain("jsonb_typeof(b.configuration->'averageAll') = 'boolean'");
    expect(body).toContain("jsonb_typeof(b.configuration->'validateWithDefaultIfNoData') = 'boolean'");
    expect(body).toContain("jsonb_typeof(b.configuration->'validateWithDefaultIfNoDataValue') = 'number'");
  });

  it('never switches "use default" on without a value, and never touches exclude_ramp_up_time', async () => {
    const [body] = await upSql();
    expect(body).toMatch(/IF r\.use_default IS TRUE AND r\.default_value IS NULL THEN\s+r\.use_default := NULL;/);
    expect(body).not.toContain('exclude_ramp_up_time');
    expect(body).not.toContain('excludeRampUpTime');
  });

  it('skips a row whose correction collides with another SLO or is refused by the trigger, instead of failing', async () => {
    const [body] = await upSql();
    expect(body).toMatch(/EXCEPTION\s+WHEN unique_violation OR raise_exception THEN/);
    // Only rows that actually disagree are written, so a repeat run is a no-op.
    expect(body).toContain('b.average_all IS DISTINCT FROM');
  });

  it('bounds the lock wait and restores lock_timeout', async () => {
    const [body] = await upSql();
    expect(body).toContain("PERFORM set_config('lock_timeout', '3s', true);");
    expect(body).toContain("PERFORM set_config('lock_timeout', prev_lock_timeout, true);");
  });
});
