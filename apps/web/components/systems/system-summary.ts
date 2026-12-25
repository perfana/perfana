import type { SystemRunDetail, SystemRunSummary, SystemSummary, SystemWorkload } from '@/lib/api';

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

/** How all judged runs of a version did, over every environment and workload. */
export function summarizeVersion(result: { passed: number; failed: number } | undefined): string {
  if (!result) return '';
  const total = result.passed + result.failed;
  if (total === 0) return 'No results for this version yet';
  if (total === 1) return `The only finished run of this version ${result.failed ? 'failed' : 'passed'}`;
  return result.failed === 0
    ? `All ${total} runs of this version passed`
    : `${result.failed} of ${total} runs of this version failed`;
}

export const MAX_LANES = 6;

/** All workloads in their own order, or the first `MAX_LANES` with the failing ones up front. */
export function visibleWorkloads(workloads: SystemWorkload[], showAll: boolean): SystemWorkload[] {
  if (showAll || workloads.length <= MAX_LANES) return workloads;
  const failed = (w: SystemWorkload) => w.result === 'failed';
  return [...workloads.filter(failed), ...workloads.filter((w) => !failed(w))].slice(0, MAX_LANES);
}

/** Runs share a version only when both have one; a run always belongs with itself. */
export function sameVersion(a: SystemRunDetail, b: SystemRunDetail): boolean {
  return a.testRunId === b.testRunId || (a.version !== null && a.version === b.version);
}

/** "14h ago": the lanes have no room for more. */
export function shortAge(iso: string, now: number = Date.now()): string {
  const minutes = Math.max(0, Math.floor((now - new Date(iso).getTime()) / 60_000));
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes}m ago`;
  if (minutes < 60 * 24) return `${Math.floor(minutes / 60)}h ago`;
  return `${Math.floor(minutes / (60 * 24))}d ago`;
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
