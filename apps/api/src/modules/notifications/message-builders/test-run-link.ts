/**
 * The browser link to a test run, as the test-run page resolves it: the human
 * `test_run_id` in the path plus `system` (the system's name), `environment` and
 * `workload`. A `test_run_id` is unique only within that scope, so without the three the
 * page falls back to an unscoped lookup by id. `organizationId` disambiguates a system
 * name used in two organizations.
 */
export interface TestRunLinkScope {
  testRunId: string;
  systemName: string;
  environment: string;
  workload: string;
  organizationId?: string | null;
}

export function testRunLink(
  perfanaUrl: string,
  scope: TestRunLinkScope,
  extra: Record<string, string> = {},
): string {
  const params = new URLSearchParams({
    system: scope.systemName,
    environment: scope.environment,
    workload: scope.workload,
    ...(scope.organizationId ? { organizationId: scope.organizationId } : {}),
    ...extra,
  });
  return `${perfanaUrl.replace(/\/+$/, '')}/test-runs/${encodeURIComponent(scope.testRunId)}?${params.toString()}`;
}
