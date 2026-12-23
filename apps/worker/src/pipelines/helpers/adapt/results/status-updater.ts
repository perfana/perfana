/**
 * Status Updater for ADAPT Pipeline
 *
 * Handles final status updates and conclusion tracking for test runs
 * after ADAPT processing is complete.
 */

import type { Logger } from 'pino';
import type { EntityManager } from 'typeorm';

/**
 * Status Updater for ADAPT results
 *
 * Manages final status updates, conclusion generation logging,
 * and test run status consolidation after ADAPT analysis.
 */
export class AdaptStatusUpdater {
  constructor(private logger: Logger) {}

  /**
   * Update final test run status after ADAPT processing
   *
   * Updates:
   * - evaluatingAdapt status to 'COMPLETED'
   * - adaptTestRunOK based on conclusion (true if not REGRESSION, always true for BASELINE mode)
   * - overall result (true only when both meetsRequirement AND adaptTestRunOK are true;
   *   null when the run has no SLOs and ADAPT could not judge it)
   *
   * @param manager - TypeORM entity manager for transactional operations
   * @param testRunIds - Test run IDs to update status for
   */
  async updateFinalStatus(manager: EntityManager, testRunIds: string[]): Promise<void> {
    const placeholders = testRunIds.map((_: unknown, i: number) => `$${i + 1}`).join(', ');

    // Update evaluation status and consolidated result based on conclusions
    await manager.query(
      `
      UPDATE test_runs
      SET
          status = jsonb_set(
              COALESCE(status, '{}'),
              '{evaluatingAdapt}',
              '"COMPLETED"'
          ),
          consolidated_result = jsonb_set(
              jsonb_set(
                  COALESCE(consolidated_result, '{}'),
                  '{adaptTestRunOK}',
                  CASE
                      -- For BASELINE mode: Always true per specification
                      WHEN COALESCE((adapt_config->>'mode'), 'COMPARISON') = 'BASELINE' THEN 'true'::jsonb
                      -- Otherwise: true if conclusion != 'REGRESSION'
                      ELSE CASE
                          WHEN EXISTS (
                              SELECT 1 FROM ds_adapt_conclusion dac
                              WHERE dac.test_run_id = test_runs.test_run_id
                              AND dac.conclusion = 'REGRESSION'
                          ) THEN 'false'::jsonb
                          ELSE 'true'::jsonb
                      END
                  END
              ),
              '{overall}',
              CASE
                  -- No SLO verdict: ADAPT decides alone, and only if it could have failed the
                  -- run. JSON null means nothing judged it, which the UI shows as a gray dash.
                  WHEN consolidated_result->>'meetsRequirement' IS NULL THEN
                      CASE
                          -- BASELINE mode never fails a run, so it does not pass one either
                          WHEN COALESCE((adapt_config->>'mode'), 'COMPARISON') = 'BASELINE' THEN 'null'::jsonb
                          -- Nor does ADAPT when the workload says it must not fail runs, unless
                          -- the user confirmed the regression
                          WHEN adapt_config->>'failTestRun' = 'false'
                              AND COALESCE((adapt_config->>'differencesAccepted'), 'TBD') != 'DENIED' THEN 'null'::jsonb
                          -- The user accepted the differences
                          WHEN COALESCE((adapt_config->>'differencesAccepted'), 'TBD') = 'ACCEPTED'
                              AND status->>'evaluatingChecks' = 'NOT_CONFIGURED' THEN 'true'::jsonb
                          ELSE COALESCE((
                              SELECT CASE
                                  WHEN dac.conclusion = 'REGRESSION' THEN 'false'::jsonb
                                  -- PASSED also covers a run whose every metric was incomparable
                                  -- and says nothing about SLOs that failed to evaluate
                                  WHEN dac.conclusion = 'PASSED'
                                      AND status->>'evaluatingChecks' = 'NOT_CONFIGURED'
                                      AND COALESCE((dac.details->>'totalResults')::int, 0)
                                        > COALESCE((dac.details->>'incomparableCount')::int, 0)
                                  THEN 'true'::jsonb
                              END
                              FROM ds_adapt_conclusion dac
                              WHERE dac.test_run_id = test_runs.test_run_id
                              LIMIT 1
                          ), 'null'::jsonb)
                      END
                  -- Only preserve overall when user explicitly accepted (ACCEPTED).
                  -- For TBD (pending) and DENIED (confirmed regression), always recalculate
                  -- so that adaptTestRunOK=false is reflected in overall.
                  WHEN COALESCE((adapt_config->>'differencesAccepted'), 'TBD') = 'ACCEPTED' THEN
                      -- User explicitly accepted differences: lock overall as-is
                      COALESCE(consolidated_result->'overall', 'null'::jsonb)
                  ELSE
                      -- TBD or DENIED: recalculate overall from current ADAPT findings
                      -- overall requires BOTH meetsRequirement AND adaptTestRunOK
                      CASE WHEN
                          COALESCE((COALESCE(consolidated_result, '{}'::jsonb)->>'meetsRequirement')::boolean, true) AND
                          -- Check the adaptTestRunOK value we just set above
                          CASE
                              -- For BASELINE mode: Always true per specification
                              WHEN COALESCE((adapt_config->>'mode'), 'COMPARISON') = 'BASELINE' THEN true
                              -- Reported, but not counted, unless the user confirmed the regression
                              WHEN adapt_config->>'failTestRun' = 'false'
                                  AND COALESCE((adapt_config->>'differencesAccepted'), 'TBD') != 'DENIED' THEN true
                              -- Otherwise: true if conclusion != 'REGRESSION'
                              ELSE NOT EXISTS (
                                  SELECT 1 FROM ds_adapt_conclusion dac
                                  WHERE dac.test_run_id = test_runs.test_run_id
                                  AND dac.conclusion = 'REGRESSION'
                              )
                          END
                      THEN 'true'::jsonb ELSE 'false'::jsonb END
              END
          ),
          updated_at = NOW()
      WHERE test_run_id IN (${placeholders})
    `,
      testRunIds
    );

    this.logger.info(`Updated final status for ${testRunIds.length} test runs`);
  }

  /**
   * Log tracked regression processing results
   *
   * Fetches and logs details about tracked regressions found during
   * conclusion generation for debugging and monitoring purposes.
   *
   * @param manager - TypeORM entity manager for query execution
   * @param testRunIds - Test run IDs to check for tracked regressions
   */
  async logTrackedRegressionResults(manager: EntityManager, testRunIds: string[]): Promise<void> {
    const trackedRegResults = await manager.query(
      `
      SELECT
        test_run_id,
        COALESCE(array_length(tracked_regressions, 1), 0) as tracked_count,
        (details->>'trackedRegressionCount')::int as details_tracked_count,
        conclusion
      FROM ds_adapt_conclusion
      WHERE test_run_id = ANY($1)
      AND tracked_regressions IS NOT NULL
      AND array_length(tracked_regressions, 1) > 0
    `,
      [testRunIds]
    );

    if (trackedRegResults.length > 0) {
      this.logger.info(
        `Tracked regression processing found ${trackedRegResults.length} test run(s) with historical regressions:`
      );
      trackedRegResults.forEach((row: { test_run_id: string; tracked_count: number; conclusion: string }) => {
        this.logger.info(
          `  - Test run ${row.test_run_id}: ${row.tracked_count} tracked regression(s) (conclusion: ${row.conclusion})`
        );
      });
    } else {
      this.logger.info(`Tracked regression processing: No historical regressions found for any test run`);
    }
  }
}
