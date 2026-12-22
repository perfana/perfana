import { AlertsService } from './alerts.service';

const firing = (labels: Record<string, string>) => ({ alerts: [{ status: 'firing', labels }] });
const shop = { id: 'sut-shop', name: 'shop', organization_id: 'org-1' };
const shopRun = {
  id: 'run-1', testRunId: 'shop-1', systemUnderTestId: 'sut-shop', systemUnderTest: shop,
  testEnvironment: 'acc', workload: 'load', organizationId: 'org-1',
};

function queryBuilder(result: unknown) {
  const qb: Record<string, jest.Mock> = {};
  for (const m of ['where', 'andWhere', 'innerJoinAndSelect']) qb[m] = jest.fn(() => qb);
  qb.getOne = jest.fn(async () => result);
  qb.getMany = jest.fn(async () => result);
  return qb;
}

/** `filters` is answered by the `where` it is asked with, as the database would. */
function build(opts: { sut?: unknown; own?: unknown[]; monitoring?: unknown[]; filters?: Record<string, unknown>[] }) {
  const update = jest.fn();
  const create = jest.fn(async () => ({ id: 'event-1' }));
  const find = jest.fn(async ({ where }: { where: Record<string, unknown> }) =>
    (opts.filters ?? []).filter((f) => Object.entries(where).every(([k, v]) => f[k] === v)));
  // The query for monitoring runs is the one that joins the owning system.
  const createRunQuery = jest.fn(() => {
    const qb = queryBuilder(opts.own ?? []);
    const joined = queryBuilder(opts.monitoring ?? []);
    qb.innerJoinAndSelect = jest.fn(() => joined);
    return qb;
  });
  const service = new AlertsService(
    { createQueryBuilder: createRunQuery, update } as never,
    { createQueryBuilder: jest.fn(() => queryBuilder(opts.sut ?? null)) } as never,
    { find } as never,
    { create } as never,
    { isGlobalAdmin: () => false, getAccessibleOrganizations: async () => ['org-1'] } as never,
    { find: jest.fn(async () => []) } as never,
  );
  return { service, update, create };
}

describe('AlertsService: alert filters stay within their organization', () => {
  const labels = { system_under_test: 'shop', test_environment: 'acc', severity: 'critical' };
  const filter = (filterType: string, organizationId: string) =>
    ({ filterType, alertSource: 'alertmanager', tagKey: 'severity', tagValue: 'critical', organizationId });

  it("aborts on the organization's own filter", async () => {
    const { service, update } = build({ sut: shop, own: [shopRun], filters: [filter('abort', 'org-1')] });
    await service.processAlertmanagerPayload(firing(labels), 'key', []);
    expect(update).toHaveBeenCalledWith('run-1', expect.objectContaining({ abort: true }));
  });

  it("ignores another organization's abort and omit filters", async () => {
    const { service, update, create } = build({
      sut: shop, own: [shopRun], filters: [filter('abort', 'org-2'), filter('omit', 'org-2')],
    });
    await service.processAlertmanagerPayload(firing(labels), 'key', []);
    expect(update).not.toHaveBeenCalled();
    expect(create.mock.calls[0]).toEqual([
      expect.objectContaining({ tags: expect.arrayContaining(['severity=critical']) }), 'key', [], 'system:alerts',
    ]);
  });
});

describe('AlertsService: runs that monitor the alerting system', () => {
  const labels = { system_under_test: 'payment-db', test_environment: 'acc', severity: 'critical' };
  const abortAny = { filterType: 'abort', alertSource: 'alertmanager', tagKey: 'severity', organizationId: 'org-1' };

  it("records the event on the run's own system, for a system Perfana does not know, without aborting", async () => {
    const run = { ...shopRun, testEnvironment: 'perf' };
    const { service, update, create } = build({ monitoring: [run], filters: [abortAny] });
    await expect(service.processAlertmanagerPayload(firing(labels), 'key', []))
      .resolves.toEqual({ processed: 1, matched: 1 });
    expect(create).toHaveBeenCalledTimes(1);
    expect(create.mock.calls[0]).toEqual([
      expect.objectContaining({
        systemUnderTest: 'sut-shop', testEnvironment: 'perf', workload: 'load', organizationId: 'org-1',
        tags: expect.arrayContaining(['system_under_test=payment-db']),
      }), 'key', [], 'system:alerts',
    ]);
    expect(update).not.toHaveBeenCalled();
  });

  it('records one event per monitoring system, beside the alerting system\'s own run', async () => {
    const db = { id: 'sut-db', name: 'payment-db', organization_id: 'org-1' };
    const dbRun = { ...shopRun, id: 'run-db', systemUnderTestId: 'sut-db', systemUnderTest: db };
    const crm = { id: 'sut-crm', name: 'crm', organization_id: 'org-1' };
    const crmRun = { ...shopRun, id: 'run-crm', systemUnderTestId: 'sut-crm', systemUnderTest: crm };
    const { service, update, create } = build({
      sut: db, own: [dbRun], monitoring: [dbRun, shopRun, crmRun], filters: [abortAny],
    });
    await expect(service.processAlertmanagerPayload(firing(labels), 'key', []))
      .resolves.toEqual({ processed: 1, matched: 3 });
    expect(create.mock.calls.map((c: unknown[]) => (c[0] as { systemUnderTest: string }).systemUnderTest))
      .toEqual(['sut-db', 'sut-shop', 'sut-crm']);
    expect(update.mock.calls.map((c) => c[0])).toEqual(['run-db']);
  });
});
