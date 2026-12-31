import { INestApplication, NotFoundException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import request from 'supertest';
import { TestRunsDataSourcesController } from '../controllers/test-runs-data-sources.controller';
import { TestRunsDataSourcesService } from './test-runs-data-sources.service';
import { TraceAnalysisService } from '../../trace-analysis/trace-analysis.service';
import { TestRunsQueryService } from './test-runs-query.service';
import { PyroscopeAnalysisService } from '../../pyroscope/pyroscope-analysis.service';
import {
  TestRun,
  SystemUnderTest,
  TracingService,
  PyroscopeInstance,
  ApplicationDashboard,
  MetricsSource,
  DynatraceConfig,
  DsMetricStatistics,
} from '../../../entities';
import { TempoService } from '../../tempo/tempo.service';
import { ProxyResolverService } from '../../proxy/proxy-resolver.service';
import { createMockRepository } from '../../../../test/helpers/mock-repository.factory';

// ─── Fixtures ─────────────────────────────────────────────────────────────────

const SUT_ID = 'sut-uuid-1';
const TEST_RUN_UUID = 'tr-uuid-1';
const DT_CONFIG_ID = 'dt-cfg-uuid-1';
const METRICS_SOURCE_ID = 'ms-uuid-1';

function makeSut(overrides: Partial<SystemUnderTest> = {}): SystemUnderTest {
  return { id: SUT_ID, name: 'afterburner', ...overrides } as SystemUnderTest;
}

function makeTestRun(overrides: Partial<TestRun> = {}): TestRun {
  return {
    id: TEST_RUN_UUID,
    testRunId: 'afterburner-acc-loadtest-001',
    systemUnderTestId: SUT_ID,
    testEnvironment: 'acc',
    workload: 'loadTest',
    systemUnderTest: makeSut(),
    ...overrides,
  } as unknown as TestRun;
}

function makeDynatraceConfig(overrides: Partial<DynatraceConfig> = {}): DynatraceConfig {
  return {
    id: DT_CONFIG_ID,
    label: 'Demo Dynatrace',
    host: 'http://localhost:8061',
    dynatraceType: 'saas',
    ...overrides,
  } as DynatraceConfig;
}

function makeMetricsSource(overrides: Partial<MetricsSource> = {}): MetricsSource {
  return {
    id: METRICS_SOURCE_ID,
    systemUnderTestId: SUT_ID,
    testEnvironment: 'acc',
    workload: 'loadTest',
    sourceType: 'dynatrace',
    sourceConfigId: DT_CONFIG_ID,
    externalRef: DT_CONFIG_ID,
    displayName: 'Demo Dynatrace',
    displayLabel: 'loadTest',
    ...overrides,
  } as MetricsSource;
}

// ─── Tests ────────────────────────────────────────────────────────────────────

describe('TestRunsDataSourcesService — getConnectedSources (Dynatrace)', () => {
  let service: TestRunsDataSourcesService;

  const testRunRepo = createMockRepository<TestRun>();
  const tracingServiceRepo = createMockRepository<TracingService>();
  const pyroscopeInstanceRepo = createMockRepository<PyroscopeInstance>();
  const appDashboardRepo = createMockRepository<ApplicationDashboard>();
  const metricsSourceRepo = createMockRepository<MetricsSource>();
  const dynatraceConfigRepo = createMockRepository<DynatraceConfig>();
  const metricStatisticsRepo = createMockRepository<DsMetricStatistics>();
  const tempoService = { searchTraces: jest.fn(), getTrace: jest.fn(), authHeaders: jest.fn().mockResolvedValue({}) } as unknown as TempoService;

  beforeEach(async () => {
    jest.clearAllMocks();

    tracingServiceRepo.find.mockResolvedValue([]);
    appDashboardRepo.find.mockResolvedValue([]);
    pyroscopeInstanceRepo.findOne.mockResolvedValue(null);

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        TestRunsDataSourcesService,
        { provide: getRepositoryToken(TestRun), useValue: testRunRepo },
        { provide: getRepositoryToken(TracingService), useValue: tracingServiceRepo },
        { provide: getRepositoryToken(PyroscopeInstance), useValue: pyroscopeInstanceRepo },
        { provide: getRepositoryToken(ApplicationDashboard), useValue: appDashboardRepo },
        { provide: getRepositoryToken(MetricsSource), useValue: metricsSourceRepo },
        { provide: getRepositoryToken(DynatraceConfig), useValue: dynatraceConfigRepo },
        { provide: getRepositoryToken(DsMetricStatistics), useValue: metricStatisticsRepo },
        { provide: TempoService, useValue: tempoService },
        { provide: ProxyResolverService, useValue: { resolve: jest.fn().mockResolvedValue(null) } },
        { provide: TraceAnalysisService, useValue: { summarizeTraces: jest.fn(), compareTraces: jest.fn() } },
        { provide: TestRunsQueryService, useValue: { findOne: jest.fn() } },
        { provide: PyroscopeAnalysisService, useValue: { analyzeFlamegraphs: jest.fn() } },
      ],
    }).compile();

    service = module.get(TestRunsDataSourcesService);
  });

  it('returns dynatrace.available: true when a MetricsSource row exists for the SUT/env/workload', async () => {
    testRunRepo.findOne.mockResolvedValue(makeTestRun());
    metricsSourceRepo.find.mockResolvedValue([makeMetricsSource()]);
    dynatraceConfigRepo.findBy.mockResolvedValue([makeDynatraceConfig()]);

    const result = await service.getConnectedSources(TEST_RUN_UUID, 'user-1', []);

    expect(result.dynatrace.available).toBe(true);
    expect(result.dynatrace.configs).toHaveLength(1);
    expect(result.dynatrace.configs[0]).toEqual({
      id: DT_CONFIG_ID,
      label: 'Demo Dynatrace',
      host: 'http://localhost:8061',
    });
  });

  it('returns dynatrace.available: false when no MetricsSource rows exist for the SUT', async () => {
    testRunRepo.findOne.mockResolvedValue(makeTestRun());
    metricsSourceRepo.find.mockResolvedValue([]);

    const result = await service.getConnectedSources(TEST_RUN_UUID, 'user-1', []);

    expect(result.dynatrace.available).toBe(false);
    expect(result.dynatrace.configs).toHaveLength(0);
  });

  it('deduplicates configs when multiple MetricsSource rows share the same sourceConfigId', async () => {
    testRunRepo.findOne.mockResolvedValue(makeTestRun());
    metricsSourceRepo.find.mockResolvedValue([
      makeMetricsSource({ id: 'ms-1' }),
      makeMetricsSource({ id: 'ms-2' }),
    ]);
    dynatraceConfigRepo.findBy.mockResolvedValue([makeDynatraceConfig()]);

    const result = await service.getConnectedSources(TEST_RUN_UUID, 'user-1', []);

    expect(result.dynatrace.configs).toHaveLength(1);
    // deduplication means only one unique configId → findBy called once with a single-element array
    expect(dynatraceConfigRepo.findBy).toHaveBeenCalledTimes(1);
  });

  it('queries metrics_sources by SUT id, environment, workload, and source_type=dynatrace', async () => {
    testRunRepo.findOne.mockResolvedValue(makeTestRun({ testEnvironment: 'prod', workload: 'stress' }));
    metricsSourceRepo.find.mockResolvedValue([]);

    await service.getConnectedSources(TEST_RUN_UUID, 'user-1', []);

    expect(metricsSourceRepo.find).toHaveBeenCalledWith({
      where: {
        systemUnderTestId: SUT_ID,
        testEnvironment: 'prod',
        workload: 'stress',
        sourceType: 'dynatrace',
      },
    });
  });
});

describe('TestRunsDataSourcesService — trace summary and compare', () => {
  let service: TestRunsDataSourcesService;

  const testRunRepo = createMockRepository<TestRun>();
  const tracingServiceRepo = createMockRepository<TracingService>();
  const traceAnalysis = { summarizeTraces: jest.fn(), compareTraces: jest.fn() };
  const queryService = { findOne: jest.fn() };
  const tempo = { searchTraces: jest.fn() };

  const current = makeTestRun({
    startTime: new Date('2026-12-01T10:00:00Z'),
    endTime: new Date('2026-12-01T11:00:00Z'),
  });
  const baseline = makeTestRun({
    id: 'tr-uuid-2',
    testRunId: 'afterburner-acc-loadtest-000',
    startTime: new Date('2026-11-30T10:00:00Z'),
    endTime: new Date('2026-11-30T10:30:00Z'),
  });

  beforeEach(async () => {
    jest.clearAllMocks();

    testRunRepo.findOne.mockImplementation(async (opts) => {
      const where = (opts as { where: { testRunId?: string; id?: string } }).where;
      if (where.testRunId === current.testRunId || where.id === current.id) return current;
      if (where.testRunId === baseline.testRunId || where.id === baseline.id) return baseline;
      return null;
    });
    tracingServiceRepo.find.mockResolvedValue([
      { tracingInstanceId: 'ti-gateway', serviceNames: ['gateway'], sampleSize: null, fetchConcurrency: null, testEnvironment: null },
      { tracingInstanceId: 'ti-checkout', serviceNames: ['checkout'], sampleSize: 40, fetchConcurrency: 3, testRunIdAttribute: 'msg.run', requestNameAttribute: 'msg.req', testEnvironment: null },
    ] as unknown as TracingService[]);
    queryService.findOne.mockResolvedValue({});
    traceAnalysis.summarizeTraces.mockResolvedValue({ totalCount: 0 });
    traceAnalysis.compareTraces.mockResolvedValue({ summary: {} });

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        TestRunsDataSourcesService,
        { provide: getRepositoryToken(TestRun), useValue: testRunRepo },
        { provide: getRepositoryToken(TracingService), useValue: tracingServiceRepo },
        { provide: getRepositoryToken(PyroscopeInstance), useValue: createMockRepository<PyroscopeInstance>() },
        { provide: getRepositoryToken(ApplicationDashboard), useValue: createMockRepository<ApplicationDashboard>() },
        { provide: getRepositoryToken(MetricsSource), useValue: createMockRepository<MetricsSource>() },
        { provide: getRepositoryToken(DynatraceConfig), useValue: createMockRepository<DynatraceConfig>() },
        { provide: getRepositoryToken(DsMetricStatistics), useValue: createMockRepository<DsMetricStatistics>() },
        { provide: TempoService, useValue: tempo },
        { provide: ProxyResolverService, useValue: { resolve: jest.fn() } },
        { provide: TraceAnalysisService, useValue: traceAnalysis },
        { provide: TestRunsQueryService, useValue: queryService },
        { provide: PyroscopeAnalysisService, useValue: { analyzeFlamegraphs: jest.fn() } },
      ],
    }).compile();

    service = module.get(TestRunsDataSourcesService);
  });

  it('checks access, then summarises with the tracing instance that lists the service and the run window', async () => {
    await service.getTraceSummary(
      current.testRunId,
      { service: 'checkout', scenario: 'Checkout', transaction: 'T04' },
      'user-1',
      ['org-member'],
    );

    expect(queryService.findOne).toHaveBeenCalledWith(TEST_RUN_UUID, 'user-1', ['org-member']);
    expect(traceAnalysis.summarizeTraces).toHaveBeenCalledWith(expect.objectContaining({
      testRunId: current.testRunId,
      tracingInstanceId: 'ti-checkout',
      sampleSize: 40,
      fetchConcurrency: 3,
      testRunIdAttribute: 'msg.run',
      requestNameAttribute: 'msg.req',
      startTime: '2026-12-01T10:00:00.000Z',
      endTime: '2026-12-01T11:00:00.000Z',
      runStartTime: '2026-12-01T10:00:00.000Z',
      runEndTime: '2026-12-01T11:00:00.000Z',
    }));
  });

  it('narrows the summary to a window the caller gives, keeping the run window for the empty-range hint', async () => {
    await service.getTraceSummary(
      current.testRunId,
      { service: 'checkout', scenario: 'Checkout', transaction: 'T04', startTime: '2026-12-01T10:15:00.000Z' },
      'user-1',
      [],
    );

    expect(traceAnalysis.summarizeTraces).toHaveBeenCalledWith(expect.objectContaining({
      startTime: '2026-12-01T10:15:00.000Z',
      endTime: '2026-12-01T11:00:00.000Z',
      runStartTime: '2026-12-01T10:00:00.000Z',
    }));
  });

  it('searches slow traces on the instance, and by the attribute names, of the tracing service that lists the service', async () => {
    const instance = (id: string) => ({ id, tracingApiUrl: 'http://tempo', tracingUi: 'tempo' });
    tracingServiceRepo.find.mockResolvedValue([
      { tracingInstance: instance('ti-gateway'), serviceNames: ['gateway'], testEnvironment: null },
      { tracingInstance: instance('ti-checkout'), serviceNames: ['checkout'], testRunIdAttribute: 'msg.run', requestNameAttribute: 'msg.req', testEnvironment: null },
    ] as unknown as TracingService[]);
    tempo.searchTraces.mockResolvedValue({ traces: [] });

    await service.getSlowTraces(current.testRunId, 'checkout', 10, 'user-1', [], 'Checkout', 'T04');

    expect(tempo.searchTraces).toHaveBeenCalledWith(expect.objectContaining({
      tracingInstanceId: 'ti-checkout',
      testRunIdAttribute: 'msg.run',
      requestNameAttribute: 'msg.req',
    }));
  });

  it('falls back to the first tracing service when none lists the service', async () => {
    await service.getTraceSummary(
      current.testRunId,
      { service: 'unknown-service', scenario: 'Checkout', transaction: 'T04' },
      'user-1',
      [],
    );

    expect(traceAnalysis.summarizeTraces).toHaveBeenCalledWith(expect.objectContaining({
      tracingInstanceId: 'ti-gateway',
    }));
  });

  it('never queries Tempo for a run the caller cannot see', async () => {
    queryService.findOne.mockRejectedValue(new NotFoundException('denied'));

    await expect(
      service.getTraceSummary(current.testRunId, { service: 'checkout', scenario: 'Checkout', transaction: 'T04' }, 'user-2', []),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(traceAnalysis.summarizeTraces).not.toHaveBeenCalled();
  });

  it('gates the existing trace routes too: a caller outside the run reads no tracing data', async () => {
    queryService.findOne.mockRejectedValue(new NotFoundException('denied'));

    await expect(
      service.getSlowTraces(current.testRunId, 'checkout', 10, 'user-2', []),
    ).rejects.toBeInstanceOf(NotFoundException);
    await expect(
      service.getTraceDetail(current.testRunId, 'a'.repeat(32), 'user-2', []),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(queryService.findOne).toHaveBeenCalledWith(TEST_RUN_UUID, 'user-2', []);
    expect(tracingServiceRepo.find).not.toHaveBeenCalled();
    expect(traceAnalysis.summarizeTraces).not.toHaveBeenCalled();
  });

  it('refuses when the run has no tracing service at all', async () => {
    tracingServiceRepo.find.mockResolvedValue([]);

    await expect(
      service.getTraceSummary(current.testRunId, { service: 'checkout', scenario: 'Checkout', transaction: 'T04' }, 'user-1', []),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(traceAnalysis.summarizeTraces).not.toHaveBeenCalled();
  });

  it('compares this run against the baseline, each over its own window, after checking access to both', async () => {
    await service.compareRunTraces(
      current.testRunId,
      baseline.testRunId,
      { service: 'checkout', scenario: 'Checkout', transaction: 'T04' },
      'user-1',
      [],
    );

    expect(queryService.findOne).toHaveBeenCalledTimes(2);
    expect(traceAnalysis.compareTraces).toHaveBeenCalledWith(expect.objectContaining({
      currentTestRunId: current.testRunId,
      baselineTestRunId: baseline.testRunId,
      tracingInstanceId: 'ti-checkout',
      currentStartTime: '2026-12-01T10:00:00.000Z',
      currentEndTime: '2026-12-01T11:00:00.000Z',
      baselineStartTime: '2026-11-30T10:00:00.000Z',
      baselineEndTime: '2026-11-30T10:30:00.000Z',
    }));
  });
});

describe('TestRunsDataSourcesService — getFlamegraph', () => {
  const testRunRepo = createMockRepository<TestRun>();
  const pyroscopeInstanceRepo = createMockRepository<PyroscopeInstance>();
  const queryService = { findOne: jest.fn() };
  let app: INestApplication;
  let fetchSpy: jest.SpyInstance;

  /** A profile of `count` functions under the root; function i has i + 1 self samples. */
  function profile(count: number) {
    const samples = Array.from({ length: count }, (_, i) => i + 1);
    const total = samples.reduce((a, b) => a + b, 0);
    return {
      flamebearer: {
        names: ['total', ...samples.map(n => `com/acme/Service.method${n}`)],
        levels: [[0, total, 0, 0], samples.flatMap((n, i) => [0, n, n, i + 1])],
        numTicks: total,
        maxSelf: count,
      },
    };
  }

  function pyroscopeAnswers(body: unknown) {
    fetchSpy = jest.spyOn(global, 'fetch').mockImplementation(async () => new Response(JSON.stringify(body)));
  }

  beforeEach(async () => {
    jest.clearAllMocks();
    queryService.findOne.mockResolvedValue({});
    testRunRepo.findOne.mockResolvedValue(
      makeTestRun({
        startTime: new Date('2026-12-01T10:00:00Z'),
        endTime: new Date('2026-12-01T11:00:00Z'),
        systemUnderTest: {
          id: SUT_ID,
          name: 'afterburner',
          pyroscope_instance_id: 'pyro-1',
          pyroscope_configurations: [{ application: 'afterburner-fe', profiler: 'process_cpu/cpu' }],
        } as unknown as TestRun['systemUnderTest'],
      }),
    );
    pyroscopeInstanceRepo.findOne.mockResolvedValue({
      id: 'pyro-1',
      pyroscopeUrl: 'https://pyroscope.example.com',
    } as PyroscopeInstance);

    const module: TestingModule = await Test.createTestingModule({
      controllers: [TestRunsDataSourcesController],
      providers: [
        TestRunsDataSourcesService,
        { provide: getRepositoryToken(TestRun), useValue: testRunRepo },
        { provide: getRepositoryToken(TracingService), useValue: createMockRepository<TracingService>() },
        { provide: getRepositoryToken(PyroscopeInstance), useValue: pyroscopeInstanceRepo },
        { provide: getRepositoryToken(ApplicationDashboard), useValue: createMockRepository<ApplicationDashboard>() },
        { provide: getRepositoryToken(MetricsSource), useValue: createMockRepository<MetricsSource>() },
        { provide: getRepositoryToken(DynatraceConfig), useValue: createMockRepository<DynatraceConfig>() },
        { provide: getRepositoryToken(DsMetricStatistics), useValue: createMockRepository<DsMetricStatistics>() },
        { provide: TempoService, useValue: {} },
        { provide: ProxyResolverService, useValue: {} },
        { provide: TraceAnalysisService, useValue: {} },
        { provide: TestRunsQueryService, useValue: queryService },
        { provide: PyroscopeAnalysisService, useValue: { analyzeFlamegraphs: jest.fn() } },
      ],
    }).compile();
    app = module.createNestApplication();
    await app.init();
  });

  afterEach(async () => {
    fetchSpy.mockRestore();
    await app.close();
  });

  const get = (detailLevel: string) =>
    request(app.getHttpServer())
      .get(`/test-runs/${TEST_RUN_UUID}/flamegraph`)
      .query({ service: 'afterburner-fe', detailLevel });

  // Over HTTP: a returned string goes out as text/html, which the MCP client cannot parse.
  it('answers JSON with the hottest functions first', async () => {
    pyroscopeAnswers(profile(3));

    const res = await get('summary').expect(200).expect('Content-Type', /application\/json/);

    expect(res.body).toEqual({
      collapsedStacks: 'com/acme/Service.method3 3\ncom/acme/Service.method2 2\ncom/acme/Service.method1 1',
      stackCount: 3,
      truncated: false,
      totalSamples: 6,
      // Called straight from the root: there is no caller to name.
      callers: [3, 2, 1].map(n => ({
        function: `com/acme/Service.method${n}`,
        percentage: [16.7, 33.3, 50][n - 1],
        calledFrom: [],
      })),
    });
  });

  it('marks a cut list and still counts the samples of the whole profile', async () => {
    pyroscopeAnswers(profile(60));

    const { body } = await get('summary').expect(200);

    expect(body).toMatchObject({ stackCount: 50, truncated: true, totalSamples: 1830 });
    expect(body.collapsedStacks.split('\n')).toHaveLength(50);
    expect(body.callers).toHaveLength(5);
    const full = (await get('full')).body;
    expect(full).toMatchObject({ stackCount: 60, truncated: false });
    expect(full.callers).toHaveLength(10);
  });

  it('answers JSON for a profile without samples', async () => {
    pyroscopeAnswers({ flamebearer: { names: ['total'], levels: [[0, 0, 0, 0]], numTicks: 0, maxSelf: 0 } });

    const res = await get('summary').expect(200);

    expect(res.body).toEqual({ collapsedStacks: '', stackCount: 0, truncated: false, totalSamples: 0, callers: [] });
  });
});

describe('TestRunsDataSourcesService — compareFlamegraphs', () => {
  const testRunRepo = createMockRepository<TestRun>();
  const queryService = { findOne: jest.fn() };
  const analysis = { analyzeFlamegraphs: jest.fn() };
  let service: TestRunsDataSourcesService;

  const CPU = 'process_cpu:cpu:nanoseconds:cpu:nanoseconds';
  const MEMORY = 'memory:alloc_in_new_tlab_bytes:bytes:space:bytes';
  const sut = {
    id: SUT_ID,
    name: 'afterburner',
    pyroscope_instance_id: 'pyro-1',
    pyroscope_configurations: [
      { application: 'fe', profiler: CPU },
      { application: 'fe', profiler: MEMORY },
    ],
  } as unknown as TestRun['systemUnderTest'];
  const run = (id: string, day: string, systemUnderTest = sut) =>
    makeTestRun({
      id,
      testRunId: id,
      systemUnderTest,
      startTime: new Date(`2026-12-${day}T10:00:00Z`),
      endTime: new Date(`2026-12-${day}T11:00:00Z`),
    });
  const runs = [run('current', '02'), run('baseline', '01'), run('elsewhere', '01', { ...sut, id: 'other' } as typeof sut)];

  const diff = {
    function: 'hot', baselineSamples: 1, currentSamples: 2, delta: 1, deltaPercent: 100, significance: 'high',
    changeType: 'regression', baselinePercent: 8.3589, currentPercent: 71.4045, deltaPoints: 63.05,
    baselinePerSecond: 2982455.97, currentPerSecond: 83618416.37, calledFrom: [{ percentage: 100, path: 'a > b' }],
  };
  const answer = (overrides = {}) => ({
    summary: {
      baselineTotal: 10, currentTotal: 20, totalDelta: 10, totalDeltaPercent: 100, unit: 'nanoseconds',
      baselinePerSecond: 35679822.5, currentPerSecond: 117105256.6, perSecondDeltaPercent: 228.2114,
    },
    topFunctionChanges: [], regressions: Array(12).fill(diff), improvements: [],
    newHotspots: [], improvedFunctions: [], tableReport: '',
    ...overrides,
  });

  beforeEach(async () => {
    jest.clearAllMocks();
    queryService.findOne.mockResolvedValue({});
    analysis.analyzeFlamegraphs.mockResolvedValue(answer());
    testRunRepo.findOne.mockImplementation(async opts => {
      const { where } = opts as { where: { testRunId?: string } };
      return runs.find(r => r.testRunId === where.testRunId) ?? null;
    });
    const repo = () => createMockRepository();
    const module = await Test.createTestingModule({
      providers: [
        TestRunsDataSourcesService,
        { provide: getRepositoryToken(TestRun), useValue: testRunRepo },
        ...[TracingService, PyroscopeInstance, ApplicationDashboard, MetricsSource, DynatraceConfig, DsMetricStatistics].map(
          entity => ({ provide: getRepositoryToken(entity), useValue: repo() }),
        ),
        ...[TempoService, ProxyResolverService, TraceAnalysisService].map(provide => ({ provide, useValue: {} })),
        { provide: TestRunsQueryService, useValue: queryService },
        { provide: PyroscopeAnalysisService, useValue: analysis },
      ],
    }).compile();
    service = module.get(TestRunsDataSourcesService);
  });

  const compare = (baseline = 'baseline', profiler?: string) =>
    service.compareFlamegraphs('current', baseline, 'fe', profiler, 'user-1', []);

  it('compares the whole of both runs and returns a short, rounded list', async () => {
    const result = await compare();

    expect(analysis.analyzeFlamegraphs).toHaveBeenCalledWith(
      {
        pyroscopeInstanceId: 'pyro-1',
        application: 'fe',
        profilerLabel: CPU,
        baselineStartTime: Date.parse('2026-12-01T10:00:00Z'),
        baselineEndTime: Date.parse('2026-12-01T11:00:00Z'),
        currentStartTime: Date.parse('2026-12-02T10:00:00Z'),
        currentEndTime: Date.parse('2026-12-02T11:00:00Z'),
      },
      'user-1',
      [],
    );
    expect(result).toMatchObject({
      testRunId: 'current',
      baselineTestRunId: 'baseline',
      profiler: CPU,
      unit: 'nanoseconds',
      totals: { baselinePerSecond: 35679823, currentPerSecond: 117105257, changePercent: 228.2 },
      decreases: [],
    });
    expect(result.increases).toHaveLength(10);
    expect(result.increases[0]).toEqual({
      function: 'hot', baselineShare: 8.4, currentShare: 71.4,
      baselinePerSecond: 2982456, currentPerSecond: 83618416, calledFrom: [{ percentage: 100, path: 'a > b' }],
    });
  });

  it('uses the named profiler', async () => {
    expect((await compare('baseline', MEMORY)).profiler).toBe(MEMORY);
    await expect(compare('baseline', 'nope')).rejects.toThrow(/Available: fe \(process_cpu/);
  });

  it('checks access to both runs', async () => {
    queryService.findOne.mockImplementation(async (id: string) => {
      if (id === 'baseline') throw new NotFoundException('Test run not found');
      return {};
    });

    await expect(compare()).rejects.toBeInstanceOf(NotFoundException);
    expect(analysis.analyzeFlamegraphs).not.toHaveBeenCalled();
  });

  it('refuses a baseline of another system', async () => {
    await expect(compare('elsewhere')).rejects.toThrow(/same system under test/);
  });

  it('reports a Pyroscope failure and a run without samples instead of "no change"', async () => {
    analysis.analyzeFlamegraphs.mockResolvedValueOnce(answer({ error: 'refused' }));
    await expect(compare()).rejects.toThrow('Failed to compare profiles: refused');

    const empty = answer();
    empty.summary.baselineTotal = 0;
    analysis.analyzeFlamegraphs.mockResolvedValueOnce(empty);
    await expect(compare()).rejects.toThrow(/no .* samples of "fe" for test run baseline/);
  });
});
