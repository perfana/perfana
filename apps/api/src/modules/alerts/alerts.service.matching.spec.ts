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
  qb.getMany = jest.fn(async () => result);
  return qb;
}

/** `filters` is answered by the `where` it is asked with, as the database would. */
function build(opts: { runs: unknown[]; filters?: Record<string, unknown>[] }) {
  const abort = jest.fn(async (run: { completed?: boolean }, _message: string) => { run.completed = true; });
  const create = jest.fn(async () => ({ id: 'event-1' }));
  const find = jest.fn(async ({ where }: { where: Record<string, unknown> }) =>
    (opts.filters ?? []).filter((f) => Object.entries(where).every(([k, v]) => f[k] === v)));
  const service = new AlertsService(
    { createQueryBuilder: jest.fn(() => queryBuilder(opts.runs)) } as never,
    { find } as never,
    { create } as never,
    { isGlobalAdmin: () => false, getAccessibleOrganizations: async () => ['org-1'] } as never,
    { abortTestRunOnAlert: abort } as never,
  );
  return { service, abort, create };
}

describe('AlertsService: alert filters stay within their organization', () => {
  const labels = { system_under_test: 'shop', test_environment: 'acc', severity: 'critical' };
  const filter = (filterType: string, organizationId: string) =>
    ({ filterType, alertSource: 'alertmanager', tagKey: 'severity', tagValue: 'critical', organizationId });

  it("aborts on the organization's own filter", async () => {
    const { service, abort } = build({ runs: [{ ...shopRun }], filters: [filter('abort', 'org-1')] });
    await service.processAlertmanagerPayload(firing(labels), 'key', []);
    expect(abort).toHaveBeenCalledWith(expect.objectContaining({ id: 'run-1' }), expect.stringContaining('tag severity=critical'));
  });

  it('aborts a run once when several rules and alerts match it', async () => {
    const { service, abort, create } = build({
      runs: [{ ...shopRun }], filters: [filter('abort', 'org-1'), { ...filter('abort', 'org-1'), tagValue: undefined }],
    });
    const { alerts } = firing(labels);
    await service.processAlertmanagerPayload({ alerts: [...alerts, ...alerts] }, 'key', []);
    expect(abort).toHaveBeenCalledTimes(1);
    expect(create).toHaveBeenCalledTimes(2);
  });

  it("ignores another organization's abort and omit filters", async () => {
    const { service, abort, create } = build({
      runs: [shopRun], filters: [filter('abort', 'org-2'), filter('omit', 'org-2')],
    });
    await service.processAlertmanagerPayload(firing(labels), 'key', []);
    expect(abort).not.toHaveBeenCalled();
    expect(create.mock.calls[0]).toEqual([
      expect.objectContaining({ tags: expect.arrayContaining(['severity=critical']) }), 'key', [], 'system:alerts',
    ]);
  });
});

describe('AlertsService: runs that monitor the alerting system', () => {
  const labels = { system_under_test: 'payment-db', test_environment: 'acc', severity: 'critical' };
  const abortAny = { filterType: 'abort', alertSource: 'alertmanager', tagKey: 'severity', organizationId: 'org-1' };
  const additionalSutMonitoring = [
    { systemUnderTest: 'kafka', testEnvironment: 'shared' },
    { systemUnderTest: 'payment-db', testEnvironment: 'acc' },
  ];

  it("records the event on the run's own system, for a system Perfana does not know, without aborting", async () => {
    const run = { ...shopRun, testEnvironment: 'perf', additionalSutMonitoring };
    const { service, abort, create } = build({ runs: [run], filters: [abortAny] });
    await expect(service.processAlertmanagerPayload(firing(labels), 'key', []))
      .resolves.toEqual({ processed: 1, matched: 1 });
    expect(create).toHaveBeenCalledTimes(1);
    expect(create.mock.calls[0]).toEqual([
      expect.objectContaining({
        systemUnderTest: 'sut-shop', testEnvironment: 'perf', workload: 'load', organizationId: 'org-1',
        tags: expect.arrayContaining(['system_under_test=payment-db']),
      }), 'key', [], 'system:alerts',
    ]);
    expect(abort).not.toHaveBeenCalled();
  });

  it("records one event per monitoring system, beside the alerting system's own run", async () => {
    const db = { id: 'sut-db', name: 'payment-db', organization_id: 'org-1' };
    const dbRun = { ...shopRun, id: 'run-db', systemUnderTestId: 'sut-db', systemUnderTest: db, additionalSutMonitoring };
    const crm = { id: 'sut-crm', name: 'crm', organization_id: 'org-1' };
    const crmRun = { ...shopRun, id: 'run-crm', systemUnderTestId: 'sut-crm', systemUnderTest: crm, additionalSutMonitoring };
    const other = { ...shopRun, id: 'run-other', additionalSutMonitoring: null };
    const { service, abort, create } = build({
      runs: [dbRun, { ...shopRun, additionalSutMonitoring }, crmRun, other], filters: [abortAny],
    });
    await expect(service.processAlertmanagerPayload(firing(labels), 'key', []))
      .resolves.toEqual({ processed: 1, matched: 3 });
    expect(create.mock.calls.map((c: unknown[]) => (c[0] as { systemUnderTest: string }).systemUnderTest))
      .toEqual(['sut-db', 'sut-shop', 'sut-crm']);
    expect(abort.mock.calls.map(([run]) => (run as unknown as { id: string }).id)).toEqual(['run-db']);
  });

  it("uses the labels of the run's system for its own environment and for each monitored one", async () => {
    const mapped = { ...shop, alert_system_labels: ['job', 'app'], alert_environment_labels: ['namespace'] };
    const runs = [{ ...shopRun, systemUnderTest: mapped, additionalSutMonitoring }];
    const matched = async (tags: Record<string, string>, on: unknown[] = runs) =>
      (await build({ runs: on }).service.processAlertmanagerPayload(firing(tags), 'key', [])).matched;
    expect(await matched({ job: 'shop', namespace: 'acc' })).toBe(1);
    expect(await matched({ app: 'kafka', job: 'kafka-exporter', namespace: 'shared' })).toBe(1);
    expect(await matched({ job: 'kafka', namespace: 'acc' })).toBe(0);
    expect(await matched(labels)).toBe(1);
    expect(await matched({ job: 'shop', namespace: 'acc' }, [shopRun])).toBe(0);
  });
});

describe('AlertsService: whose running tests an alert can reach', () => {
  // An admin role lifts the organization filter everywhere else; an alert can abort a run, so not here.
  it.each([
    ['an API key with an admin role', 'api-key:k1', ['perfana-admin'], ['org-1']],
    ['an ordinary API key', 'api-key:k1', [], ['org-1']],
    ['a signed-in global admin', 'user-1', ['perfana-admin'], null],
  ])('%s', async (_name, userId, roles, orgIds) => {
    const qb = queryBuilder([]);
    const service = new AlertsService(
      { createQueryBuilder: () => qb } as never,
      {} as never,
      {} as never,
      {
        isGlobalAdmin: (r: string[]) => r.includes('perfana-admin'),
        getAccessibleOrganizations: async () => ['org-1'],
      } as never,
      {} as never,
    );
    await service.processAlertmanagerPayload(firing({}), userId, roles);
    const scoped = qb.andWhere!.mock.calls.filter(([sql]) => String(sql).includes('organization_id'));
    expect(scoped).toEqual(orgIds ? [['sut.organization_id IN (:...orgIds)', { orgIds }]] : []);
  });
});
