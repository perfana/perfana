// Lives OUTSIDE src/database/migrations: that directory is globbed as migrations.
// Value: protects=1845 hands the 11 kept CAGGs to the worker through a narrow wrapper, and removes their native policies only where the worker can call it; fails_when=the allowlist drifts from 1843's kept views, perfana_app keeps EXECUTE, policies are removed without perfana_system, down() forgets the policies, or a SAVEPOINT appears; seam=none; no_claim=execution against Postgres (run by hand, see the PR)
import { QueryRunner } from 'typeorm';
import { AGGREGATE_VIEWS, AggregateRetention1845000000000 as M } from '../migrations/1845000000000-AggregateRetention';

const run = async (dir: 'up' | 'down'): Promise<string> => {
  const out: string[] = [];
  const runner = { query: async (q: string) => (out.push(q), []) } as unknown as QueryRunner;
  await new M()[dir](runner);
  return out.join('\n');
};

describe('AggregateRetention (1845)', () => {
  it('allows exactly the 11 continuous aggregates migration 1843 keeps', () => {
    expect([...AGGREGATE_VIEWS].sort()).toEqual(
      ['requests_raw', 'transactions'].flatMap((t) => ['5s', '1m', '5m', 'passed_5s'].map((s) => `${t}_${s}`))
        .concat(['5s', '1m', '5m'].map((s) => `requests_error_${s}`)).sort(),
    );
  });

  it('refuses any other target, a NULL cutoff and a cutoff within 14 days', async () => {
    const sql = await run('up');
    expect(sql).toContain("IF target IS NULL OR NOT (target::text = ANY (ARRAY['requests_raw_5s'");
    expect(sql).toContain('IF older_than IS NULL THEN');
    expect(sql).toContain("IF older_than > now() - interval '14 days' THEN");
  });

  it('grants EXECUTE to perfana_system only, and removes the native policies only after that grant', async () => {
    const sql = await run('up');
    expect(sql).toContain('REVOKE ALL ON FUNCTION public.perfana_drop_aggregate_chunks(regclass, timestamptz) FROM PUBLIC');
    expect(sql).toContain('FROM perfana_app');
    expect(sql).toContain('SECURITY DEFINER SET search_path = pg_catalog, public');
    const grant = sql.indexOf('TO perfana_system');
    const guard = sql.indexOf("IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'perfana_system')");
    const remove = sql.indexOf('remove_retention_policy');
    expect(guard).toBeGreaterThan(-1);
    expect(guard).toBeLessThan(grant);
    expect(grant).toBeLessThan(remove);
  });

  it('puts the 90-day policies back on down()', async () => {
    expect(await run('down')).toContain("add_retention_policy(v::regclass, drop_after => INTERVAL '90 days', if_not_exists => TRUE)");
  });

  it('opens no SAVEPOINT, since it runs after 1791 ends the batch transaction', async () => {
    expect(`${await run('up')}\n${await run('down')}`).not.toMatch(/\bSAVEPOINT\b/i);
  });
});
