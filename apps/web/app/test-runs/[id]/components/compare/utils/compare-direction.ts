import { authenticatedFetch } from '@/lib/api';
import { higherIsBetterOf } from './compare-bands';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Map key for a panel's direction. */
export const directionKeyOf = (dashboardId: string, panelId: number): string => `${dashboardId}::${panelId}`;

/**
 * Each compared panel's direction preference (`metricClassification.higherIsBetter`), read
 * from its panel-level `ds_compare_config` row — the field ADAPT judges with. One request per
 * distinct panel, all in parallel, never per series: a select-all compares thousands of
 * series across a few dozen panels.
 *
 * A panel with no stored row (404), an unreadable answer or a synthetic dashboard id maps to
 * `null`, and the table then bands that panel by magnitude alone. A metric-level override of
 * the direction is not read here — rare, and one request per series would be the cost.
 */
export async function fetchPanelDirections(
  scope: { systemUnderTestId?: string | null; testEnvironment?: string | null; workload?: string | null },
  panels: Array<{ dashboardId: string; panelId: number }>,
): Promise<Map<string, boolean | null>> {
  const out = new Map<string, boolean | null>();
  const { systemUnderTestId, testEnvironment, workload } = scope;
  const distinct = new Map(panels.map((p) => [directionKeyOf(p.dashboardId, p.panelId), p]));
  if (!systemUnderTestId || !testEnvironment || !workload) {
    for (const key of distinct.keys()) out.set(key, null);
    return out;
  }
  await Promise.all(
    [...distinct.entries()].map(async ([key, { dashboardId, panelId }]) => {
      if (!UUID.test(dashboardId)) {
        out.set(key, null);
        return;
      }
      try {
        const params = new URLSearchParams({
          systemUnderTestId,
          testEnvironment,
          workload,
          applicationDashboardId: dashboardId,
          panelId: String(panelId),
        });
        const res = await authenticatedFetch(`/test-runs/ds-compare-config?${params.toString()}`);
        if (!res.ok) {
          out.set(key, null);
          return;
        }
        const body = (await res.json()) as { configData?: unknown } | null;
        out.set(key, higherIsBetterOf(body?.configData));
      } catch {
        out.set(key, null);
      }
    }),
  );
  return out;
}
