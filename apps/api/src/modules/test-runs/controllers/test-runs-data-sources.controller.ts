import {
  BadRequestException,
  Controller,
  Get,
  Param,
  Query,
  Logger,
  ParseIntPipe,
  DefaultValuePipe,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiResponse, ApiQuery, ApiParam, ApiBearerAuth } from '@nestjs/swagger';
import { UserCtx, UserContext } from '../../../common/decorators/user-context.decorator';
import {
  TestRunsDataSourcesService,
  ConnectedSourcesResult,
  TraceSearchResult,
  TraceDetailsResult,
  FlamegraphResult,
  FlamegraphComparisonResult,
  HotspotEntry,
  DashboardSnapshotResult,
  DynatraceProblem,
} from '../services/test-runs-data-sources.service';
import type { TraceAnalysisResponseDto, TraceRunSummary } from '../../trace-analysis/dto/trace-analysis.dto';

/** The request a trace question is about. Empty strings are absent, as they are on the web. */
function traceRequest(q: { service?: string; scenario?: string; transaction?: string; sampler?: string }) {
  if (!q.service || !q.scenario || !q.transaction) {
    throw new BadRequestException('service, scenario and transaction are required');
  }
  return { service: q.service, scenario: q.scenario, transaction: q.transaction, sampler: q.sampler || undefined };
}

/**
 * An ISO 8601 date-time with an explicit offset, the form the web sends (toISOString). Date.parse alone
 * accepts loose strings such as "2026", which would silently become a window from 1 January; an offset is
 * required so a bound is never read in the server's local time zone.
 */
const ISO_8601_DATE_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,9})?)?(Z|[+-]\d{2}:\d{2})$/i;

/** An optional window bound, refused rather than passed on when it is not an ISO 8601 date-time with an offset. */
function isoBound(name: string, value?: string): string | undefined {
  if (!value) return undefined;
  if (!ISO_8601_DATE_TIME.test(value) || Number.isNaN(Date.parse(value))) {
    throw new BadRequestException(`${name} must be an ISO 8601 date-time with an offset, such as 2026-12-18T10:00:00Z`);
  }
  return value;
}

/** The window a summary asks for. Either bound may be left to the run's own; a start at or after the end is refused. */
function traceWindow(startTime?: string, endTime?: string): { startTime?: string; endTime?: string } {
  const start = isoBound('startTime', startTime);
  const end = isoBound('endTime', endTime);
  if (start && end && Date.parse(start) >= Date.parse(end)) {
    throw new BadRequestException('startTime must be before endTime');
  }
  return { startTime: start, endTime: end };
}

@ApiTags('test-runs')
@ApiBearerAuth()
@Controller('test-runs')
export class TestRunsDataSourcesController {
  private readonly logger = new Logger(TestRunsDataSourcesController.name);

  constructor(private readonly dataSourcesService: TestRunsDataSourcesService) {}

  // ─── Data source discovery ──────────────────────────────────────────────────

  @Get(':testRunId/data-sources')
  @ApiParam({ name: 'testRunId', description: 'Test run UUID or testRunId string' })
  @ApiOperation({
    summary: 'Get connected data sources for a test run',
    description:
      'Returns all data sources (Grafana, Tempo/tracing, Pyroscope, Dynatrace) that are ' +
      'configured for the system under test associated with this test run.',
  })
  @ApiResponse({
    status: 200,
    description: 'Connected data sources',
    schema: {
      type: 'object',
      properties: {
        grafana: {
          type: 'object',
          properties: {
            available: { type: 'boolean' },
            instances: { type: 'array', items: { type: 'object' } },
            dashboardCount: { type: 'number' },
          },
        },
        tempo: {
          type: 'object',
          properties: {
            available: { type: 'boolean' },
            instances: { type: 'array', items: { type: 'object' } },
          },
        },
        pyroscope: {
          type: 'object',
          properties: {
            available: { type: 'boolean' },
            instance: { type: 'object', nullable: true },
            configurations: { type: 'array', items: { type: 'object' } },
          },
        },
        dynatrace: {
          type: 'object',
          properties: {
            available: { type: 'boolean' },
            configs: { type: 'array', items: { type: 'object' } },
          },
        },
      },
    },
  })
  @ApiResponse({ status: 404, description: 'Test run not found' })
  async getConnectedSources(
    @Param('testRunId') testRunId: string,
    @UserCtx() ctx: UserContext,
  ): Promise<ConnectedSourcesResult> {
    this.logger.debug(`Getting connected sources for test run ${testRunId}`);
    return this.dataSourcesService.getConnectedSources(testRunId, ctx.userId, ctx.roles);
  }

  // ─── Traces ─────────────────────────────────────────────────────────────────

  @Get(':testRunId/traces/slow')
  @ApiParam({ name: 'testRunId', description: 'Test run UUID or testRunId string' })
  @ApiOperation({
    summary: 'Get slowest traces for a test run',
    description:
      'Searches Tempo for the slowest traces recorded during the test run time window. ' +
      'Results are sorted by duration descending.',
  })
  @ApiQuery({ name: 'service', required: false, type: String, description: 'Filter by service name (resource.service.name)' })
  @ApiQuery({ name: 'scenario', required: false, type: String, description: 'Filter by scenario name (from perfana-request-name tag, e.g. "Checkout")' })
  @ApiQuery({ name: 'transaction', required: false, type: String, description: 'Filter by transaction name (from perfana-request-name tag, e.g. "T04_Payment_Processing")' })
  @ApiQuery({ name: 'limit', required: false, type: Number, description: 'Maximum number of traces to return (default: 20, max: 100)' })
  @ApiResponse({
    status: 200,
    description: 'Slowest traces',
    schema: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          traceId: { type: 'string' },
          durationMs: { type: 'number' },
          startTimeUnixNano: { type: 'string' },
          spanCount: { type: 'number' },
          rootServiceName: { type: 'string' },
          rootTraceName: { type: 'string' },
        },
      },
    },
  })
  @ApiResponse({ status: 404, description: 'Test run not found' })
  async getSlowTraces(
    @Param('testRunId') testRunId: string,
    @UserCtx() ctx: UserContext,
    @Query('service') service?: string,
    @Query('scenario') scenario?: string,
    @Query('transaction') transaction?: string,
    @Query('limit', new DefaultValuePipe(20), ParseIntPipe) limit = 20,
  ): Promise<TraceSearchResult[]> {
    const safeLimit = Math.min(Math.max(1, limit), 100);
    this.logger.debug(`Getting slow traces for test run ${testRunId}, service=${service}, scenario=${scenario}, transaction=${transaction}, limit=${safeLimit}`);
    return this.dataSourcesService.getSlowTraces(testRunId, service, safeLimit, ctx.userId, ctx.roles, scenario, transaction);
  }

  @Get(':testRunId/traces/errors')
  @ApiParam({ name: 'testRunId', description: 'Test run UUID or testRunId string' })
  @ApiOperation({
    summary: 'Get error traces for a test run',
    description:
      'Searches Tempo for traces with error status recorded during the test run time window.',
  })
  @ApiQuery({ name: 'service', required: false, type: String, description: 'Filter by service name' })
  @ApiQuery({ name: 'scenario', required: false, type: String, description: 'Filter by scenario name' })
  @ApiQuery({ name: 'transaction', required: false, type: String, description: 'Filter by transaction name' })
  @ApiQuery({ name: 'limit', required: false, type: Number, description: 'Maximum number of traces (default: 20, max: 100)' })
  @ApiResponse({
    status: 200,
    description: 'Error traces',
    schema: { type: 'array', items: { type: 'object' } },
  })
  @ApiResponse({ status: 404, description: 'Test run not found' })
  async getErrorTraces(
    @Param('testRunId') testRunId: string,
    @UserCtx() ctx: UserContext,
    @Query('service') service?: string,
    @Query('scenario') scenario?: string,
    @Query('transaction') transaction?: string,
    @Query('limit', new DefaultValuePipe(20), ParseIntPipe) limit = 20,
  ): Promise<TraceSearchResult[]> {
    const safeLimit = Math.min(Math.max(1, limit), 100);
    return this.dataSourcesService.getErrorTraces(testRunId, service, safeLimit, ctx.userId, ctx.roles, scenario, transaction);
  }

  // Declared before traces/:traceId, which would otherwise match "summary" and "compare" as trace ids.

  @Get(':testRunId/traces/summary')
  @ApiParam({ name: 'testRunId', description: 'Test run UUID or testRunId string' })
  @ApiOperation({
    summary: 'Summarise the traces of a test run for one request',
    description:
      'Counts, duration percentiles, error rate, the spans where time goes and the most frequent error ' +
      'spans, for the traces of this run (or of a window of it). The tracing instance is the one configured ' +
      'for the run\'s system and environment that lists the service. Same analysis as the Distributed tracing summary card.',
  })
  @ApiQuery({ name: 'service', required: true, type: String, description: 'Service name (resource.service.name)' })
  @ApiQuery({ name: 'scenario', required: true, type: String, description: 'Scenario name (perfana-request-name tag)' })
  @ApiQuery({ name: 'transaction', required: true, type: String, description: 'Transaction name (perfana-request-name tag)' })
  @ApiQuery({ name: 'sampler', required: false, type: String, description: 'Sampler name' })
  @ApiQuery({ name: 'startTime', required: false, type: String, description: 'Window start (ISO 8601 with offset, e.g. 2026-12-18T10:00:00Z); defaults to the run start' })
  @ApiQuery({ name: 'endTime', required: false, type: String, description: 'Window end (ISO 8601 with offset); must be after startTime. Defaults to the run end, or now while running' })
  @ApiResponse({ status: 200, description: 'Summary of the traces' })
  @ApiResponse({ status: 400, description: 'Missing request filter or malformed window' })
  @ApiResponse({ status: 404, description: 'Test run not found, not visible to the caller, or no tracing configured' })
  async getTraceSummary(
    @Param('testRunId') testRunId: string,
    @UserCtx() ctx: UserContext,
    @Query('service') service?: string,
    @Query('scenario') scenario?: string,
    @Query('transaction') transaction?: string,
    @Query('sampler') sampler?: string,
    @Query('startTime') startTime?: string,
    @Query('endTime') endTime?: string,
  ): Promise<TraceRunSummary> {
    return this.dataSourcesService.getTraceSummary(
      testRunId,
      {
        ...traceRequest({ service, scenario, transaction, sampler }),
        ...traceWindow(startTime, endTime),
      },
      ctx.userId,
      ctx.roles,
    );
  }

  @Get(':testRunId/traces/compare')
  @ApiParam({ name: 'testRunId', description: 'Current test run UUID or testRunId string' })
  @ApiOperation({
    summary: 'Compare the traces of a test run against a baseline run',
    description:
      'Span-level comparison, root causes, contention and errors for one request, current run against the baseline. ' +
      'Uses the tracing instance of the current run\'s system and environment.',
  })
  @ApiQuery({ name: 'baselineTestRunId', required: true, type: String, description: 'Baseline test run ID' })
  @ApiQuery({ name: 'service', required: true, type: String, description: 'Service name (resource.service.name)' })
  @ApiQuery({ name: 'scenario', required: true, type: String, description: 'Scenario name (perfana-request-name tag)' })
  @ApiQuery({ name: 'transaction', required: true, type: String, description: 'Transaction name (perfana-request-name tag)' })
  @ApiQuery({ name: 'sampler', required: false, type: String, description: 'Sampler name' })
  @ApiResponse({ status: 200, description: 'Trace comparison' })
  @ApiResponse({ status: 400, description: 'Missing request filter or baseline' })
  @ApiResponse({ status: 404, description: 'A run not found or not visible to the caller, or no tracing configured' })
  async compareRunTraces(
    @Param('testRunId') testRunId: string,
    @UserCtx() ctx: UserContext,
    @Query('baselineTestRunId') baselineTestRunId?: string,
    @Query('service') service?: string,
    @Query('scenario') scenario?: string,
    @Query('transaction') transaction?: string,
    @Query('sampler') sampler?: string,
  ): Promise<TraceAnalysisResponseDto> {
    if (!baselineTestRunId) throw new BadRequestException('baselineTestRunId is required');
    return this.dataSourcesService.compareRunTraces(
      testRunId,
      baselineTestRunId,
      traceRequest({ service, scenario, transaction, sampler }),
      ctx.userId,
      ctx.roles,
    );
  }

  @Get(':testRunId/traces/:traceId')
  @ApiParam({ name: 'testRunId', description: 'Test run UUID or testRunId string' })
  @ApiParam({ name: 'traceId', description: 'Tempo trace ID' })
  @ApiOperation({
    summary: 'Get full trace detail for a specific trace',
    description: 'Fetches all spans for a specific trace ID from the Tempo instance connected to this test run.',
  })
  @ApiResponse({
    status: 200,
    description: 'Trace details with all spans',
    schema: {
      type: 'object',
      properties: {
        traceId: { type: 'string' },
        spans: { type: 'array', items: { type: 'object' } },
        durationMs: { type: 'number' },
        spanCount: { type: 'number' },
      },
    },
  })
  @ApiResponse({ status: 404, description: 'Test run or tracing instance not found' })
  async getTraceDetail(
    @Param('testRunId') testRunId: string,
    @Param('traceId') traceId: string,
    @UserCtx() ctx: UserContext,
  ): Promise<TraceDetailsResult> {
    this.logger.debug(`Getting trace detail for test run ${testRunId}, trace ${traceId}`);
    return this.dataSourcesService.getTraceDetail(testRunId, traceId, ctx.userId, ctx.roles);
  }

  // ─── Pyroscope ──────────────────────────────────────────────────────────────

  @Get(':testRunId/flamegraph')
  @ApiParam({ name: 'testRunId', description: 'Test run UUID or testRunId string' })
  @ApiOperation({
    summary: 'Get CPU flamegraph for a service during a test run',
    description:
      'Fetches profiling data from Pyroscope for the test run time window and returns its ' +
      'hottest functions, one line per function with its sample count, ' +
      'and which code called the functions with at least 1% of the profile. The detailLevel parameter ' +
      "controls how many are returned: 'summary' returns the top 50 functions, 'full' the top 200.",
  })
  @ApiQuery({ name: 'service', required: true, type: String, description: 'Application/service name in Pyroscope (matches pyroscope_configurations.application)' })
  @ApiQuery({
    name: 'detailLevel',
    required: false,
    enum: ['summary', 'full'],
    description: "Detail level: 'summary' (top 50 functions) or 'full' (top 200 functions, default)",
  })
  @ApiResponse({
    status: 200,
    description: 'The hottest functions of the profile',
    schema: {
      type: 'object',
      properties: {
        collapsedStacks: { type: 'string', description: 'One line per function, "<function> <samples>", hottest first' },
        stackCount: { type: 'number', description: 'Lines returned' },
        truncated: { type: 'boolean', description: 'True when the profile holds more functions than returned' },
        totalSamples: { type: 'number', description: 'Samples of the whole profile' },
        callers: {
          type: 'array',
          description: 'What called the hottest functions (at least 1% of the profile), at most two paths each',
          items: {
            type: 'object',
            properties: {
              function: { type: 'string' },
              percentage: { type: 'number', description: 'Share of the whole profile' },
              calledFrom: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    percentage: { type: 'number', description: "Share of this function's samples" },
                    path: { type: 'string', description: 'Nearest callers, outermost first, "a > b"; "..." marks a cut path. Reflection frames are left out' },
                  },
                },
              },
            },
          },
        },
      },
    },
  })
  @ApiResponse({ status: 404, description: 'Test run or Pyroscope instance not found' })
  async getFlamegraph(
    @Param('testRunId') testRunId: string,
    @UserCtx() ctx: UserContext,
    @Query('service') service: string,
    @Query('detailLevel') detailLevel = 'full',
  ): Promise<FlamegraphResult> {
    this.logger.debug(`Getting flamegraph for test run ${testRunId}, service=${service}, detailLevel=${detailLevel}`);
    return this.dataSourcesService.getFlamegraph(testRunId, service, detailLevel, ctx.userId, ctx.roles);
  }

  @Get(':testRunId/flamegraph/compare')
  @ApiParam({ name: 'testRunId', description: 'Current test run UUID or testRunId string' })
  @ApiOperation({
    summary: "Compare a service's profile with that of a baseline run",
    description:
      'The functions whose share of the profile grew or shrank, at most 10 each, with what called them. Only ' +
      'functions with at least 1% of either profile that also moved per second of the run are listed, so runs ' +
      'of different length compare fairly. The Pyroscope card shows the same comparison.',
  })
  @ApiQuery({ name: 'baselineTestRunId', required: true, type: String, description: 'Baseline test run ID, of the same system' })
  @ApiQuery({ name: 'service', required: true, type: String, description: 'Application/service name in Pyroscope' })
  @ApiQuery({ name: 'profiler', required: false, type: String, description: 'Profiler as configured on the system; default: the first one of the service' })
  @ApiResponse({ status: 200, description: 'Profile comparison' })
  @ApiResponse({ status: 400, description: 'Missing baseline or service, or runs of different systems' })
  @ApiResponse({ status: 404, description: 'A run not found or not visible to the caller, no matching Pyroscope configuration, or no samples for a run' })
  @ApiResponse({ status: 502, description: 'Pyroscope could not be read' })
  async compareFlamegraphs(
    @Param('testRunId') testRunId: string,
    @UserCtx() ctx: UserContext,
    @Query('baselineTestRunId') baselineTestRunId?: string,
    @Query('service') service?: string,
    @Query('profiler') profiler?: string,
  ): Promise<FlamegraphComparisonResult> {
    if (!baselineTestRunId || !service) {
      throw new BadRequestException('baselineTestRunId and service are required');
    }
    return this.dataSourcesService.compareFlamegraphs(
      testRunId, baselineTestRunId, service, profiler || undefined, ctx.userId, ctx.roles,
    );
  }

  @Get(':testRunId/hotspots')
  @ApiParam({ name: 'testRunId', description: 'Test run UUID or testRunId string' })
  @ApiOperation({
    summary: 'Get CPU hotspot functions for a service during a test run',
    description:
      'Fetches profiling data from Pyroscope and returns the top N CPU-consuming functions ' +
      'with their sample counts and percentage of total CPU time.',
  })
  @ApiQuery({ name: 'service', required: true, type: String, description: 'Application/service name in Pyroscope' })
  @ApiQuery({ name: 'limit', required: false, type: Number, description: 'Number of top functions to return (default: 20, max: 100)' })
  @ApiResponse({
    status: 200,
    description: 'Top CPU hotspot functions',
    schema: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          function: { type: 'string' },
          samples: { type: 'number' },
          percentage: { type: 'number', description: 'Percentage of total CPU samples' },
        },
      },
    },
  })
  @ApiResponse({ status: 404, description: 'Test run or Pyroscope instance not found' })
  async getHotspots(
    @Param('testRunId') testRunId: string,
    @UserCtx() ctx: UserContext,
    @Query('service') service: string,
    @Query('limit', new DefaultValuePipe(20), ParseIntPipe) limit = 20,
  ): Promise<HotspotEntry[]> {
    const safeLimit = Math.min(Math.max(1, limit), 100);
    this.logger.debug(`Getting hotspots for test run ${testRunId}, service=${service}, limit=${safeLimit}`);
    return this.dataSourcesService.getHotspots(testRunId, service, safeLimit, ctx.userId, ctx.roles);
  }

  // ─── Dashboard snapshot ──────────────────────────────────────────────────────

  @Get(':testRunId/dashboard-snapshot')
  @ApiParam({ name: 'testRunId', description: 'Test run UUID or testRunId string' })
  @ApiOperation({
    summary: 'Get aggregated metric statistics for a dashboard during a test run',
    description:
      'Returns pre-computed metric statistics (min, max, avg, last) for all panels of a ' +
      'named dashboard, sourced from the ds_metric_statistics table. The dashboard parameter ' +
      'can match by dashboardLabel, dashboardName, or dashboardUid.',
  })
  @ApiQuery({ name: 'dashboard', required: true, type: String, description: 'Dashboard label, name, or UID to retrieve statistics for' })
  @ApiResponse({
    status: 200,
    description: 'Dashboard panel statistics',
    schema: {
      type: 'object',
      properties: {
        dashboardName: { type: 'string' },
        dashboardLabel: { type: 'string' },
        panels: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              panelId: { type: 'number' },
              title: { type: 'string' },
              metrics: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    name: { type: 'string' },
                    min: { type: 'number', nullable: true },
                    max: { type: 'number', nullable: true },
                    avg: { type: 'number', nullable: true },
                    last: { type: 'number', nullable: true },
                  },
                },
              },
            },
          },
        },
      },
    },
  })
  @ApiResponse({ status: 404, description: 'Test run or dashboard not found' })
  async getDashboardSnapshot(
    @Param('testRunId') testRunId: string,
    @UserCtx() ctx: UserContext,
    @Query('dashboard') dashboard: string,
  ): Promise<DashboardSnapshotResult> {
    this.logger.debug(`Getting dashboard snapshot for test run ${testRunId}, dashboard=${dashboard}`);
    return this.dataSourcesService.getDashboardSnapshot(testRunId, dashboard, ctx.userId, ctx.roles);
  }

  // ─── Dynatrace ───────────────────────────────────────────────────────────────

  @Get(':testRunId/dynatrace/problems')
  @ApiParam({ name: 'testRunId', description: 'Test run UUID or testRunId string' })
  @ApiOperation({
    summary: 'Get Dynatrace problems for the test run time window',
    description:
      'Queries all Dynatrace configs connected to the system under test and returns any ' +
      'problems (incidents) recorded during the test run time window.',
  })
  @ApiResponse({
    status: 200,
    description: 'Dynatrace problems during the test run',
    schema: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          problemId: { type: 'string' },
          title: { type: 'string' },
          status: { type: 'string' },
          severityLevel: { type: 'string' },
          startTime: { type: 'string', format: 'date-time' },
          endTime: { type: 'string', format: 'date-time', nullable: true },
          impactLevel: { type: 'string' },
        },
      },
    },
  })
  @ApiResponse({ status: 404, description: 'Test run not found' })
  async getDynatraceProblems(
    @Param('testRunId') testRunId: string,
    @UserCtx() ctx: UserContext,
  ): Promise<DynatraceProblem[]> {
    this.logger.debug(`Getting Dynatrace problems for test run ${testRunId}`);
    return this.dataSourcesService.getDynatraceProblems(testRunId, ctx.userId, ctx.roles);
  }
}
