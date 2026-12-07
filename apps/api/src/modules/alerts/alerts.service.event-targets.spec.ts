import { AlertsService } from './alerts.service';

// One alert event per (workload, organization) among the running runs, never one per run:
// `GET /events/by-test-run` used to list every per-run copy on every run of the scope.
describe('AlertsService.eventTargets', () => {
  it('collapses runs of the same workload into one target', () => {
    expect(AlertsService.eventTargets([
      { workload: 'checkout', organizationId: 'org-1' },
      { workload: 'checkout', organizationId: 'org-1' },
    ], 'org-fallback')).toEqual([{ workload: 'checkout', organizationId: 'org-1' }]);
  });

  it('gives each concurrent workload its own target, carrying the workload', () => {
    expect(AlertsService.eventTargets([
      { workload: 'checkout', organizationId: 'org-1' },
      { workload: 'search', organizationId: 'org-1' },
    ], 'org-fallback')).toEqual([
      { workload: 'checkout', organizationId: 'org-1' },
      { workload: 'search', organizationId: 'org-1' },
    ]);
  });

  it('falls back to the system organization and keeps a workload-less run workload-less', () => {
    expect(AlertsService.eventTargets([
      { workload: '', organizationId: undefined as unknown as string },
    ], 'org-fallback')).toEqual([{ workload: undefined, organizationId: 'org-fallback' }]);
  });
});
