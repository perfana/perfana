import { AlertsService } from './alerts.service';
import { EventsService } from '../events/events.service';

// An alert event is written through the real `EventsService.create`, whose system lookup is
// scoped to the authorizing user's organizations. Until this was fixed the alert path passed
// 'system:alerts' as that user; it belongs to no organization, so every alert event was
// refused as "System under test not found" and swallowed by the per-target catch.
describe('AlertsService: alert events pass the organization check in EventsService.create', () => {
  const sut = { id: 'sut-1', name: 'PerfanaWebshop', organization_id: 'org-1' };
  const run = { id: 'run-1', testRunId: 'PerfanaWebshop-acc-loadTest-00042', workload: 'loadTest', organizationId: 'org-1' };

  function queryBuilder(result: unknown, many = false) {
    const qb: Record<string, jest.Mock> = {};
    for (const m of ['where', 'andWhere']) qb[m] = jest.fn(() => qb);
    // Only the query for runs that monitor the system joins; this run monitors none.
    qb.innerJoinAndSelect = jest.fn(() => queryBuilder([], true));
    qb[many ? 'getMany' : 'getOne'] = jest.fn(async () => result);
    return qb;
  }

  function build() {
    const authz = {
      isGlobalAdmin: jest.fn(() => false),
      // Only the API key's user has an organization; 'system:alerts' and '' have none.
      getAccessibleOrganizations: jest.fn(async (userId: string) => (userId === 'key-user' ? ['org-1'] : [])),
    };
    const sutRepo = { createQueryBuilder: jest.fn(() => queryBuilder(sut)) };
    const saved: Record<string, unknown>[] = [];
    const eventRepo = {
      create: jest.fn((e: Record<string, unknown>) => e),
      save: jest.fn(async (e: Record<string, unknown>) => { saved.push(e); return { ...e, id: 'event-1' }; }),
      findOne: jest.fn(async () => ({ id: 'event-1' })),
    };
    const events = new EventsService(
      eventRepo as never,
      sutRepo as never,
      { find: jest.fn(async () => []) } as never,
      { find: jest.fn(async () => []) } as never,
      authz as never,
      {} as never,
    );
    jest.spyOn(events as unknown as { syncGrafanaAnnotations: () => Promise<void> }, 'syncGrafanaAnnotations')
      .mockResolvedValue(undefined);
    const alerts = new AlertsService(
      { createQueryBuilder: jest.fn(() => queryBuilder([run], true)), update: jest.fn() } as never,
      sutRepo as never,
      { find: jest.fn(async () => []) } as never,
      events,
      authz as never,
      { find: jest.fn(async () => []) } as never,
    );
    return { alerts, saved };
  }

  const payload = {
    receiver: 'perfana',
    status: 'firing',
    alerts: [{
      status: 'firing',
      labels: {
        alertname: 'High HTTP connection pool usage',
        system_under_test: 'PerfanaWebshop',
        test_environment: 'acc',
        service: 'afterburner-fe',
      },
      annotations: { description: '100% of the HTTP connection pool of afterburner-fe is leased.' },
    }],
  };

  it('saves the event, attributed to system:alerts, on the running workload', async () => {
    const { alerts, saved } = build();

    await expect(alerts.processAlertmanagerPayload(payload, 'key-user', [])).resolves.toEqual({ processed: 1, matched: 1 });

    expect(saved).toHaveLength(1);
    expect(saved[0]).toMatchObject({
      title: 'High HTTP connection pool usage',
      systemUnderTestId: 'sut-1',
      testEnvironment: 'acc',
      workload: 'loadTest',
      source: 'alertmanager',
      organizationId: 'org-1',
      createdBy: 'system:alerts',
      updatedBy: 'system:alerts',
    });
  });

  it('saves nothing for a caller with no organization', async () => {
    const { alerts, saved } = build();

    await expect(alerts.processAlertmanagerPayload(payload, 'stranger', [])).resolves.toEqual({ processed: 1, matched: 0 });
    expect(saved).toHaveLength(0);
  });
});
