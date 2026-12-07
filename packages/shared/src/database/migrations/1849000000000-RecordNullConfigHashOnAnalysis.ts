import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * The hash a result was computed under could outlive its config.
 *
 * `mark_results_fresh_on_analysis` (BEFORE INSERT OR UPDATE on `ds_adapt_results`) set
 * `config_hash_used` only when the new `compare_config` carried a hash, and otherwise kept the old one.
 * After **Revert to template / defaults** (v0.2.97.138), a re-analysis under the template or ADAPT's
 * defaults (no hash) kept the reverted config's hash. Saving the same settings again then matched it in
 * `mark_results_stale_on_config_change` (1848), and the result read as current although it was computed
 * without those settings. A real analysis now records the hash of the config it used, NULL when that
 * config has none. NULL is the safe direction: the stale check treats it as "not computed under the new
 * config" and marks.
 *
 * Nothing is backfilled: a result that already kept a reverted config's hash keeps it until its next
 * real analysis (TODOS.md).
 *
 * No SAVEPOINT and no reliance on the batch transaction: this runs above 1791 (apps/api/CLAUDE.md).
 * `CREATE OR REPLACE` is idempotent and keeps the trigger and grants.
 */
const FRESH_ON_ANALYSIS_UP = `
  CREATE OR REPLACE FUNCTION public.mark_results_fresh_on_analysis() RETURNS trigger
      LANGUAGE plpgsql
      AS $$
  BEGIN
    -- Only a real analysis update (statistics or config changed) marks the result fresh.
    IF (TG_OP = 'INSERT') OR
       (TG_OP = 'UPDATE' AND (
         OLD.mean IS DISTINCT FROM NEW.mean OR
         OLD.median IS DISTINCT FROM NEW.median OR
         OLD.conclusion IS DISTINCT FROM NEW.conclusion OR
         OLD.compare_config IS DISTINCT FROM NEW.compare_config
       )) THEN
      NEW.is_stale = false;
      NEW.stale_reason = null;
      NEW.stale_at = null;
      -- The hash of the config this analysis used, NULL when it has none: never the previous one.
      NEW.config_hash_used = NEW.compare_config->>'config_hash';
      RETURN NEW;
    END IF;

    -- Any other update (a stale mark, say) keeps the hash it had.
    IF NEW.config_hash_used IS NULL AND OLD.config_hash_used IS NOT NULL THEN
      NEW.config_hash_used = OLD.config_hash_used;
    END IF;

    RETURN NEW;
  END;
  $$;
`;
const FRESH_ON_ANALYSIS_DOWN = `
  CREATE OR REPLACE FUNCTION public.mark_results_fresh_on_analysis() RETURNS trigger
      LANGUAGE plpgsql
      AS $$
  BEGIN
    IF (TG_OP = 'INSERT') OR
       (TG_OP = 'UPDATE' AND (
         OLD.mean IS DISTINCT FROM NEW.mean OR
         OLD.median IS DISTINCT FROM NEW.median OR
         OLD.conclusion IS DISTINCT FROM NEW.conclusion OR
         OLD.compare_config IS DISTINCT FROM NEW.compare_config
       )) THEN
      NEW.is_stale = false;
      NEW.stale_reason = null;
      NEW.stale_at = null;
      IF NEW.compare_config ? 'config_hash' THEN
        NEW.config_hash_used = NEW.compare_config->>'config_hash';
      END IF;
    END IF;

    IF NEW.config_hash_used IS NULL AND OLD.config_hash_used IS NOT NULL THEN
      NEW.config_hash_used = OLD.config_hash_used;
    END IF;

    RETURN NEW;
  END;
  $$;
`;

export class RecordNullConfigHashOnAnalysis1849000000000 implements MigrationInterface {
  name = 'RecordNullConfigHashOnAnalysis1849000000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(FRESH_ON_ANALYSIS_UP);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(FRESH_ON_ANALYSIS_DOWN);
  }
}
