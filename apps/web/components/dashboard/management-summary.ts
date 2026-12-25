import type { Release, ReleaseWorkload, SystemWeeks } from '@/lib/api';

/** Changes smaller than this, in percent, are noise between two runs. */
const NOTABLE_PERCENT = 5;

const change = (now: number, before: number): number => Math.round(((now - before) / before) * 100);
const count = (n: number, noun: string): string => `${n} ${noun}${n === 1 ? '' : 's'}`;

/** "12% faster than 2.3 at the same load · 3 metrics regressed": how a run did, for who does not read charts. */
export function describeWorkload({ slo, regressions, openRegressions, figures, previous }: ReleaseWorkload): string {
  const parts: string[] = [];
  if (!previous) {
    parts.push('No earlier version to compare with');
  } else if (figures && previous.figures && previous.figures.p95 > 0) {
    const slower = change(figures.p95, previous.figures.p95);
    let text = Math.abs(slower) < NOTABLE_PERCENT
      ? `As fast as ${previous.version}`
      : `${Math.abs(slower)}% ${slower > 0 ? 'slower' : 'faster'} than ${previous.version}`;
    if (figures.throughput && previous.figures.throughput) {
      const load = change(figures.throughput, previous.figures.throughput);
      // Response times at another load say little about the version, so the load is always named.
      text += Math.abs(load) < NOTABLE_PERCENT ? ' at the same load' : ` at ${Math.abs(load)}% ${load > 0 ? 'more' : 'less'} load`;
    }
    parts.push(text);
  } else {
    parts.push(`No response times to compare with ${previous.version}`);
  }
  if (slo === false) parts.push('SLO failed');
  if (regressions) parts.push(`${count(regressions, 'metric')} regressed`);
  if (openRegressions) parts.push(`${count(openRegressions, 'earlier regression')} still open`);
  return parts.join(' · ');
}

const round = (n: number): string => n.toLocaleString('en-US', { maximumFractionDigits: n < 10 ? 1 : 0 });

/** The numbers behind `describeWorkload`. */
export function workloadFigures({ figures, previous }: ReleaseWorkload): string | null {
  if (!figures) return null;
  const before = previous?.figures;
  const was = (value: string | null | undefined) => (value ? ` (was ${value})` : '');
  return [
    `95th percentile ${round(figures.p95)} ms${was(before && round(before.p95))}`,
    ...(figures.throughput === null ? [] : [`${round(figures.throughput)} transactions/s${was(before?.throughput != null ? round(before.throughput) : null)}`]),
    `${figures.errorRate.toFixed(1)}% errors${was(before && `${before.errorRate.toFixed(1)}%`)}`,
  ].join(' · ');
}

export function releaseVerdict({ workloads }: Release): { state: 'good' | 'bad' | 'none'; text: string } {
  const total = workloads.length;
  const failed = workloads.filter((w) => w.result === 'failed').length;
  const passed = workloads.filter((w) => w.result === 'passed').length;
  if (failed > 0) return { state: 'bad', text: total === 1 ? 'Failed' : `Failed in ${failed} of ${total} workloads` };
  if (passed === 0) return { state: 'none', text: 'No result' };
  return { state: 'good', text: passed === total ? 'Passed' : `Passed in ${passed} of ${total} workloads` };
}

/** Percent of the judged runs that passed, rounded down so that 100% means every run; null without any. */
export function passRate(cells: Array<{ passed: number; failed: number }>): number | null {
  const passed = cells.reduce((sum, c) => sum + c.passed, 0);
  const total = cells.reduce((sum, c) => sum + c.passed + c.failed, 0);
  return total === 0 ? null : Math.floor((passed / total) * 100);
}

/** The systems with runs in these weeks, the worst first. */
export function rankSystems(systems: SystemWeeks[]): SystemWeeks[] {
  return systems
    .filter((s) => s.weeks.some((w) => w.runs > 0))
    .sort((a, b) => (passRate(a.weeks) ?? 101) - (passRate(b.weeks) ?? 101) || a.name.localeCompare(b.name));
}
