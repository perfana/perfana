import { filterSystemTags } from '@perfana/shared/utils';
import { isArtificialDashboard } from '@/lib/metrics-source-utils';
import type { ApplicationDashboard } from './types';

/**
 * The rows the Grafana dashboards tab shows. Artificial placeholders (Dynatrace, performance-test,
 * Splunk, Loki and Elasticsearch entries that Perfana writes so its own metrics have somewhere to hang) are not
 * Grafana dashboards and are configured in their own tabs.
 *
 * One definition on purpose: the table used to hide them while the section's select-all, the
 * "Copy all" count and the copy request counted them, so "select all" could read 3 of 5 with
 * every visible row ticked, and "Copy all" copied rows nobody could see.
 */
export function visibleDashboards(dashboards: ApplicationDashboard[]): ApplicationDashboard[] {
  return dashboards.filter((d) => !isArtificialDashboard(d));
}

/** Visible rows narrowed by the search text and the tag filter (tags OR-ed). */
export function filterDashboards(
  dashboards: ApplicationDashboard[],
  searchText: string,
  selectedTags: string[],
): ApplicationDashboard[] {
  let filtered = visibleDashboards(dashboards);

  if (searchText) {
    const searchLower = searchText.toLowerCase();
    filtered = filtered.filter(
      (d) =>
        d.dashboard_name.toLowerCase().includes(searchLower) ||
        d.dashboard_label?.toLowerCase().includes(searchLower) ||
        d.tags?.some((t) => t.toLowerCase().includes(searchLower)),
    );
  }

  if (selectedTags.length > 0) {
    filtered = filtered.filter((d) => {
      const dashboardTags = filterSystemTags(d.tags || []);
      return selectedTags.some((tag) => dashboardTags.includes(tag));
    });
  }

  return filtered;
}

/** Variables that the system and environment fill in; not shown or opened as `var-` params. */
const SCOPE_VARIABLES = ['system_under_test', 'test_environment'];

/**
 * The browser-facing link to a dashboard in its Grafana instance, or null when the row has no
 * instance URL (an instance deleted, or a row from before the instance join) or no uid.
 * `client_url` is the instance's browser-facing address (see "Client URL vs server URL" in
 * the root CLAUDE.md); only http(s) is opened. Configured variable values travel as
 * `var-<name>` so the dashboard opens scoped the way Perfana collects it, with the system
 * and environment filled from the row.
 */
export function grafanaDashboardUrl(
  dashboard: ApplicationDashboard,
  systemName?: string,
): string | null {
  const base = dashboard.grafana_instance?.client_url?.trim();
  if (!base || !dashboard.dashboard_uid) return null;

  let url: URL;
  try {
    url = new URL(`${base.replace(/\/+$/, '')}/d/${encodeURIComponent(dashboard.dashboard_uid)}`);
  } catch {
    return null;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;

  const orgId = dashboard.grafana_instance?.org_id;
  if (orgId) url.searchParams.set('orgId', String(orgId));
  if (systemName) url.searchParams.set('var-system_under_test', systemName);
  if (dashboard.test_environment) url.searchParams.set('var-test_environment', dashboard.test_environment);

  for (const variable of dashboard.variables ?? []) {
    if (!variable || typeof variable.name !== 'string' || SCOPE_VARIABLES.includes(variable.name)) continue;
    const values = Array.isArray(variable.values) ? variable.values : [];
    for (const value of values) {
      if (value === 'All' || value === '$__all') {
        url.searchParams.append(`var-${variable.name}`, '$__all');
      } else if (value) {
        url.searchParams.append(`var-${variable.name}`, value);
      }
    }
  }

  return url.toString();
}

/**
 * The reason a failed API call gave, for showing to the user: the body's `message` (joined when
 * class-validator returns a list), else `error`, else the status.
 */
export async function apiErrorMessage(response: Response, fallback: string): Promise<string> {
  try {
    const body = await response.json();
    const message = Array.isArray(body?.message) ? body.message.join(', ') : body?.message;
    if (typeof message === 'string' && message.trim()) return message;
    if (typeof body?.error === 'string' && body.error.trim()) return body.error;
  } catch {
    // not JSON
  }
  return `${fallback} (HTTP ${response.status}${response.statusText ? ` ${response.statusText}` : ''})`;
}
