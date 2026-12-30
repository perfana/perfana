import { Injectable, Logger } from '@nestjs/common';
import {
  CompareTracesDto,
  SummarizeTracesDto,
  TraceAnalysisResponseDto,
  TraceRunSample,
  TraceRunSummary,
  SamplerBreakdown,
} from './dto/trace-analysis.dto';
import { TraceAnalyzerService, TraceQueryService } from './services';
import type { OTelTrace } from '../tempo/dto/tempo.dto';

/**
 * Tempo reports a trace's start as a nanosecond string. Converted to epoch milliseconds, with a
 * start that will not parse (or is the '0' placeholder the search mapper uses) dropped rather than
 * plotted at 1970.
 */
export function traceSamples(
  traces: Array<{ traceId: string; durationMs: number; startTimeUnixNano: string }>,
): TraceRunSample[] {
  const samples: TraceRunSample[] = [];
  for (const t of traces) {
    let startMs = NaN;
    try {
      startMs = Number(BigInt(t.startTimeUnixNano) / BigInt(1000000));
    } catch {
      continue;
    }
    if (Number.isFinite(startMs) && startMs > 0 && Number.isFinite(t.durationMs)) {
      samples.push({ traceId: t.traceId, startMs, durationMs: t.durationMs });
    }
  }
  return samples.sort((a, b) => a.startMs - b.startMs);
}

/**
 * The samples of traces fetched for a comparison, which carry their spans rather than a start:
 * the start is the root span's, else the earliest span's.
 */
export function compareTraceSamples(traces: OTelTrace[]): TraceRunSample[] {
  return traceSamples(
    traces.map((t) => {
      let startTimeUnixNano = t.rootSpan?.startTimeUnixNano ?? '0';
      if (!t.rootSpan) {
        for (const span of t.spans) {
          if (startTimeUnixNano === '0' || BigInt(span.startTimeUnixNano) < BigInt(startTimeUnixNano)) {
            startTimeUnixNano = span.startTimeUnixNano;
          }
        }
      }
      return { traceId: t.traceId, durationMs: t.durationMs, startTimeUnixNano };
    }),
  );
}

/**
 * Service for comparing traces between test runs
 * Orchestrates trace fetching via TraceQueryService and delegates analysis to TraceAnalyzerService
 */
@Injectable()
export class TraceAnalysisService {
  private readonly logger = new Logger(TraceAnalysisService.name);

  constructor(
    private readonly traceQueryService: TraceQueryService,
    private readonly traceAnalyzer: TraceAnalyzerService,
  ) {}

  /**
   * Compare traces between current and baseline test runs
   */
  async compareTraces(dto: CompareTracesDto): Promise<TraceAnalysisResponseDto> {
    try {
      // 1. Search for traces in both test runs using the query service
      const queryResult = await this.traceQueryService.searchAndFetchComparisonTraces(
        {
          tracingInstanceId: dto.tracingInstanceId,
          serviceName: dto.serviceName,
          testRunId: dto.currentTestRunId,
          scenario: dto.scenario,
          transaction: dto.transaction,
          sampler: dto.sampler,
          minDurationMs: dto.minDurationMs,
          maxDurationMs: dto.maxDurationMs,
          testRunIdAttribute: dto.testRunIdAttribute,
          requestNameAttribute: dto.requestNameAttribute,
          startTime: dto.currentStartTime,
          endTime: dto.currentEndTime,
          sampleSize: dto.sampleSize,
          fetchConcurrency: dto.fetchConcurrency,
        },
        {
          tracingInstanceId: dto.tracingInstanceId,
          serviceName: dto.serviceName,
          testRunId: dto.baselineTestRunId,
          scenario: dto.scenario,
          transaction: dto.transaction,
          sampler: dto.sampler,
          minDurationMs: dto.minDurationMs,
          maxDurationMs: dto.maxDurationMs,
          testRunIdAttribute: dto.testRunIdAttribute,
          requestNameAttribute: dto.requestNameAttribute,
          startTime: dto.baselineStartTime,
          endTime: dto.baselineEndTime,
          sampleSize: dto.sampleSize,
          fetchConcurrency: dto.fetchConcurrency,
        },
      );

      const { currentTraces, baselineTraces, warnings } = queryResult;

      // The traces each window was compared from, so the client can plot them on its graph.
      const currentSamples = compareTraceSamples(currentTraces);
      const baselineSamples = compareTraceSamples(baselineTraces);

      // If either has no traces, return empty analysis (the samples of the other side still show)
      if (currentTraces.length === 0 || baselineTraces.length === 0) {
        return { ...this.traceAnalyzer.createEmptyAnalysis(warnings), currentSamples, baselineSamples };
      }

      // 2. Perform analysis using the analyzer service
      const summary = this.traceAnalyzer.calculateSummary(currentTraces, baselineTraces);
      const currentAggregations = this.traceAnalyzer.aggregateSpans(currentTraces);
      const baselineAggregations = this.traceAnalyzer.aggregateSpans(baselineTraces);

      // Build hierarchy maps (reused across analyses)
      const hierarchyInfo = this.traceAnalyzer.buildHierarchyMaps(currentAggregations, baselineAggregations);

      const spanComposition = this.traceAnalyzer.analyzeSpanComposition(
        currentAggregations,
        baselineAggregations,
      );
      const executionPatterns = this.traceAnalyzer.analyzeExecutionPatterns(currentTraces, baselineTraces);
      const spanComparison = this.traceAnalyzer.compareSpans(currentAggregations, baselineAggregations, hierarchyInfo);
      const rootCauses = this.traceAnalyzer.analyzeRootCauses(
        currentAggregations,
        baselineAggregations,
        summary,
        hierarchyInfo,
      );
      const contentionAnalysis = this.traceAnalyzer.analyzeContention(
        currentAggregations,
        baselineAggregations,
        hierarchyInfo,
      );
      const errorAnalysis = this.traceAnalyzer.analyzeErrors(currentTraces, baselineTraces);

      // Per-sampler breakdown (only when analyzing at transaction level, not sampler level)
      let samplerBreakdown: SamplerBreakdown[] | undefined;
      if (!dto.sampler) {
        samplerBreakdown = this.traceAnalyzer.analyzeSamplerBreakdown(
          currentTraces,
          baselineTraces,
          summary,
          dto.requestNameAttribute,
        );
        if (samplerBreakdown.length === 0) {
          samplerBreakdown = undefined;
        }
      }

      return {
        summary,
        spanComposition,
        executionPatterns,
        spanComparison,
        rootCauses,
        contentionAnalysis,
        errorAnalysis,
        samplerBreakdown,
        warnings: warnings.length > 0 ? warnings : undefined,
        currentSamples,
        baselineSamples,
      };
    } catch (error) {
      this.logger.error('Trace analysis failed:', error);
      const message =
        error && typeof error === 'object' && 'message' in error
          ? (error as Error).message
          : 'Analysis failed';
      return {
        ...this.traceAnalyzer.createEmptyAnalysis([]),
        error: message,
      };
    }
  }

  /**
   * What the whole run holds for this request, for a range that came back empty: how many traces
   * exist, and where the one nearest the range starts. Undefined unless the client sent the run's
   * bounds. The search is scoped by test run and tracing instance exactly as the range search is.
   */
  private async runTraceHint(dto: SummarizeTracesDto): Promise<TraceRunSummary['runTraces']> {
    if (!dto.runStartTime || !dto.runEndTime) return undefined;
    const run = await this.traceQueryService.searchTraces({
      tracingInstanceId: dto.tracingInstanceId,
      serviceName: dto.serviceName,
      testRunId: dto.testRunId,
      scenario: dto.scenario,
      transaction: dto.transaction,
      sampler: dto.sampler,
      minDurationMs: dto.minDurationMs,
      maxDurationMs: dto.maxDurationMs,
      testRunIdAttribute: dto.testRunIdAttribute,
      requestNameAttribute: dto.requestNameAttribute,
      startTime: dto.runStartTime,
      endTime: dto.runEndTime,
      limit: TraceAnalysisService.RUN_HINT_LIMIT,
    });
    const rangeStart = Date.parse(dto.startTime);
    const rangeEnd = Date.parse(dto.endTime);
    // Distance from the range: 0 inside it, otherwise the gap to the nearer edge
    const gap = (ms: number) => (ms < rangeStart ? rangeStart - ms : ms > rangeEnd ? ms - rangeEnd : 0);
    const nearest = traceSamples(run.traces).reduce<number | null>(
      (best, { startMs }) => (best === null || gap(startMs) < gap(best) ? startMs : best),
      null,
    );
    return { count: run.traces.length, nearestStartMs: nearest };
  }

  /** Traces the run-wide count may read. A run's request is sampled sparsely, so this is generous. */
  private static readonly RUN_HINT_LIMIT = 1000;

  /**
   * Summarise one test run's traces for one request, with no baseline. Reuses the
   * compare pipeline's fetch and span aggregation, so the numbers match what Traces Diff
   * shows for the same window.
   */
  async summarizeTraces(dto: SummarizeTracesDto): Promise<TraceRunSummary> {
    // ponytail: the search caps how many traces are fetched; spans and errors describe that sample,
    // while the duration percentiles read every candidate (each carries its durationMs from the search)
    const { searchResult, traces, warnings } = await this.traceQueryService.searchAndFetchTraces({
      tracingInstanceId: dto.tracingInstanceId,
      serviceName: dto.serviceName,
      testRunId: dto.testRunId,
      scenario: dto.scenario,
      transaction: dto.transaction,
      sampler: dto.sampler,
      minDurationMs: dto.minDurationMs,
      maxDurationMs: dto.maxDurationMs,
      testRunIdAttribute: dto.testRunIdAttribute,
      requestNameAttribute: dto.requestNameAttribute,
      startTime: dto.startTime,
      endTime: dto.endTime,
      sampleSize: dto.sampleSize,
      fetchConcurrency: dto.fetchConcurrency,
    });

    if (traces.length === 0) {
      return {
        totalCount: searchResult.totalCount,
        analyzedCount: 0,
        durationMs: null,
        errorRate: 0,
        errorSpanCount: 0,
        topSpans: [],
        topErrors: [],
        // The plot shows the traces the summary is built from; none were analysed here.
        samples: [],
        warnings,
        // The hint is extra: if its run-wide search fails, the empty range is still served without it.
        runTraces: await this.runTraceHint(dto).catch((error: unknown) => {
          this.logger.warn('Run-wide trace hint failed; serving the empty range without it', error);
          return undefined;
        }),
      };
    }

    // Every candidate the search found, not the fetched sample: the search result already carries
    // each trace's duration, so the percentiles cost no extra fetches.
    const durations = searchResult.traces.map((t) => t.durationMs).sort((a, b) => a - b);
    // nearest-rank percentile
    const pick = (p: number) => durations[Math.min(durations.length - 1, Math.ceil(p * durations.length) - 1)] ?? 0;
    const avg = durations.reduce((sum, d) => sum + d, 0) / durations.length;

    const errors = this.traceAnalyzer.analyzeErrors(traces, []).current;
    const topSpans = [...this.traceAnalyzer.aggregateSpans(traces).values()]
      .sort((a, b) => b.selfDuration - a.selfDuration)
      .slice(0, TraceAnalysisService.SUMMARY_TOP_N)
      .map((s) => ({
        spanName: s.spanName,
        serviceName: s.serviceName,
        callCount: s.callCount,
        avgSelfMs: s.callCount > 0 ? s.selfDuration / s.callCount : 0,
        totalSelfMs: s.selfDuration,
        errorCount: s.errorCount,
      }));
    const topErrors = Object.entries(errors.errorsByType)
      .sort((a, b) => b[1] - a[1])
      .slice(0, TraceAnalysisService.SUMMARY_TOP_N)
      .map(([spanName, count]) => ({ spanName, count }));

    return {
      totalCount: searchResult.totalCount,
      analyzedCount: traces.length,
      durationMs: {
        min: durations[0] ?? 0,
        p50: pick(0.5),
        p90: pick(0.9),
        p95: pick(0.95),
        max: durations[durations.length - 1] ?? 0,
        avg,
      },
      errorRate: errors.errorRate,
      errorSpanCount: errors.totalErrorSpans,
      topSpans,
      topErrors,
      // The traces the summary was built from, so the plot and the numbers describe the same sample.
      samples: compareTraceSamples(traces),
      warnings: warnings.length > 0 ? warnings : undefined,
    };
  }

  private static readonly SUMMARY_TOP_N = 10;
}
