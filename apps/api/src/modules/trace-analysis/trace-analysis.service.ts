import { Injectable, Logger } from '@nestjs/common';
import {
  CompareTracesDto,
  SummarizeTracesDto,
  TraceAnalysisResponseDto,
  TraceRunSummary,
  SamplerBreakdown,
} from './dto/trace-analysis.dto';
import { TraceAnalyzerService, TraceQueryService } from './services';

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
          startTime: dto.baselineStartTime,
          endTime: dto.baselineEndTime,
          sampleSize: dto.sampleSize,
          fetchConcurrency: dto.fetchConcurrency,
        },
      );

      const { currentTraces, baselineTraces, warnings } = queryResult;

      // If either has no traces, return empty analysis
      if (currentTraces.length === 0 || baselineTraces.length === 0) {
        return this.traceAnalyzer.createEmptyAnalysis(warnings);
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
        warnings,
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
      durationMs: { min: durations[0] ?? 0, p50: pick(0.5), p95: pick(0.95), max: durations[durations.length - 1] ?? 0, avg },
      errorRate: errors.errorRate,
      errorSpanCount: errors.totalErrorSpans,
      topSpans,
      topErrors,
      warnings: warnings.length > 0 ? warnings : undefined,
    };
  }

  private static readonly SUMMARY_TOP_N = 10;
}
