import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * `trigger_mark_stale_on_config_update` marks a workload's `ds_adapt_results` outdated when its
 * compare config changes. Two defects kept it from doing so:
 *
 * 1. **It fired on UPDATE only.** The first save for a series or panel INSERTs a `ds_compare_config`
 *    row, which changes the config ADAPT applies (from a broader row or its built-in default) just as
 *    an edit does, and left the results looking current.
 * 2. **It compared against a column nothing writes.** The test was
 *    `config_hash_used IS NULL OR config_hash_used != NEW.config_hash`, but `ds_compare_config.config_hash`
 *    is never set by any writer: the hash lives in `config_data->>'config_hash'` (the anomaly card's
 *    save) and is copied from there into `ds_adapt_results.config_hash_used` by
 *    `mark_results_fresh_on_analysis`. `x != NULL` is NULL, so a result computed under a hand-saved
 *    config (which carries a hash) was never marked on a later edit either. Only results with no hash
 *    at all were.
 *
 * The function now reads the hash from `config_data` (falling back to the column), treats "no hash on
 * the new config" as "cannot prove the result is current" and marks it, and fires on INSERT as well.
 * A row stored for the '' environment applies to every environment of the workload (the worker's
 * fallback), so it now reaches results of every environment, where it reached none.
 *
 * DELETE is deliberately not added: `DELETE FROM ds_compare_config WHERE system_under_test_id = $1`
 * runs inside SUT deletion and a per-row trigger there would add an UPDATE per deleted row to a
 * cascade with a history of timeouts (root CLAUDE.md #57). The two deletes that hand a panel back to a
 * template or the defaults mark results themselves: `deleteDsCompareConfig` and the golden-path
 * applier.
 *
 * No SAVEPOINT and no reliance on the batch transaction: this runs above 1791 (apps/api/CLAUDE.md).
 * Both statements are idempotent, so a re-run after a partial batch is safe.
 */
export class MarkStaleOnConfigInsert1846000000000 implements MigrationInterface {
  name = 'MarkStaleOnConfigInsert1846000000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE OR REPLACE FUNCTION public.mark_results_stale_on_config_change() RETURNS trigger
          LANGUAGE plpgsql
          AS $$
      DECLARE
          new_hash text;
      BEGIN
          -- An UPDATE that leaves config_data alone changes nothing ADAPT reads.
          IF TG_OP = 'UPDATE' AND OLD.config_data IS NOT DISTINCT FROM NEW.config_data THEN
              RETURN NEW;
          END IF;

          new_hash := COALESCE(NEW.config_data->>'config_hash', NEW.config_hash);

          UPDATE ds_adapt_results
          SET
              is_stale = true,
              stale_reason = CASE WHEN TG_OP = 'INSERT' THEN 'Configuration added' ELSE 'Configuration updated' END,
              stale_at = NOW()
          WHERE
              EXISTS (
                  SELECT 1 FROM test_runs tr
                  WHERE tr.test_run_id = ds_adapt_results.test_run_id
                  AND tr.system_under_test_id = NEW.system_under_test_id
                  AND (NEW.test_environment = '' OR tr.test_environment = NEW.test_environment)
                  AND tr.workload = NEW.workload
              )
              AND application_dashboard_id = NEW.application_dashboard_id
              AND panel_id = NEW.panel_id
              AND (NEW.metric_name IS NULL OR metric_name = NEW.metric_name)
              -- A result computed under exactly this config is current; anything else, including a
              -- result or a config without a hash, cannot be shown to be.
              AND (new_hash IS NULL OR config_hash_used IS DISTINCT FROM new_hash)
              AND is_stale = false;

          RETURN NEW;
      END;
      $$;
    `);
    await queryRunner.query(`DROP TRIGGER IF EXISTS trigger_mark_stale_on_config_update ON public.ds_compare_config`);
    await queryRunner.query(`
      CREATE TRIGGER trigger_mark_stale_on_config_update
          AFTER INSERT OR UPDATE ON public.ds_compare_config
          FOR EACH ROW EXECUTE FUNCTION public.mark_results_stale_on_config_change()
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE OR REPLACE FUNCTION public.mark_results_stale_on_config_change() RETURNS trigger
          LANGUAGE plpgsql
          AS $$
      BEGIN
          IF OLD.config_data IS NOT DISTINCT FROM NEW.config_data THEN
              RETURN NEW;
          END IF;

          UPDATE ds_adapt_results
          SET
              is_stale = true,
              stale_reason = 'Configuration updated',
              stale_at = NOW()
          WHERE
              EXISTS (
                  SELECT 1 FROM test_runs tr
                  WHERE tr.test_run_id = ds_adapt_results.test_run_id
                  AND tr.system_under_test_id = NEW.system_under_test_id
                  AND tr.test_environment = NEW.test_environment
                  AND tr.workload = NEW.workload
              )
              AND application_dashboard_id = NEW.application_dashboard_id
              AND panel_id = NEW.panel_id
              AND (
                  (NEW.metric_name IS NULL) OR
                  (metric_name = NEW.metric_name)
              )
              AND (
                  config_hash_used IS NULL OR
                  config_hash_used != NEW.config_hash
              )
              AND is_stale = false;

          RETURN NEW;
      END;
      $$;
    `);
    await queryRunner.query(`DROP TRIGGER IF EXISTS trigger_mark_stale_on_config_update ON public.ds_compare_config`);
    await queryRunner.query(`
      CREATE TRIGGER trigger_mark_stale_on_config_update
          AFTER UPDATE ON public.ds_compare_config
          FOR EACH ROW EXECUTE FUNCTION public.mark_results_stale_on_config_change()
    `);
  }
}
