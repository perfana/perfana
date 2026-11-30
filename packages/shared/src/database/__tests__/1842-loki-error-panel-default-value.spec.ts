// Lives OUTSIDE src/database/migrations: that directory is globbed as migrations.
// Value: protects=1842 adds defaultValueIfControlGroupMissing 0 only to untouched Loki starter seeds, trigger held off, lock bounded, SAVEPOINT-free; fails_when=it reaches hand-edited or metric-level rows, overwrites a stored value, or loses the template_base half; why_new=new migration; seam=none; no_claim=execution against Postgres (the SQL is captured, not run)
import { QueryRunner } from 'typeorm';
import { LokiErrorPanelDefaultValue1842000000000 as M } from '../migrations/1842000000000-LokiErrorPanelDefaultValue';
import { LOKI_STARTER_PANEL_TITLES } from '../../constants/loki-profile';

const run = async (dir: 'up' | 'down'): Promise<string[]> => {
  const out: string[] = [];
  const runner = { query: async (q: string) => (out.push(q), []) } as unknown as QueryRunner;
  await (dir === 'up' ? new M().up(runner) : new M().down());
  return out;
};

describe('LokiErrorPanelDefaultValue (1842)', () => {
  it('is one statement, so the disable, both updates and the enable stand or fall together', async () => {
    const sql = await run('up');
    expect(sql).toHaveLength(1);
    const body = sql[0]!;
    const disable = body.indexOf('DISABLE TRIGGER trigger_mark_stale_on_config_update');
    const enable = body.indexOf('ENABLE TRIGGER trigger_mark_stale_on_config_update');
    expect(disable).toBeGreaterThan(-1);
    expect(enable).toBeGreaterThan(disable);
    expect(body.slice(disable, enable).match(/UPDATE public\.ds_compare_config/g)).toHaveLength(2);
  });

  it('adds the key only to panel-level rows still carrying the worker seed marker, and never over a stored value', async () => {
    const [body] = await run('up');
    for (const col of ['config_data', 'template_base']) {
      expect(body).toContain(`SET ${col} = ${col} || '{"defaultValueIfControlGroupMissing": 0}'::jsonb`);
      // The literal is LOKI_STARTER_COMPARE_SOURCE in apps/worker's loki-collector.ts.
      expect(body).toContain(`AND ${col}->>'source' = 'loki-starter'`);
      expect(body).toContain(`AND NOT (${col} ? 'defaultValueIfControlGroupMissing')`);
    }
    expect(body.match(/AND metric_name IS NULL/g)).toHaveLength(2);
  });

  // Value: protects=the backfill reaches only the "Error lines by service" panel whose split label is the connection's service label, never the new "Error rate by service" row the worker seeds with the same marker; fails_when=the loki_queries guard is dropped from either UPDATE, or loosened so an error_rate or renamed-series panel matches; why_new=a worker rolled out before the migration may already have seeded the rate row; seam=none; no_claim=execution against Postgres
  it('touches only the error lines panel whose series keep their names, never the error rate panel', async () => {
    const [body] = await run('up');
    const guard = /AND EXISTS \(\s*SELECT 1\s*FROM public\.loki_queries q\s*JOIN public\.loki_configs lc ON lc\.id = q\.loki_config_id/g;
    expect(body!.match(guard)).toHaveLength(2);
    expect(body!.match(/UPDATE public\.ds_compare_config c\b/g)).toHaveLength(2);
    for (const cond of [
      'q.system_under_test_id = c.system_under_test_id',
      'q.test_environment = c.test_environment',
      'q.workload = c.workload',
      'q.application_dashboard_id = c.application_dashboard_id',
      'q.panel_id = c.panel_id',
      "q.panel_title = 'Error lines by service'",
      "q.aggregation = 'count'",
      'q.split_by = lc.service_label',
    ]) {
      expect(body!.split(cond)).toHaveLength(3);
    }
    expect(body).not.toContain('Error rate by service');
    // The literal above is the starter's title; a rename there must be made here too.
    expect(LOKI_STARTER_PANEL_TITLES[1]).toBe('Error lines by service');
  });

  it('bounds the lock wait and restores lock_timeout on both exit paths', async () => {
    const [body] = await run('up');
    expect(body).toMatch(/set_config\('lock_timeout', '3s', true\)/);
    expect(body!.match(/set_config\('lock_timeout', prev_lock_timeout, true\)/g)).toHaveLength(2);
  });

  it('opens no SAVEPOINT, since it runs after 1791 ends the batch transaction', async () => {
    expect([...(await run('up')), ...(await run('down'))].join('\n')).not.toMatch(/\bSAVEPOINT\b/i);
  });

  it('down() takes nothing away: the key is what the worker writes on new seeds', async () => {
    expect(await run('down')).toEqual([]);
  });
});
