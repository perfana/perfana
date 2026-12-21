import type { TracingService } from '@perfana/shared';

/**
 * The tracing services that apply to a run, most specific level first (workload, environment,
 * system), which is the order the tracing card uses. Callers take the first match, and two levels
 * can point at different backends.
 */
export function tracingServicesForRun(
  all: TracingService[],
  run: { testEnvironment?: string | null; workload?: string | null },
): TracingService[] {
  const level = (ts: TracingService) => (ts.workload ? 2 : ts.testEnvironment ? 1 : 0);
  return all
    .filter((ts) =>
      (!ts.testEnvironment || ts.testEnvironment === run.testEnvironment) &&
      (!ts.workload || ts.workload === run.workload))
    .sort((a, b) => level(b) - level(a));
}
