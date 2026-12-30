import { authenticatedFetch } from './api';

// Types matching the backend DTOs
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

export interface SpanComposition {
  newSpans: string[];
  missingSpans: string[];
  commonSpans: string[];
}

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
  contributionToTotalIncrease: number;
  // Hierarchy info
  parentSpanName?: string;
  depth: number;
}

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

export interface SamplerBreakdown {
  samplerName: string;
  currentTraceCount: number;
  baselineTraceCount: number;
  currentAvgDuration: number;
  baselineAvgDuration: number;
  durationChange: number;
  durationChangePercent: number;
  contributionToSlowdown: number;
  isLikelyProblem: boolean;
  recommendation: string;
}

export interface TraceAnalysisResponse {
  summary: TraceSummary;
  spanComposition: SpanComposition;
  executionPatterns: ExecutionPatternComparison;
  spanComparison: SpanComparison[];
  rootCauses: RootCauseAnalysis[];
  contentionAnalysis: ContentionAnalysis[];
  errorAnalysis: ErrorAnalysis;
  samplerBreakdown?: SamplerBreakdown[];
  warnings?: string[];
  /** The traces the current window was compared from, by start (epoch ms) and duration (ms). */
  currentSamples?: CompareTraceSample[];
  /** The traces the baseline window was compared from. */
  baselineSamples?: CompareTraceSample[];
  error?: string;
}

export interface CompareTraceSample {
  traceId: string;
  startMs: number;
  durationMs: number;
}

export interface CompareTracesParams {
  currentTestRunId: string;
  baselineTestRunId: string;
  tracingInstanceId: string;
  serviceName: string;
  scenario: string;
  transaction: string;
  sampler?: string;
  /** Only traces whose duration is in this range, in milliseconds. */
  minDurationMs?: number;
  maxDurationMs?: number;
  /** Traces analysed per side. Omitted means the server default (20). */
  sampleSize?: number;
  /** Trace bodies fetched from Tempo at once. Omitted means the server default (5). */
  fetchConcurrency?: number;
  /** Span attributes from the tracing service. Omitted means the backend's default names. */
  testRunIdAttribute?: string;
  requestNameAttribute?: string;
  currentStartTime: string;
  currentEndTime: string;
  baselineStartTime: string;
  baselineEndTime: string;
}

/**
 * Compare traces between two test runs
 */
export async function compareTraces(
  params: CompareTracesParams
): Promise<TraceAnalysisResponse> {
  const response = await authenticatedFetch('/trace-analysis/compare', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(params),
  });

  if (!response.ok) {
    const errorData = await response.json().catch(() => ({}));
    throw new Error(errorData.message || `Failed to compare traces: ${response.status}`);
  }

  return response.json();
}

export interface SummarizeTracesParams {
  testRunId: string;
  tracingInstanceId: string;
  serviceName: string;
  scenario: string;
  transaction: string;
  sampler?: string;
  /** Only traces whose duration is in this range, in milliseconds. */
  minDurationMs?: number;
  maxDurationMs?: number;
  /** Traces analysed. Omitted means the server default (20). */
  sampleSize?: number;
  /** Trace bodies fetched from Tempo at once. Omitted means the server default (5). */
  fetchConcurrency?: number;
  /** Span attributes from the tracing service. Omitted means the backend's default names. */
  testRunIdAttribute?: string;
  requestNameAttribute?: string;
  startTime: string;
  endTime: string;
  /** The whole run's window. With both set, an empty range reports what the run holds for the request. */
  runStartTime?: string;
  runEndTime?: string;
}

/** One test run's traces for one request, with no baseline (mirrors the API's TraceRunSummary). */
export interface TraceRunSummary {
  totalCount: number;
  analyzedCount: number;
  durationMs: { min: number; p50: number; p90: number; p95: number; max: number; avg: number } | null;
  /** Percent (0-100) of spans with an ERROR status */
  errorRate: number;
  errorSpanCount: number;
  topSpans: Array<{
    spanName: string;
    serviceName: string;
    callCount: number;
    avgSelfMs: number;
    totalSelfMs: number;
    errorCount: number;
  }>;
  topErrors: Array<{ spanName: string; count: number }>;
  /** The traces the summary is built from: id, start (epoch ms) and duration (ms). Empty when none were analysed. */
  samples: Array<{ traceId: string; startMs: number; durationMs: number }>;
  /** Set when the range is empty and the run's bounds were sent: the whole run's count and the nearest trace's start (epoch ms). */
  runTraces?: { count: number; nearestStartMs: number | null };
  warnings?: string[];
}

/**
 * Summarise one test run's traces for one request
 */
export async function summarizeTraces(
  params: SummarizeTracesParams,
  signal?: AbortSignal,
): Promise<TraceRunSummary> {
  const response = await authenticatedFetch('/trace-analysis/summary', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(params),
    signal,
  });

  if (!response.ok) {
    const errorData = await response.json().catch(() => ({}));
    throw new Error(errorData.message || `Failed to summarise traces: ${response.status}`);
  }

  return response.json();
}
