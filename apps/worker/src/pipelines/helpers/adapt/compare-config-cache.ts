/**
 * Compare Config Cache for ADAPT Pipeline
 *
 * Manages compare configuration caching operations including:
 * - Creating and managing temporary config cache tables
 * - Building SQL for config cache joins with hierarchical fallback
 * - Dynamic statistics selection based on aggregation config
 *
 * This processor is responsible for efficiently looking up compare configurations
 * at different hierarchy levels (metric, panel, dashboard, global, default).
 */

import type { Logger } from 'pino';
import type { EntityManager } from 'typeorm';
import type { CompareConfig } from './types.js';

/**
 * Result of creating a temporary config cache
 */
export interface TempConfigCacheResult {
  /** Number of config entries inserted into temp table */
  entriesInserted: number;
  /** Name of the temporary table created */
  tableName: string;
}

/**
 * Default compare configuration for metrics without specific config
 */
export const DEFAULT_COMPARE_CONFIG: CompareConfig = {
  thresholds: {
    aggregation: 'median',
    iqrThreshold: 2,
    absoluteThreshold: undefined,
    percentageThreshold: 0.15,
  },
  metricClassification: {
    classification: 'unclassified',
    higherIsBetter: null,
  },
  defaultValueIfControlGroupMissing: null,
  ignore: false,
  source: 'default',
};

/**
 * Compare Config Cache
 *
 * Handles creation and management of temporary config cache tables for efficient
 * hierarchical configuration lookup during ADAPT pipeline processing.
 */
export class CompareConfigCache {
  constructor(private logger: Logger) {}

  /**
   * Get the default compare configuration
   */
  getDefaultCompareConfig(): CompareConfig {
    return { ...DEFAULT_COMPARE_CONFIG };
  }

  /**
   * Create a temporary table holding the workload's compare configs, one row per
   * (dashboard, panel, metric), for the with_compare_config CTE in the ADAPT SQL builders
   * (results/sql-builder.ts, results/tracked-results-sql-builder.ts) to join against.
   *
   * Filled with one INSERT ... SELECT straight from `ds_compare_config`: the rows never
   * pass through JS. They used to, keyed as the string `dashboard:panel:metric` and
   * split back on `:`, which cut every metric name containing a colon at that colon
   * (`pod: api (count)`, `api, class: com.example.…`). The truncated name matched nothing, so
   * every metric-level config on such a series was silently ignored and ADAPT fell
   * back to the panel's: the unclassified series-grouping rows lost to a classified
   * panel row and a pod scale-out read as a regression. Keep it in SQL.
   *
   * Where a key has a row for the run's own environment and one for the '' fallback,
   * the run's own wins. The unique indexes allow at most one of each per key.
   *
   * Rows are copied as stored. The Map tested `row.panel_id` for truthiness, so a
   * panel 0 row used to land dashboard-wide; it now applies to panel 0 only, as written.
   */
  async createTempConfigCache(
    manager: EntityManager,
    systemUnderTestId: string,
    testEnvironment: string,
    workload: string,
    tableName = 'temp_config_cache'
  ): Promise<TempConfigCacheResult> {
    await manager.query(`
      CREATE TEMPORARY TABLE IF NOT EXISTS ${tableName} (
        application_dashboard_id uuid,
        panel_id int,
        metric_name text,
        config_data jsonb
      ) ON COMMIT DROP
    `);
    // A second call in the same transaction must not double every row, which would
    // multiply the rows the with_compare_config LEFT JOINs produce.
    await manager.query(`TRUNCATE ${tableName}`);

    const inserted: unknown[] = await manager.query(
      `
      INSERT INTO ${tableName} (application_dashboard_id, panel_id, metric_name, config_data)
      SELECT DISTINCT ON (application_dashboard_id, panel_id, NULLIF(metric_name, ''))
             application_dashboard_id, panel_id, NULLIF(metric_name, ''), config_data
      FROM ds_compare_config
      WHERE system_under_test_id = $1
        AND (test_environment = $2 OR test_environment IS NULL OR test_environment = '')
        AND workload = $3
      ORDER BY application_dashboard_id, panel_id, NULLIF(metric_name, ''),
               (test_environment = $2) DESC NULLS LAST, updated_at DESC, id
      RETURNING 1
    `,
      [systemUnderTestId, testEnvironment, workload]
    );
    const entriesInserted = Array.isArray(inserted) ? inserted.length : 0;

    this.logger.debug(`Created temp config cache table '${tableName}' with ${entriesInserted} entries`);

    return { entriesInserted, tableName };
  }
}
