/**
 * ADAPT Pipeline Validator
 *
 * Handles input validation and pre-processing validation for the ADAPT
 * (Automated Detection of Anomalies in Performance Tests) pipeline.
 *
 * Responsibilities:
 * - Input validation and parsing
 * - Test run existence and processability checks
 * - Changepoint detection
 * - Empty control group detection
 * - Evaluation status management
 */

import type { Logger } from 'pino';
import type { EntityManager } from 'typeorm';
import type { AdaptInput } from './types.js';

/**
 * Result of input validation
 */
export interface InputValidationResult {
  valid: boolean;
  input?: AdaptInput;
  error?: string;
}

/**
 * Result of pre-processing validation
 */
export interface PreProcessingValidationResult {
  /** Test runs that have changepoints and should be excluded */
  changepoints: string[];
  /** Test runs where ramp-up exceeds duration — no steady-state data */
  tooShortTestRuns: string[];
  /** Test runs with empty control groups that should be excluded */
  emptyControlGroups: string[];
  /** Test runs that can be processed (after filtering) */
  processableTestRuns: string[];
}

export class AdaptValidator {
  constructor(private logger: Logger) {}

  /**
   * Validate pipeline input structure and types
   *
   * @param input - Unknown input to validate
   * @returns Validation result with parsed input if valid
   */
  validateInput(input: unknown): InputValidationResult {
    if (!input || typeof input !== 'object') {
      return {
        valid: false,
        error: 'Invalid input: expected an object',
      };
    }

    const typedInput = input as Record<string, unknown>;

    // Validate testRunIds
    if (!Array.isArray(typedInput.testRunIds)) {
      return {
        valid: false,
        error: 'Invalid input: testRunIds must be an array',
      };
    }

    if (typedInput.testRunIds.length === 0) {
      return {
        valid: false,
        error: 'Invalid input: testRunIds cannot be empty',
      };
    }

    if (!typedInput.testRunIds.every((id: unknown) => typeof id === 'string')) {
      return {
        valid: false,
        error: 'Invalid input: all testRunIds must be strings',
      };
    }

    // Parse and return validated input with defaults
    const validatedInput: AdaptInput = {
      testRunIds: typedInput.testRunIds as string[],
      updateControlGroup: typedInput.updateControlGroup !== false,
      updateControlStatistics: typedInput.updateControlStatistics !== false,
      updateResults: typedInput.updateResults !== false,
      updateConclusion: typedInput.updateConclusion !== false,
      updateTrackedResults: typedInput.updateTrackedResults !== false,
      applicationDashboardId: typedInput.applicationDashboardId as string | undefined,
      panelId: typedInput.panelId as number | undefined,
      metricName: typedInput.metricName as string | undefined,
    };

    return {
      valid: true,
      input: validatedInput,
    };
  }

  /**
   * Update evaluation status for test runs
   *
   * @param manager - TypeORM entity manager for transactional operations
   * @param testRunIds - Test run IDs to update
   * @param status - Status to set (e.g., 'IN_PROGRESS', 'COMPLETED', 'FAILED')
   */
  async updateEvaluationStatus(
    manager: EntityManager,
    testRunIds: string[],
    status: string
  ): Promise<void> {
    if (testRunIds.length === 0) {
      return;
    }

    const placeholders = testRunIds.map((_: string, i: number) => `$${i + 1}`).join(', ');

    await manager.query(
      `
      UPDATE test_runs
      SET status = jsonb_set(
          COALESCE(status, '{}'),
          '{evaluatingAdapt}',
          $${testRunIds.length + 1}::jsonb
      ), updated_at = NOW()
      WHERE test_run_id IN (${placeholders})
    `,
      [...testRunIds, JSON.stringify(status)]
    );

    this.logger.debug(`Updated evaluation status to ${status} for ${testRunIds.length} test runs`);
  }

  /**
   * Check for changepoints in the given test runs
   *
   * Test runs with changepoints are excluded from ADAPT processing because
   * they represent baseline shifts that invalidate control group comparisons.
   *
   * @param manager - TypeORM entity manager for transactional operations
   * @param testRunIds - Test run IDs to check
   * @returns Array of test run IDs that have changepoints
   */
  async checkForChangepoints(
    manager: EntityManager,
    testRunIds: string[]
  ): Promise<string[]> {
    if (testRunIds.length === 0) {
      return [];
    }

    const placeholders = testRunIds.map((_: string, i: number) => `$${i + 1}`).join(', ');

    // Query ds_change_points table to find changepoints
    const result = await manager.query(
      `
      SELECT DISTINCT cp.test_run_id
      FROM ds_change_points cp
      WHERE cp.test_run_id IN (${placeholders})
    `,
      testRunIds
    );

    const changepoints = result.map((row: { test_run_id: string }) => row.test_run_id);

    if (changepoints.length > 0) {
      // Update status to NO_BASELINES_FOUND for changepoint test runs
      const changepointPlaceholders = changepoints.map((_: string, i: number) => `$${i + 1}`).join(', ');
      await manager.query(
        `
        UPDATE test_runs
        SET status = jsonb_set(
            COALESCE(status, '{}'),
            '{evaluatingAdapt}',
            '"NO_BASELINES_FOUND"'
        )
        WHERE test_run_id IN (${changepointPlaceholders})
      `,
        changepoints
      );

      this.logger.info(
        `Found ${changepoints.length} changepoint test runs (set to NO_BASELINES_FOUND): ${changepoints.join(', ')}`
      );
    }

    return changepoints;
  }

  /**
   * Check for test runs where ramp-up time exceeds actual duration.
   *
   * These runs have no steady-state window for analysis. They must be caught
   * before `checkEmptyControlGroups` because the placeholder metric statistics
   * written for them (mean=0, metric_name='default') would otherwise trigger
   * the empty-control-group path and produce a misleading message blaming the
   * baseline runs instead of the current run being too short.
   */
  async checkTooShortTestRuns(
    manager: EntityManager,
    testRunIds: string[]
  ): Promise<string[]> {
    if (testRunIds.length === 0) {
      return [];
    }

    const placeholders = testRunIds.map((_: string, i: number) => `$${i + 1}`).join(', ');

    const result = await manager.query(
      `
      SELECT test_run_id
      FROM test_runs
      WHERE test_run_id IN (${placeholders})
        AND ramp_up IS NOT NULL
        AND duration IS NOT NULL
        AND ramp_up >= duration
    `,
      testRunIds
    );

    const tooShort = result.map((row: { test_run_id: string }) => row.test_run_id);

    if (tooShort.length > 0) {
      const tooShortPlaceholders = tooShort.map((_: string, i: number) => `$${i + 1}`).join(', ');
      await manager.query(
        `
        UPDATE test_runs
        SET status = jsonb_set(
            COALESCE(status, '{}'),
            '{evaluatingAdapt}',
            '"NO_BASELINES_FOUND"'
        ),
        updated_at = NOW()
        WHERE test_run_id IN (${tooShortPlaceholders})
      `,
        tooShort
      );

      this.logger.info(
        `Found ${tooShort.length} test run(s) with ramp-up >= duration (set to NO_BASELINES_FOUND): ${tooShort.join(', ')}`
      );
    }

    return tooShort;
  }

  /**
   * Check for test runs with empty control groups
   *
   * Test runs without control group statistics cannot be compared and are
   * excluded from ADAPT processing.
   *
   * @param manager - TypeORM entity manager for transactional operations
   * @param testRunIds - Test run IDs to check
   * @returns Array of test run IDs with empty control groups
   */
  async checkEmptyControlGroups(
    manager: EntityManager,
    testRunIds: string[]
  ): Promise<string[]> {
    if (testRunIds.length === 0) {
      return [];
    }

    const placeholders = testRunIds.map((_: string, i: number) => `$${i + 1}`).join(', ');

    const result = await manager.query(
      `
      SELECT DISTINCT ms.test_run_id
      FROM ds_metric_statistics ms
      LEFT JOIN ds_control_group_statistics cgs ON (
          cgs.control_group_id = ms.test_run_id AND  -- Assumes testRunId equals controlGroupId
          cgs.metrics_source_id IS NOT DISTINCT FROM ms.metrics_source_id AND
          cgs.panel_id = ms.panel_id AND
          cgs.metric_name = ms.metric_name
      )
      WHERE ms.test_run_id IN (${placeholders})
        -- One IN over a UNION rather than an OR of two INs: an OR of subqueries blocks
        -- semi-join pullup and is re-evaluated per row. See buildValidDashboardFilterSQL.
        AND ms.application_dashboard_id IN (
          SELECT id FROM application_dashboards
          UNION
          SELECT application_dashboard_id FROM dynatrace_queries
          WHERE application_dashboard_id IS NOT NULL
        )
      GROUP BY ms.test_run_id
      HAVING count(cgs.control_group_id) = 0
    `,
      testRunIds
    );

    const emptyControlGroups = result.map((row: { test_run_id: string }) => row.test_run_id);

    if (emptyControlGroups.length > 0) {
      // Update status to NO_BASELINES_FOUND for these test runs
      const emptyPlaceholders = emptyControlGroups.map((_: string, i: number) => `$${i + 1}`).join(', ');
      await manager.query(
        `
        UPDATE test_runs
        SET status = jsonb_set(
            COALESCE(status, '{}'),
            '{evaluatingAdapt}',
            '"NO_BASELINES_FOUND"'
        )
        WHERE test_run_id IN (${emptyPlaceholders})
      `,
        emptyControlGroups
      );

      this.logger.warn(
        `Found ${emptyControlGroups.length} test runs with empty control groups: ${emptyControlGroups.join(', ')}`
      );
    }

    return emptyControlGroups;
  }

  /**
   * Perform full pre-processing validation
   *
   * Runs all validation checks and returns the set of processable test runs.
   *
   * @param manager - TypeORM entity manager for transactional operations
   * @param testRunIds - Test run IDs to validate
   * @returns Validation result with changepoints, empty control groups, and processable test runs
   */
  async runPreProcessingValidation(
    manager: EntityManager,
    testRunIds: string[]
  ): Promise<PreProcessingValidationResult> {
    // Check for changepoints
    const changepoints = await this.checkForChangepoints(manager, testRunIds);
    const nonChangepointTestRuns = testRunIds.filter((id) => !changepoints.includes(id));

    // Detect test runs whose ramp-up exceeds their duration before the empty-control-group
    // check, which would otherwise misattribute the failure to the baseline runs.
    const tooShortTestRuns = await this.checkTooShortTestRuns(manager, nonChangepointTestRuns);
    const candidateTestRuns = nonChangepointTestRuns.filter((id) => !tooShortTestRuns.includes(id));

    // Check for empty control groups
    const emptyControlGroups = await this.checkEmptyControlGroups(manager, candidateTestRuns);
    const processableTestRuns = candidateTestRuns.filter((id) => !emptyControlGroups.includes(id));

    return {
      changepoints,
      tooShortTestRuns,
      emptyControlGroups,
      processableTestRuns,
    };
  }

  /**
   * Write ds_adapt_conclusion rows for test runs excluded during pre-processing.
   *
   * When all test runs are filtered out (changepoints or empty control groups) the
   * pipeline exits early without generating conclusions. This method fills that gap
   * with an INSUFFICIENT_DATA conclusion so the UI can surface a clear explanation
   * instead of an empty card.
   */
  async writeExclusionConclusions(
    manager: EntityManager,
    changepoints: string[],
    tooShortTestRuns: string[],
    emptyControlGroups: string[],
  ): Promise<void> {
    const allExcluded = [...changepoints, ...tooShortTestRuns, ...emptyControlGroups];
    if (allExcluded.length === 0) { return; }

    // Fetch org/team and timing info for all excluded runs
    const idPlaceholders = allExcluded.map((_: string, i: number) => `$${i + 1}`).join(', ');
    const testRunRows = await manager.query(
      `SELECT test_run_id, organization_id, team_id, ramp_up, duration FROM test_runs WHERE test_run_id IN (${idPlaceholders})`,
      allExcluded
    );
    const infoMap = new Map<string, { organization_id: string | null; team_id: string | null; ramp_up: number | null; duration: number | null }>(
      testRunRows.map((r: { test_run_id: string; organization_id: string | null; team_id: string | null; ramp_up: number | null; duration: number | null }) => [
        r.test_run_id,
        { organization_id: r.organization_id, team_id: r.team_id, ramp_up: r.ramp_up, duration: r.duration },
      ])
    );

    // Fetch control run lists for empty-control-group cases
    const controlRunMap = new Map<string, string[]>();
    // Count baseline stats per control group to distinguish "no metrics_source match"
    // (baseline has data but under a different source — e.g. scenario/workload naming
    // differs between ingestion paths) from "baseline too short/aborted" (no data at all).
    const statCountMap = new Map<string, number>();
    // Count per-run metric statistics for the control runs to distinguish
    // "the baseline aggregation failed" (#552 — baseline has stats, the pooled
    // control-group aggregation timed out) from "baseline too short/aborted".
    const metricStatCountMap = new Map<string, number>();
    if (emptyControlGroups.length > 0) {
      const cgPlaceholders = emptyControlGroups.map((_: string, i: number) => `$${i + 1}`).join(', ');
      const cgRows = await manager.query(
        `SELECT control_group_id, test_runs FROM ds_control_groups WHERE control_group_id IN (${cgPlaceholders})`,
        emptyControlGroups
      );
      for (const row of cgRows) {
        controlRunMap.set(row.control_group_id, row.test_runs ?? []);
      }
      const statRows = await manager.query(
        `SELECT control_group_id, COUNT(*)::int AS stat_count
         FROM ds_control_group_statistics
         WHERE control_group_id IN (${cgPlaceholders})
         GROUP BY control_group_id`,
        emptyControlGroups
      );
      for (const row of statRows) {
        statCountMap.set(row.control_group_id, row.stat_count);
      }
      const metricStatRows = await manager.query(
        `SELECT cg.control_group_id, COUNT(*)::int AS metric_stat_count
         FROM ds_control_groups cg
         JOIN ds_metric_statistics ms ON ms.test_run_id = ANY(cg.test_runs)
         WHERE cg.control_group_id IN (${cgPlaceholders})
         GROUP BY cg.control_group_id`,
        emptyControlGroups
      );
      for (const row of metricStatRows) {
        metricStatCountMap.set(row.control_group_id, row.metric_stat_count);
      }
    }

    for (const testRunId of allExcluded) {
      const info = infoMap.get(testRunId);
      const isChangepoint = changepoints.includes(testRunId);
      const isTooShort = tooShortTestRuns.includes(testRunId);

      // `cause` is the machine-readable counterpart of `message`. The UI keys the
      // "Recalculate baseline statistics" action off `baseline-aggregation-failed`
      // so the action only appears where it can actually help (#552); the other
      // causes have no remedy the user can trigger from this run.
      let cause:
        | 'changepoint'
        | 'run-too-short'
        | 'metrics-source-mismatch'
        | 'baseline-aggregation-failed'
        | 'baseline-insufficient-data';
      let message: string;
      let controlRunsForRemedy: string[] = [];
      if (isChangepoint) {
        cause = 'changepoint';
        message =
          'This test run is a changepoint — a new baseline was established. ' +
          'Anomaly detection starts fresh from this run.';
      } else if (isTooShort) {
        cause = 'run-too-short';
        if (info?.ramp_up !== null && info?.ramp_up !== undefined && info?.duration !== null && info?.duration !== undefined) {
          message =
            `This test run is too short to analyze — the analysis start offset (${info.ramp_up}s ramp-up) ` +
            `exceeds the test duration (${info.duration}s). No steady-state data was available for comparison. ` +
            'Run a full-duration test to generate anomaly detection results.';
        } else {
          message =
            'This test run is too short to analyze — the analysis start offset exceeds the test duration. ' +
            'No steady-state data was available for comparison. Run a full-duration test to generate anomaly detection results.';
        }
      } else {
        const controlRuns = controlRunMap.get(testRunId) ?? [];
        const shown = controlRuns.slice(0, 3).join(', ');
        const extra = controlRuns.length > 3 ? ` and ${controlRuns.length - 3} more` : '';
        const runsClause =
          controlRuns.length > 0
            ? `${controlRuns.length} control run${controlRuns.length === 1 ? '' : 's'} (${shown}${extra})`
            : 'the control run(s)';

        if ((statCountMap.get(testRunId) ?? 0) > 0) {
          // Baseline has data, but none of it matched this run's metrics source.
          cause = 'metrics-source-mismatch';
          message =
            `Anomaly detection found no comparable metrics: this run and its baseline (${runsClause}) resolved to ` +
            'different metrics sources — usually different scenario/workload naming between ingestion paths ' +
            '(e.g. JTL upload vs the jmeter-timescale listener). Verify both runs use the same ' +
            'system-under-test / environment / workload.';
        } else if ((metricStatCountMap.get(testRunId) ?? 0) > 0) {
          // The baseline does have metric statistics — the pooled control-group
          // aggregation is what failed (usually a statement timeout). Never blame
          // the baseline for being short or aborted here (#552). The control runs go
          // out with the conclusion because the remedy applies to THEM, not to this
          // run, and nothing else in the UI knows which runs those are.
          cause = 'baseline-aggregation-failed';
          controlRunsForRemedy = controlRuns;
          message =
            `Anomaly detection could not build a baseline. The ${runsClause} do have metric statistics, but aggregating ` +
            'them into control-group statistics failed — most often a query timeout on an older baseline. ' +
            'Recalculate the statistics for the control run(s), then re-evaluate this run.';
        } else {
          cause = 'baseline-insufficient-data';
          message =
            `Anomaly detection requires valid baseline data. The ${runsClause} contained insufficient metrics — ` +
            'they may have been too short or aborted. Run at least one full-duration test to establish a baseline.';
        }
      }

      await manager.query(
        `INSERT INTO ds_adapt_conclusion (
          test_run_id, control_group_id, regressions, improvements, differences, tracked_regressions,
          conclusion, details, updated_at, organization_id, team_id, created_by, updated_by
        )
        VALUES ($1, $1, '{}', '{}', '{}', '{}', 'INSUFFICIENT_DATA', $2::jsonb, NOW(), $3, $4, 'worker-pipeline', 'worker-pipeline')
        ON CONFLICT (test_run_id) DO UPDATE SET
          conclusion = EXCLUDED.conclusion,
          details    = EXCLUDED.details,
          updated_at = EXCLUDED.updated_at,
          updated_by = EXCLUDED.updated_by`,
        [testRunId, JSON.stringify({ message, cause, controlRuns: controlRunsForRemedy }), info?.organization_id ?? null, info?.team_id ?? null]
      );
    }

    this.logger.info(`Wrote INSUFFICIENT_DATA conclusions for ${allExcluded.length} excluded test run(s)`);
  }

  /**
   * Update status to failed when ADAPT processing fails
   *
   * Sets evaluatingAdapt to FAILED and adaptTestRunOK to false.
   * This is called from the pipeline error handler.
   *
   * @param testRunIds - Test run IDs to update
   */
  async updateFailureStatus(testRunIds: string[]): Promise<void> {
    const { getDatabaseService } = await import('../../../common/database-accessor.js');
    const db = getDatabaseService();

    await db.query(`
      UPDATE test_runs
      SET
        status = jsonb_set(
            COALESCE(status, '{}'),
            '{evaluatingAdapt}',
            '"FAILED"'
        ),
        consolidated_result = jsonb_set(
            COALESCE(consolidated_result, '{}'),
            '{adaptTestRunOK}',
            'false'::jsonb
        ),
        updated_at = NOW()
      WHERE test_run_id = ANY($1)
    `, [testRunIds]);
  }
}

/**
 * Substage timing entry for performance logging
 */
export interface SubstageEntry {
  stage: string;
  duration: number;
  rows?: number;
}

/**
 * Format substage timing breakdown for logging
 *
 * @param subStages - Array of substage timing entries
 * @param totalDuration - Total pipeline duration in milliseconds
 * @returns Formatted timing breakdown string
 */
export function formatSubstageBreakdown(subStages: SubstageEntry[], totalDuration: number): string {
  const safeDuration = totalDuration || 1; // Avoid division by zero
  const breakdown = subStages.map(({ stage, duration, rows }) => {
    const percentage = ((duration / safeDuration) * 100).toFixed(1);
    const barLength = Math.round((duration / safeDuration) * 40);
    const bar = '█'.repeat(barLength);
    const rowsInfo = rows !== undefined ? ` (${rows} rows)` : '';
    return `  ${stage.padEnd(30)} ${duration.toString().padStart(7)}ms ${percentage.padStart(5)}% ${bar}${rowsInfo}`;
  }).join('\n');

  return `\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n📊 ADAPT SUBSTAGE TIMING BREAKDOWN\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n\n${breakdown}\n\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n📈 Total ADAPT Duration: ${totalDuration}ms\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━`;
}
