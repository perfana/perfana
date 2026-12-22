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
function build(opts: { sut?: unknown; own?: unknown[]; filters?: Record<string, unknown>[] }) {
  const update = jest.fn();
  const create = jest.fn(async () => ({ id: 'event-1' }));
  const find = jest.fn(async ({ where }: { where: Record<string, unknown> }) =>
    (opts.filters ?? []).filter((f) => Object.entries(where).every(([k, v]) => f[k] === v)));
  const createRunQuery = jest.fn(() => queryBuilder(opts.own ?? []));
  const service = new AlertsService(
    { createQueryBuilder: createRunQuery, update } as never,
    { createQueryBuilder: jest.fn(() => queryBuilder(opts.sut ?? null)) } as never,
    { find } as never,
    { create } as never,
    { isGlobalAdmin: () => false, getAccessibleOrganizations: async () => ['org-1'] } as never,
    { find: jest.fn(async () => []) } as never,
  );
  return { service, update, create, createRunQuery };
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
