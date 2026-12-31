import { Injectable, Logger, NotFoundException, BadRequestException, BadGatewayException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import { withRequestEm } from '../../../common/db/request-em';
import axios from 'axios';
import { TracingUI } from '@perfana/shared';
import { TempoService } from '../../tempo/tempo.service';
import { traceAttributesOf, type TraceAttributeNamesDto } from '../../tempo/dto/tempo.dto';
import { tracingServicesForRun } from '../../tracing-services/tracing-services-for-run';
import type { ElasticTraceFilter } from '../../tempo/elastic-apm';
import { ProxyResolverService } from '../../proxy/proxy-resolver.service';
import { validateExternalUrl } from '../../../common/security/url-validator';
import { pyroscopeAuthHeaders, pyroscopeServerUrl } from '../../pyroscope/pyroscope-auth';
import { TraceAnalysisService } from '../../trace-analysis/trace-analysis.service';
import type { TraceAnalysisResponseDto, TraceRunSummary } from '../../trace-analysis/dto/trace-analysis.dto';
import { TestRunsQueryService } from './test-runs-query.service';
import { hottestCallers, type FlamegraphCallers } from '../../pyroscope/flamegraph-callers';
import { PyroscopeAnalysisService } from '../../pyroscope/pyroscope-analysis.service';
import type { FlamegraphDiffDto } from '../../pyroscope/dto/pyroscope-analysis.dto';

const DOWNSTREAM_TIMEOUT_MS = 10_000;

/** Per direction. The answer goes to an AI agent, which pays for it on every later step. */
const MAX_COMPARED_FUNCTIONS = 10;

/** How much of the callers `getFlamegraph` returns: a few KB, because an AI agent pays for it on every later step. */
const CALLER_LIMITS = {
  summary: { functions: 5, depth: 6 },
  full: { functions: 10, depth: 12 },
};
import {
  TestRun,
  SystemUnderTest,
  TracingService,
  TracingInstance,
  PyroscopeInstance,
  ApplicationDashboard,
  MetricsSource,
  DynatraceConfig,
  DsMetricStatistics,
} from '../../../entities';

// ─── Response shape interfaces ────────────────────────────────────────────────

interface GrafanaSourceInfo {
  available: boolean;
  instances: Array<{ id: string; label: string; url: string }>;
  dashboardCount: number;
}

interface TempoSourceInfo {
  available: boolean;
  instances: Array<{ id: string; label: string; apiUrl: string }>;
}

interface PyroscopeSourceInfo {
  available: boolean;
  instance: { id: string; label: string; backendUrl: string } | null;
  configurations: Array<{ application: string; profiler: string }>;
}

interface DynatraceSourceInfo {
  available: boolean;
  configs: Array<{ id: string; label: string; host: string }>;
}

export interface ConnectedSourcesResult {
  grafana: GrafanaSourceInfo;
  tempo: TempoSourceInfo;
  pyroscope: PyroscopeSourceInfo;
  dynatrace: DynatraceSourceInfo;
}

export interface TraceSearchResult {
  traceId: string;
  durationMs: number;
  startTimeUnixNano: string;
  spanCount: number;
  rootServiceName: string;
  rootTraceName: string;
}

export interface TraceDetailsResult {
  traceId: string;
  spans: unknown[];
  durationMs: number;
  spanCount: number;
}

export interface HotspotEntry {
  function: string;
  samples: number;
  percentage: number;
}

/**
 * The hottest functions of a CPU profile. JSON on purpose, never a bare string: Nest sends a returned
 * string as text/html, which every JSON client (the MCP server's `get_flamegraph`) fails to parse.
 * apps/mcp keeps a copy of this shape in `perfana-client.ts`.
 */
export interface FlamegraphResult {
  /** One line per function, `<function> <self samples>`, hottest first. */
  collapsedStacks: string;
  /** Lines in `collapsedStacks`. */
  stackCount: number;
  /** True when the profile holds more functions than `detailLevel` returns. */
  truncated: boolean;
  /** Samples of the whole profile, including the functions left out. */
  totalSamples: number;
  /** Which code called the hottest functions, for those with at least 1% of the profile. */
  callers: FlamegraphCallers[];
}

/** A function in a profile comparison, trimmed to what an AI agent needs. */
export interface FlamegraphChange {
  function: string;
  /** Share of each profile, in percent. */
  baselineShare: number;
  currentShare: number;
  /** Use per second of the run, in the comparison's unit. */
  baselinePerSecond: number;
  currentPerSecond: number;
  calledFrom: Array<{ percentage: number; path: string }>;
}

export interface FlamegraphComparisonResult {
  testRunId: string;
  baselineTestRunId: string;
  profiler: string;
  unit: string;
  totals: { baselinePerSecond: number; currentPerSecond: number; changePercent: number };
  increases: FlamegraphChange[];
  decreases: FlamegraphChange[];
}

interface PanelSummary {
  panelId: number;
  title: string;
  metrics: Array<{
    name: string;
    min: number | null;
    max: number | null;
    avg: number | null;
    last: number | null;
  }>;
}

export interface DashboardSnapshotResult {
  dashboardName: string;
  dashboardLabel: string;
  panels: PanelSummary[];
}

export interface DynatraceProblem {
  problemId: string;
  title: string;
  status: string;
  severityLevel: string;
  startTime: string;
  endTime?: string;
  impactLevel: string;
}

// ─── Internal Pyroscope profile type ──────────────────────────────────────────

interface PyroscopeProfile {
  flamebearer: {
    names: string[];
    levels: number[][];
    numTicks: number;
    maxSelf: number;
  };
  metadata?: Record<string, unknown>;
}

// ─── Dynatrace API timeout ─────────────────────────────────────────────────────

const DYNATRACE_TIMEOUT_MS = 10_000;

@Injectable()
export class TestRunsDataSourcesService {
  private readonly logger = new Logger(TestRunsDataSourcesService.name);

  constructor(
    @InjectRepository(TestRun)
    private readonly testRunRepo: Repository<TestRun>,
    @InjectRepository(TracingService)
    private readonly tracingServiceRepo: Repository<TracingService>,
    @InjectRepository(PyroscopeInstance)
    private readonly pyroscopeInstanceRepo: Repository<PyroscopeInstance>,
    @InjectRepository(ApplicationDashboard)
    private readonly appDashboardRepo: Repository<ApplicationDashboard>,
    @InjectRepository(MetricsSource)
    private readonly metricsSourceRepo: Repository<MetricsSource>,
    @InjectRepository(DynatraceConfig)
    private readonly dynatraceConfigRepo: Repository<DynatraceConfig>,
    @InjectRepository(DsMetricStatistics)
    private readonly metricStatisticsRepo: Repository<DsMetricStatistics>,
    private readonly tempoService: TempoService,
    private readonly proxyResolver: ProxyResolverService,
    private readonly traceAnalysisService: TraceAnalysisService,
    // Access gate for the trace analysis methods below: the same check as the run page.
    private readonly testRunsQueryService: TestRunsQueryService,
    private readonly pyroscopeAnalysisService: PyroscopeAnalysisService,
  ) {}

  // ─── Private helpers ──────────────────────────────────────────────────────

  /**
   * Load a TestRun with its SystemUnderTest, throwing 404 if not found or not visible to the caller.
   * Accepts either a UUID (id) or a testRunId string. When the value looks like
   * a UUID we try id first, otherwise we use testRunId.
   *
   * Every route here reads tracing, profiling or Dynatrace data with the SUT's stored credentials, so
   * the caller must pass the run page's access check first. A denial is the same 404 as a missing run,
   * so a caller cannot tell the two apart.
   */
  private async loadTestRunWithSut(
    testRunId: string,
    userId: string,
    roles: string[],
  ): Promise<TestRun & { systemUnderTest: SystemUnderTest }> {
    // Try to load by the string testRunId column first, then fall back to UUID id
    const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    const isUuid = uuidPattern.test(testRunId);

    let testRun: TestRun | null = null;

    if (isUuid) {
      testRun = await withRequestEm(this.testRunRepo).findOne({
        where: { id: testRunId },
        relations: ['systemUnderTest'],
      });
    }

    // If not found by UUID (or value is not a UUID), try testRunId string
    if (!testRun) {
      testRun = await withRequestEm(this.testRunRepo).findOne({
        where: { testRunId },
        relations: ['systemUnderTest'],
      });
    }

    if (!testRun || !testRun.systemUnderTest) {
      throw new NotFoundException(`Test run not found: ${testRunId}`);
    }

    // The run page's own check (org, team, ownership). It throws 404 on a denial, as a missing run does.
    await this.testRunsQueryService.findOne(testRun.id, userId, roles);

    return testRun as TestRun & { systemUnderTest: SystemUnderTest };
  }

  /**
   * Find TracingService entries for a SUT. Optionally scoped by test_environment.
   * Each TracingService has an eager-loaded TracingInstance.
   */
  private async loadTracingServices(sutId: string, testRun: TestRun): Promise<TracingService[]> {
    const all = await withRequestEm(this.tracingServiceRepo).find({
      where: { systemUnderTestId: sutId },
    });
    return tracingServicesForRun(all, testRun);
  }

  /**
   * Fetch a flamegraph from Pyroscope and return the raw profile.
   */
  private async fetchPyroscopeFlamegraph(
    backendUrl: string,
    application: string,
    profilerLabel: string,
    fromMs: number,
    untilMs: number,
    authHeaders: Record<string, string> = {},
  ): Promise<PyroscopeProfile> {
    const profileTypeMap: Record<string, string> = {
      'process_cpu/cpu': 'process_cpu:cpu:nanoseconds:cpu:nanoseconds',
      'memory/alloc_in_new_tlab_bytes': 'memory:alloc_in_new_tlab_bytes:bytes:space:bytes',
      'memory/alloc_in_new_tlab_objects': 'memory:alloc_in_new_tlab_objects:count:space:bytes',
      'mutex/contentions': 'mutex:contentions:count:mutex:count',
      'mutex/delay': 'mutex:delay:nanoseconds:mutex:count',
      'block/contentions': 'block:contentions:count:block:count',
      'block/delay': 'block:delay:nanoseconds:block:count',
    };

    const profileType = profileTypeMap[profilerLabel] ?? profilerLabel;

    // Try with service_name label first. If that returns no data, fall back
    // to querying without service_name filter (JFR agents may not set this label).
    const queryWithLabel = `${profileType}{service_name="${application}"}`;
    const queryWithout = `${profileType}{}`;

    const fromSeconds = Math.floor(fromMs / 1000);
    const untilSeconds = Math.floor(untilMs / 1000);

    // Validate URL to prevent SSRF
    const urlValidation = validateExternalUrl(backendUrl);
    if (!urlValidation.isValid) {
      throw new BadRequestException(`Invalid Pyroscope URL: ${urlValidation.error}`);
    }

    const baseUrl = backendUrl.replace(/\/$/, '');

    // Try with service_name first
    let query = queryWithLabel;
    let url = `${baseUrl}/pyroscope/render?query=${encodeURIComponent(query)}&from=${fromSeconds}&until=${untilSeconds}&format=json`;

    this.logger.debug(`Fetching Pyroscope profile: ${url}`);

    let response = await fetch(url, {
      method: 'GET',
      headers: { 'Content-Type': 'application/json', ...authHeaders },
      signal: AbortSignal.timeout(DOWNSTREAM_TIMEOUT_MS),
    });

    if (!response.ok) {
      const errorText = await response.text();
      throw new Error(`Pyroscope API error ${response.status}: ${errorText}`);
    }

    // Check if the response has data. If not, retry without service_name filter
    // (JFR agents don't always set service_name as a label)
    let data = await response.json() as PyroscopeProfile;
    if (data.flamebearer?.numTicks === 0 && query !== queryWithout) {
      this.logger.debug(`No data with service_name filter, retrying without: ${queryWithout}`);
      query = queryWithout;
      url = `${baseUrl}/pyroscope/render?query=${encodeURIComponent(query)}&from=${fromSeconds}&until=${untilSeconds}&format=json`;

      response = await fetch(url, {
        method: 'GET',
        headers: { 'Content-Type': 'application/json', ...authHeaders },
        signal: AbortSignal.timeout(DOWNSTREAM_TIMEOUT_MS),
      });

      if (!response.ok) {
        const errorText = await response.text();
        throw new Error(`Pyroscope API error ${response.status}: ${errorText}`);
      }

      data = await response.json() as PyroscopeProfile;
    }

    return data;
  }

  /**
   * Parse flamebearer format into a map of function name → self sample count.
   * Mirrors PyroscopeAnalysisService.parseFlamebearerToSamples.
   */
  private parseFlamebearerToSamples(profile: PyroscopeProfile): Map<string, number> {
    const { names, levels } = profile.flamebearer;
    const samples = new Map<string, number>();
    const totalIndex = names.indexOf('total');

    for (const level of levels) {
      for (let i = 0; i < level.length; i += 4) {
        const self = level[i + 2];
        const nameIndex = level[i + 3];

        if (nameIndex === totalIndex) continue;

        if (nameIndex !== undefined && self !== undefined && nameIndex < names.length && self > 0) {
          const fn = names[nameIndex];
          if (fn) {
            samples.set(fn, (samples.get(fn) ?? 0) + self);
          }
        }
      }
    }

    return samples;
  }

  /**
   * One line per function, `<function> <self samples>`, hottest first. These are functions, not call
   * paths: a Java stack is a hundred frames deep. `callers` has the nearest ones for the hottest functions.
   */
  private toCollapsedLines(samples: Map<string, number>): string[] {
    return Array.from(samples.entries())
      .sort((a, b) => b[1] - a[1])
      .map(([fn, count]) => `${fn} ${count}`);
  }

  /**
   * Validate that a traceId is a hex string. Tempo trace IDs vary in length
   * (can be shorter than 16 chars depending on the backend).
   */
  /**
   * GET options for a direct Tempo call: the instance's credentials and, when it is set to
   * use one, the organization proxy, as TempoService applies to its own calls. Throws on a
   * URL the SSRF guard refuses; callers sit inside a try that logs and returns [].
   */
  private async tempoRequestInit(instance: TracingInstance): Promise<RequestInit & { dispatcher?: unknown }> {
    const urlValidation = validateExternalUrl(instance.tracingApiUrl ?? '');
    if (!urlValidation.isValid) {
      throw new Error(`Invalid Tempo URL: ${urlValidation.error}`);
    }
    const agents = await this.proxyResolver.resolve(instance.organizationId, instance.useProxy);
    return {
      method: 'GET',
      headers: { Accept: 'application/json', ...(await this.tempoService.authHeaders(instance.id)) },
      signal: AbortSignal.timeout(DOWNSTREAM_TIMEOUT_MS),
      ...(agents ? { dispatcher: agents.dispatcher } : {}),
    };
  }

  private validateTraceId(traceId: string): void {
    if (!/^[a-f0-9]+$/i.test(traceId)) {
      throw new BadRequestException(`Invalid trace ID format: ${traceId}. Expected hex characters only.`);
    }
  }

  /**
   * Sanitize a service name for use in TraceQL queries. Rejects characters
   * that could break out of a TraceQL string literal.
   */
  private sanitizeServiceName(service: string): string {
    if (/["{}\\\n\r]/.test(service)) {
      throw new BadRequestException(`Service name contains invalid characters: ${service}`);
    }
    return service;
  }

  /**
   * Validate that a test run has a start time. Throws if null/undefined.
   */
  private requireStartTime(testRun: TestRun): Date {
    if (!testRun.startTime) {
      throw new BadRequestException(`Test run ${testRun.testRunId} has no start time — cannot query time-scoped data`);
    }
    return new Date(testRun.startTime);
  }

  // ─── Public methods ───────────────────────────────────────────────────────

  /**
   * Return all data sources connected to a test run's system-under-test.
   */
  async getConnectedSources(
    testRunId: string,
    userId: string,
    roles: string[],
  ): Promise<ConnectedSourcesResult> {
    const testRun = await this.loadTestRunWithSut(testRunId, userId, roles);
    const sut = testRun.systemUnderTest;

    // ── Tracing (Tempo) ────────────────────────────────────────────────────
    const tracingServices = await this.loadTracingServices(sut.id, testRun);

    const seenInstanceIds = new Set<string>();
    const tempoInstances: Array<{ id: string; label: string; apiUrl: string }> = [];

    for (const ts of tracingServices) {
      const instance = ts.tracingInstance;
      if (instance && !seenInstanceIds.has(instance.id)) {
        seenInstanceIds.add(instance.id);
        tempoInstances.push({
          id: instance.id,
          label: instance.label,
          apiUrl: instance.tracingApiUrl ?? instance.tracingUrl,
        });
      }
    }

    // ── Grafana (ApplicationDashboard) ─────────────────────────────────────
    const appDashboards = await withRequestEm(this.appDashboardRepo).find({
      where: {
        systemUnderTestId: sut.id,
        testEnvironment: testRun.testEnvironment,
      },
      relations: ['grafanaInstance'],
    });

    const seenGrafanaIds = new Set<string>();
    const grafanaInstances: Array<{ id: string; label: string; url: string }> = [];

    for (const ad of appDashboards) {
      const gi = ad.grafanaInstance;
      if (gi && !seenGrafanaIds.has(gi.id)) {
        seenGrafanaIds.add(gi.id);
        grafanaInstances.push({
          id: gi.id,
          label: gi.label,
          url: gi.client_url,
        });
      }
    }

    // ── Pyroscope ──────────────────────────────────────────────────────────
    let pyroscopeInfo: PyroscopeSourceInfo = {
      available: false,
      instance: null,
      configurations: [],
    };

    if (sut.pyroscope_instance_id) {
      const pyroInstance = await withRequestEm(this.pyroscopeInstanceRepo).findOne({
        where: { id: sut.pyroscope_instance_id },
      });

      if (pyroInstance) {
        pyroscopeInfo = {
          available: true,
          instance: {
            id: pyroInstance.id,
            label: pyroInstance.label,
            backendUrl: pyroInstance.backendUrl ?? pyroInstance.pyroscopeUrl,
          },
          configurations: sut.pyroscope_configurations ?? [],
        };
      }
    }

    // ── Dynatrace (metrics_sources → dynatrace_configs) ───────────────────
    // MetricsSource rows with source_type='dynatrace' are created automatically
    // when DynatraceQuery rows are saved, keyed by (sut, env, workload, configId).
    const dynatraceSources = await withRequestEm(this.metricsSourceRepo).find({
      where: {
        systemUnderTestId: sut.id,
        testEnvironment: testRun.testEnvironment,
        workload: testRun.workload,
        sourceType: 'dynatrace',
      },
    });

    const uniqueConfigIds = [...new Set(dynatraceSources.map(s => s.sourceConfigId).filter(Boolean))] as string[];
    const dynatraceConfigs: Array<{ id: string; label: string; host: string }> = [];

    if (uniqueConfigIds.length > 0) {
      const configs = await withRequestEm(this.dynatraceConfigRepo).findBy({ id: In(uniqueConfigIds) });
      for (const config of configs) {
        dynatraceConfigs.push({ id: config.id, label: config.label, host: config.host });
      }
    }

    return {
      grafana: {
        available: grafanaInstances.length > 0,
        instances: grafanaInstances,
        dashboardCount: appDashboards.length,
      },
      tempo: {
        available: tempoInstances.length > 0,
        instances: tempoInstances,
      },
      pyroscope: pyroscopeInfo,
      dynatrace: {
        available: dynatraceConfigs.length > 0,
        configs: dynatraceConfigs,
      },
    };
  }

  // ─── Trace analysis (summary and run-vs-run compare) ──────────────────────

  /**
   * The tracing instance and sample settings a trace question for this run is asked of: the tracing
   * service that lists `service` among its service names, else the first one for the run's SUT and
   * environment. Mirrors the choice the Distributed tracing card makes for the same service.
   */
  private async resolveTraceAnalysisTarget(
    testRun: TestRun & { systemUnderTest: SystemUnderTest },
    service: string,
  ): Promise<{ tracingInstanceId: string; sampleSize?: number; fetchConcurrency?: number } & TraceAttributeNamesDto> {
    const services = await this.loadTracingServices(testRun.systemUnderTest.id, testRun);
    const chosen = services.find(ts => ts.serviceNames?.includes(service)) ?? services[0];
    if (!chosen) {
      throw new NotFoundException(`No tracing services configured for test run ${testRun.testRunId}`);
    }
    return {
      tracingInstanceId: chosen.tracingInstanceId,
      sampleSize: chosen.sampleSize ?? undefined,
      fetchConcurrency: chosen.fetchConcurrency ?? undefined,
      ...traceAttributesOf(chosen),
    };
  }

  /** The run's own window as ISO strings. A run still going has no end yet, so its window runs to now. */
  private runWindow(testRun: TestRun): { start: string; end: string } {
    return {
      start: this.requireStartTime(testRun).toISOString(),
      end: (testRun.endTime ? new Date(testRun.endTime) : new Date()).toISOString(),
    };
  }

  /**
   * Summary of one run's traces for one request: counts, duration percentiles, error rate, where the
   * time goes and the most frequent error spans. `startTime`/`endTime` narrow it to a window of the run.
   */
  async getTraceSummary(
    testRunId: string,
    request: { service: string; scenario: string; transaction: string; sampler?: string; startTime?: string; endTime?: string },
    userId: string,
    roles: string[],
  ): Promise<TraceRunSummary> {
    const testRun = await this.loadTestRunWithSut(testRunId, userId, roles);
    const target = await this.resolveTraceAnalysisTarget(testRun, request.service);
    const run = this.runWindow(testRun);
    return this.traceAnalysisService.summarizeTraces({
      testRunId: testRun.testRunId,
      tracingInstanceId: target.tracingInstanceId,
      serviceName: request.service,
      scenario: request.scenario,
      transaction: request.transaction,
      sampler: request.sampler,
      sampleSize: target.sampleSize,
      fetchConcurrency: target.fetchConcurrency,
      ...traceAttributesOf(target),
      startTime: request.startTime ?? run.start,
      endTime: request.endTime ?? run.end,
      runStartTime: run.start,
      runEndTime: run.end,
    });
  }

  /**
   * Traces of this run against a baseline run for the same request: span-level comparison, root
   * causes, contention and errors. Both runs must be visible to the caller.
   */
  async compareRunTraces(
    testRunId: string,
    baselineTestRunId: string,
    request: { service: string; scenario: string; transaction: string; sampler?: string },
    userId: string,
    roles: string[],
  ): Promise<TraceAnalysisResponseDto> {
    const current = await this.loadTestRunWithSut(testRunId, userId, roles);
    const baseline = await this.loadTestRunWithSut(baselineTestRunId, userId, roles);
    const target = await this.resolveTraceAnalysisTarget(current, request.service);
    const currentWindow = this.runWindow(current);
    const baselineWindow = this.runWindow(baseline);
    return this.traceAnalysisService.compareTraces({
      currentTestRunId: current.testRunId,
      baselineTestRunId: baseline.testRunId,
      tracingInstanceId: target.tracingInstanceId,
      serviceName: request.service,
      scenario: request.scenario,
      transaction: request.transaction,
      sampler: request.sampler,
      sampleSize: target.sampleSize,
      fetchConcurrency: target.fetchConcurrency,
      ...traceAttributesOf(target),
      currentStartTime: currentWindow.start,
      currentEndTime: currentWindow.end,
      baselineStartTime: baselineWindow.start,
      baselineEndTime: baselineWindow.end,
    });
  }

  /**
   * Search Tempo for the slowest traces within the test run time window.
   *
   * Two modes:
   * - With scenario+transaction: uses TempoService.searchTraces() which filters by
   *   perfana-test-run-id and perfana-request-name span attributes (precise, same as UI)
   * - Without: does a broad time-window search with optional service filter
   */
  async getSlowTraces(
    testRunId: string,
    service: string | undefined,
    limit: number,
    userId: string,
    roles: string[],
    scenario?: string,
    transaction?: string,
  ): Promise<TraceSearchResult[]> {
    const testRun = await this.loadTestRunWithSut(testRunId, userId, roles);
    const sut = testRun.systemUnderTest;

    const tracingServices = await this.loadTracingServices(sut.id, testRun);
    if (tracingServices.length === 0) {
      this.logger.debug(`No tracing services for SUT ${sut.id} / env ${testRun.testEnvironment}`);
      return [];
    }

    const chosen = (service && tracingServices.find((ts) => ts.serviceNames?.includes(service)))
      // eslint-disable-next-line @typescript-eslint/no-non-null-assertion
      || tracingServices[0]!;
    const instance = chosen.tracingInstance;
    if (!instance?.tracingApiUrl) {
      this.logger.warn(`TracingInstance ${instance?.id} has no tracingApiUrl`);
      return [];
    }

    const start = this.requireStartTime(testRun);
    const endTime = testRun.endTime ? new Date(testRun.endTime) : new Date();

    if (instance.tracingUi === TracingUI.ELASTIC) {
      return this.searchElasticTraces(instance.id, {
        serviceName: service,
        ...(scenario && transaction && service
          ? { testRunId: testRun.testRunId, request: { scenario, transaction }, ...traceAttributesOf(chosen) }
          : {}),
        startTime: start.toISOString(),
        endTime: endTime.toISOString(),
        limit,
        slowestFirst: true,
      });
    }

    // If scenario and transaction are provided, use TempoService for precise filtering
    // via perfana-test-run-id and perfana-request-name span attributes
    if (scenario && transaction && service) {
      try {
        const result = await this.tempoService.searchTraces({
          tracingInstanceId: instance.id,
          serviceName: this.sanitizeServiceName(service),
          testRunId: testRun.testRunId,
          scenario,
          transaction,
          ...traceAttributesOf(chosen),
          startTime: start.toISOString(),
          endTime: endTime.toISOString(),
          limit: Math.min(limit * 3, 100),
        });

        const traces: TraceSearchResult[] = result.traces.map(t => ({
          traceId: t.traceId,
          durationMs: t.durationMs,
          startTimeUnixNano: t.startTimeUnixNano,
          spanCount: t.spanCount,
          rootServiceName: t.rootServiceName,
          rootTraceName: t.rootTraceName ?? '',
        }));

        traces.sort((a, b) => b.durationMs - a.durationMs);
        return traces.slice(0, limit);
      } catch (err) {
        const msg = err && typeof err === 'object' && 'message' in err ? (err as Error).message : 'Unknown error';
        this.logger.error(`Failed to search Tempo via TempoService: ${msg}`);
        return [];
      }
    }

    // Broad time-window search (no perfana-specific attributes)
    const startSeconds = Math.floor(start.getTime() / 1000);
    const endSeconds = Math.floor(endTime.getTime() / 1000);

    const conditions: string[] = [];
    if (service) {
      conditions.push(`resource.service.name="${this.sanitizeServiceName(service)}"`);
    }
    const traceQL = conditions.length > 0 ? `{${conditions.join(' && ')}}` : undefined;

    const baseUrl = instance.tracingApiUrl.replace(/\/$/, '');
    const params = new URLSearchParams({
      start: String(startSeconds),
      end: String(endSeconds),
      limit: String(Math.min(limit * 3, 100)),
    });
    if (traceQL) params.set('q', traceQL);
    const searchUrl = `${baseUrl}/api/search?${params}`;

    this.logger.debug(`Slow traces search: ${searchUrl}`);

    try {
      const response = await fetch(searchUrl, {
        ...(await this.tempoRequestInit(instance)),
      } as RequestInit & { dispatcher?: unknown });

      if (!response.ok) {
        const text = await response.text();
        this.logger.error(`Tempo search failed ${response.status}: ${text}`);
        return [];
      }

      const data = await response.json() as Record<string, unknown>;
      const traces = this.parseTempoSearchResponse(data);

      traces.sort((a, b) => b.durationMs - a.durationMs);
      return traces.slice(0, limit);
    } catch (err) {
      const msg = err && typeof err === 'object' && 'message' in err ? (err as Error).message : 'Unknown error';
      this.logger.error(`Failed to search Tempo for slow traces: ${msg}`);
      return [];
    }
  }

  /**
   * Search Tempo for traces with error status within the test run time window.
   */
  async getErrorTraces(
    testRunId: string,
    service: string | undefined,
    limit: number,
    userId: string,
    roles: string[],
    _scenario?: string,
    _transaction?: string,
  ): Promise<TraceSearchResult[]> {
    const testRun = await this.loadTestRunWithSut(testRunId, userId, roles);
    const sut = testRun.systemUnderTest;

    const tracingServices = await this.loadTracingServices(sut.id, testRun);
    if (tracingServices.length === 0) {
      return [];
    }

    // eslint-disable-next-line @typescript-eslint/no-non-null-assertion
    const instance = tracingServices[0]!.tracingInstance;
    if (!instance?.tracingApiUrl) {
      return [];
    }

    const start = this.requireStartTime(testRun);
    const endTime = testRun.endTime ? new Date(testRun.endTime) : new Date();

    if (instance.tracingUi === TracingUI.ELASTIC) {
      return this.searchElasticTraces(instance.id, {
        serviceName: service,
        failed: true,
        startTime: start.toISOString(),
        endTime: endTime.toISOString(),
        limit,
        slowestFirst: true,
      });
    }

    const startSeconds = Math.floor(start.getTime() / 1000);
    const endSeconds = Math.floor(endTime.getTime() / 1000);

    const conditions: string[] = ['status = error'];
    if (service) {
      conditions.push(`resource.service.name="${this.sanitizeServiceName(service)}"`);
    }
    const traceQL = `{${conditions.join(' && ')}}`;

    const baseUrl = instance.tracingApiUrl.replace(/\/$/, '');
    const params = new URLSearchParams({
      q: traceQL,
      start: String(startSeconds),
      end: String(endSeconds),
      limit: String(limit),
    });
    const searchUrl = `${baseUrl}/api/search?${params}`;

    this.logger.debug(`Error traces search: ${searchUrl}`);

    try {
      const response = await fetch(searchUrl, {
        ...(await this.tempoRequestInit(instance)),
      } as RequestInit & { dispatcher?: unknown });

      if (!response.ok) {
        const text = await response.text();
        this.logger.error(`Tempo error-traces search failed ${response.status}: ${text}`);
        return [];
      }

      const data = await response.json() as Record<string, unknown>;
      return this.parseTempoSearchResponse(data);
    } catch (err) {
      const msg = err && typeof err === 'object' && 'message' in err ? (err as Error).message : 'Unknown error';
      this.logger.error(`Failed to search Tempo for error traces: ${msg}`);
      return [];
    }
  }

  /**
   * Fetch full trace detail from Tempo.
   * Uses the existing TempoService which handles OTLP/Jaeger response parsing.
   */
  async getTraceDetail(
    testRunId: string,
    traceId: string,
    userId: string,
    roles: string[],
  ): Promise<TraceDetailsResult> {
    this.validateTraceId(traceId);

    const testRun = await this.loadTestRunWithSut(testRunId, userId, roles);
    const sut = testRun.systemUnderTest;

    const tracingServices = await this.loadTracingServices(sut.id, testRun);
    if (tracingServices.length === 0) {
      throw new NotFoundException(`No tracing services configured for test run ${testRunId}`);
    }

    // eslint-disable-next-line @typescript-eslint/no-non-null-assertion
    const instance = tracingServices[0]!.tracingInstance;
    if (!instance) {
      throw new NotFoundException(`Tracing instance has no API URL configured`);
    }

    try {
      const detail = await this.tempoService.getTraceDetails(instance.id, traceId);
      return {
        traceId: detail.traceId,
        spans: detail.spans,
        durationMs: detail.durationMs,
        spanCount: detail.spanCount,
      };
    } catch (err) {
      if (err instanceof BadRequestException) throw err;
      const msg = err && typeof err === 'object' && 'message' in err ? (err as Error).message : 'Unknown error';
      throw new BadGatewayException(`Failed to fetch trace: ${msg}`);
    }
  }

  /**
   * Fetch a flamegraph from Pyroscope and return its hottest functions, one line each, and what called them.
   */
  async getFlamegraph(
    testRunId: string,
    service: string,
    detailLevel: string,
    userId: string,
    roles: string[],
  ): Promise<FlamegraphResult> {
    const testRun = await this.loadTestRunWithSut(testRunId, userId, roles);
    const sut = testRun.systemUnderTest;

    if (!sut.pyroscope_instance_id) {
      throw new NotFoundException(`No Pyroscope instance configured for system under test "${sut.name}"`);
    }

    const pyroInstance = await withRequestEm(this.pyroscopeInstanceRepo).findOne({
      where: { id: sut.pyroscope_instance_id },
    });

    if (!pyroInstance) {
      throw new NotFoundException(`Pyroscope instance ${sut.pyroscope_instance_id} not found`);
    }

    // Find the profiler label for this service from SUT configurations
    const configs = sut.pyroscope_configurations ?? [];
    const matchingConfig = configs.find(c => c.application === service);

    if (!matchingConfig) {
      const available = configs.map(c => c.application).join(', ');
      throw new NotFoundException(
        `No Pyroscope configuration found for service "${service}". Available: ${available || '(none)'}`,
      );
    }

    const start = this.requireStartTime(testRun);
    const fromMs = start.getTime();
    const untilMs = testRun.endTime ? new Date(testRun.endTime).getTime() : Date.now();

    const profile = await this.fetchPyroscopeFlamegraph(
      pyroscopeServerUrl(pyroInstance),
      matchingConfig.application,
      matchingConfig.profiler,
      fromMs,
      untilMs,
      pyroscopeAuthHeaders(pyroInstance),
    );

    const maxStacks = detailLevel === 'summary' ? 50 : 200;
    const samples = this.parseFlamebearerToSamples(profile);
    const lines = this.toCollapsedLines(samples);
    const returned = lines.slice(0, maxStacks);

    return {
      collapsedStacks: returned.join('\n'),
      stackCount: returned.length,
      truncated: lines.length > returned.length,
      totalSamples: Array.from(samples.values()).reduce((a, b) => a + b, 0),
      callers: hottestCallers(profile.flamebearer, samples, CALLER_LIMITS[detailLevel === 'summary' ? 'summary' : 'full']),
    };
  }

  /**
   * Compare a service's profile with that of a baseline run: the comparison the Pyroscope card's Diff
   * View shows, trimmed for an AI agent.
   */
  async compareFlamegraphs(
    testRunId: string,
    baselineTestRunId: string,
    service: string,
    profiler: string | undefined,
    userId: string,
    roles: string[],
  ): Promise<FlamegraphComparisonResult> {
    const current = await this.loadTestRunWithSut(testRunId, userId, roles);
    const baseline = await this.loadTestRunWithSut(baselineTestRunId, userId, roles);
    const sut = current.systemUnderTest;
    // Both profiles are read with the current run's Pyroscope settings.
    if (baseline.systemUnderTest.id !== sut.id) {
      throw new BadRequestException('Both test runs must be of the same system under test');
    }
    if (!sut.pyroscope_instance_id) {
      throw new NotFoundException(`No Pyroscope instance configured for system under test "${sut.name}"`);
    }
    const configs = sut.pyroscope_configurations ?? [];
    const config = configs.find(c => c.application === service && (!profiler || c.profiler === profiler));
    if (!config) {
      const available = configs.map(c => `${c.application} (${c.profiler})`).join(', ');
      throw new NotFoundException(
        `No Pyroscope configuration found for service "${service}"${profiler ? ` and profiler "${profiler}"` : ''}. ` +
          `Available: ${available || '(none)'}`,
      );
    }

    const currentWindow = this.runWindow(current);
    const baselineWindow = this.runWindow(baseline);
    const analysis = await this.pyroscopeAnalysisService.analyzeFlamegraphs(
      {
        pyroscopeInstanceId: sut.pyroscope_instance_id,
        application: config.application,
        profilerLabel: config.profiler,
        baselineStartTime: Date.parse(baselineWindow.start),
        baselineEndTime: Date.parse(baselineWindow.end),
        currentStartTime: Date.parse(currentWindow.start),
        currentEndTime: Date.parse(currentWindow.end),
      },
      userId,
      roles,
    );
    if (analysis.error) throw new BadGatewayException(`Failed to compare profiles: ${analysis.error}`);
    // Pyroscope answers an unknown or expired window with an empty profile, which is not "no change".
    for (const [run, total] of [
      [baseline, analysis.summary.baselineTotal],
      [current, analysis.summary.currentTotal],
    ] as const) {
      if (total === 0) {
        throw new NotFoundException(`Pyroscope has no ${config.profiler} samples of "${service}" for test run ${run.testRunId}`);
      }
    }

    const round = (value: number): number => Math.round(value * 10) / 10;
    const toChange = (d: FlamegraphDiffDto): FlamegraphChange => ({
      function: d.function,
      baselineShare: round(d.baselinePercent),
      currentShare: round(d.currentPercent),
      baselinePerSecond: Math.round(d.baselinePerSecond),
      currentPerSecond: Math.round(d.currentPerSecond),
      calledFrom: d.calledFrom,
    });
    const { summary } = analysis;
    return {
      testRunId: current.testRunId,
      baselineTestRunId: baseline.testRunId,
      profiler: config.profiler,
      unit: summary.unit,
      totals: {
        baselinePerSecond: Math.round(summary.baselinePerSecond),
        currentPerSecond: Math.round(summary.currentPerSecond),
        changePercent: round(summary.perSecondDeltaPercent),
      },
      increases: (analysis.regressions ?? []).slice(0, MAX_COMPARED_FUNCTIONS).map(toChange),
      decreases: (analysis.improvements ?? []).slice(0, MAX_COMPARED_FUNCTIONS).map(toChange),
    };
  }

  /**
   * Return the top N CPU hotspot functions from Pyroscope for a service.
   */
  async getHotspots(
    testRunId: string,
    service: string,
    limit: number,
    userId: string,
    roles: string[],
  ): Promise<HotspotEntry[]> {
    const testRun = await this.loadTestRunWithSut(testRunId, userId, roles);
    const sut = testRun.systemUnderTest;

    if (!sut.pyroscope_instance_id) {
      throw new NotFoundException(`No Pyroscope instance configured for system under test "${sut.name}"`);
    }

    const pyroInstance = await withRequestEm(this.pyroscopeInstanceRepo).findOne({
      where: { id: sut.pyroscope_instance_id },
    });

    if (!pyroInstance) {
      throw new NotFoundException(`Pyroscope instance ${sut.pyroscope_instance_id} not found`);
    }

    const configs = sut.pyroscope_configurations ?? [];
    const matchingConfig = configs.find(c => c.application === service) ?? configs[0];

    if (!matchingConfig) {
      throw new NotFoundException(`No Pyroscope configuration found for service "${service}"`);
    }

    const fromMs = testRun.startTime ? new Date(testRun.startTime).getTime() : Date.now() - 3_600_000;
    const untilMs = testRun.endTime ? new Date(testRun.endTime).getTime() : Date.now();

    const profile = await this.fetchPyroscopeFlamegraph(
      pyroscopeServerUrl(pyroInstance),
      matchingConfig.application,
      matchingConfig.profiler,
      fromMs,
      untilMs,
      pyroscopeAuthHeaders(pyroInstance),
    );

    const samples = this.parseFlamebearerToSamples(profile);
    const totalSamples = Array.from(samples.values()).reduce((a, b) => a + b, 0);

    const hotspots: HotspotEntry[] = Array.from(samples.entries())
      .map(([fn, count]) => ({
        function: fn,
        samples: count,
        percentage: totalSamples > 0 ? (count / totalSamples) * 100 : 0,
      }))
      .sort((a, b) => b.samples - a.samples)
      .slice(0, limit);

    return hotspots;
  }

  /**
   * Return aggregated metric statistics for all panels of a named dashboard
   * for this test run, sourced from ds_metric_statistics.
   */
  async getDashboardSnapshot(
    testRunId: string,
    dashboard: string,
    userId: string,
    roles: string[],
  ): Promise<DashboardSnapshotResult> {
    const testRun = await this.loadTestRunWithSut(testRunId, userId, roles);
    const sut = testRun.systemUnderTest;

    // Find the ApplicationDashboard matching by label or name
    const appDashboards = await withRequestEm(this.appDashboardRepo).find({
      where: {
        systemUnderTestId: sut.id,
        testEnvironment: testRun.testEnvironment,
      },
    });

    const matchingDashboard = appDashboards.find(
      ad =>
        ad.dashboardLabel === dashboard ||
        ad.dashboardName === dashboard ||
        ad.dashboardUid === dashboard,
    );

    if (!matchingDashboard) {
      throw new NotFoundException(
        `Dashboard "${dashboard}" not found for test run ${testRunId}`,
      );
    }

    // Load metric statistics for this test run and dashboard
    const statistics = await this.metricStatisticsRepo.find({
      where: {
        test_run_id: testRun.testRunId,
        application_dashboard_id: matchingDashboard.id,
      },
      select: [
        'panel_id',
        'panel_title',
        'metric_name',
        'min_value',
        'max_value',
        'mean',
        'last_value',
      ],
    });

    // Group by panel
    const panelMap = new Map<number, PanelSummary>();

    for (const stat of statistics) {
      const panelId = stat.panel_id;
      const panelTitle = stat.panel_title ?? `Panel ${panelId}`;

      if (!panelMap.has(panelId)) {
        panelMap.set(panelId, { panelId, title: panelTitle, metrics: [] });
      }

      panelMap.get(panelId)!.metrics.push({
        name: stat.metric_name ?? 'unknown',
        min: stat.min_value ?? null,
        max: stat.max_value ?? null,
        avg: stat.mean ?? null,
        last: stat.last_value ?? null,
      });
    }

    return {
      dashboardName: matchingDashboard.dashboardName,
      dashboardLabel: matchingDashboard.dashboardLabel,
      panels: Array.from(panelMap.values()),
    };
  }

  /**
   * Fetch all Dynatrace problems for the test run time window.
   */
  async getDynatraceProblems(
    testRunId: string,
    userId: string,
    roles: string[],
  ): Promise<DynatraceProblem[]> {
    const testRun = await this.loadTestRunWithSut(testRunId, userId, roles);
    const sut = testRun.systemUnderTest;

    const dynatraceSources = await withRequestEm(this.metricsSourceRepo).find({
      where: {
        systemUnderTestId: sut.id,
        sourceType: 'dynatrace',
        testEnvironment: testRun.testEnvironment,
      },
    });

    if (dynatraceSources.length === 0) {
      this.logger.debug(`No Dynatrace sources for SUT ${sut.id}`);
      return [];
    }

    const startTime = testRun.startTime ?? new Date(Date.now() - 3_600_000);
    const endTime = testRun.endTime ?? new Date();

    const allProblems: DynatraceProblem[] = [];

    for (const source of dynatraceSources) {
      if (!source.sourceConfigId) continue;

      const config = await withRequestEm(this.dynatraceConfigRepo).findOne({
        where: { id: source.sourceConfigId },
      });

      if (!config) continue;

      try {
        // Validate URL to prevent SSRF
        const urlValidation = validateExternalUrl(config.host);
        if (!urlValidation.isValid) {
          this.logger.warn(`Skipping Dynatrace source ${source.sourceConfigId}: ${urlValidation.error}`);
          continue;
        }

        const baseUrl = config.host.replace(/\/+$/, '');
        const from = startTime.toISOString();
        const to = endTime.toISOString();

        const proxyOpts = await this.proxyResolver.resolve(config.organizationId, config.useProxy);
        const response = await axios.get(`${baseUrl}/api/v2/problems`, {
          headers: {
            Authorization: `Api-Token ${config.apiToken}`,
            'Content-Type': 'application/json',
          },
          params: { from, to },
          timeout: DYNATRACE_TIMEOUT_MS,
          ...(proxyOpts ? { proxy: proxyOpts.axiosProxy } : {}),
        });

        const problems: DynatraceProblem[] = (response.data?.problems ?? []).map((p: Record<string, unknown>) => ({
          problemId: p.problemId as string,
          title: p.title as string,
          status: p.status as string,
          severityLevel: p.severityLevel as string,
          startTime: new Date(p.startTime as string | number).toISOString(),
          endTime: p.endTime ? new Date(p.endTime as string | number).toISOString() : undefined,
          impactLevel: p.impactLevel as string,
        }));

        allProblems.push(...problems);
      } catch (err) {
        const msg = err && typeof err === 'object' && 'message' in err ? (err as Error).message : 'Unknown error';
        this.logger.error(`Failed to fetch Dynatrace problems from config ${config.id}: ${msg}`);
        // Continue with other configs instead of failing the whole request
      }
    }

    return allProblems;
  }

  /** A failed search is logged and answers no traces, as the Tempo searches do. */
  private async searchElasticTraces(instanceId: string, filter: ElasticTraceFilter): Promise<TraceSearchResult[]> {
    try {
      const traces = await this.tempoService.searchElasticTraces(instanceId, filter);
      return traces.map((t) => ({ ...t, rootTraceName: t.rootTraceName ?? '' }));
    } catch (err) {
      const msg = err && typeof err === 'object' && 'message' in err ? (err as Error).message : 'Unknown error';
      this.logger.error(`Failed to search Elastic APM: ${msg}`);
      return [];
    }
  }

  // ─── Tempo response parsers ───────────────────────────────────────────────

  private parseTempoSearchResponse(data: Record<string, unknown>): TraceSearchResult[] {
    const results: TraceSearchResult[] = [];
    const traceList = (data.traces as unknown[]) ?? (data.batches as unknown[]) ?? [];

    for (const trace of traceList) {
      const t = trace as Record<string, unknown>;
      const traceId = (t.traceID ?? t.traceId) as string | undefined;
      if (!traceId) continue;

      let durationMs = 0;
      if (typeof t.durationMs === 'number') {
        durationMs = t.durationMs;
      } else if (typeof t.durationNanos === 'number') {
        durationMs = t.durationNanos / 1_000_000;
      } else if (typeof t.duration === 'number') {
        durationMs = t.duration > 1_000_000_000 ? t.duration / 1_000_000 : t.duration;
      }

      results.push({
        traceId,
        durationMs,
        startTimeUnixNano: String((t.startTimeUnixNano ?? t.startTime ?? '0') as string),
        spanCount: (t.spanCount as number) ?? 0,
        rootServiceName: String((t.rootServiceName ?? t.serviceName ?? '') as string),
        rootTraceName: String((t.rootTraceName ?? t.name ?? '') as string),
      });
    }

    // Sort by durationMs descending (slowest first)
    results.sort((a, b) => b.durationMs - a.durationMs);

    return results;
  }

}
