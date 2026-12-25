import type { SystemRunDetail, SystemSummary, SystemWorkload } from '@/lib/api';

export interface SystemHealth {
  state: 'good' | 'warning' | 'bad' | 'none';
  text: string;
}

/** Pass rates, in percent, from which a system counts as healthy or as needing attention. */
const GOOD_FROM = 80;
const WARNING_FROM = 50;

export const healthState = (rate: number): 'good' | 'warning' | 'bad' =>
  rate >= GOOD_FROM ? 'good' : rate >= WARNING_FROM ? 'warning' : 'bad';

/** The share of the runs on the card that passed. Runs without a pass or fail do not count. */
export function summarizeHealth(workloads: SystemWorkload[]): SystemHealth {
  const runs = workloads.flatMap((w) => w.runs);
  if (runs.length === 0) return { state: 'none', text: 'No test runs yet' };

  const passed = runs.filter((r) => r.result === 'passed').length;
  const total = passed + runs.filter((r) => r.result === 'failed').length;
  if (total === 0) {
    return { state: 'none', text: runs.every((r) => r.result === 'running') ? 'First run in progress' : 'No results yet' };
  }
  // Rounded down, so that 100% means every run passed.
  const rate = Math.floor((passed / total) * 100);
  return {
    state: healthState(rate),
    text: total === 1 ? `The only test run with a result ${passed ? 'passed' : 'failed'}` : `${rate}% of the latest ${total} test runs passed`,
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

/** What this user has not looked at in a run, in words. */
export function attentionLabels(run: SystemRunDetail): string[] {
  return [
    ...(run.unreviewed ? ['not reviewed'] : []),
    ...(run.unreadComments > 0 ? [`${run.unreadComments} unread comment${run.unreadComments === 1 ? '' : 's'}`] : []),
  ];
}

export type Attention = 'unreviewed' | 'unread';

/** How much of a badge's count this run accounts for. */
export function attentionCount(run: SystemRunDetail, kind: Attention): number {
  return kind === 'unread' ? run.unreadComments : Number(run.unreviewed);
}

/** The counts cover 30 days, the lanes only the last runs: says how much of a count the lanes show. */
export function describeHighlight(workloads: SystemWorkload[], kind: Attention, total: number): string {
  const shown = workloads.flatMap((w) => w.runs).reduce((sum, run) => sum + attentionCount(run, kind), 0);
  const [one, many] = kind === 'unread' ? ['unread comment', 'unread comments'] : ['failed run to review', 'failed runs to review'];
  if (shown >= total) return `Highlighted: ${total === 1 ? `the ${one}` : `all ${total} ${many}`}`;
  const rest = total - shown;
  const where = kind === 'unread' ? 'on test runs older than the ones shown' : 'older than the test runs shown';
  return shown === 0
    ? `${total === 1 ? `The ${one} is` : `All ${total} ${many} are`} ${where}`
    : `Highlighted: ${shown} of ${total} ${many}. The other ${rest === 1 ? 'one is' : `${rest} are`} ${where}`;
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
