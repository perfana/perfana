import type { SystemRunSummary, SystemSummary } from '@/lib/api';

export interface SystemHeadline {
  state: 'failed' | 'passed' | 'none';
  text: string;
}

/** The one line that says how a system is doing: the latest run of each of its workloads. */
export function summarizeWorkloads(workloads: SystemRunSummary[]): SystemHeadline {
  const total = workloads.length;
  if (total === 0) return { state: 'none', text: 'No test runs yet' };

  const failed = workloads.filter((w) => w.result === 'failed').length;
  const passed = workloads.filter((w) => w.result === 'passed').length;
  if (failed > 0) {
    return { state: 'failed', text: total === 1 ? 'Latest run failed' : `Latest run failed in ${failed} of ${total} workloads` };
  }
  if (workloads.every((w) => w.result === 'running')) return { state: 'none', text: 'First run in progress' };
  if (passed === 0) return { state: 'none', text: total === 1 ? 'Latest run has no result' : 'Latest runs have no result' };
  return {
    state: 'passed',
    text: total === 1 ? 'Latest run passed' : passed === total ? `Latest run passed in all ${total} workloads` : `Latest run passed in ${passed} of ${total} workloads`,
  };
}

export function summarizeRecentRuns(runs: SystemRunSummary[]): string {
  if (!runs.some((r) => r.result === 'passed' || r.result === 'failed')) {
    return runs.length === 1 ? 'No result in 1 run' : `No result in the last ${runs.length} runs`;
  }
  const passed = runs.filter((r) => r.result === 'passed').length;
  return `${passed} of ${runs.length === 1 ? '1 run' : `the last ${runs.length} runs`} passed`;
}

/** Filter on name and description, then split into pinned and the rest, latest activity first. */
export function arrangeSystems(systems: SystemSummary[], search: string, pinnedIds: Set<string>) {
  const needle = search.trim().toLowerCase();
  const time = (s: SystemSummary) => (s.lastTestRun ? new Date(s.lastTestRun).getTime() : 0);
  const visible = systems
    .filter((s) => !needle || s.name.toLowerCase().includes(needle) || s.description?.toLowerCase().includes(needle))
    .sort((a, b) => time(b) - time(a));
  return {
    pinned: visible.filter((s) => pinnedIds.has(s.id)),
    others: visible.filter((s) => !pinnedIds.has(s.id)),
  };
}
