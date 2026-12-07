import { authenticatedFetch } from '@/lib/api';
import type { DynatraceConfig, DynatraceEntityMapping } from '../types';

/**
 * The ONE definition of "is Dynatrace configured for this test run's workload".
 *
 * Two readers depend on it and used to answer it differently: the Dynatrace card
 * (counted any mapping) and the "View in Dynatrace" drill-down items (required a
 * SERVICE mapping, through their own copy of the fetch). Both go through
 * `fetchWorkloadDynatraceMappings` for the data and one of the two predicates
 * below for the verdict, so the scoping and the rule cannot drift apart again.
 *
 * Scoping is hierarchical and done by the API: passing system, environment and
 * workload returns the system-level, environment-level and workload-level mappings
 * that apply to this workload, and nothing else.
 */

type MappingLike = Pick<DynatraceEntityMapping, 'entityType'>;

interface WorkloadScope {
  system_under_test_id?: string | null;
  test_environment?: string | null;
  workload?: string | null;
}

/**
 * Card visibility: anything mapped (host or service) for the workload.
 */
export function hasAnyDynatraceMapping(mappings: readonly MappingLike[] | null | undefined): boolean {
  return Array.isArray(mappings) && mappings.length > 0;
}

/**
 * Drill-down gate: "View in Dynatrace" opens the card's Services tab with filters
 * applied, so a workload mapped to hosts alone would offer an item that lands nowhere.
 */
export function hasDynatraceServiceMapping(mappings: readonly MappingLike[] | null | undefined): boolean {
  return Array.isArray(mappings) && mappings.some((m) => m.entityType === 'SERVICE');
}

/**
 * Query string for `GET /dynatrace/entities/mappings`, encoded. Returns `null`
 * without a system id: the endpoint answers an unscoped call with EVERY mapping in
 * the database, which must never be read as "this workload is mapped".
 */
export function buildEntityMappingsPath(scope: WorkloadScope): string | null {
  if (!scope.system_under_test_id) return null;
  const params = new URLSearchParams({ systemId: scope.system_under_test_id });
  if (scope.test_environment) params.set('environment', scope.test_environment);
  if (scope.workload) params.set('workload', scope.workload);
  return `/dynatrace/entities/mappings?${params.toString()}`;
}

export interface WorkloadDynatraceMappings {
  configs: DynatraceConfig[];
  mappings: DynatraceEntityMapping[];
}

/**
 * Fetches the organization's Dynatrace connections and the workload's entity
 * mappings together. With no connection, no mapping is actionable, so mappings are
 * dropped. Throws when either request fails, so a caller never mistakes a failed
 * read for "nothing mapped".
 */
export async function fetchWorkloadDynatraceMappings(
  scope: WorkloadScope,
): Promise<WorkloadDynatraceMappings> {
  const mappingsPath = buildEntityMappingsPath(scope);
  const init = { method: 'GET', headers: { 'Content-Type': 'application/json' } };

  const [configsResponse, mappingsResponse] = await Promise.all([
    authenticatedFetch('/dynatrace', init),
    mappingsPath ? authenticatedFetch(mappingsPath, init) : Promise.resolve(null),
  ]);

  if (!configsResponse.ok) {
    throw new Error('Failed to fetch Dynatrace configurations');
  }
  const configs: DynatraceConfig[] = (await configsResponse.json()) || [];

  if (configs.length === 0 || !mappingsResponse) {
    return { configs, mappings: [] };
  }
  if (!mappingsResponse.ok) {
    throw new Error('Failed to fetch Dynatrace entity mappings');
  }
  const mappings = await mappingsResponse.json();
  return { configs, mappings: Array.isArray(mappings) ? mappings : [] };
}
