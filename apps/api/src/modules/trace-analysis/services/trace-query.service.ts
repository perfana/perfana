import { Injectable, Logger } from '@nestjs/common';
import { TRACE_SAMPLE_SIZE } from '@perfana/shared/entities';
import { TempoService, TraceFetchResult } from '../../tempo/tempo.service';
import {
  SearchTracesResponseDto,
  OTelTrace,
  TraceDurationRangeDto,
} from '../../tempo/dto/tempo.dto';

/**
 * Query parameters for searching traces in a test run
 */
export interface TraceSearchQuery extends TraceDurationRangeDto {
  tracingInstanceId: string;
  serviceName: string;
  testRunId: string;
  scenario: string;
  transaction: string;
  sampler?: string;
  startTime: string;
  endTime: string;
  limit?: number;
  /**
   * Traces fetched in full for analysis, from the tracing service's configured sample size.
   * Omitted means TRACE_SAMPLE_SIZE.DEFAULT.
   */
  sampleSize?: number;
  /**
   * Trace bodies fetched from Tempo at once, from the tracing service's configured value.
   * Omitted means TRACE_FETCH_CONCURRENCY.DEFAULT.
   */
  fetchConcurrency?: number;
}

/**
 * Result of a trace search operation
 */
export interface TraceSearchResult {
  searchResult: SearchTracesResponseDto;
  traces: OTelTrace[];
  warnings: string[];
}

/**
 * Combined results from searching current and baseline test runs
 */
export interface ComparisonTraceSearchResult {
  currentTraces: OTelTrace[];
  baselineTraces: OTelTrace[];
  warnings: string[];
}

/**
 * Pick `k` items spread evenly across a list already sorted by the value being
 * sampled (here trace duration), always including the first and the last. Taking
 * the slowest `k` would compare two tails and describe neither side's typical request.
 */
export function spreadSample<T>(sorted: T[], k: number): T[] {
  if (sorted.length <= k || k <= 1) return sorted.slice(0, Math.max(k, 0));
  const picked: T[] = [];
  for (let i = 0; i < k; i++) {
    // The index is always in range (0..length-1), so the element is never undefined
    picked.push(sorted[Math.round((i * (sorted.length - 1)) / (k - 1))] as T);
  }
  return picked;
}

/**
 * Split [startTime, endTime] into `n` contiguous slices. Neighbouring slices share a boundary
 * instant, so a trace starting exactly on one can come back twice; the caller dedupes by id.
 * A window that is empty or unreadable is returned whole.
 */
export function sliceWindow(
  startTime: string,
  endTime: string,
  n: number,
): { startTime: string; endTime: string }[] {
  const start = Date.parse(startTime);
  const end = Date.parse(endTime);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start || n <= 1) {
    return [{ startTime, endTime }];
  }
  const slices: { startTime: string; endTime: string }[] = [];
  for (let i = 0; i < n; i++) {
    slices.push({
      startTime: new Date(start + ((end - start) * i) / n).toISOString(),
      endTime: new Date(start + ((end - start) * (i + 1)) / n).toISOString(),
    });
  }
  return slices;
}

/**
 * What the comparison says about one side when fewer traces were analysed than
 * were sampled. The denominator is the sample, not the search total: a full
 * success at the default size reads "20 of 20", not "20 of 298".
 */
export function fetchShortfallWarning(
  side: 'current' | 'baseline',
  fetched: TraceFetchResult,
  found: number,
): string | null {
  const missing = fetched.requested - fetched.traces.length;
  if (missing <= 0) return null;
  const reasons: string[] = [];
  if (fetched.rateLimited > 0) {
    reasons.push(`${fetched.rateLimited} rate-limited (HTTP 429)`);
  }
  if (fetched.failed > 0) {
    reasons.push(`${fetched.failed} failed`);
  }
  const why = reasons.length > 0 ? `: ${reasons.join(', ')}` : '';
  return `Analyzed ${fetched.traces.length} of ${fetched.requested} sampled ${side} traces (${found} found)${why}`;
}

/**
 * Traces to fetch in full for one side of a request. The DTO already bounds it; the clamp
 * keeps a caller that skips validation from fetching an unbounded number of traces.
 */
export function sampleSizeOf(query: Pick<TraceSearchQuery, 'sampleSize'>): number {
  const size = query.sampleSize ?? TRACE_SAMPLE_SIZE.DEFAULT;
  if (!Number.isFinite(size)) return TRACE_SAMPLE_SIZE.DEFAULT;
  return Math.min(TRACE_SAMPLE_SIZE.MAX, Math.max(TRACE_SAMPLE_SIZE.MIN, Math.round(size)));
}

/**
 * Service responsible for trace query operations.
 * Handles: searching for traces, fetching trace details, and managing query limits.
 */
@Injectable()
export class TraceQueryService {
  private readonly logger = new Logger(TraceQueryService.name);

  /**
   * Default limit for trace search results
   */
  private static readonly DEFAULT_SEARCH_LIMIT = 50;

  /**
   * Number of equal time slices a window is searched in. Tempo returns the first N matches it
   * scans, so one search over the whole window only sees whichever traces it reaches first;
   * one search per slice spreads the candidates across the window.
   */
  private static readonly SEARCH_SLICES = 8;

  /**
   * Traces requested from each slice. Candidates per side are at most SEARCH_SLICES x this.
   */
  private static readonly SLICE_SEARCH_LIMIT = 50;

  constructor(
    private readonly tempoService: TempoService,
  ) {}

  /**
   * Search for traces matching the given criteria
   */
  async searchTraces(query: TraceSearchQuery): Promise<SearchTracesResponseDto> {
    try {
      this.logger.debug(
        `Searching traces: service=${query.serviceName}, testRun=${query.testRunId}, ` +
        `scenario=${query.scenario}, transaction=${query.transaction}, sampler=${query.sampler || 'ALL'}`,
      );

      return await this.tempoService.searchTraces({
        tracingInstanceId: query.tracingInstanceId,
        serviceName: query.serviceName,
        testRunId: query.testRunId,
        scenario: query.scenario,
        transaction: query.transaction,
        sampler: query.sampler,
        minDurationMs: query.minDurationMs,
        maxDurationMs: query.maxDurationMs,
        testRunIdAttribute: query.testRunIdAttribute,
        requestNameAttribute: query.requestNameAttribute,
        startTime: query.startTime,
        endTime: query.endTime,
        limit: query.limit || TraceQueryService.DEFAULT_SEARCH_LIMIT,
      });
    } catch (error) {
      this.logger.error('Failed to search traces:', error);
      throw error;
    }
  }

  /**
   * Search every time slice of the query's window, each with its own limit, and combine the
   * results. Traces are deduplicated by id, since a slice boundary can match a trace twice.
   */
  async searchTracesInSlices(query: TraceSearchQuery): Promise<SearchTracesResponseDto> {
    const slices = sliceWindow(query.startTime, query.endTime, TraceQueryService.SEARCH_SLICES);
    const perSlice = await Promise.all(
      slices.map((slice) =>
        this.searchTraces({
          ...query,
          startTime: slice.startTime,
          endTime: slice.endTime,
          limit: query.limit || TraceQueryService.SLICE_SEARCH_LIMIT,
        }),
      ),
    );

    const seen = new Set<string>();
    const traces = perSlice.flatMap((result) => result.traces).filter((trace) => {
      if (seen.has(trace.traceId)) return false;
      seen.add(trace.traceId);
      return true;
    });

    this.logger.log(`Searched ${slices.length} time slices, found ${traces.length} unique traces`);
    return { ...perSlice[0], traces, totalCount: traces.length };
  }

  /**
   * Search for traces and fetch full trace details
   */
  async searchAndFetchTraces(query: TraceSearchQuery): Promise<TraceSearchResult> {
    const warnings: string[] = [];

    try {
      // Search every slice of the window, then sample across the duration distribution
      const searchResult = await this.searchTracesInSlices(query);

      this.logger.log(`Found ${searchResult.totalCount} traces for query`);

      if (searchResult.totalCount === 0) {
        return {
          searchResult,
          traces: [],
          warnings: ['No traces found for the specified criteria'],
        };
      }

      // Spread the sample across the duration distribution so it describes the typical
      // request as well as the slow tail (the search result carries each trace's duration)
      const byDuration = [...searchResult.traces].sort((a, b) => a.durationMs - b.durationMs);
      const traceIds = spreadSample(byDuration, sampleSizeOf(query)).map((t) => t.traceId);

      const traces = await this.tempoService.getMultipleTraces(
        query.tracingInstanceId,
        traceIds,
        query.fetchConcurrency,
      );

      this.logger.log(`Fetched ${traces.length} traces`);

      if (traces.length < searchResult.totalCount) {
        warnings.push(
          `Analyzed a sample of ${traces.length} from the ${searchResult.totalCount} traces found across ${TraceQueryService.SEARCH_SLICES} time slices`,
        );
      }

      return {
        searchResult,
        traces,
        warnings,
      };
    } catch (error) {
      this.logger.error('Failed to search and fetch traces:', error);
      throw error;
    }
  }

  /**
   * Search and fetch traces for both current and baseline test runs
   * Used for trace comparison operations
   */
  async searchAndFetchComparisonTraces(
    currentQuery: TraceSearchQuery,
    baselineQuery: TraceSearchQuery,
  ): Promise<ComparisonTraceSearchResult> {
    const warnings: string[] = [];

    try {
      this.logger.log(
        `Comparing traces: current=${currentQuery.testRunId}, baseline=${baselineQuery.testRunId}`,
      );
      this.logger.log(
        `Current time range: ${currentQuery.startTime} to ${currentQuery.endTime}`,
      );
      this.logger.log(
        `Baseline time range: ${baselineQuery.startTime} to ${baselineQuery.endTime}`,
      );
      this.logger.log(
        `Filter: service=${currentQuery.serviceName}, scenario=${currentQuery.scenario}, ` +
        `transaction=${currentQuery.transaction}, sampler=${currentQuery.sampler || 'ALL'}`,
      );

      // Search for traces in both test runs concurrently
      const [currentSearchResult, baselineSearchResult] = await Promise.all([
        this.searchTracesInSlices(currentQuery),
        this.searchTracesInSlices(baselineQuery),
      ]);

      this.logger.log(
        `Found ${currentSearchResult.totalCount} current traces, ` +
        `${baselineSearchResult.totalCount} baseline traces`,
      );

      if (currentSearchResult.totalCount === 0) {
        warnings.push('No traces found for current test run');
      }
      if (baselineSearchResult.totalCount === 0) {
        warnings.push('No traces found for baseline test run');
      }

      // A side with no traces does not stop the other from being fetched: the client still plots it.
      // Sample each side across its duration distribution, so both sides describe the
      // typical request and not just the slow tail (see spreadSample)
      const sampleIds = (result: SearchTracesResponseDto, size: number): string[] =>
        spreadSample(
          [...result.traces].sort((a, b) => a.durationMs - b.durationMs),
          size,
        ).map((t) => t.traceId);
      const currentTraceIds = sampleIds(currentSearchResult, sampleSizeOf(currentQuery));
      const baselineTraceIds = sampleIds(baselineSearchResult, sampleSizeOf(baselineQuery));

      // One side after the other: fetching both at once doubles the burst Tempo throttles.
      const current = await this.tempoService.fetchTraces(
        currentQuery.tracingInstanceId,
        currentTraceIds,
        currentQuery.fetchConcurrency,
      );
      const baseline = await this.tempoService.fetchTraces(
        baselineQuery.tracingInstanceId,
        baselineTraceIds,
        baselineQuery.fetchConcurrency,
      );

      // One line per comparison, not one per trace.
      const describe = (side: string, r: TraceFetchResult) =>
        `${side} ${r.traces.length} of ${r.requested} (${r.cached} cached, ${r.rateLimited} rate-limited, ${r.failed} failed)`;
      const line = `Trace fetch: ${describe('current', current)}; ${describe('baseline', baseline)}`;
      if (current.rateLimited + current.failed + baseline.rateLimited + baseline.failed > 0) {
        this.logger.warn(line);
      } else {
        this.logger.log(line);
      }

      const currentWarning = fetchShortfallWarning('current', current, currentSearchResult.totalCount);
      const baselineWarning = fetchShortfallWarning('baseline', baseline, baselineSearchResult.totalCount);
      if (currentWarning) warnings.push(currentWarning);
      if (baselineWarning) warnings.push(baselineWarning);

      return {
        currentTraces: current.traces,
        baselineTraces: baseline.traces,
        warnings,
      };
    } catch (error) {
      this.logger.error('Failed to search and fetch comparison traces:', error);
      throw error;
    }
  }

  /**
   * Get multiple trace details by their IDs
   */
  async getTracesByIds(
    tracingInstanceId: string,
    traceIds: string[],
  ): Promise<OTelTrace[]> {
    try {
      this.logger.debug(`Fetching ${traceIds.length} traces`);
      return await this.tempoService.getMultipleTraces(tracingInstanceId, traceIds);
    } catch (error) {
      this.logger.error('Failed to fetch traces by IDs:', error);
      throw error;
    }
  }

}
