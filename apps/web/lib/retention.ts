/**
 * Raw-data retention (migration 1844). A purged run keeps its statistics, SLO results and
 * stored reports; what it loses is everything drawn or re-derived from raw rows. The API
 * answers 409 to a re-derive on such a run, so the UI disables those actions with this reason.
 */
interface PurgeMarks {
  samples_purged_at?: string | null;
  metrics_purged_at?: string | null;
}

const day = (iso: string) => iso.slice(0, 10);

/** One sentence naming what retention removed and when, or null for a run that keeps its raw data. */
export function purgeNotice(run: PurgeMarks | null | undefined): string | null {
  if (!run) return null;
  const { samples_purged_at: samples, metrics_purged_at: metrics } = run;
  if (samples && metrics) return `Raw samples and metric series were removed by data retention (${day(samples)}).`;
  if (samples) return `Raw samples were removed by data retention (${day(samples)}).`;
  if (metrics) return `Raw metric series were removed by data retention (${day(metrics)}).`;
  return null;
}

export const PURGED_ACTION_REASON =
  'Not available: data retention removed the raw data this needs. Stored results are kept.';
