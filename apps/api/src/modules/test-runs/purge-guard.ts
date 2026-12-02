import { ConflictException } from '@nestjs/common';

/**
 * Raw-data retention (migration 1844) marks a run once the worker's retention job has
 * dropped, or is about to drop, its raw rows. The summaries survive, and the worker's
 * re-derive pipelines skip a marked run, so an action that asks to re-derive would
 * silently do nothing — or, for an analysis-window edit, write offsets that no
 * statistics will ever reflect. These endpoints refuse with a 409 instead.
 */
export interface PurgeMarks {
  samplesPurgedAt?: Date | null;
  metricsPurgedAt?: Date | null;
}

export type PurgeFamily = 'samples' | 'metrics';

const COLUMN: Record<PurgeFamily, keyof PurgeMarks> = {
  samples: 'samplesPurgedAt',
  metrics: 'metricsPurgedAt',
};

const WHAT: Record<PurgeFamily, string> = {
  samples: 'raw samples',
  metrics: 'raw metric series',
};

/** The first matching family's mark, or null when the run keeps every family asked about. */
export function purgedFamily(
  run: PurgeMarks,
  families: readonly PurgeFamily[] = ['samples', 'metrics'],
): { family: PurgeFamily; at: Date } | null {
  for (const family of families) {
    const at = run[COLUMN[family]];
    if (at) return { family, at };
  }
  return null;
}

export function purgeMessage(testRunId: string, family: PurgeFamily, at: Date, action: string): string {
  return (
    `Test run ${testRunId} cannot be ${action}: its ${WHAT[family]} were removed by data retention ` +
    `on ${at.toISOString().slice(0, 10)}. Its stored statistics, SLO results and reports are kept.`
  );
}

/** Throws a 409 when the run has lost any of `families`. */
export function assertNotPurged(
  run: PurgeMarks & { testRunId: string },
  action: string,
  families?: readonly PurgeFamily[],
): void {
  const hit = purgedFamily(run, families);
  if (hit) throw new ConflictException(purgeMessage(run.testRunId, hit.family, hit.at, action));
}
