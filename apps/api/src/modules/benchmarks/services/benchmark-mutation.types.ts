import type { BenchmarkConfiguration } from './benchmark-query.types';

/**
 * DTO for creating a standard benchmark
 */
export interface CreateBenchmarkDto {
  systemUnderTestId: string;
  testEnvironment: string;
  workload: string;
  source: string;
  grafanaInstance?: string;
  dashboardLabel?: string;
  dashboardId?: number;
  dashboardUid?: string;
  applicationDashboardId?: string;
  metricsSourceId?: string;
  configTitle: string;
  panelTitle: string;
  evaluateType: string;
  requirementOperator: string;
  requirementValue: number;
  description?: string;
  tags?: string[];
  configuration?: Partial<BenchmarkConfiguration>;
  /**
   * The three evaluation options the worker reads from their own columns (`average_all`,
   * `validate_with_default_if_no_data[_value]`). Omitted, the same key inside `configuration`
   * is used, which is where the web dialogs sent them before these fields existed.
   */
  averageAll?: boolean;
  validateWithDefaultIfNoData?: boolean;
  validateWithDefaultIfNoDataValue?: number | null;
}

/**
 * DTO for updating a standard benchmark
 */
export interface UpdateBenchmarkDto {
  systemUnderTestId?: string;
  testEnvironment?: string;
  workload?: string;
  source?: string;
  grafanaInstance?: string;
  dashboardLabel?: string;
  dashboardId?: number;
  dashboardUid?: string;
  /** Re-points the SLO at another dashboard; `metrics_source_id` follows it. */
  applicationDashboardId?: string;
  configTitle?: string;
  panelTitle?: string;
  evaluateType?: string;
  requirementOperator?: string;
  requirementValue?: number;
  description?: string;
  tags?: string[];
  configuration?: Partial<BenchmarkConfiguration>;
  /**
   * The three evaluation options the worker reads from their own columns (`average_all`,
   * `validate_with_default_if_no_data[_value]`). Omitted, the same key inside `configuration`
   * is used, which is where the web dialogs sent them before these fields existed.
   */
  averageAll?: boolean;
  validateWithDefaultIfNoData?: boolean;
  validateWithDefaultIfNoDataValue?: number | null;
  enabled?: boolean;
  valid?: boolean;
}

/**
 * DTO for creating an Apdex SLO benchmark
 */
export interface CreateApdexSloDto {
  systemUnderTestId: string;
  testEnvironment: string;
  workload: string;
  transactionName?: string;
  minApdexScore: number;
  apdexThresholdMs?: number;
  includeFailedRequests?: boolean;
  excludeRampUpTime?: boolean;
  /** Fewest samples before a transaction's score can fail the SLO (default 50). */
  apdexMinSamples?: number;
  description?: string;
  tags?: string[];
}

/**
 * DTO for updating an Apdex SLO benchmark
 */
export interface UpdateApdexSloDto {
  transactionName?: string;
  minApdexScore?: number;
  apdexThresholdMs?: number | null;
  includeFailedRequests?: boolean;
  excludeRampUpTime?: boolean;
  /** `null` resets to the default (50), like apdexThresholdMs. */
  apdexMinSamples?: number | null;
  enabled?: boolean;
  description?: string;
  tags?: string[];
}

/**
 * DTO for creating an aggregated SLO benchmark
 */
export interface CreateAggregatedSloDto {
  systemUnderTestId: string;
  testEnvironment: string;
  workload: string;
  aggregateMetric: 'transaction_response_time' | 'request_response_time' | 'error_percentage';
  aggregateStat?: 'avg' | 'p50' | 'p90' | 'p95' | 'p99' | 'max';
  requirementOperator: string;
  requirementValue: number;
  excludeRampUpTime?: boolean;
  description?: string;
  tags?: string[];
}

/**
 * DTO for updating an aggregated SLO benchmark
 */
export interface UpdateAggregatedSloDto {
  aggregateStat?: 'avg' | 'p50' | 'p90' | 'p95' | 'p99' | 'max';
  requirementOperator?: string;
  requirementValue?: number;
  excludeRampUpTime?: boolean;
  enabled?: boolean;
  description?: string;
  tags?: string[];
}
