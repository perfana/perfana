import {
  Injectable,
  Logger,
  BadGatewayException,
  BadRequestException,
  HttpException,
  HttpStatus,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import { validateExternalUrl } from '../../common/security/url-validator';
import { withRequestEm } from '../../common/db/request-em';
import { TracingInstance, TracingUI } from '@perfana/shared';
import { TRACE_FETCH_CONCURRENCY } from '@perfana/shared/entities';
import { ProxyResolverService } from '../proxy/proxy-resolver.service';
import { AuthorizationService } from '../../common/services/authorization.service';
import { withOrgFilter } from '../../common/utils/with-org-filter';
import { grafanaAuthHeader } from '@perfana/shared/services/grafana/auth';
import { TraceCacheService } from './trace-cache.service';
import {
  ELASTIC_SEARCH_PATH,
  ElasticTraceFilter,
  buildElasticSearch,
  buildElasticTraceQuery,
  elasticAuthHeader,
  parseElasticSearch,
  parseElasticTrace,
} from './elastic-apm';
import {
  SearchTracesDto,
  SearchTracesResponseDto,
  TraceSearchResultDto,
  TraceDetailsResponseDto,
  OTelSpan,
  OTelTrace,
} from './dto/tempo.dto';

/**
 * Parallel trace fetches per side. Tempo throttles bursts, so the default stays small; each
 * tracing service can raise or lower it (TRACE_FETCH_CONCURRENCY in the shared entity). Any
 * value a caller passes is clamped to the same bounds the database enforces.
 */
function clampFetchConcurrency(value: number | null | undefined): number {
  const { DEFAULT, MIN, MAX } = TRACE_FETCH_CONCURRENCY;
  if (value === null || value === undefined || !Number.isFinite(value)) return DEFAULT;
  return Math.min(Math.max(Math.floor(value), MIN), MAX);
}

export interface TraceFetchResult {
  traces: OTelTrace[];
  /** How many trace ids were asked for. */
  requested: number;
  /** How many of the returned traces came from the Redis cache rather than Tempo. */
  cached: number;
  /** Fetches Tempo refused with HTTP 429. */
  rateLimited: number;
  /** Fetches that failed for any other reason. */
  failed: number;
}

const isElastic = (instance: Pick<TracingInstance, 'tracingUi'>): boolean => instance.tracingUi === TracingUI.ELASTIC;

/** What an error message calls the backend. */
const backendName = (instance: TracingInstance): string => (isElastic(instance) ? 'Elasticsearch' : 'Tempo');

/**
 * Traces from a tracing instance's backend: Grafana Tempo, or Elasticsearch for an Elastic APM
 * instance (see elastic-apm.ts). Callers get the same shapes from both.
 */
@Injectable()
export class TempoService {
  private readonly logger = new Logger(TempoService.name);

  constructor(
    @InjectRepository(TracingInstance)
    private readonly tracingInstanceRepo: Repository<TracingInstance>,
    private readonly proxyResolver: ProxyResolverService,
    private readonly authzService: AuthorizationService,
    private readonly traceCache: TraceCacheService,
  ) {}

  /**
   * Refuse a tracing instance outside the caller's organizations.
   *
   * Every method below takes a bare `tracingInstanceId` and resolves it with no
   * organization predicate, then queries that instance's Tempo — with its stored
   * credentials and proxy — on the caller's behalf. A request-driven route must call
   * this first. There is no RLS backstop on a default deploy.
   *
   * The organization predicate is in the query, not applied to a fetched row, and an
   * instance outside the caller's access answers the same 404 as a missing one so its
   * existence is not disclosed. Global admins (`withOrgFilter` = null) see every
   * instance.
   */
  async assertTracingInstanceAccess(
    tracingInstanceId: string,
    userId: string,
    roles: string[],
  ): Promise<void> {
    const orgIds = await withOrgFilter(userId, roles, this.authzService);
    const notFound = () => new NotFoundException(`Tracing instance not found: ${tracingInstanceId}`);
    // `In([])` renders `IN ()`; a caller with no organizations can reach nothing.
    if (orgIds !== null && orgIds.length === 0) throw notFound();
    const count = await withRequestEm(this.tracingInstanceRepo).count({
      where: orgIds === null
        ? { id: tracingInstanceId }
        : { id: tracingInstanceId, organizationId: In(orgIds) },
    });
    if (count === 0) {
      this.logger.warn(`Tracing instance ${tracingInstanceId} is not accessible to ${userId || '(none)'}`);
      throw notFound();
    }
  }

  /**
   * For a call with no user (a report rendered by the system): the instance must belong to the
   * organization that owns the run it is read for. Same 404 as an access refusal.
   */
  async assertTracingInstanceInOrganization(tracingInstanceId: string, organizationId: string): Promise<void> {
    const count = await withRequestEm(this.tracingInstanceRepo).count({
      where: { id: tracingInstanceId, organizationId },
    });
    if (count === 0) {
      throw new NotFoundException(`Tracing instance not found: ${tracingInstanceId}`);
    }
  }

  /**
   * Search for traces matching the given criteria
   */
  async searchTraces(dto: SearchTracesDto): Promise<SearchTracesResponseDto> {
    const instance = await this.getTracingInstance(dto.tracingInstanceId);

    if (isElastic(instance)) {
      const traces = await this.searchElastic(instance, {
        serviceName: dto.serviceName,
        testRunId: dto.testRunId,
        request: dto,
        testRunIdAttribute: dto.testRunIdAttribute,
        requestNameAttribute: dto.requestNameAttribute,
        minDurationMs: dto.minDurationMs,
        maxDurationMs: dto.maxDurationMs,
        startTime: dto.startTime,
        endTime: dto.endTime,
        limit: dto.limit || 100,
      });
      return { traces, totalCount: traces.length };
    }

    // Ensure we have an API URL configured
    if (!instance.tracingApiUrl) {
      throw new BadRequestException(
        `Tracing instance "${instance.label}" does not have an API URL configured. ` +
        'Please set the tracing_api_url field (e.g., http://tempo:3200).'
      );
    }

    // Build the TraceQL query
    const traceQL = this.buildTraceQLQuery(dto);
    this.logger.debug(`TraceQL query: ${traceQL}`);

    // Convert times to Unix seconds (Tempo API uses seconds, not nanoseconds)
    const startSeconds = Math.floor(new Date(dto.startTime).getTime() / 1000);
    const endSeconds = Math.floor(new Date(dto.endTime).getTime() / 1000);

    // Validate URL to prevent SSRF
    const urlValidation = validateExternalUrl(instance.tracingApiUrl);
    if (!urlValidation.isValid) {
      throw new BadRequestException(`Invalid Tempo URL: ${urlValidation.error}`);
    }

    // Build Tempo API URL using the dedicated API URL
    const baseUrl = instance.tracingApiUrl.replace(/\/$/, '');
    const limit = dto.limit || 100;

    // Tempo search API endpoint
    const searchUrl = `${baseUrl}/api/search?q=${encodeURIComponent(traceQL)}&start=${startSeconds}&end=${endSeconds}&limit=${limit}`;

    this.logger.debug(`Searching Tempo: ${searchUrl}`);

    const searchAgents = await this.proxyResolver.resolve(instance.organizationId, instance.useProxy);
    try {
      const response = await fetch(searchUrl, {
        method: 'GET',
        headers: this.requestHeaders(instance),
        ...(searchAgents ? { dispatcher: searchAgents.dispatcher } : {}),
      } as RequestInit & { dispatcher?: unknown });

      if (!response.ok) {
        const errorText = await response.text();
        if (response.status !== 429) {
          this.logger.error(`Tempo search failed: ${response.status} - ${errorText}`);
        }
        throw this.failureError('search', instance, response.status);
      }

      const data = await response.json();
      const traces = this.parseSearchResponse(data);

      return {
        traces,
        totalCount: traces.length,
      };
    } catch (error) {
      this.logger.error('Failed to search Tempo:', error);
      throw error;
    }
  }

  /** Traces of an Elastic APM instance by any filter, for the run routes that search without a request name. */
  async searchElasticTraces(tracingInstanceId: string, filter: ElasticTraceFilter): Promise<TraceSearchResultDto[]> {
    return this.searchElastic(await this.getTracingInstance(tracingInstanceId), filter);
  }

  private async searchElastic(instance: TracingInstance, filter: ElasticTraceFilter): Promise<TraceSearchResultDto[]> {
    return parseElasticSearch(await this.elasticRequest(instance, buildElasticSearch(filter), 'search'));
  }

  /** The only place a request to Elasticsearch is built. */
  private async elasticRequest(
    instance: TracingInstance,
    body: Record<string, unknown>,
    what: string,
    timeoutMs = 30_000,
  ): Promise<Record<string, unknown>> {
    const url = `${this.validatedApiBase(instance)}${ELASTIC_SEARCH_PATH}`;
    const agents = await this.proxyResolver.resolve(instance.organizationId, instance.useProxy);
    try {
      const response = await fetch(url, {
        method: 'POST',
        headers: { ...this.requestHeaders(instance), 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(timeoutMs),
        ...(agents ? { dispatcher: agents.dispatcher } : {}),
      } as RequestInit & { dispatcher?: unknown });

      if (!response.ok) {
        const errorText = await response.text();
        if (response.status !== 429) {
          this.logger.error(`Elasticsearch ${what} failed: ${response.status} - ${errorText}`);
        }
        throw this.failureError(what, instance, response.status);
      }
      return (await response.json()) as Record<string, unknown>;
    } catch (error) {
      if (error instanceof HttpException) throw error;
      // No usable answer: refused, unknown host, timed out, or not JSON. The cause goes to the log only.
      this.logger.error(`Elasticsearch ${what} got no answer from tracing instance "${instance.label}":`, error);
      throw new BadGatewayException(
        `Elasticsearch ${what} failed: no usable answer from tracing instance "${instance.label}". Check its Backend API URL under Integrations.`,
      );
    }
  }

  /**
   * Get full trace details by trace ID
   */
  async getTraceDetails(
    tracingInstanceId: string,
    traceId: string,
  ): Promise<TraceDetailsResponseDto> {
    const instance = await this.getTracingInstance(tracingInstanceId);
    const apiBase = this.validatedApiBase(instance);
    this.assertHexTraceId(traceId);

    const cached = await this.traceCache.getMany(instance.id, apiBase, [traceId]);
    const hit = cached.get(traceId);
    if (hit) return hit;

    const details = await this.loadTraceDetails(instance, apiBase, traceId);
    await this.traceCache.setMany(instance.id, apiBase, [details]);
    return details;
  }

  /**
   * The instance's backend base URL, validated. Throws the same errors getTraceDetails always has.
   */
  private validatedApiBase(instance: TracingInstance): string {
    if (!instance.tracingApiUrl) {
      throw new BadRequestException(
        `Tracing instance "${instance.label}" does not have an API URL configured.`
      );
    }

    // Validate URL to prevent SSRF
    const urlValidation = validateExternalUrl(instance.tracingApiUrl);
    if (!urlValidation.isValid) {
      throw new BadRequestException(`Invalid ${backendName(instance)} URL: ${urlValidation.error}`);
    }
    return instance.tracingApiUrl.replace(/\/$/, '');
  }

  /** Trace ids are hex. Anything else could walk the credentialed request off the trace path. */
  private static isHexTraceId(traceId: string): boolean {
    return /^[a-f0-9]+$/i.test(traceId);
  }

  private assertHexTraceId(traceId: string): void {
    // traceId arrives raw from the `POST /tempo/:traceId` path. Express decodes %2F and
    // fetch resolves `..`, so an unchecked id could walk the request, with the stored
    // credential, to any path on the Tempo/Grafana host. Trace ids are hex.
    if (!TempoService.isHexTraceId(traceId)) {
      throw new BadRequestException(`Invalid trace ID format: ${traceId}. Expected hex characters only.`);
    }
  }

  /** One trace from the backend, bypassing the cache. The only place Tempo's credentialed trace request is built. */
  private async loadTraceDetails(
    instance: TracingInstance,
    apiBase: string,
    traceId: string,
  ): Promise<TraceDetailsResponseDto> {
    // Re-checked here, not only by the callers, so no path can reach the request unvalidated.
    this.assertHexTraceId(traceId);

    if (isElastic(instance)) {
      const data = await this.elasticRequest(instance, buildElasticTraceQuery(traceId), 'trace fetch');
      const spans = parseElasticTrace(data);
      // A search answers an unknown id with no hits; Tempo answers 404. Both must fail, or an empty trace is cached.
      if (spans.length === 0) throw this.failureError('trace fetch', instance, 404);
      return this.toTraceDetails(traceId, spans);
    }

    const traceUrl = `${apiBase}/api/traces/${encodeURIComponent(traceId)}`;

    this.logger.debug(`Fetching trace: ${traceUrl}`);

    const traceAgents = await this.proxyResolver.resolve(instance.organizationId, instance.useProxy);
    try {
      const response = await fetch(traceUrl, {
        method: 'GET',
        headers: this.requestHeaders(instance),
        ...(traceAgents ? { dispatcher: traceAgents.dispatcher } : {}),
      } as RequestInit & { dispatcher?: unknown });

      if (!response.ok) {
        const errorText = await response.text();
        // A 429 is logged once per comparison by the caller, not once per trace.
        if (response.status !== 429) {
          this.logger.error(`Tempo trace fetch failed: ${response.status} - ${errorText}`);
        }
        throw this.failureError('trace fetch', instance, response.status);
      }

      const data = await response.json();
      return this.parseTraceResponse(traceId, data);
    } catch (error) {
      if (!TempoService.isRateLimited(error)) {
        this.logger.error(`Failed to fetch trace ${traceId}:`, error);
      }
      throw error;
    }
  }

  /**
   * Fetch multiple traces by their IDs
   */
  async getMultipleTraces(
    tracingInstanceId: string,
    traceIds: string[],
    concurrency?: number | null,
  ): Promise<OTelTrace[]> {
    return (await this.fetchTraces(tracingInstanceId, traceIds, concurrency)).traces;
  }

  /**
   * Fetch multiple traces and say how many did not come back, and why.
   * Failures are counted rather than dropped silently: a 429 from Tempo is
   * throttling, not a missing trace, and the comparison warning reports it as such.
   */
  async fetchTraces(
    tracingInstanceId: string,
    traceIds: string[],
    concurrency?: number | null,
  ): Promise<TraceFetchResult> {
    const requested = traceIds.length;
    const width = clampFetchConcurrency(concurrency);
    const instance = await this.getTracingInstance(tracingInstanceId);

    let apiBase: string;
    try {
      apiBase = this.validatedApiBase(instance);
    } catch (error) {
      this.logger.error(`Trace fetch skipped for "${instance.label}": ${(error as Error).message}`);
      return { traces: [], requested, cached: 0, rateLimited: 0, failed: requested };
    }

    // Malformed ids never reach the cache key or the credentialed request. They count as failed,
    // as a fetch that errors does, so one bad id does not sink the rest of the sample.
    const hexIds = traceIds.filter((id) => TempoService.isHexTraceId(id));
    let failed = traceIds.length - hexIds.length;
    if (failed > 0) {
      this.logger.warn(`Trace fetch skipped ${failed} malformed trace id(s) for "${instance.label}"`);
    }

    // Serve what Redis already holds, so a summary and a comparison over the same sample
    // fetch each trace from Tempo once.
    const cached = await this.traceCache.getMany(instance.id, apiBase, hexIds);
    const byId = new Map<string, OTelTrace>();
    for (const [id, details] of cached) byId.set(id, TempoService.toOTelTrace(details));

    const misses = hexIds.filter((id) => !cached.has(id));
    const fetched: TraceDetailsResponseDto[] = [];
    let rateLimited = 0;

    // Bounded concurrency: a burst of parallel requests is what Tempo throttles.
    for (let i = 0; i < misses.length; i += width) {
      const batch = misses.slice(i, i + width);
      const batchResults = await Promise.allSettled(
        batch.map(async (traceId) => ({
          traceId,
          details: await this.loadTraceDetails(instance, apiBase, traceId),
        })),
      );

      for (const result of batchResults) {
        if (result.status === 'fulfilled') {
          fetched.push(result.value.details);
          byId.set(result.value.traceId, TempoService.toOTelTrace(result.value.details));
        } else if (TempoService.isRateLimited(result.reason)) {
          rateLimited++;
        } else {
          failed++;
        }
      }
    }

    await this.traceCache.setMany(instance.id, apiBase, fetched);

    // Keep the caller's order: the sample was spread by duration, and that order is theirs.
    const traces = traceIds.flatMap((id) => {
      const trace = byId.get(id);
      return trace ? [trace] : [];
    });
    return { traces, requested, cached: cached.size, rateLimited, failed };
  }

  private static toOTelTrace(details: TraceDetailsResponseDto): OTelTrace {
    return {
      traceId: details.traceId,
      spans: details.spans,
      durationMs: details.durationMs,
      spanCount: details.spanCount,
    };
  }

  /** True when Tempo answered HTTP 429 for a fetch. */
  static isRateLimited(error: unknown): boolean {
    return error instanceof HttpException && error.getStatus() === HttpStatus.TOO_MANY_REQUESTS;
  }

  /**
   * Test connection to a tracing instance
   */
  async healthCheck(tracingInstanceId: string): Promise<{ success: boolean; message: string }> {
    try {
      const instance = await this.getTracingInstance(tracingInstanceId);

      if (!instance.tracingApiUrl) {
        return {
          success: false,
          message: `Tracing instance "${instance.label}" does not have an API URL configured.`,
        };
      }

      // Validate URL to prevent SSRF
      const urlValidation = validateExternalUrl(instance.tracingApiUrl);
      if (!urlValidation.isValid) {
        return { success: false, message: `Invalid ${backendName(instance)} URL: ${urlValidation.error}` };
      }

      if (isElastic(instance)) {
        // An empty search needs only the read privilege on the APM indices that every query needs.
        await this.elasticRequest(instance, { size: 0 }, 'health check', 5000);
        return { success: true, message: 'Elasticsearch is healthy' };
      }

      const baseUrl = instance.tracingApiUrl.replace(/\/$/, '');

      // Tempo ready endpoint
      const healthUrl = `${baseUrl}/ready`;

      const healthAgents = await this.proxyResolver.resolve(instance.organizationId, instance.useProxy);
      const response = await fetch(healthUrl, {
        method: 'GET',
        headers: this.requestHeaders(instance),
        signal: AbortSignal.timeout(5000),
        ...(healthAgents ? { dispatcher: healthAgents.dispatcher } : {}),
      } as RequestInit & { dispatcher?: unknown });

      if (response.ok) {
        return { success: true, message: 'Tempo is healthy' };
      } else {
        return { success: false, message: `Tempo returned status ${response.status}` };
      }
    } catch (error) {
      const message =
        error && typeof error === 'object' && 'message' in error
          ? (error as Error).message
          : 'Connection failed';
      return { success: false, message };
    }
  }

  /**
   * Build TraceQL query from search parameters
   * TraceQL uses dot prefix for span attributes (."attribute-name")
   */
  private buildTraceQLQuery(dto: SearchTracesDto): string {
    const conditions: string[] = [];
    const runAttribute = dto.testRunIdAttribute || 'perfana-test-run-id';
    const requestAttribute = dto.requestNameAttribute || 'perfana-request-name';

    // Service name filter (resource attribute)
    conditions.push(`resource.service.name="${dto.serviceName}"`);

    // Test run ID filter (span attribute - use dot prefix). A header captured by the OpenTelemetry
    // agent is a list; `=` and `=~` match a list that holds the value.
    conditions.push(`."${runAttribute}" = "${dto.testRunId}"`);

    // Request name filter (Scenario|Transaction|Sampler format)
    // Note: In TraceQL regex, pipe character | doesn't need escaping
    if (dto.sampler) {
      // Exact match with sampler
      const requestName = `${dto.scenario}|${dto.transaction}|${dto.sampler}`;
      conditions.push(`."${requestAttribute}" = "${requestName}"`);
    } else {
      // Regex match for any sampler within the transaction
      const requestNamePattern = `${dto.scenario}[|]${dto.transaction}[|].*`;
      conditions.push(`."${requestAttribute}" =~ "${requestNamePattern}"`);
    }

    // The whole trace's duration, which is what the search result reports, not the matching span's
    if (dto.minDurationMs !== undefined) conditions.push(`traceDuration >= ${dto.minDurationMs}ms`);
    if (dto.maxDurationMs !== undefined) conditions.push(`traceDuration <= ${dto.maxDurationMs}ms`);

    return `{${conditions.join(' && ')}}`;
  }

  /**
   * Parse Tempo search response into our DTO format
   */
  private parseSearchResponse(data: Record<string, unknown>): TraceSearchResultDto[] {
    const traces: TraceSearchResultDto[] = [];

    // Tempo returns traces in different formats depending on version
    const traceList = (data.traces || data.batches || []) as Record<string, unknown>[];

    for (const trace of traceList) {
      const traceId = (trace.traceID || trace.traceId) as string | undefined;
      if (!traceId) continue;

      // Duration can be in different formats
      let durationMs = 0;
      if (trace.durationMs) {
        durationMs = trace.durationMs as number;
      } else if (trace.durationNanos) {
        durationMs = (trace.durationNanos as number) / 1_000_000;
      } else if (trace.duration) {
        const dur = trace.duration as number;
        // Duration might be in nanoseconds or milliseconds
        durationMs = dur > 1_000_000_000 ? dur / 1_000_000 : dur;
      }

      const spans = trace.spans as unknown[] | undefined;

      traces.push({
        traceId,
        durationMs,
        startTimeUnixNano: (trace.startTimeUnixNano as string) || String(trace.startTime || '0'),
        spanCount: (trace.spanCount as number) || spans?.length || 0,
        rootServiceName: (trace.rootServiceName as string) || (trace.serviceName as string) || '',
        rootTraceName: (trace.rootTraceName as string) || (trace.name as string) || '',
      });
    }

    return traces;
  }

  /**
   * Parse Tempo trace response into our DTO format
   */
  private parseTraceResponse(traceId: string, data: Record<string, unknown>): TraceDetailsResponseDto {
    const spans: OTelSpan[] = [];

    // Tempo can return data in OTLP or Jaeger format
    // Handle OTLP format (resourceSpans -> scopeSpans -> spans)
    if (data.resourceSpans || data.batches) {
      const resourceSpans = (data.resourceSpans || data.batches || []) as Record<string, unknown>[];

      for (const resourceSpan of resourceSpans) {
        const serviceName = this.extractServiceName(resourceSpan.resource as Record<string, unknown> | undefined);

        const scopeSpans = (resourceSpan.scopeSpans || resourceSpan.instrumentationLibrarySpans || []) as Record<string, unknown>[];
        for (const scopeSpan of scopeSpans) {
          const spanList = (scopeSpan.spans || []) as Record<string, unknown>[];
          for (const span of spanList) {
            spans.push(this.convertOTLPSpan(span, serviceName));
          }
        }
      }
    }

    return this.toTraceDetails(traceId, spans);
  }

  /** The trace's duration is the span of its spans. */
  private toTraceDetails(traceId: string, spans: OTelSpan[]): TraceDetailsResponseDto {
    let minStart = Infinity;
    let maxEnd = 0;

    for (const span of spans) {
      const start = BigInt(span.startTimeUnixNano);
      const end = BigInt(span.endTimeUnixNano);
      if (start < minStart) minStart = Number(start);
      if (end > maxEnd) maxEnd = Number(end);
    }

    const durationMs = spans.length > 0 ? (maxEnd - minStart) / 1_000_000 : 0;

    return {
      traceId,
      spans,
      durationMs,
      spanCount: spans.length,
    };
  }

  /**
   * Extract service name from OTLP resource
   */
  private extractServiceName(resource: Record<string, unknown> | undefined): string {
    if (!resource?.attributes) return 'unknown';

    const attributes = resource.attributes as Array<{ key: string; value?: Record<string, unknown> }>;
    for (const attr of attributes) {
      if (attr.key === 'service.name') {
        const val = attr.value;
        const nestedVal = val?.Value as Record<string, unknown> | undefined;
        return (val?.stringValue as string) || (nestedVal?.StringValue as string) || 'unknown';
      }
    }

    return 'unknown';
  }

  /**
   * Convert OTLP span format to our internal format
   */
  private convertOTLPSpan(span: Record<string, unknown>, serviceName: string): OTelSpan {
    const startTimeUnixNano = (span.startTimeUnixNano as string) || String(span.startTime || '0');
    const endTimeUnixNano = (span.endTimeUnixNano as string) || String(span.endTime || '0');

    // Calculate duration in nanoseconds
    const durationNanos =
      BigInt(endTimeUnixNano) - BigInt(startTimeUnixNano);

    // Convert attributes to a simple object
    const attributes: Record<string, string | number | boolean> = {};
    if (span.attributes) {
      const spanAttrs = span.attributes as Array<{ key: string; value?: Record<string, unknown> }>;
      for (const attr of spanAttrs) {
        // A captured header is a list, normally of one value: read its first.
        const list = (attr.value?.arrayValue as { values?: Record<string, unknown>[] } | undefined)?.values;
        const val = list ? list[0] : attr.value;
        const nestedVal = val?.Value as Record<string, unknown> | undefined;
        const value =
          val?.stringValue ||
          val?.intValue ||
          val?.boolValue ||
          val?.doubleValue ||
          nestedVal?.StringValue ||
          nestedVal?.IntValue ||
          null;
        if (value !== null) {
          attributes[attr.key] = value as string | number | boolean;
        }
      }
    }

    const spanStatus = span.status as Record<string, unknown> | undefined;
    const spanEvents = span.events as Array<Record<string, unknown>> | undefined;

    return {
      traceId: (span.traceId as string) || '',
      spanId: (span.spanId as string) || '',
      parentSpanId: (span.parentSpanId as string) || undefined,
      operationName: (span.name as string) || '',
      serviceName,
      startTimeUnixNano,
      endTimeUnixNano,
      durationNanos: Number(durationNanos),
      status: spanStatus
        ? {
            code: (spanStatus.code as number) || 0,
            message: spanStatus.message as string | undefined,
          }
        : undefined,
      attributes,
      events: spanEvents?.map((event) => ({
        timeUnixNano: (event.timeUnixNano as string) || String(event.time || '0'),
        name: (event.name as string) || '',
        attributes: event.attributes
          ? Object.fromEntries(
              (event.attributes as Array<{ key: string; value?: Record<string, unknown> }>).map((a) => [
                a.key,
                (a.value?.stringValue || a.value?.intValue || null) as string | number | boolean | null,
              ]),
            )
          : undefined,
      })),
    };
  }

  /**
   * Get tracing instance by ID
   */
  /**
   * Headers for a call to the instance's Tempo API: its stored API key or username/password,
   * by the same rule as a Grafana instance (a Tempo behind Grafana's datasource proxy takes
   * exactly a Grafana credential). An Elastic instance sends Elasticsearch's scheme. No credentials means no Authorization header.
   */
  private requestHeaders(instance: TracingInstance): Record<string, string> {
    const auth = isElastic(instance) ? elasticAuthHeader(instance) : grafanaAuthHeader(instance);
    return { Accept: 'application/json', ...(auth ? { Authorization: auth } : {}) };
  }

  /**
   * The Authorization header for a tracing instance, for callers that query Tempo
   * themselves (TestRunsDataSourcesService). Empty when the instance has no credentials.
   */
  async authHeaders(tracingInstanceId: string): Promise<Record<string, string>> {
    const auth = grafanaAuthHeader(await this.getTracingInstance(tracingInstanceId));
    return auth ? { Authorization: auth } : {};
  }

  /**
   * A 429 keeps its status so the caller can tell throttling from a bad request;
   * everything else stays a 400, as it always was.
   */
  private failureError(what: string, instance: TracingInstance, status: number): HttpException {
    const message = this.failureMessage(what, instance, status);
    if (status === 429) {
      return new HttpException(
        `${message}. ${backendName(instance)} is throttling requests; retry shortly.`,
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    return new BadRequestException(message);
  }

  private failureMessage(what: string, instance: TracingInstance, status: number): string {
    if (status === 401 || status === 403) {
      const sent = grafanaAuthHeader(instance) ? 'its stored credentials were refused' : 'it has no credentials configured';
      return `${backendName(instance)} ${what} failed: HTTP ${status} from tracing instance "${instance.label}" — ${sent}. ` +
        'Set an API key (or username and password) on the tracing instance under Integrations.';
    }
    return `${backendName(instance)} ${what} failed: HTTP ${status} from tracing instance "${instance.label}"`;
  }

  private async getTracingInstance(id: string): Promise<TracingInstance> {
    // apiKey/username/password are `select: false` on the entity; this is one of the few reads that needs them.
    const instance = await withRequestEm(this.tracingInstanceRepo)
      .createQueryBuilder('ti')
      .addSelect(['ti.apiKey', 'ti.username', 'ti.password'])
      .where('ti.id = :id', { id })
      .getOne();

    if (!instance) {
      throw new Error(`Tracing instance not found: ${id}`);
    }

    return instance;
  }
}
