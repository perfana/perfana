import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * The time range a Trends preset was saved with, so the Trends card restores it on apply and the
 * Custom Graphs report section draws the preset's trend over that window instead of the last
 * N runs. Unit and value mirror the card's option (`days` / `months` with a count, or `custom`
 * with absolute dates), so a relative range keeps ending at the viewed run.
 *
 * All four columns are NULL on every preset saved before this migration: those keep the
 * report's run-count window, so nothing already saved changes.
 *
 * **Numbered above 1791** (root CLAUDE.md #64): no SAVEPOINT, no COMMIT, idempotent.
 */
export class AddTimeRangeToTrendsPresets1860000000000 implements MigrationInterface {
  name = 'AddTimeRangeToTrendsPresets1860000000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE public.trends_filter_presets
        ADD COLUMN IF NOT EXISTS time_range_unit character varying(10),
        ADD COLUMN IF NOT EXISTS time_range_value integer,
        ADD COLUMN IF NOT EXISTS time_range_from timestamp with time zone,
        ADD COLUMN IF NOT EXISTS time_range_to timestamp with time zone;
    `);
    await queryRunner.query(`
      DO $time_range$
      BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_trends_filter_presets_time_range') THEN
          ALTER TABLE public.trends_filter_presets ADD CONSTRAINT chk_trends_filter_presets_time_range CHECK (
            time_range_unit IS NULL
            OR (time_range_unit IN ('days', 'months') AND time_range_value >= 1 AND time_range_from IS NULL AND time_range_to IS NULL)
            OR (time_range_unit = 'custom' AND time_range_from IS NOT NULL AND time_range_to IS NOT NULL AND time_range_from <= time_range_to AND time_range_value IS NULL)
          );
        END IF;
      END
      $time_range$;
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE public.trends_filter_presets DROP CONSTRAINT IF EXISTS chk_trends_filter_presets_time_range`);
    await queryRunner.query(`
      ALTER TABLE public.trends_filter_presets
        DROP COLUMN IF EXISTS time_range_to,
        DROP COLUMN IF EXISTS time_range_from,
        DROP COLUMN IF EXISTS time_range_value,
        DROP COLUMN IF EXISTS time_range_unit;
    `);
  }
}
