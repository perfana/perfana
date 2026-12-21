import { useEffect, useState } from 'react';
import { fetchDynatraceConfigs } from '@/lib/dynatrace';

export const DYNATRACE_UPDATE_ACTION = 'integration:dynatrace:update';

export const DYNATRACE_EDIT_DENIED_REASON =
  'Only an organization admin can change Dynatrace entities and queries (needs integration:dynatrace:update on the Dynatrace connection)';

/**
 * Whether the caller may create Dynatrace entity mappings and queries here.
 *
 * The API authorizes those writes on the Dynatrace CONNECTION they hang off
 * (`integration:dynatrace:update` on its organization), and `GET /dynatrace` already
 * answers that per connection in `_permissions.update`. A user who can update none of
 * the connections they can see gets a 403 from every create, so the section disables
 * those buttons up front instead of letting a member fill in a dialog first.
 *
 * Returns a `resourcePermissions` map for `RequiresPermission`, keyed on the action so
 * it takes precedence over the org-capability lookup. While the list is loading, or if
 * it fails to load, the action reads as allowed: the server is the authority, and
 * disabling on a fetch error would lock out the admins this check does not concern.
 */
export function useDynatraceEditPermission(
  { skip = false }: { skip?: boolean } = {},
): Record<string, boolean> {
  const [canEdit, setCanEdit] = useState<boolean | null>(null);

  useEffect(() => {
    if (skip) return;
    let cancelled = false;
    fetchDynatraceConfigs()
      .then((configs) => {
        if (!cancelled) setCanEdit(configs.some((c) => c._permissions?.update === true));
      })
      .catch(() => {
        if (!cancelled) setCanEdit(null);
      });
    return () => {
      cancelled = true;
    };
  }, [skip]);

  return { [DYNATRACE_UPDATE_ACTION]: canEdit !== false };
}
