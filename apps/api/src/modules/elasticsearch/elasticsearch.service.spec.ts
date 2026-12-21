import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { ElasticsearchService, describeLevelProbe, errorRateFromServices, levelLabelMissing, levelTotals, mergeLevelLines } from './elasticsearch.service';
import { validateEsQuery } from '@perfana/shared/services/elasticsearch/client';
import { Capability } from '../../constants/capabilities.constants';
import { IsNull } from 'typeorm';

const ORG_A = '00000000-0000-0000-0000-00000000000a';
const ORG_B = '00000000-0000-0000-0000-00000000000b';
const SUT = '11111111-1111-1111-1111-111111111111';
const CFG = '22222222-2222-2222-2222-222222222222';
const GI = '33333333-3333-3333-3333-333333333333';

function repo() {
  return {
    create: jest.fn((x) => x),
    save: jest.fn(async (x) => ({ id: 'new-id', createdAt: new Date(), updatedAt: new Date(), ...x })),
    findOne: jest.fn(),
    find: jest.fn(async () => []),
    delete: jest.fn(),
    upsert: jest.fn(),
    findOneOrFail: jest.fn(async () => ({ id: 'source-id' })),
    createQueryBuilder: jest.fn(),
    target: 'x',
  };
}

const grafana = { id: GI, label: 'grafana-prod', client_url: 'https://grafana.example.com', server_url: null, orgId: '1', apiKey: 'k', organizationId: ORG_A, useProxy: false };

function build(opts: { canModify?: boolean; canAccess?: boolean; caps?: string[] } = {}) {
  const configRepo = repo();
  const mappingRepo = repo();
  const queryRepo = repo();
  const grafanaRepo = repo();
  const sutRepo = repo();
  const metricsSourceRepo = repo();
  const testRunRepo = repo();
  const authz = {
    getAccessibleOrganizations: jest.fn(async () => [ORG_A]),
    isGlobalAdmin: jest.fn(() => false),
    getCapabilities: jest.fn(async () => opts.caps ?? Object.values(Capability)),
    canAccessResource: jest.fn(async () => ({ allowed: opts.canAccess ?? true })),
    canModifyResource: jest.fn(async () => ({ allowed: opts.canModify ?? true })),
  };
  const audit = { logCreate: jest.fn(), logUpdate: jest.fn(), logDelete: jest.fn() };
  const proxy = { resolve: jest.fn(async () => null) };
  const dataSource = { manager: { query: jest.fn(async () => [] as unknown[]) } };
  const service = new ElasticsearchService(
    configRepo as never, mappingRepo as never, queryRepo as never, grafanaRepo as never, sutRepo as never,
    metricsSourceRepo as never, testRunRepo as never, dataSource as never,
    authz as never, audit as never, proxy as never,
  );
  sutRepo.findOne.mockResolvedValue({ id: SUT, organization_id: ORG_A, team_id: null });
  grafanaRepo.findOne.mockResolvedValue(grafana);
  configRepo.findOne.mockResolvedValue({ id: CFG, organizationId: ORG_A, grafanaInstanceId: GI, datasourceUid: 'es', levelField: 'level', messageField: 'message', label: 'logs', grafanaInstance: grafana });
  return { service, configRepo, mappingRepo, queryRepo, grafanaRepo, sutRepo, testRunRepo, dataSource, authz, audit };
}

describe('ElasticsearchService connections', () => {
  it('takes the organization from the Grafana instance and checks the capability there', async () => {
    const { service, configRepo, authz } = build();
    const created = await service.createConfig({ label: 'logs', grafanaInstanceId: GI, datasourceUid: 'es' }, 'u', []);
    expect(authz.getCapabilities).toHaveBeenCalledWith('u', [], ORG_A);
    expect(configRepo.save).toHaveBeenCalledWith(expect.objectContaining({ organizationId: ORG_A, levelField: 'level', serviceField: 'service', messageField: 'message', timeField: '@timestamp' }));
    expect(created).toMatchObject({ grafanaInstanceLabel: 'grafana-prod', datasourceUid: 'es' });
    // Never exposes the instance's credentials.
    expect(JSON.stringify(created)).not.toContain('"k"');
  });

  it('refuses without integration:elasticsearch:create', async () => {
    const { service } = build({ caps: [] });
    await expect(service.createConfig({ label: 'x', grafanaInstanceId: GI, datasourceUid: 'es' }, 'u', [])).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('answers 404 for a Grafana instance or connection outside the caller organizations', async () => {
    const { service } = build({ canAccess: false });
    await expect(service.createConfig({ label: 'x', grafanaInstanceId: GI, datasourceUid: 'es' }, 'u', [])).rejects.toBeInstanceOf(NotFoundException);
    await expect(service.getConfig(CFG, 'u', [])).rejects.toBeInstanceOf(NotFoundException);
  });

  it('requires integration:elasticsearch:update to list fields', async () => {
    const { service } = build({ caps: [] });
    await expect(service.listFields(CFG, 'u', [])).rejects.toBeInstanceOf(ForbiddenException);
    await expect(service.testSavedConnection(CFG, 'u', [])).rejects.toBeInstanceOf(ForbiddenException);
  });
});

describe('ElasticsearchService mappings and panels', () => {
  it('refuses to point a system at another organization\'s Elasticsearch connection', async () => {
    const { service, configRepo } = build();
    configRepo.findOne.mockResolvedValue({ id: CFG, organizationId: ORG_B, grafanaInstance: grafana });
    await expect(service.createMapping({
      elasticsearchConfigId: CFG, systemUnderTestId: SUT, level: 'sut', matchers: [{ field: 'app', op: '=', value: 'shop' }],
    }, 'u', [])).rejects.toThrow('another organization');
  });

  it('stores the canonical filter and inherits the system organization', async () => {
    const { service, mappingRepo } = build();
    await service.createMapping({
      elasticsearchConfigId: CFG, systemUnderTestId: SUT, level: 'environment', testEnvironment: 'acc', workload: 'ignored',
      matchers: [{ field: 'namespace', op: '=', value: 'perf' }, { field: 'app', op: '=~', value: 'shop-.*' }],
    }, 'u', []);
    expect(mappingRepo.save).toHaveBeenCalledWith(expect.objectContaining({
      organizationId: ORG_A, testEnvironment: 'acc', workload: null, filter: 'namespace:"perf" AND app:/shop-.*/',
    }));
  });

  it('refuses a mapping whose matchers would select every document', async () => {
    const { service } = build();
    await expect(service.createMapping({
      elasticsearchConfigId: CFG, systemUnderTestId: SUT, level: 'sut', matchers: [{ field: 'app', op: '=~', value: '.*' }],
    }, 'u', [])).rejects.toBeInstanceOf(BadRequestException);
  });

  it('refuses a panel that does not start with $entities or breaks out of its parentheses', async () => {
    const { service } = build();
    const base = { elasticsearchConfigId: CFG, systemUnderTestId: SUT, testEnvironment: 'acc', workload: 'load', panelTitle: 'x' };
    await expect(service.createQuery({ ...base, query: 'app:other' }, 'u', [])).rejects.toBeInstanceOf(BadRequestException);
    await expect(service.createQuery({ ...base, query: '$entities a) OR (b' }, 'u', [])).rejects.toBeInstanceOf(BadRequestException);
    await expect(service.createQuery({ ...base, query: '$entities', aggregation: 'bytes' }, 'u', [])).rejects.toBeInstanceOf(BadRequestException);
  });

  // Generated by the /ship test coverage audit.
  // Value: protects=copy/delete of mappings and panels authorize before acting: another tenant's id is a 404, read-only a 403;
  // fails_when=copyMappings counts a foreign sut-level id as skipped, or delete runs without write access; why_new=only create/preview authz tested;
  // seam=none; no_claim=RLS (none on a default deploy) and real AuthorizationService (mocked)
  it('authorizes copy and delete before acting: 404 outside the tenant, 403 when read-only', async () => {
    const foreign = build({ canAccess: false, canModify: false });
    foreign.mappingRepo.findOne.mockResolvedValue({ id: 'm', systemUnderTestId: SUT, level: 'sut', organizationId: ORG_B });
    await expect(foreign.service.copyMappings({ mappingIds: ['m'], targetEnvironment: 'acc' }, 'u', [])).rejects.toBeInstanceOf(NotFoundException);
    await expect(foreign.service.deleteMapping('m', 'u', [])).rejects.toBeInstanceOf(NotFoundException);
    expect(foreign.mappingRepo.delete).not.toHaveBeenCalled();

    const readOnly = build({ canAccess: true, canModify: false });
    readOnly.mappingRepo.findOne.mockResolvedValue({ id: 'm', systemUnderTestId: SUT, level: 'sut', organizationId: ORG_A });
    readOnly.queryRepo.findOne.mockResolvedValue({ id: 'q', systemUnderTestId: SUT, organizationId: ORG_A });
    await expect(readOnly.service.deleteMapping('m', 'u', [])).rejects.toBeInstanceOf(ForbiddenException);
    await expect(readOnly.service.deleteQuery('q', 'u', [])).rejects.toBeInstanceOf(ForbiddenException);
    await expect(readOnly.service.updateQuery('q', { enabled: false }, 'u', [])).rejects.toBeInstanceOf(ForbiddenException);
    expect(readOnly.mappingRepo.delete).not.toHaveBeenCalled();
    expect(readOnly.queryRepo.delete).not.toHaveBeenCalled();

    const noDeleteCap = build({ caps: [Capability.IntegrationElasticsearchUpdate] });
    await expect(noDeleteCap.service.deleteConfig(CFG, 'u', [])).rejects.toBeInstanceOf(ForbiddenException);
    expect(noDeleteCap.configRepo.delete).not.toHaveBeenCalled();

    const noOrgs = build();
    noOrgs.authz.getAccessibleOrganizations.mockResolvedValue([]);
    await expect(noOrgs.service.listConfigs('u', [])).resolves.toEqual([]);
    expect(noOrgs.configRepo.createQueryBuilder).not.toHaveBeenCalled();
  });

  // Generated by the /ship test coverage audit.
  // Value: protects=copyMappings keeps each mapping's level, carries a workload-level workload (or the target's), skips an existing target and a sut-level row;
  // fails_when=the existence probe is dropped or mis-scoped, a workload is lost or put on an environment-level copy, or counts drift; why_new=only authz tested;
  // seam=none; no_claim=the real unique index and RLS (repos mocked; the probe's where clause stands in for the index)
  it('copies mappings keeping their level, and counts an existing target or a system-level row as skipped', async () => {
    const { service, mappingRepo } = build();
    const src = { elasticsearchConfigId: CFG, systemUnderTestId: SUT, organizationId: ORG_A, matchers: [{ field: 'app', op: '=', value: 'shop' }], filter: 'app:"shop"', labels: ['l'] };
    mappingRepo.findOne
      .mockResolvedValueOnce({ ...src, id: 'w', level: 'workload', testEnvironment: 'test', workload: 'load' })
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ ...src, id: 'e', level: 'environment', testEnvironment: 'test', workload: null })
      .mockResolvedValueOnce({ id: 'already-there' })
      .mockResolvedValueOnce({ ...src, id: 's', level: 'sut', testEnvironment: null, workload: null });
    await expect(service.copyMappings({ mappingIds: ['w', 'e', 's'], targetEnvironment: 'acc' }, 'u', [])).resolves.toEqual({ copied: 1, skipped: 2 });
    expect(mappingRepo.save).toHaveBeenCalledTimes(1);
    expect(mappingRepo.save).toHaveBeenCalledWith(expect.objectContaining({ level: 'workload', testEnvironment: 'acc', workload: 'load', filter: 'app:"shop"', labels: ['l'] }));
    // The environment-level probe looks for a workload-less row in the target environment.
    expect(mappingRepo.findOne).toHaveBeenNthCalledWith(4, { where: expect.objectContaining({ testEnvironment: 'acc', workload: IsNull(), filter: 'app:"shop"' }) });

    // A target workload replaces the source's.
    const b = build();
    b.mappingRepo.findOne
      .mockResolvedValueOnce({ ...src, id: 'w', level: 'workload', testEnvironment: 'test', workload: 'load' })
      .mockResolvedValueOnce(null);
    await expect(b.service.copyMappings({ mappingIds: ['w'], targetEnvironment: 'acc', targetWorkload: 'stress' }, 'u', [])).resolves.toEqual({ copied: 1, skipped: 0 });
    expect(b.mappingRepo.save).toHaveBeenCalledWith(expect.objectContaining({ level: 'workload', testEnvironment: 'acc', workload: 'stress' }));
  });

  it('refuses a taken panel id before it writes any dashboard row', async () => {
    // Value: protects=a 409 on createQuery leaves no orphan dashboard rows; fails_when=the conflict check moves after ensureArtificialDashboard; why_new=review fix; seam=none; no_claim=the unique index race (saveUnique still backstops it)
    const { service, queryRepo, dataSource } = build();
    queryRepo.findOne.mockResolvedValue({ id: 'existing' });
    await expect(service.createQuery({
      elasticsearchConfigId: CFG, systemUnderTestId: SUT, testEnvironment: 'acc', workload: 'load', panelTitle: 'x', panelId: 1, query: '$entities',
    }, 'u', [])).rejects.toBeInstanceOf(ConflictException);
    expect(dataSource.manager.query.mock.calls.some((c: unknown[]) => String(c[0]).includes('INSERT INTO'))).toBe(false);
  });

  it('needs write access on the system to preview, since a preview runs a query with the org credentials', async () => {
    const { service } = build({ canModify: false, canAccess: true });
    await expect(service.previewQuery({
      elasticsearchConfigId: CFG, systemUnderTestId: SUT, testEnvironment: 'acc', workload: 'load', query: '$entities',
    }, 'u', [])).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('creates the artificial dashboard on the connection\'s Grafana instance with a deterministic id', async () => {
    const { service, queryRepo, dataSource } = build();
    queryRepo.createQueryBuilder.mockReturnValue({
      select: jest.fn().mockReturnThis(), where: jest.fn().mockReturnThis(), getRawOne: jest.fn(async () => ({ max: 2 })),
    });
    dataSource.manager.query
      .mockResolvedValueOnce([])              // application_dashboards probe
      .mockResolvedValueOnce([])              // grafana_dashboards probe
      .mockResolvedValueOnce([{ id: 'gd' }])  // grafana_dashboards insert
      .mockResolvedValueOnce([]);             // application_dashboards insert
    const saved = await service.createQuery({
      elasticsearchConfigId: CFG, systemUnderTestId: SUT, testEnvironment: 'acc', workload: 'load', panelTitle: 'Errors', query: '$entities level:ERROR',
    }, 'u', []);
    expect(saved).toMatchObject({ panelId: 3, dashboardLabel: 'Elasticsearch logs', metricsSourceId: 'source-id' });
    const insert = dataSource.manager.query.mock.calls[2] as unknown as [string, unknown[]];
    expect(insert[1]).toEqual(expect.arrayContaining([GI, 'perfana-elasticsearch-elasticsearch-logs']));
  });
});

describe('levelTotals', () => {
  it('counts every error spelling as error lines', () => {
    expect(levelTotals([
      { name: 'info', total: 900 }, { name: 'ERROR', total: 40 }, { name: 'fatal', total: 10 }, { name: 'warn', total: 50 },
    ])).toEqual({ total: 1000, errors: 50 });
  });

  it('is null when no series has a total', () => {
    expect(levelTotals([{ name: 'error', total: null }])).toBeNull();
  });

  // Value: protects=the card's error rate and its "no level" guard read per-application level series (`api / error`) as well as older plain ones; fails_when=the application prefix is compared against the level set (every error reads as info, the rate reads 0%); why_new=series are per application from this version; seam=none; no_claim=the stored names themselves (shared client tests)
  it('reads per-application level series by the level after the application', () => {
    expect(levelTotals([
      { name: 'api / info', total: 90 }, { name: 'api / ERROR', total: 10 }, { name: 'checkout / fatal', total: 5 }, { name: 'checkout / info', total: 95 },
    ])).toEqual({ total: 200, errors: 15 });
    expect(levelLabelMissing([{ name: 'api / (none)' }, { name: 'app="shop" / (none)' }])).toBe(true);
    expect(levelLabelMissing([{ name: 'api / (none)' }, { name: 'api / error' }])).toBe(false);
  });
});

describe('errorRateFromServices', () => {
  it('pools the run, and weights each application\'s baseline by its lines in this run', () => {
    const rate = errorRateFromServices([
      { totalLines: 900, errorLines: 90, baseline: { errorRatePct: 1, runs: 3 } },
      { totalLines: 100, errorLines: 0, baseline: null },
    ]);
    expect(rate).toMatchObject({ totalLines: 1000, errorLines: 90, errorRatePct: 9 });
    // Only the application with a baseline counts towards it: 1% of its 900 lines.
    expect(rate!.baseline).toEqual({ errorRatePct: 1, runs: 3 });
  });

  it('is null with no lines', () => {
    expect(errorRateFromServices([])).toBeNull();
  });
});

describe('ElasticsearchService baseline resolution', () => {
  // Value: protects=which runs every "vs baseline" figure on the Elasticsearch card compares against; fails_when=a pinned run outside the workload is accepted, or the default stops preferring the control group; why_new=resolveBaseline is new; seam=none; no_claim=the SQL itself (mocked query runner)
  const RUN = { testRunId: 'run-9', systemUnderTestId: SUT, testEnvironment: 'acc', workload: 'load' };
  type Resolved = { kind: string; testRunIds: string[]; errorRateRunIds: string[] };
  function resolve(param: string | undefined, opts: { group?: boolean; previous?: string[]; pinned?: boolean } = {}) {
    const { service, dataSource, testRunRepo } = build();
    dataSource.manager.query.mockImplementation((async (sql: string) => {
      if (sql.includes('control-group:for-run')) {
        return opts.group ? [{ control_group_id: 'g', test_runs: ['a', 'b', 'run-9', 'c', 'd', 'e', 'f'], n_test_runs: 7, first_datetime: null, last_datetime: null }] : [];
      }
      if (sql.includes('FROM test_runs')) return (opts.previous ?? []).map((test_run_id) => ({ test_run_id }));
      return [];
    }) as never);
    testRunRepo.findOne.mockResolvedValue(opts.pinned ? { testRunId: 'run-5' } : null);
    const call = (service as unknown as { resolveBaseline: (r: unknown, s: Date | null, p?: string) => Promise<Resolved> })
      .resolveBaseline(RUN, new Date(1000), param);
    return { call, testRunRepo };
  }

  it('defaults to the control group: all its other runs for the error rate, its newest 5 for patterns', async () => {
    const { call } = resolve(undefined, { group: true });
    expect(await call).toEqual({ kind: 'control-group', testRunIds: ['b', 'c', 'd', 'e', 'f'], errorRateRunIds: ['a', 'b', 'c', 'd', 'e', 'f'] });
  });

  it('falls back to the previous runs only when nothing was picked', async () => {
    expect(await resolve(undefined, { previous: ['p1', 'p2'] }).call).toMatchObject({ kind: 'previous-runs', testRunIds: ['p1', 'p2'] });
    expect(await resolve('control-group', { previous: ['p1'] }).call).toMatchObject({ kind: 'none', testRunIds: [] });
  });

  it('takes a pinned run only from the same workload', async () => {
    const { call, testRunRepo } = resolve('run-5', { pinned: true, group: true });
    expect(await call).toMatchObject({ kind: 'run', testRunIds: ['run-5'], errorRateRunIds: ['run-5'] });
    expect(testRunRepo.findOne).toHaveBeenCalledWith({ where: { testRunId: 'run-5', systemUnderTestId: SUT, testEnvironment: 'acc', workload: 'load' } });
  });

  it('refuses a pinned run it cannot find in the workload, and the run itself', async () => {
    await expect(resolve('elsewhere').call).rejects.toThrow('Baseline run not found in this workload');
    await expect(resolve('run-9', { pinned: true }).call).rejects.toThrow('Baseline run not found in this workload');
  });

  it('averages the previous runs\' own error ratios, so a run with longer buckets does not weigh more', async () => {
    // Value: protects=the previous-runs baseline is the mean of each run's ratio; fails_when=per-bucket means are pooled across runs; why_new=only one-run baselines were tested; seam=none; no_claim=the SQL (mocked query runner)
    const { service, dataSource } = build();
    const rows = [
      // 1% errors over 100 lines
      { test_run_id: 'p1', metric_name: 'error', total: 1 }, { test_run_id: 'p1', metric_name: 'info', total: 99 },
      // 3% errors over 200 lines
      { test_run_id: 'p2', metric_name: 'error', total: 6 }, { test_run_id: 'p2', metric_name: 'info', total: 194 },
    ];
    const reads: unknown[] = [];
    dataSource.manager.query.mockImplementation((async (sql: string, params: unknown[] = []) => {
      if (sql.includes('FROM test_runs WHERE test_run_id = $1')) return [{ start_time: new Date('2026-11-01T10:00:00Z'), end_time: new Date('2026-11-01T11:00:00Z') }];
      // One bounded read per baseline run, never one ANY() over the whole group.
      if (sql.includes('FROM ds_metrics')) { reads.push(params[0]); return rows.filter((r) => r.test_run_id === params[0]); }
      return [];
    }) as never);
    const panels = [{ isLevelPanel: true, panelId: 1, applicationDashboardId: 'dash', metricsSourceId: null, series: [{ name: 'info', total: 100, mean: 1 }] }];
    const rate = await (service as unknown as { errorRate: (...a: unknown[]) => Promise<{ baseline: { errorRatePct: number; runs: number } | null }> })
      .errorRate('run-9', panels, { kind: 'previous-runs', testRunIds: ['p1', 'p2'], errorRateRunIds: ['p1', 'p2'] });
    // Mean of 1% and 3%; pooling would give 7/300 = 2.33%.
    expect(rate.baseline!.errorRatePct).toBeCloseTo(2, 10);
    expect(rate.baseline!.runs).toBe(2);
    expect(reads).toEqual(['p1', 'p2']);
  });

  it('compares the error rate with a pinned run\'s own level panel, pooled per level', async () => {
    const { service, dataSource } = build();
    const sqls: string[] = [];
    dataSource.manager.query.mockImplementation((async (sql: string) => {
      sqls.push(sql);
      if (sql.includes('FROM test_runs WHERE test_run_id = $1')) return [{ start_time: new Date('2026-11-01T10:00:00Z'), end_time: null }];
      if (sql.includes('FROM ds_metrics')) {
        return [
          { test_run_id: 'run-5', metric_name: 'error', total: 2 },
          { test_run_id: 'run-5', metric_name: 'info', total: 98 },
        ];
      }
      return [];
    }) as never);
    const panels = [{
      isLevelPanel: true, panelId: 1, applicationDashboardId: 'dash', metricsSourceId: null,
      series: [{ name: 'error', total: 10, mean: 1 }, { name: 'info', total: 990, mean: 99 }],
    }];
    const rate = await (service as unknown as { errorRate: (...a: unknown[]) => Promise<{ errorRatePct: number; baseline: { errorRatePct: number; runs: number } | null }> })
      .errorRate('run-9', panels, { kind: 'run', testRunIds: ['run-5'], errorRateRunIds: ['run-5'] });
    expect(rate.errorRatePct).toBe(1);
    expect(rate.baseline).toEqual({ errorRatePct: 2, runs: 1 });
    expect(sqls.some((q) => q.includes('ds_control_group_statistics'))).toBe(false);
  });
});

describe('ElasticsearchService field cache and synthetic dashboards', () => {
  // Value: protects=the field cache stays bounded and an Elasticsearch dashboard never hangs off a real Grafana dashboard that shares its uid; fails_when=the cap or the sweep is removed, or a real perfana-elasticsearch-* row is reused; why_new=both are review fixes; seam=none; no_claim=the SQL against Postgres (mocked)
  it('keeps at most 500 field lookups, oldest first out', async () => {
    const { service } = build();
    const cached = (service as unknown as { cached: (k: string, r: boolean, l: () => Promise<string[]>) => Promise<string[]> }).cached.bind(service);
    for (let i = 0; i < 600; i++) await cached(`cfg:values:l${i}`, false, async () => [`v${i}`]);
    const cache = (service as unknown as { labelCache: Map<string, unknown> }).labelCache;
    expect(cache.size).toBe(500);
    expect(cache.has('cfg:values:l0')).toBe(false);
    expect(cache.has('cfg:values:l599')).toBe(true);
  });

  it('takes a uid of its own when a real Grafana dashboard already holds its uid', async () => {
    const { service, dataSource } = build();
    const sqls: Array<{ sql: string; params: unknown[] }> = [];
    dataSource.manager.query.mockImplementation((async (sql: string, params: unknown[] = []) => {
      sqls.push({ sql, params });
      if (sql.includes('FROM application_dashboards WHERE id')) return [];
      // A real (synced) dashboard holds perfana-elasticsearch-reads; nothing holds the suffixed uid yet.
      if (sql.includes('FROM grafana_dashboards WHERE uid')) return params[0] === 'perfana-elasticsearch-reads' ? [{ id: 'real', synthetic: false }] : [];
      if (sql.includes('INSERT INTO grafana_dashboards')) return [{ id: 'synthetic' }];
      return [];
    }) as never);
    const ensure = (service as unknown as { ensureArtificialDashboard: (...a: unknown[]) => Promise<unknown> }).ensureArtificialDashboard.bind(service);
    await ensure({ id: SUT, organization_id: ORG_A, team_id: null }, { systemUnderTestId: SUT, testEnvironment: 'acc', workload: 'load' }, 'Reads', { id: CFG, grafanaInstanceId: GI, label: 'logs' }).catch(() => undefined);
    const insert = sqls.find((q) => q.sql.includes('INSERT INTO grafana_dashboards'))!;
    expect(insert.params[2]).toMatch(/^perfana-elasticsearch-reads-[0-9a-f]{8}$/);
    const app = sqls.find((q) => q.sql.includes('INSERT INTO application_dashboards'))!;
    expect(app.params[3]).toBe('synthetic');
    expect(app.params[5]).toBe(insert.params[2]);
  });
});


describe('mergeLevelLines', () => {
  // Value: protects=an application's levels add up over its connections, and a pre-1841 snapshot reads as null (card falls back); fails_when=one connection's counts win, or all-null rows give {} so the card shows no levels; why_new=helper untested; seam=none; no_claim=the jsonb_agg SQL
  it.each([
    ['no rows', undefined, null],
    ['only pre-1841 rows', [null, null], null],
    ['one connection', [{ info: 5 }], { info: 5 }],
    ['two connections, one pre-1841', [{ info: 5, error: 1 }, null, { info: 2, warn: 3 }], { info: 7, error: 1, warn: 3 }],
    ['a non-numeric count is skipped, a numeric string counts', [{ info: 'x' as unknown as number, error: '2' as unknown as number }], { error: 2 }],
  ])('%s', (_name, rows, expected) => {
    expect(mergeLevelLines(rows as never)).toEqual(expected);
  });
});

describe('ElasticsearchService.runPanelLinks', () => {
  // Value: protects=GET /elasticsearch/runs/:id/panel-links checks the run's system before building links, and narrows each enabled panel to the app; fails_when=the loadSut check is dropped, a missing run is not 404, or disabled panels/service are ignored; why_new=route untested; seam=none; no_claim=controller validation
  const RUN = { testRunId: 'run-1', systemUnderTestId: SUT, testEnvironment: 'acc', workload: 'load', startTime: new Date('2026-11-27T10:00:00Z'), endTime: new Date('2026-11-27T11:00:00Z') };
  const panel = (panelId: number, enabled = true) => ({ elasticsearchConfigId: CFG, panelId, panelTitle: `P${panelId}`, query: '$entities', splitBy: 'level', aggregation: 'count', enabled });
  function setup(opts: { run?: unknown; canAccess?: boolean } = {}) {
    const b = build({ canAccess: opts.canAccess });
    b.testRunRepo.findOne.mockResolvedValue(('run' in opts ? opts.run : RUN) as never);
    b.queryRepo.find.mockResolvedValue([panel(1), panel(2, false)] as never);
    b.mappingRepo.createQueryBuilder.mockReturnValue({
      where: jest.fn().mockReturnThis(), andWhere: jest.fn().mockReturnThis(), orderBy: jest.fn().mockReturnThis(),
      getMany: jest.fn(async () => [
        { id: 'm1', elasticsearchConfigId: CFG, level: 'workload', matchers: [{ field: 'service', op: '=', value: 'be' }], labels: [] },
        { id: 'm2', elasticsearchConfigId: CFG, level: 'workload', matchers: [{ field: 'service', op: '=', value: 'fe' }], labels: [] },
      ]),
    });
    b.configRepo.find.mockResolvedValue([{ id: CFG, organizationId: ORG_A, datasourceUid: 'es', serviceField: 'service', grafanaInstance: grafana }] as never);
    return b;
  }
  const exprOf = (url: string | null) => JSON.parse(new URL(url!).searchParams.get('panes')!).a.queries[0].query as string;

  it("gives every enabled panel the application's own mapping", async () => {
    const links = await setup().service.runPanelLinks('run-1', 'fe', 'u', []);
    expect(links.map((l) => [l.panelId, l.title])).toEqual([[1, 'P1']]);
    expect(exprOf(links[0]!.link)).toBe('service:"fe"');
  });

  it('answers 404 for a missing run and for a run whose system the caller cannot read, before reading any panel', async () => {
    const missing = setup({ run: null });
    await expect(missing.service.runPanelLinks('run-x', 'fe', 'u', [])).rejects.toBeInstanceOf(NotFoundException);
    const hidden = setup({ canAccess: false });
    await expect(hidden.service.runPanelLinks('run-1', 'fe', 'u', [])).rejects.toBeInstanceOf(NotFoundException);
    expect(hidden.queryRepo.find).not.toHaveBeenCalled();
  });
});


describe('ElasticsearchService starter panels and level probe', () => {
  // Value: protects=the starter panels use the connection's level, service and message fields and every query passes the panel validator; fails_when=a placeholder is left unfilled or the error clause breaks out of the query; why_new=Elasticsearch port; seam=none; no_claim=Elasticsearch's own Lucene parser
  it('fills the starter panels from the connection and keeps each query valid', async () => {
    const { service, configRepo } = build();
    configRepo.findOne.mockResolvedValue({
      id: CFG, organizationId: ORG_A, grafanaInstanceId: GI, datasourceUid: 'es', levelField: 'log.level', serviceField: 'service.name', messageField: 'message', label: 'logs', grafanaInstance: grafana,
    });
    const created: Array<{ panelTitle: string; query: string; splitBy: string; aggregation: string }> = [];
    jest.spyOn(service, 'listQueries').mockResolvedValue([]);
    jest.spyOn(service, 'createQuery').mockImplementation(async (dto) => { created.push(dto as never); return dto as never; });
    await service.createStarterQueries({ elasticsearchConfigId: CFG, systemUnderTestId: SUT, testEnvironment: 'acc', workload: 'load' }, 'u', []);
    expect(created.map((q) => [q.panelTitle, q.splitBy, q.aggregation])).toEqual([
      ['Log lines by level', 'log.level', 'count'],
      ['Error lines by service', 'service.name', 'count'],
      ['Log volume by service', 'service.name', 'count'],
      ['Error rate by service', 'service.name', 'error_rate'],
    ]);
    expect(created[1]!.query).toMatch(/^\$entities log\.level:\(/);
    expect(created[1]!.query).toContain('"ERROR"');
    for (const q of created) expect(validateEsQuery(q.query)).toBeNull();
  });

  it('stores the field defaults on create and the new fields on update', async () => {
    const { service, configRepo } = build();
    await service.createConfig({ label: 'logs', grafanaInstanceId: GI, datasourceUid: 'es' }, 'u', []);
    expect(configRepo.save).toHaveBeenLastCalledWith(expect.objectContaining({ levelField: 'level', serviceField: 'service', messageField: 'message', timeField: '@timestamp' }));
    await service.updateConfig(CFG, { levelField: 'log.level', timeField: 'ts' }, 'u', []);
    expect(configRepo.save).toHaveBeenLastCalledWith(expect.objectContaining({ levelField: 'log.level', timeField: 'ts' }));
  });

  it('says whether the configured level field works, which would, or that none does', () => {
    expect(describeLevelProbe('level', { field: 'level', levels: ['error', 'info'], coverage: 1 })).toBe('Levels found in "level": error, info.');
    expect(describeLevelProbe('level', { field: 'level', levels: ['info'], coverage: 0.3 })).toBe('Levels found in "level": info, on 30% of documents.');
    expect(describeLevelProbe('level', { field: 'log.level', levels: ['error'], coverage: 1 }))
      .toBe('"level" carries no level on most of these documents, but "log.level" does (error): set the level field to "log.level".');
    expect(describeLevelProbe('level', null)).toMatch(/^No log level found in the field "level"/);
  });

  it('calls the level field missing only when every series of the level panel is (none)', () => {
    expect(levelLabelMissing([{ name: '(none)' }])).toBe(true);
    expect(levelLabelMissing([{ name: '(none)' }, { name: 'error' }])).toBe(false);
    expect(levelLabelMissing([])).toBe(false);
  });
});

describe('ElasticsearchService panel Explore links', () => {
  // Value: protects=a panel's Explore link queries the documents on screen: every mapping on All, the application's own mapping (or a field filter) on its tab; fails_when=the link takes only the first mapping, or ignores the selected application; why_new=Elasticsearch port; seam=none; no_claim=Explore itself
  const query = { elasticsearchConfigId: CFG, query: '$entities', aggregation: 'count', splitBy: 'level' };
  const config = { id: CFG, datasourceUid: 'es', serviceField: 'service', grafanaInstance: grafana };
  const mapping = (v: string) => ({ elasticsearchConfigId: CFG, matchers: [{ field: 'service', op: '=', value: v }], labels: [] });
  const queryOf = (url: string | null) => JSON.parse(new URL(url!).searchParams.get('panes')!).a.queries[0].query as string;
  const link = (mappings: unknown[], service?: string) => (build().service as unknown as { panelExploreLink: (...a: unknown[]) => string | null })
    .panelExploreLink(query, config, mappings, 'run-1', new Date(0), new Date(60_000), service);

  it('ORs every mapping on All, and takes the application\'s own mapping on its tab', () => {
    const both = [mapping('be'), mapping('fe')];
    expect(queryOf(link(both))).toBe('(service:"be") OR (service:"fe")');
    expect(queryOf(link(both, 'be'))).toBe('service:"be"');
  });

  it('narrows by a field filter when the application has no mapping of its own', () => {
    const one = [{ elasticsearchConfigId: CFG, matchers: [{ field: 'namespace', op: '=', value: 'shop' }], labels: [] }];
    expect(queryOf(link(one, 'be'))).toBe('(namespace:"shop") AND (service:"be")');
    expect(queryOf(link(one, '(none)'))).toBe('(namespace:"shop") AND (NOT service:*)');
  });
});
