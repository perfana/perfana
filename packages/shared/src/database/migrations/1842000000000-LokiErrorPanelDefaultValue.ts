import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Only the "Error lines by service" starter panel, and only where its series keep their names.
 *
 * The worker seeds "Error rate by service" with the same `loki-starter` marker and deliberately
 * WITHOUT the key, and a worker rolled out before this migration may already have written that row,
 * so the marker alone would reach it. Rows are therefore matched to their `loki_queries` panel by
 * scope, dashboard and panel id: the starter's title, a `count` aggregation, and a split label equal
 * to the connection's service label. The last condition is what keeps the series names unchanged by
 * per-application series (a panel split by the service label names a series by its split value, as
 * before); a starter created with another label in the "Label that names a service" field now writes
 * `<application> / <value>`, a new name no baseline holds, and a 0 default there would turn every
 * application with errors into a regression on the first runs after deploy.
 */
const ERROR_LINES_PANEL_GUARD = `EXISTS (
             SELECT 1
               FROM public.loki_queries q
               JOIN public.loki_configs lc ON lc.id = q.loki_config_id
              WHERE q.system_under_test_id = c.system_under_test_id
                AND q.test_environment = c.test_environment
                AND q.workload = c.workload
                AND q.application_dashboard_id = c.application_dashboard_id
                AND q.panel_id = c.panel_id
                AND q.panel_title = 'Error lines by service'
                AND q.aggregation = 'count'
                AND q.split_by = lc.service_label)`;

/**
 * Adds `defaultValueIfControlGroupMissing: 0` to the compare config the worker seeded on the Loki
 * "Error lines by service" panel (`config_data.source = 'loki-starter'`).
 *
 * Loki panels now write one series per application. The error lines panel is split by the service
 * label, so its series keep their names, and it is zero-filled: an application with no control row
 * logged no error line in any baseline run, so its first errors should read as a regression against
 * 0 rather than `incomparable`. `seedLokiCompareConfigs` writes the key on new rows of that panel,
 * but its insert is `ON CONFLICT DO NOTHING`, so rows seeded before this version never gain it; this
 * backfill adds it once. "Error rate by service" never gets it (see ERROR_LINES_PANEL_GUARD).
 *
 * Only rows that still carry the seed's marker and have no value of their own: an anomaly-card save
 * rewrites `source` to `metric`/`panel`, so a hand edit is never touched, and a value written
 * through the API is kept. `template_base` (migration 1822) gets the key too wherever it holds the
 * seeded config, because a golden-path template that merged into a seeded row rebuilds
 * `config_data` from that base on every completed run and would drop the key again.
 *
 * `trigger_mark_stale_on_config_update` is held off for the statement, as in 1806 and 1824: no stored
 * verdict was computed with the default, so none of them is stale; the next analysis applies it.
 *
 * **Numbered above 1791**, whose `COMMIT` ends the batch transaction on a fresh install (root
 * CLAUDE.md #64): no SAVEPOINT, and no reliance on the batch to undo a half-done step. The disable,
 * both updates and the enable are one plpgsql block, so an error undoes all four. Same lock
 * discipline as 1824: `ALTER TABLE ... DISABLE TRIGGER` needs SHARE ROW EXCLUSIVE, which queues behind
 * a running ADAPT transaction, so the wait is bounded at 3 s and retried ten times, and the previous
 * `lock_timeout` is restored on both exit paths. Safe to repeat: a second run finds the key present.
 */
export class LokiErrorPanelDefaultValue1842000000000 implements MigrationInterface {
  name = 'LokiErrorPanelDefaultValue1842000000000';

  static readonly SQL = `
  DO $loki_default$
  DECLARE
    attempt int := 0;
    prev_lock_timeout text := current_setting('lock_timeout');
    added_config int;
    added_base int;
  BEGIN
    PERFORM set_config('lock_timeout', '3s', true);
    LOOP
      attempt := attempt + 1;
      BEGIN
        ALTER TABLE public.ds_compare_config DISABLE TRIGGER trigger_mark_stale_on_config_update;
        UPDATE public.ds_compare_config c
           SET config_data = config_data || '{"defaultValueIfControlGroupMissing": 0}'::jsonb
         WHERE jsonb_typeof(config_data) = 'object'
           AND config_data->>'source' = 'loki-starter'
           AND metric_name IS NULL
           AND NOT (config_data ? 'defaultValueIfControlGroupMissing')
           AND ${ERROR_LINES_PANEL_GUARD};
        GET DIAGNOSTICS added_config = ROW_COUNT;
        UPDATE public.ds_compare_config c
           SET template_base = template_base || '{"defaultValueIfControlGroupMissing": 0}'::jsonb
         WHERE jsonb_typeof(template_base) = 'object'
           AND template_base->>'source' = 'loki-starter'
           AND metric_name IS NULL
           AND NOT (template_base ? 'defaultValueIfControlGroupMissing')
           AND ${ERROR_LINES_PANEL_GUARD};
        GET DIAGNOSTICS added_base = ROW_COUNT;
        ALTER TABLE public.ds_compare_config ENABLE TRIGGER trigger_mark_stale_on_config_update;
        PERFORM set_config('lock_timeout', prev_lock_timeout, true);
        RAISE NOTICE 'Loki error panels: defaultValueIfControlGroupMissing 0 added to % config_data and % template_base value(s)',
          added_config, added_base;
        RETURN;
      EXCEPTION WHEN lock_not_available THEN
        IF attempt >= 10 THEN
          PERFORM set_config('lock_timeout', prev_lock_timeout, true);
          RAISE EXCEPTION
            'could not add defaultValueIfControlGroupMissing to the Loki error panels: ds_compare_config stayed locked across % attempts. Find the long-running transaction (pg_stat_activity) and retry the deploy.', attempt;
        END IF;
        PERFORM pg_sleep(3);
      END;
    END LOOP;
  END
  $loki_default$;
`;

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(LokiErrorPanelDefaultValue1842000000000.SQL);
  }

  /**
   * Leaves the key in place: it is what the worker writes on new seeded rows, and an older worker
   * judges the same rows correctly with it (it reads the key since v0.2.97.66).
   */
  public async down(): Promise<void> {}
}
