import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsString, IsOptional, IsUUID, IsDateString, IsInt, Min, Max } from 'class-validator';
import { TRACE_FETCH_CONCURRENCY, TRACE_SAMPLE_SIZE } from '@perfana/shared/entities';
import { TraceDurationRangeDto } from '../../tempo/dto/tempo.dto';

/** Shared by both request bodies: the tracing service's configured sample size, from the web. */
const SAMPLE_SIZE_DOC =
  `Traces fetched in full for analysis (${TRACE_SAMPLE_SIZE.MIN}-${TRACE_SAMPLE_SIZE.MAX}). ` +
  `Omitted means the default of ${TRACE_SAMPLE_SIZE.DEFAULT}.`;

const FETCH_CONCURRENCY_DOC =
  `Trace bodies fetched from Tempo at once (${TRACE_FETCH_CONCURRENCY.MIN}-${TRACE_FETCH_CONCURRENCY.MAX}). ` +
  `Omitted means the default of ${TRACE_FETCH_CONCURRENCY.DEFAULT}.`;

export class CompareTracesDto extends TraceDurationRangeDto {
  @ApiProperty({ description: 'Current test run ID' })
  @IsString()
  currentTestRunId: string;

  @ApiProperty({ description: 'Baseline test run ID' })
  @IsString()
  baselineTestRunId: string;

  @ApiProperty({ description: 'Tracing instance UUID' })
  @IsUUID()
  tracingInstanceId: string;

  @ApiProperty({ description: 'Service name' })
  @IsString()
  serviceName: string;

  @ApiProperty({ description: 'Scenario name' })
  @IsString()
  scenario: string;

  @ApiProperty({ description: 'Transaction name' })
  @IsString()
  transaction: string;

  @ApiPropertyOptional({ description: 'Sampler name (optional)' })
  @IsString()
  @IsOptional()
  sampler?: string;

  @ApiPropertyOptional({ description: SAMPLE_SIZE_DOC, minimum: TRACE_SAMPLE_SIZE.MIN, maximum: TRACE_SAMPLE_SIZE.MAX })
  @IsOptional()
  @IsInt()
  @Min(TRACE_SAMPLE_SIZE.MIN)
  @Max(TRACE_SAMPLE_SIZE.MAX)
  sampleSize?: number;

  @ApiPropertyOptional({ description: FETCH_CONCURRENCY_DOC, minimum: TRACE_FETCH_CONCURRENCY.MIN, maximum: TRACE_FETCH_CONCURRENCY.MAX })
  @IsOptional()
  @IsInt()
  @Min(TRACE_FETCH_CONCURRENCY.MIN)
  @Max(TRACE_FETCH_CONCURRENCY.MAX)
  fetchConcurrency?: number;

  @ApiProperty({ description: 'Current test run start time (ISO 8601)' })
  @IsDateString()
  currentStartTime: string;

  @ApiProperty({ description: 'Current test run end time (ISO 8601)' })
  @IsDateString()
  currentEndTime: string;

  @ApiProperty({ description: 'Baseline test run start time (ISO 8601)' })
  @IsDateString()
  baselineStartTime: string;

  @ApiProperty({ description: 'Baseline test run end time (ISO 8601)' })
  @IsDateString()
  baselineEndTime: string;
}

// Summary statistics
export interface TraceSummary {
  currentTraceCount: number;
  baselineTraceCount: number;
  avgDurationCurrent: number;
  avgDurationBaseline: number;
  avgDurationChange: number;
  avgDurationChangePercent: number;
  avgSpanCountCurrent: number;
  avgSpanCountBaseline: number;
  avgSpanCountChange: number;
}

// Span composition analysis
export interface SpanComposition {
  newSpans: string[];
  missingSpans: string[];
  commonSpans: string[];
}

// Execution pattern analysis
export interface ExecutionPattern {
  isSequential: boolean;
  parallelismRatio: number;
  maxConcurrentSpans: number;
  avgConcurrentSpans: number;
}

export interface ExecutionPatternComparison {
  current: ExecutionPattern;
  baseline: ExecutionPattern;
  patternChanged: boolean;
  parallelismChange: number;
}

// Span-level comparison
export interface SpanComparison {
  spanName: string;
  serviceName: string;
  currentAvgDuration: number;
  baselineAvgDuration: number;
  durationChange: number;
  durationChangePercent: number;
  currentCallCount: number;
  baselineCallCount: number;
  callCountChange: number;
  isNewSpan: boolean;
  isMissingSpan: boolean;
  // Hierarchy info for tree visualization
  parentSpanName?: string;
  depth: number;
  hasChildren: boolean;
}

// Root cause analysis
export type ConfidenceLevel = 'high' | 'medium' | 'low';

export interface RootCauseAnalysis {
  spanName: string;
  serviceName: string;
  durationIncrease: number;
  percentIncrease: number;
  selfDurationIncrease: number;
  selfPercentIncrease: number;
  isLikelyRootCause: boolean;
  confidence: ConfidenceLevel;
  explanation: string;
  /**
   * This span's share (0-100) of the own-time growth across all slowed spans in the run, so the
   * shares of every slowed span sum to 100 before the top-10 cut. Own time, not duration: a parent's
   * duration includes its children's, so duration shares overlap. Zero when the span's own time did not grow.
   */
  contributionToTotalIncrease: number;
  // Hierarchy info
  parentSpanName?: string;
  depth: number;
}

// Contention analysis
export interface ContentionAnalysis {
  spanName: string;
  parentSpanName: string;
  currentStartDelay: number;
  baselineStartDelay: number;
  startDelayIncrease: number;
  isContentionIndicator: boolean;
  confidence: ConfidenceLevel;
  explanation: string;
  // Hierarchy info
  depth: number;
}

// Error analysis
export interface ErrorStats {
  totalErrorSpans: number;
  errorRate: number;
  errorsByType: Record<string, number>;
}

export interface ErrorComparison {
  spanName: string;
  currentErrorCount: number;
  baselineErrorCount: number;
  errorChange: number;
  isNewError: boolean;
  errorMessages: string[];
}

export interface ErrorAnalysis {
  current: ErrorStats;
  baseline: ErrorStats;
  comparison: ErrorComparison[];
  newErrors: string[];
  resolvedErrors: string[];
}

// Per-sampler breakdown when analyzing at transaction level
export interface SamplerBreakdown {
  samplerName: string;
  currentTraceCount: number;
  baselineTraceCount: number;
  currentAvgDuration: number;
  baselineAvgDuration: number;
  durationChange: number;
  durationChangePercent: number;
  contributionToSlowdown: number; // Percentage contribution to overall slowdown
  isLikelyProblem: boolean;
  recommendation: string;
}

// Complete analysis response
export class TraceAnalysisResponseDto {
  @ApiProperty({ description: 'Summary statistics' })
  summary: TraceSummary;

  @ApiProperty({ description: 'Span composition changes' })
  spanComposition: SpanComposition;

  @ApiProperty({ description: 'Execution pattern comparison' })
  executionPatterns: ExecutionPatternComparison;

  @ApiProperty({ description: 'Detailed span-level comparison' })
  spanComparison: SpanComparison[];

  @ApiProperty({ description: 'Root cause analysis results' })
  rootCauses: RootCauseAnalysis[];

  @ApiProperty({ description: 'Contention analysis results' })
  contentionAnalysis: ContentionAnalysis[];

  @ApiProperty({ description: 'Error analysis results' })
  errorAnalysis: ErrorAnalysis;

  @ApiPropertyOptional({ description: 'Per-sampler breakdown (when analyzing at transaction level)' })
  samplerBreakdown?: SamplerBreakdown[];

  @ApiPropertyOptional({ description: 'Warning messages' })
  warnings?: string[];

  @ApiPropertyOptional({ description: 'Traces the current window was compared from (start epoch ms, duration ms)' })
  currentSamples?: TraceRunSample[];

  @ApiPropertyOptional({ description: 'Traces the baseline window was compared from (start epoch ms, duration ms)' })
  baselineSamples?: TraceRunSample[];

  @ApiPropertyOptional({ description: 'Error message if analysis failed' })
  error?: string;
}

export class SummarizeTracesDto extends TraceDurationRangeDto {
  @ApiProperty({ description: 'Test run ID' })
  @IsString()
  testRunId: string;

  @ApiProperty({ description: 'Tracing instance UUID' })
  @IsUUID()
  tracingInstanceId: string;

  @ApiProperty({ description: 'Service name' })
  @IsString()
  serviceName: string;

  @ApiProperty({ description: 'Scenario name' })
  @IsString()
  scenario: string;

  @ApiProperty({ description: 'Transaction name' })
  @IsString()
  transaction: string;

  @ApiPropertyOptional({ description: 'Sampler name (optional)' })
  @IsString()
  @IsOptional()
  sampler?: string;

  @ApiPropertyOptional({ description: SAMPLE_SIZE_DOC, minimum: TRACE_SAMPLE_SIZE.MIN, maximum: TRACE_SAMPLE_SIZE.MAX })
  @IsOptional()
  @IsInt()
  @Min(TRACE_SAMPLE_SIZE.MIN)
  @Max(TRACE_SAMPLE_SIZE.MAX)
  sampleSize?: number;

  @ApiPropertyOptional({ description: FETCH_CONCURRENCY_DOC, minimum: TRACE_FETCH_CONCURRENCY.MIN, maximum: TRACE_FETCH_CONCURRENCY.MAX })
  @IsOptional()
  @IsInt()
  @Min(TRACE_FETCH_CONCURRENCY.MIN)
  @Max(TRACE_FETCH_CONCURRENCY.MAX)
  fetchConcurrency?: number;

  @ApiProperty({ description: 'Test run start time (ISO 8601)' })
  @IsDateString()
  startTime: string;

  @ApiProperty({ description: 'Test run end time (ISO 8601)' })
  @IsDateString()
  endTime: string;

  @ApiPropertyOptional({ description: 'Whole test run start (ISO 8601). With runEndTime, lets an empty range report what the run holds for the request' })
  @IsOptional()
  @IsDateString()
  runStartTime?: string;

  @ApiPropertyOptional({ description: 'Whole test run end (ISO 8601)' })
  @IsOptional()
  @IsDateString()
  runEndTime?: string;
}

// Summary of one test run's traces for one request: no baseline involved
export interface TraceRunSummary {
  /** Traces the search found in the window */
  totalCount: number;
  /** Traces fetched and analysed for spans and errors (the search caps this) */
  analyzedCount: number;
  /** Percentiles over every trace the search found (totalCount), not the analysed sample. Null when no trace was analysed */
  durationMs: { min: number; p50: number; p90: number; p95: number; max: number; avg: number } | null;
  /** Percent (0-100) of spans with an ERROR status */
  errorRate: number;
  errorSpanCount: number;
  /** Spans ranked by total self time: where the time goes */
  topSpans: Array<{
    spanName: string;
    serviceName: string;
    callCount: number;
    avgSelfMs: number;
    totalSelfMs: number;
    errorCount: number;
  }>;
  /** Span names with ERROR status, most frequent first */
  topErrors: Array<{ spanName: string; count: number }>;
  /** Every candidate the search found, on the run's clock, so a client can plot where the slow traces fall */
  samples: TraceRunSample[];
  /**
   * Set when the range has no traces and the client sent the run's bounds: what the whole run holds
   * for this request, and where the trace nearest the range starts (epoch ms, null if none parsed)
   */
  runTraces?: { count: number; nearestStartMs: number | null };
  warnings?: string[];
}

/** One trace the analysis used: its id, its start in epoch milliseconds and its duration */
export interface TraceRunSample {
  traceId: string;
  startMs: number;
  durationMs: number;
}
