import type { TestRun } from '@/types/test-runs';

export const NO_VERDICT_REASON =
  'No SLOs are configured, and anomaly detection is in Baseline mode, is set not to fail runs, or has nothing to compare with';

export const NOT_ANALYSED_REASON = 'The analysis failed or has not finished';

/** True when the run has an overall pass or fail. */
export function hasVerdict(testRun: TestRun): boolean {
  const result = testRun.consolidated_result;
  return typeof (result?.overall ?? result?.passed) === 'boolean';
}

/**
 * True when a run was analysed and nothing judged it: no SLOs apply, and ADAPT could not pass
 * or fail it. A failed or unfinished analysis is not this, so it cannot hide behind the dash.
 */
export function hasNoVerdict(testRun: TestRun): boolean {
  const status = testRun.status;
  return (
    testRun.completed === true &&
    testRun.valid !== false &&
    (testRun.consolidated_result?.overall ?? null) === null &&
    status?.evaluatingChecks === 'NOT_CONFIGURED' &&
    (status.evaluatingAdapt === 'COMPLETED' || status.evaluatingAdapt === 'NO_BASELINES_FOUND')
  );
}
