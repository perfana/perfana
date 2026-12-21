/**
 * The trend section's "start here" sentinel.
 *
 * Stored in a section config in place of a run id, meaning "start at the run where ADAPT
 * last recorded a change point" — the point past which older runs describe a system that
 * has since changed. Mirrored by the config form; keep the two spellings in step.
 */
export const CHANGE_POINT_WINDOW = 'changepoint';

/**
 * A Trends preset's saved time range (migration 1860), as the report reads it: a count of days
 * or months ending at the anchor, or absolute dates.
 */
export interface TrendPresetWindow {
  unit: 'days' | 'months' | 'custom';
  value?: number | null;
  from?: Date | null;
  to?: Date | null;
}

/**
 * The end the card anchors a relative range to: the run's own end, clamped to now and falling
 * back to the latest of its timestamps. Mirrors `rangeAnchorOf` in
 * apps/web/app/test-runs/[id]/components/trends/utils/trends-utils.ts — keep the two in step.
 */
export function trendAnchorOf(
  run: { endTime?: Date | null; startTime?: Date | null; createdAt?: Date | null },
  now: Date = new Date(),
): Date {
  if (!run.endTime) return now;
  const times = [run.endTime, run.startTime, run.createdAt]
    .map((t) => (t ? new Date(t).getTime() : NaN))
    .filter((t) => Number.isFinite(t));
  if (times.length === 0) return now;
  const latest = Math.max(...times);
  return new Date(latest > now.getTime() ? now.getTime() : latest);
}

/** The absolute window a preset's range covers, as `resolveTimeRange` in the web card computes it. */
export function trendWindowBounds(window: TrendPresetWindow, anchor: Date): { from: Date; to: Date } {
  if (window.unit === 'custom' && window.from && window.to) return { from: window.from, to: window.to };
  const from = new Date(anchor);
  const value = window.value ?? 0;
  // UTC, not local: the report must read the same window on every server timezone.
  if (window.unit === 'months') from.setUTCMonth(from.getUTCMonth() - value);
  else from.setTime(anchor.getTime() - value * 24 * 60 * 60 * 1000);
  return { from, to: new Date(anchor) };
}
