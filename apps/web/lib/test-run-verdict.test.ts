import type { TestRun } from '@/types/test-runs';
import { hasNoVerdict } from './test-run-verdict';

const run = (over: Record<string, unknown> = {}): TestRun =>
  ({
    completed: true,
    status: { evaluatingChecks: 'NOT_CONFIGURED', evaluatingAdapt: 'NO_BASELINES_FOUND' },
    ...over,
  }) as unknown as TestRun;

describe('hasNoVerdict', () => {
  it('is true for an analysed run without SLOs that ADAPT could not judge', () => {
    expect(hasNoVerdict(run())).toBe(true);
    expect(
      hasNoVerdict(
        run({
          consolidated_result: { overall: null, adaptTestRunOK: true },
          status: { evaluatingChecks: 'NOT_CONFIGURED', evaluatingAdapt: 'COMPLETED' },
        }),
      ),
    ).toBe(true);
  });

  it('is true for a regression on a run without SLOs that anomaly detection must not fail', () => {
    expect(
      hasNoVerdict(
        run({
          consolidated_result: { overall: null, adaptTestRunOK: false },
          adapt_config: { mode: 'DEFAULT', differencesAccepted: 'TBD', failTestRun: false },
          status: { evaluatingChecks: 'NOT_CONFIGURED', evaluatingAdapt: 'COMPLETED' },
        }),
      ),
    ).toBe(true);
  });

  it.each([
    ['anomaly detection passed it', { consolidated_result: { overall: true } }],
    ['anomaly detection failed it', { consolidated_result: { overall: false } }],
    ['it is still running', { completed: false }],
    ['its data is invalid', { valid: false }],
    ['it was never analysed', { status: null }],
    ['anomaly detection did not run', { status: { evaluatingChecks: 'NOT_CONFIGURED' } }],
    ['anomaly detection failed to run', { status: { evaluatingChecks: 'NOT_CONFIGURED', evaluatingAdapt: 'FAILED' } }],
    ['its SLOs failed to evaluate', { status: { evaluatingChecks: 'ERROR', evaluatingAdapt: 'COMPLETED' } }],
  ])('is false when %s', (_name, over) => {
    expect(hasNoVerdict(run(over))).toBe(false);
  });
});
