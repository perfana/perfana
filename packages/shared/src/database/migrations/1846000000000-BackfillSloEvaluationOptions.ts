import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Copies **Average All Values** and **Use Default If No Data** from a benchmark's `configuration`
 * into the columns the worker evaluates with.
 *
 * Until this version the system page's Add and Edit SLO dialogs sent those options only inside
 * `configuration` (`averageAll`, `validateWithDefaultIfNoData`, `validateWithDefaultIfNoDataValue`),
 * while `BenchmarkMutationService.create` hard-coded `average_all = false` and
 * `validate_with_default_if_no_data = false` and `update` never wrote them. `BenchmarkMatcher`,
 * `DataAggregator` and `RequirementChecker` read only the columns, so both options were shown,
 * stored and never applied. The API now writes the columns; this brings existing rows in line
 * with what their users ticked.
 *
 * Which rows:
 * - **A JSON key of the right type.** `averageAll` / `validateWithDefaultIfNoData` must be a JSON
 *   boolean, the value a JSON number (or `null`). A missing key is left alone: the row never
 *   said anything, and the column default is what it has always been judged by.
 * - **Not provisioned from a profile** (`generic_check_id IS NULL`). grafana-sync writes those
 *   columns straight from the profile SLO and leaves the keys out of `configuration`; a key on
 *   such a row can only have come from the SUT edit dialog, which read it from the JSON (absent,
 *   so `false`) rather than from the column, so its value says nothing about what was intended.
 * - **Only where the JSON and the column disagree**, so a second run changes nothing.
 * - **"Use default" is switched on only with a value.** `DataAggregator` back-fills
 *   `validate_with_default_if_no_data_value || 0.0`, so turning it on with no value would invent
 *   a 0 the user never entered (the dialog refused that, but the JSON was never validated).
 *
 * `exclude_ramp_up_time` is deliberately not copied: for a metric SLO it has never had an effect,
 * because `ds_metric_statistics` holds `ramp_up = false` rows only, and the dialogs no longer offer
 * it.
 *
 * Each row is updated in its own `BEGIN ... EXCEPTION` block (an implicit subtransaction, legal
 * with or without the batch transaction — this is numbered above 1791, root CLAUDE.md #64, so no
 * SAVEPOINT). Two failures are expected and skipped rather than fatal:
 * - `unique_violation`: `average_all` is a column of `uq_benchmarks_active_metric_target`
 *   (migration 1812), so correcting it can make an enabled SLO identical to another one on the
 *   same panel. That row keeps its current column, as it would get a 409 if saved through the API.
 * - `raise_exception`: `validate_benchmark_configuration_trigger` refuses an UPDATE of an old row
 *   whose `configuration` lacks a key it now requires.
 * Each skip is reported with a NOTICE naming the benchmark.
 *
 * `benchmarks` is `FORCE ROW LEVEL SECURITY`: a migration login without superuser or `BYPASSRLS`
 * sees no rows and this updates nothing (the same constraint 1812 documents). Nothing fails then;
 * the rows are corrected on their next save.
 *
 * `down()` is a no-op: the previous column values are not recorded, and the rows now say what
 * their dialogs showed.
 */
export class BackfillSloEvaluationOptions1846000000000 implements MigrationInterface {
  name = 'BackfillSloEvaluationOptions1846000000000';

  static readonly SQL = `
  DO $slo_options$
  DECLARE
    r record;
    prev_lock_timeout text := current_setting('lock_timeout');
    updated int := 0;
    skipped int := 0;
  BEGIN
    PERFORM set_config('lock_timeout', '3s', true);
    FOR r IN
      SELECT b.id,
             CASE WHEN jsonb_typeof(b.configuration->'averageAll') = 'boolean'
                  THEN (b.configuration->>'averageAll')::boolean END AS avg_all,
             CASE WHEN jsonb_typeof(b.configuration->'validateWithDefaultIfNoData') = 'boolean'
                  THEN (b.configuration->>'validateWithDefaultIfNoData')::boolean END AS use_default,
             CASE WHEN jsonb_typeof(b.configuration->'validateWithDefaultIfNoDataValue') = 'number'
                  THEN (b.configuration->>'validateWithDefaultIfNoDataValue')::numeric END AS default_value
        FROM public.benchmarks b
       WHERE b.generic_check_id IS NULL
         AND COALESCE(b.benchmark_type, 'metric') = 'metric'
         AND jsonb_typeof(b.configuration) = 'object'
         AND (b.configuration ? 'averageAll' OR b.configuration ? 'validateWithDefaultIfNoData')
    LOOP
      -- Only "use default" switched on with no value is unusable; the value alone is kept as is.
      IF r.use_default IS TRUE AND r.default_value IS NULL THEN
        r.use_default := NULL;
      END IF;
      CONTINUE WHEN r.avg_all IS NULL AND r.use_default IS NULL;
      BEGIN
        UPDATE public.benchmarks b
           SET average_all = COALESCE(r.avg_all, b.average_all),
               validate_with_default_if_no_data = COALESCE(r.use_default, b.validate_with_default_if_no_data),
               validate_with_default_if_no_data_value = CASE
                 WHEN r.use_default IS TRUE THEN r.default_value
                 ELSE b.validate_with_default_if_no_data_value END
         WHERE b.id = r.id
           AND (b.average_all IS DISTINCT FROM COALESCE(r.avg_all, b.average_all)
             OR b.validate_with_default_if_no_data IS DISTINCT FROM COALESCE(r.use_default, b.validate_with_default_if_no_data)
             OR (r.use_default IS TRUE
                 AND b.validate_with_default_if_no_data_value IS DISTINCT FROM r.default_value));
        IF FOUND THEN updated := updated + 1; END IF;
      EXCEPTION
        WHEN unique_violation OR raise_exception THEN
          skipped := skipped + 1;
          RAISE NOTICE 'Benchmark %: evaluation options left as stored (%)', r.id, SQLERRM;
      END;
    END LOOP;
    PERFORM set_config('lock_timeout', prev_lock_timeout, true);
    RAISE NOTICE 'SLO evaluation options: % benchmark(s) updated from configuration, % skipped', updated, skipped;
  END
  $slo_options$;`;

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(BackfillSloEvaluationOptions1846000000000.SQL);
  }

  public async down(): Promise<void> {
    // Nothing to restore: the previous column values were not recorded.
  }
}
