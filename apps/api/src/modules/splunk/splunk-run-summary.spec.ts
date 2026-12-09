import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { SplunkService } from './splunk.service';
import { Capability } from '../../constants/capabilities.constants';
import { loadControlGroupForRun } from '../metrics/control-group-baseline';

jest.mock('../metrics/control-group-baseline', () => ({ loadControlGroupForRun: jest.fn(async () => null) }));

const ORG = '00000000-0000-0000-0000-00000000000a';
const SUT = '11111111-1111-1111-1111-111111111111';
const CFG = '22222222-2222-2222-2222-222222222222';
const run = {
  testRunId: 'run-1', systemUnderTestId: SUT, testEnvironment: 'acc', workload: 'load',
  startTime: new Date('2026-11-17T10:00:00Z'), endTime: new Date('2026-11-17T10:10:00Z'),
};
const config = {
  id: CFG, label: 'prod', host: 'https://splunk.example.com:8089', clientUrl: 'https://splunk.web', splunkApp: 'search',
  serviceField: 'service', levelField: 'log_level', organizationId: ORG,
};
const levelQuery = {
  id: 'q1', splunkConfigId: CFG, applicationDashboardId: 'ad-1', panelId: 1, panelTitle: 'Events by level', dashboardLabel: 'Splunk logs',
  spl: '$entities', splitBy: 'log_level', aggregation: 'count', metricUnit: 'short', maxSeries: 20, enabled: true,
};
const mapping = {
  id: 'm1', splunkConfigId: CFG, level: 'environment', indexName: 'app', sourcetype: null, hostPattern: 'be-*', labels: [],
  systemUnderTestId: SUT, testEnvironment: 'acc', workload: null,
};

function repo() {
  return {
    create: jest.fn((x) => x),
    save: jest.fn(async (x) => x),
    findOne: jest.fn(),
    find: jest.fn(async () => [] as unknown[]),
    delete: jest.fn(),
    createQueryBuilder: jest.fn(),
    target: 'x',
  };
}

function mappingQuery(rows: unknown[]) {
  const chain = { where: jest.fn(), andWhere: jest.fn(), orderBy: jest.fn(), getMany: jest.fn(async () => rows) };
  chain.where.mockReturnValue(chain);
  chain.andWhere.mockReturnValue(chain);
  chain.orderBy.mockReturnValue(chain);
  return chain;
}

function build(opts: { canAccess?: boolean } = {}) {
  const configRepo = repo();
  const mappingRepo = repo();
  const queryRepo = repo();
  const sutRepo = repo();
  const testRunRepo = repo();
  const patternRepo = repo();
  const sampleRepo = repo();
  const serviceRepo = repo();
  const authz = {
    getAccessibleOrganizations: jest.fn(async () => [ORG]),
    isGlobalAdmin: jest.fn(() => false),
    getCapabilities: jest.fn(async () => Object.values(Capability)),
    canAccessResource: jest.fn(async () => ({ allowed: opts.canAccess ?? true })),
    canModifyResource: jest.fn(async () => ({ allowed: true })),
  };
  const dataSource = { manager: { query: jest.fn(async () => [] as unknown[]) } };
  const service = new SplunkService(
    configRepo as never, mappingRepo as never, queryRepo as never, sutRepo as never,
    repo() as never, testRunRepo as never, dataSource as never,
    authz as never,
    { logCreate: jest.fn(), logUpdate: jest.fn(), logDelete: jest.fn() } as never,
    { resolve: jest.fn(async () => null) } as never,
    patternRepo as never, sampleRepo as never, serviceRepo as never,
  );
  sutRepo.findOne.mockResolvedValue({ id: SUT, organization_id: ORG, team_id: null });
  testRunRepo.findOne.mockResolvedValue(run);
  mappingRepo.createQueryBuilder.mockReturnValue(mappingQuery([mapping]));
  queryRepo.find.mockResolvedValue([levelQuery]);
  configRepo.find.mockResolvedValue([config]);
  return { service, configRepo, mappingRepo, sutRepo, queryRepo, testRunRepo, patternRepo, sampleRepo, serviceRepo, dataSource, authz };
}

/** ds_metrics answers for the run and baseline runs alike; the run window is the same for every run. */
function routeDataSource(ctx: ReturnType<typeof build>, rows: Array<Record<string, unknown>>) {
  (ctx.dataSource.manager.query as jest.Mock).mockImplementation(async (sql: string, params: unknown[] = []) => {
    if (sql.includes('FROM test_runs')) return [{ start_time: run.startTime, end_time: run.endTime }];
    if (sql.includes('FROM ds_metrics')) return rows.filter((r) => r.test_run_id === params[0]);
    return [];
  });
}

const search = (link: string | null) => new URL(link!).searchParams.get('q') ?? '';
const control = (testRuns: string[]) => (loadControlGroupForRun as unknown as jest.Mock).mockResolvedValueOnce({ testRuns });

describe('SplunkService run summary: baseline', () => {
  beforeEach(() => (loadControlGroupForRun as unknown as jest.Mock).mockReset().mockResolvedValue(null));

  it('compares with the newest five runs of the control group, never with the run itself', async () => {
    const ctx = build();
    control(['run-1', 'c1', 'c2', 'c3', 'c4', 'c5', 'c6']);
    routeDataSource(ctx, []);
    const summary = await ctx.service.runSummary('run-1', 'u', []);
    if (!summary.configured) throw new Error('expected configured');
    expect(summary.baseline).toEqual({ kind: 'control-group', testRunIds: ['c2', 'c3', 'c4', 'c5', 'c6'] });
  });

  it('uses a pinned run of the same workload, and answers 404 for one that is not in it', async () => {
    const ctx = build();
    routeDataSource(ctx, []);
    ctx.testRunRepo.findOne.mockResolvedValueOnce(run).mockResolvedValueOnce({ testRunId: 'pinned' });
    const summary = await ctx.service.runSummary('run-1', 'u', [], 'pinned');
    if (!summary.configured) throw new Error('expected configured');
    expect(summary.baseline).toEqual({ kind: 'run', testRunIds: ['pinned'] });

    ctx.testRunRepo.findOne.mockResolvedValueOnce(run).mockResolvedValueOnce(null);
    await expect(ctx.service.runSummary('run-1', 'u', [], 'elsewhere')).rejects.toThrow('Baseline run not found in this workload');
  });

  it('falls back to the workload\'s previous completed runs when there is no control group', async () => {
    const ctx = build();
    routeDataSource(ctx, []);
    ctx.testRunRepo.find.mockResolvedValue([{ testRunId: 'p1' }, { testRunId: 'p2' }]);
    const summary = await ctx.service.runSummary('run-1', 'u', []);
    if (!summary.configured) throw new Error('expected configured');
    expect(summary.baseline).toEqual({ kind: 'previous-runs', testRunIds: ['p1', 'p2'] });
  });

  it('reports no baseline when there is none to compare with', async () => {
    const ctx = build();
    routeDataSource(ctx, []);
    const summary = await ctx.service.runSummary('run-1', 'u', []);
    if (!summary.configured) throw new Error('expected configured');
    expect(summary.baseline).toEqual({ kind: 'none', testRunIds: [] });
  });
});

describe('SplunkService run summary: error rate and level field', () => {
  beforeEach(() => (loadControlGroupForRun as unknown as jest.Mock).mockReset().mockResolvedValue(null));

  it('shows the error share of the level panel, against the control group pooled over its runs', async () => {
    const ctx = build();
    control(['run-1', 'c1']);
    routeDataSource(ctx, [
      { test_run_id: 'run-1', application_dashboard_id: 'ad-1', panel_id: 1, metric_name: 'api / error', mean: 1, max_value: 2, total: 10 },
      { test_run_id: 'run-1', application_dashboard_id: 'ad-1', panel_id: 1, metric_name: 'api / info', mean: 9, max_value: 12, total: 90 },
      { test_run_id: 'c1', application_dashboard_id: 'ad-1', panel_id: 1, metric_name: 'api / error', mean: 1, max_value: 2, total: 5 },
      { test_run_id: 'c1', application_dashboard_id: 'ad-1', panel_id: 1, metric_name: 'api / info', mean: 9, max_value: 12, total: 95 },
    ]);
    const summary = await ctx.service.runSummary('run-1', 'u', []);
    if (!summary.configured) throw new Error('expected configured');
    expect(summary.levelFieldMissing).toBe(false);
    expect(summary.errorRate).toEqual({
      totalLines: 100, errorLines: 10, errorRatePct: 10, baseline: { errorRatePct: 5, runs: 1 },
    });
  });

  it('says the level field is missing when the level panel counts only (none), and shows no error rate', async () => {
    const ctx = build();
    routeDataSource(ctx, [
      { test_run_id: 'run-1', application_dashboard_id: 'ad-1', panel_id: 1, metric_name: '(none) / (none)', mean: 4, max_value: 9, total: 400 },
    ]);
    const summary = await ctx.service.runSummary('run-1', 'u', []);
    if (!summary.configured) throw new Error('expected configured');
    expect(summary.levelFieldMissing).toBe(true);
    expect(summary.errorRate).toBeNull();
  });

  // The snapshot reads a missing field's level from the event text, so a level panel split by that
  // field reading only (none) no longer means the levels are unknown.
  it('takes the error rate from the snapshot when the level panel reads only (none) but the snapshot knows levels', async () => {
    const ctx = build();
    routeDataSource(ctx, [
      { test_run_id: 'run-1', application_dashboard_id: 'ad-1', panel_id: 1, metric_name: '(none) / (none)', mean: 4, max_value: 9, total: 400 },
    ]);
    ctx.serviceRepo.find.mockResolvedValue([
      { testRunId: 'run-1', service: '(none)', splunkConfigId: CFG, totalLines: '400', errorLines: '20', warnLines: '0', levelLines: { info: 380, error: 20 } },
    ]);
    const summary = await ctx.service.runSummary('run-1', 'u', []);
    if (!summary.configured) throw new Error('expected configured');
    expect(summary.levelFieldMissing).toBe(false);
    expect(summary.errorRate).toMatchObject({ totalLines: 400, errorLines: 20, errorRatePct: 5 });
  });

  it('without a level panel, takes the error rate from the per-application snapshot', async () => {
    const ctx = build();
    ctx.queryRepo.find.mockResolvedValue([{ ...levelQuery, splitBy: null }]);
    routeDataSource(ctx, []);
    ctx.serviceRepo.find.mockResolvedValue([
      { testRunId: 'run-1', service: 'api', splunkConfigId: CFG, totalLines: '80', errorLines: '8', warnLines: '0', levelLines: null },
      { testRunId: 'run-1', service: 'web', splunkConfigId: CFG, totalLines: '20', errorLines: '2', warnLines: '0', levelLines: null },
    ]);
    const summary = await ctx.service.runSummary('run-1', 'u', []);
    if (!summary.configured) throw new Error('expected configured');
    expect(summary.errorRate).toMatchObject({ totalLines: 100, errorLines: 10, errorRatePct: 10, baseline: null });
  });

  // A panel split by another field than the connection's level field is no level panel, and a
  // snapshot that counted every line at (none) used to come out as a 0% error rate.
  it('without a level panel, says the level field is missing when the snapshot counted only (none)', async () => {
    const ctx = build();
    ctx.queryRepo.find.mockResolvedValue([{ ...levelQuery, splitBy: 'severity' }]);
    routeDataSource(ctx, []);
    ctx.serviceRepo.find.mockResolvedValue([
      { testRunId: 'run-1', service: '(none)', splunkConfigId: CFG, totalLines: '2067340', errorLines: '0', warnLines: '0', levelLines: { '(none)': 2067340 } },
    ]);
    const summary = await ctx.service.runSummary('run-1', 'u', []);
    if (!summary.configured) throw new Error('expected configured');
    expect(summary.levelFieldMissing).toBe(true);
    expect(summary.errorRate).toBeNull();
  });

  it('without a level panel, keeps the snapshot error rate when some line carries a level', async () => {
    const ctx = build();
    ctx.queryRepo.find.mockResolvedValue([{ ...levelQuery, splitBy: null }]);
    routeDataSource(ctx, []);
    ctx.serviceRepo.find.mockResolvedValue([
      { testRunId: 'run-1', service: 'api', splunkConfigId: CFG, totalLines: '100', errorLines: '0', warnLines: '0', levelLines: { '(none)': 90, info: 10 } },
    ]);
    const summary = await ctx.service.runSummary('run-1', 'u', []);
    if (!summary.configured) throw new Error('expected configured');
    expect(summary.levelFieldMissing).toBe(false);
    expect(summary.errorRate).toMatchObject({ totalLines: 100, errorLines: 0, errorRatePct: 0 });
  });
});

describe('SplunkService run summary: patterns and applications', () => {
  beforeEach(() => (loadControlGroupForRun as unknown as jest.Mock).mockReset().mockResolvedValue(null));

  it('marks a pattern new only against a baseline snapshot of the same application', async () => {
    const ctx = build();
    routeDataSource(ctx, []);
    ctx.testRunRepo.findOne.mockResolvedValueOnce(run).mockResolvedValueOnce({ testRunId: 'c9' });
    const runPatterns = [
      { testRunId: 'run-1', service: 'api', patternKey: 'k-old', pattern: 'timeout after <n>ms', level: 'error', count: '5', firstSeen: null, lastSeen: null, source: 'sampled' },
      { testRunId: 'run-1', service: 'api', patternKey: 'k-new', pattern: 'pool exhausted', level: 'error', count: '2', firstSeen: null, lastSeen: null, source: 'sampled' },
    ];
    const runServices = [
      { testRunId: 'run-1', service: 'api', splunkConfigId: CFG, totalLines: '50', errorLines: '7', warnLines: '0', levelLines: null },
    ];
    const baseline = {
      patterns: [{ testRunId: 'c9', service: 'api', patternKey: 'k-old' }],
      services: [{ testRunId: 'c9', service: 'api', splunkConfigId: CFG, totalLines: '50', errorLines: '5', warnLines: '0', levelLines: null }],
    };
    (ctx.patternRepo.find as jest.Mock).mockImplementation(async (opts: { where: { testRunId: unknown } }) =>
      typeof opts.where.testRunId === 'string' ? runPatterns : baseline.patterns);
    (ctx.serviceRepo.find as jest.Mock).mockImplementation(async (opts: { where: { testRunId: unknown } }) =>
      typeof opts.where.testRunId === 'string' ? runServices : baseline.services);

    const summary = await ctx.service.runSummary('run-1', 'u', [], 'c9');
    if (!summary.configured) throw new Error('expected configured');
    expect(summary.patterns.map((p) => [p.pattern, p.isNew])).toEqual([
      ['timeout after <n>ms', false],
      ['pool exhausted', true],
    ]);
    // Over all events there is no baseline snapshot, so no pattern count is claimed for it.
    expect(summary.newPatterns).toBeNull();
    expect(summary.baselineRunCount).toBe(1);
    expect(summary.services[0]).toMatchObject({
      service: 'api', isNew: false, newPatterns: 1, baseline: { errorRatePct: 10, runs: 1 },
    });
  });

  it('sorts applications by error lines, and gives the events without a service no link', async () => {
    const ctx = build();
    routeDataSource(ctx, []);
    ctx.serviceRepo.find.mockResolvedValue([
      { testRunId: 'run-1', service: 'web', splunkConfigId: CFG, totalLines: '20', errorLines: '2', warnLines: '0', levelLines: null },
      { testRunId: 'run-1', service: '(none)', splunkConfigId: CFG, totalLines: '9', errorLines: '5', warnLines: '0', levelLines: null },
      { testRunId: 'run-1', service: 'api', splunkConfigId: CFG, totalLines: '80', errorLines: '8', warnLines: '0', levelLines: { error: 8 } },
    ]);
    const summary = await ctx.service.runSummary('run-1', 'u', []);
    if (!summary.configured) throw new Error('expected configured');
    expect(summary.services.map((s) => s.service)).toEqual(['api', '(none)', 'web']);
    expect(summary.services[0]!.levels).toEqual({ error: 8 });
    expect(summary.services[1]!.exploreUrl).toBeNull();
    expect(search(summary.services[0]!.exploreUrl)).toContain('service="api"');
  });
});

describe('SplunkService panel links', () => {
  beforeEach(() => (loadControlGroupForRun as unknown as jest.Mock).mockReset().mockResolvedValue(null));

  it('narrows each panel to one application', async () => {
    const ctx = build();
    const links = await ctx.service.runPanelLinks('run-1', 'api', 'u', []);
    expect(links).toHaveLength(1);
    expect(links[0]).toMatchObject({ panelId: 1, title: 'Events by level' });
    expect(search(links[0]!.link)).toContain('service="api"');
    expect(search(links[0]!.link)).toContain('| timechart span=60s');
  });

  it('narrows to the events without a service field with a where clause, not a literal (none) value', async () => {
    const ctx = build();
    const [link] = await ctx.service.runPanelLinks('run-1', '(none)', 'u', []);
    expect(search(link!.link)).toContain('isnull(service)');
    expect(search(link!.link)).not.toContain('service="(none)"');
  });

  it('answers 404 to a caller who cannot see the run', async () => {
    const ctx = build({ canAccess: false });
    await expect(ctx.service.runPanelLinks('run-1', 'api', 'u', [])).rejects.toBeInstanceOf(NotFoundException);
    await expect(ctx.service.runSummary('run-1', 'u', [])).rejects.toBeInstanceOf(NotFoundException);
  });
});

describe('SplunkService connection fields', () => {
  it('stores the service and level fields, defaulting to service and log_level', async () => {
    const ctx = build();
    const repoCreate = (ctx.configRepo as unknown as { create: jest.Mock }).create;
    await ctx.service.createConfig({ label: 'a', host: 'https://splunk.example.com:8089', apiToken: 't', serviceField: 'app' }, 'u', []);
    expect(repoCreate).toHaveBeenLastCalledWith(expect.objectContaining({ serviceField: 'app', levelField: 'log_level' }));
    await ctx.service.createConfig({ label: 'b', host: 'https://splunk.example.com:8089', apiToken: 't' }, 'u', []);
    expect(repoCreate).toHaveBeenLastCalledWith(expect.objectContaining({ serviceField: 'service', levelField: 'log_level' }));
  });

  it('refuses to create a connection in an organization the caller cannot manage', async () => {
    const ctx = build();
    (ctx.authz.getCapabilities as jest.Mock).mockResolvedValueOnce([]);
    await expect(ctx.service.createConfig({ label: 'a', host: 'https://splunk.example.com:8089', apiToken: 't' }, 'u', [])).rejects.toBeInstanceOf(ForbiddenException);
  });
});

describe('SplunkService editing a source', () => {
  it('changes only the keys sent, and moves the scope with the level', async () => {
    const ctx = build();
    ctx.mappingRepo.findOne.mockResolvedValue({ ...mapping });
    const saved = await ctx.service.updateMapping('m1', { level: 'workload', workload: 'load', sourcetype: ' log4j ', hostPattern: null }, 'u', []);
    expect(saved).toMatchObject({
      level: 'workload', testEnvironment: 'acc', workload: 'load', indexName: 'app', sourcetype: 'log4j', hostPattern: null, updatedBy: 'u',
    });
  });

  it('clears environment and workload when the source goes up to the whole system', async () => {
    const ctx = build();
    ctx.mappingRepo.findOne.mockResolvedValue({ ...mapping });
    const saved = await ctx.service.updateMapping('m1', { level: 'sut' }, 'u', []);
    expect(saved).toMatchObject({ level: 'sut', testEnvironment: null, workload: null });
  });

  it('refuses an edit that would read every index of Splunk, and an empty index', async () => {
    const ctx = build();
    ctx.mappingRepo.findOne.mockResolvedValue({ ...mapping });
    await expect(ctx.service.updateMapping('m1', { indexName: '*', hostPattern: '' }, 'u', [])).rejects.toBeInstanceOf(BadRequestException);
    ctx.mappingRepo.findOne.mockResolvedValue({ ...mapping });
    await expect(ctx.service.updateMapping('m1', { indexName: '  ' }, 'u', [])).rejects.toBeInstanceOf(BadRequestException);
  });

  it('answers 409 when the edit collides with another source, and 404 for an unknown one', async () => {
    const ctx = build();
    ctx.mappingRepo.findOne.mockResolvedValue({ ...mapping });
    ctx.mappingRepo.save.mockRejectedValueOnce(Object.assign(new Error('dup'), { code: '23505' }));
    await expect(ctx.service.updateMapping('m1', { indexName: 'other' }, 'u', [])).rejects.toBeInstanceOf(ConflictException);
    ctx.mappingRepo.findOne.mockResolvedValue(null);
    await expect(ctx.service.updateMapping('nope', { indexName: 'x' }, 'u', [])).rejects.toBeInstanceOf(NotFoundException);
  });
});

describe('SplunkService log fields per system', () => {
  beforeEach(() => (loadControlGroupForRun as unknown as jest.Mock).mockReset().mockResolvedValue(null));

  // The run's system can name its own level field; the panel split by THAT field is the level panel,
  // and the card names that field, even though the connection still says log_level.
  it('reads the level panel and the card labels from the system\'s fields over the connection\'s', async () => {
    const ctx = build();
    ctx.sutRepo.findOne.mockResolvedValue({ id: SUT, organization_id: ORG, team_id: null, splunk_level_field: 'severity', splunk_service_field: 'app_name' });
    ctx.queryRepo.find.mockResolvedValue([{ ...levelQuery, splitBy: 'severity' }]);
    routeDataSource(ctx, [
      { test_run_id: 'run-1', application_dashboard_id: 'ad-1', panel_id: 1, metric_name: '(none) / ERROR', mean: 1, max_value: 2, total: 10 },
      { test_run_id: 'run-1', application_dashboard_id: 'ad-1', panel_id: 1, metric_name: '(none) / INFO', mean: 9, max_value: 9, total: 90 },
    ]);
    const summary = await ctx.service.runSummary('run-1', 'u', []);
    if (!summary.configured) throw new Error('expected configured');
    expect(summary.connection).toMatchObject({ levelLabel: 'severity', serviceLabel: 'app_name' });
    expect(summary.panels[0]!.isLevelPanel).toBe(true);
    expect(summary.errorRate).toMatchObject({ totalLines: 100, errorLines: 10 });
  });

  it('falls back to the connection\'s field where the system sets none', async () => {
    const ctx = build();
    ctx.sutRepo.findOne.mockResolvedValue({ id: SUT, organization_id: ORG, team_id: null, splunk_level_field: null, splunk_service_field: 'app_name' });
    routeDataSource(ctx, []);
    const summary = await ctx.service.runSummary('run-1', 'u', []);
    if (!summary.configured) throw new Error('expected configured');
    expect(summary.connection).toMatchObject({ levelLabel: 'log_level', serviceLabel: 'app_name' });
  });

  it('sets, keeps and clears the system\'s fields', async () => {
    const ctx = build();
    ctx.sutRepo.findOne.mockResolvedValue({ id: SUT, organization_id: ORG, team_id: null, splunk_level_field: 'severity', splunk_service_field: null });
    // An absent key keeps the stored value; an empty one clears it back to the connection's.
    await expect(ctx.service.setSystemLogFields(SUT, { serviceField: ' app_name ' }, 'u', []))
      .resolves.toEqual({ levelField: 'severity', serviceField: 'app_name' });
    await expect(ctx.service.setSystemLogFields(SUT, { levelField: '' }, 'u', []))
      .resolves.toEqual({ levelField: null, serviceField: 'app_name' });
  });
});
