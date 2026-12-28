import {
  TestRunStatus,
  ConsolidatedResult,
  AdaptConfig,
  TestRunVariables,
  DeepLinksCollection
} from '../../../types';

/**
 * Test Run API response interface
 * Maps from TypeORM entity to API-friendly format with snake_case
 */
export interface TestRun {
  id: string;
  test_run_id: string;
  system_under_test_id: string;
  /**
   * Ownership, carried on the payload so the realtime gateway can target the
   * owning organization's room without a query per event.
   *
   * The request context cannot be that source: `UserCtx` fills
   * `organizationId` only from an API key or `request.user.organizations`, and
   * `keycloak-enhanced-auth.guard.ts` never populates the latter — so it is
   * undefined for every ordinary Keycloak login, and a caller that passes no
   * organization is the normal case rather than the exception. See the
   * targeting comment in `gateways/test-runs.gateway.ts`.
   *
   * NOTE there are TWO `TestRun` interfaces in this module — this one, which
   * the entity mappers return, and the one in `test-runs.service.ts`, which the
   * realtime event payload is typed against. A field has to be added to both or
   * the mapper will not compile.
   */
  organizationId?: string;
  teamId?: string;
  test_environment: string;
  workload: string;
  start_time?: string;
  end_time?: string;
  duration?: number;
  planned_duration?: number;
  analysis_start_offset?: number;
  analysis_end_offset?: number;
  completed: boolean;
  abort?: boolean;
  abort_message?: string;
  is_stale?: boolean;
  stale_detected_at?: string;
  completion_percentage?: number;
  status?: TestRunStatus;
  consolidated_result?: ConsolidatedResult;
  annotations?: string[];
  tags?: string[];
  application_release?: string;
  ci_build_results_url?: string;
  expires?: string;
  expired?: boolean;
  /** Set by the worker's retention job (migration 1844): raw samples are gone, summaries kept. */
  samples_purged_at?: string;
  /** Set by the worker's retention job (migration 1844): raw metric series are gone, summaries kept. */
  metrics_purged_at?: string;
  valid?: boolean;
  reasons_not_valid?: string[];
  data_warnings?: string[];
  adapt_config?: AdaptConfig;
  variables?: TestRunVariables;
  deep_links?: DeepLinksCollection;
  deletion_status?: string;
  // Ownership tracking (multi-tenant RBAC)
  organization_id?: string;
  team_id?: string;
  created_by?: string;
  updated_by?: string;
  created_at: string;
  updated_at: string;
  systems_under_test?: {
    name: string;
    pyroscope_instance_id?: string;
    pyroscope_configurations?: Array<{ application: string; profiler: string }>;
    pyroscopeInstance?: {
      id: string;
      label: string;
      pyroscope_url: string;
      backend_url?: string;
      pyroscope_stand_alone: boolean;
    };
  };
  is_changepoint?: boolean;
  is_control_group?: boolean;
  /** Comments on the run that are not deleted, summed over cards (test-run list only). */
  comment_count?: number;
  /** Of those, by others and not yet seen by the caller (test-run list only). */
  unread_comments?: number;
  system_name?: string;
}

/**
 * Time period options for filtering queries
 */
export type TimePeriod = '24h' | '7d' | '30d' | 'all' | 'custom';

/**
 * Date bounds calculated from time period
 */
export interface DateBounds {
  dateThreshold: Date | null;
  dateUpperBound: Date | null;
}

/**
 * Dashboard statistics response
 */
export interface DashboardStatistics {
  totalTests: number;
  passedTests: number;
  failedTests: number;
  activeTests: number;
  sloComplianceRate: number;
  mostTestedSystem: { name: string; count: number } | null;
  timePeriod: string;
}

/**
 * Recent failure item
 */
export interface RecentFailure {
  id: string;
  test_run_id: string;
  system_name: string;
  test_environment: string;
  workload: string;
  start_time: string | null;
  end_time: string | null;
  consolidated_result: ConsolidatedResult | null;
  created_at: string;
}

/**
 * System summary for dashboard
 */
export interface SystemSummary {
  id: string;
  name: string;
  testRunCount: number;
  lastTestRun: string | null;
  passFailRatio: { passed: number; failed: number };
  description: string | null;
  deletionStatus: 'queued' | 'deleting' | 'failed' | null;
  environmentCount: number;
  runningCount: number;
  /** The latest run of every environment and workload; a finished run wins over a running one. */
  workloads: SystemWorkload[];
  /** Verdicts over all runs of a version, for the versions that `workloads[].runs` show. */
  versions: Record<string, SystemVersionResult>;
  /** Failed runs of the last COMMENT_UNREAD_WINDOW_DAYS that the caller has not opened. */
  unreviewedFailures: SystemAttention;
  /** Comments the caller has not read, as the test-run list counts them. */
  unreadComments: SystemAttention;
}

/** `invalid` wins over the stored verdict, as in the test-run list; `none` is a run without one. */
export type SystemRunResult = 'passed' | 'failed' | 'invalid' | 'none' | 'running';

export interface SystemRunRef {
  testRunId: string;
  environment: string;
  workload: string;
}

export interface SystemRunSummary extends SystemRunRef {
  result: SystemRunResult;
  createdAt: string;
}

/** What the card's test run dialog shows. */
export interface SystemRunDetail extends SystemRunSummary {
  version: string | null;
  startTime: string | null;
  endTime: string | null;
  /** Seconds. */
  duration: number | null;
  plannedDuration: number | null;
  /** The SLO verdict; null when nothing judged the run. */
  slo: boolean | null;
  /** The anomaly detection verdict; null when it did not judge the run. */
  anomalyDetection: boolean | null;
  aborted: boolean;
  abortMessage: string | null;
  reasonsNotValid: string[];
  annotations: string[];
  tags: string[];
  ciBuildResultsUrl: string | null;
  /** Counted in `unreviewedFailures`: failed, recent and not opened by the caller. */
  unreviewed: boolean;
  /** This run's share of `SystemSummary.unreadComments`. */
  unreadComments: number;
}

export interface SystemWorkload extends SystemRunSummary {
  /** The last runs of this environment and workload, running ones included, newest first. */
  runs: SystemRunDetail[];
}

export interface SystemVersionResult {
  passed: number;
  failed: number;
}

export interface SystemAttention {
  count: number;
  /** The newest run it concerns, to link to; null when the count is 0. */
  latest: SystemRunRef | null;
}

/**
 * Transaction statistics with Apdex score
 */
/** P95 and P99 over every execution of a scope, in milliseconds. */
export interface PercentileFigures {
  p95_response_time: number;
  p99_response_time: number;
}

/**
 * `overall` is every execution in the requested scope: the whole run, or the scenarios asked for.
 * A scenario with no name comes back as `scenario_name: null`.
 */
export interface TransactionPercentiles {
  overall: PercentileFigures | null;
  by_scenario: Array<PercentileFigures & { scenario_name: string | null }>;
}

export interface TransactionStats {
  transaction_name: string;
  scenario_name?: string;
  avg_response_time: number;
  p95_response_time: number;
  p99_response_time: number;
  passed_count: number;
  failed_count: number;
  total_count: number;
  ranking: number;
  apdex_score: number;
  active_threshold: number;
}

/**
 * Sampler/request statistics
 */
/**
 * How long a parallel group itself took, measured per pass as last finish minus first start.
 * Distinct from its members' response times: those describe individual requests, this describes
 * the concurrent pass they belong to.
 */
/**
 * One enclosing controller on the path from the test plan's root down to a request.
 *
 * Deliberately only what is stable for a sampler aggregated over a whole run. The retired
 * runtime shape also carried `iteration` and `execution`, which changed per request; the current
 * plan-path shape carries neither, and no longer describes what the plan was doing at the time.
 */
export interface ControllerRef {
  name: string;
  /** Fully-qualified class, e.g. `org.apache.jmeter.control.ParallelController`. */
  class: string;
  /**
   * Which of several identically-named siblings this is, 0-based. Absent on chains from the
   * retired runtime shape, which could not tell them apart.
   */
  occurrence?: number;
}

/**
 * Which metadata shape a request's chain was read from.
 *
 * `runtime` chains come from the retired per-request tagging and can carry parallel-group
 * timings. `plan` chains are a fixed address in the test plan: they never can, so an absent
 * timing is permanent rather than pending.
 */
export type ChainSource = 'plan' | 'runtime';

export interface ParallelGroupStats {
  parallel_group: string;
  /** Number of times the group ran — the sample size behind the percentiles. */
  executions: number;
  passed_count: number;
  failed_count: number;
  avg_elapsed: number;
  min_elapsed: number;
  max_elapsed: number;
  p95_elapsed: number;
  p99_elapsed: number;
}

/** One row of `test_run_sampler_stats`, as `GET /test-runs/:id/samplers` returns it. */
export interface RunSamplerStats {
  transaction_name: string;
  sampler_name: string;
  scenario_name?: string;
  url_pattern: string | null;
  avg_response_time: number;
  passed_count: number;
  failed_count: number;
  total_count: number;
}

export interface SamplerStats {
  sampler_name: string;
  scenario_name?: string;
  avg_response_time: number;
  min_response_time: number;
  max_response_time: number;
  p95_response_time: number;
  p99_response_time: number;
  passed_count: number;
  failed_count: number;
  total_count: number;
  avg_latency: number;
  avg_connect_time: number;
  total_request_size: number;
  total_response_size: number;
  apdex_score: number;
  active_threshold: number;
  url_hash: string | null;
  url_pattern: string | null;
  /**
   * Statistics for the parallel group this request belongs to, repeated on each of the group's
   * members so the client can read them off whichever member it renders first. Null when the
   * request ran sequentially, or when the run predates the rollup that computes them.
   */
  parallel_group_stats?: ParallelGroupStats | null;
  /**
   * Name of the Parallel Controller this request ran under, or null when it ran sequentially.
   * Also null for runs recorded before the load test tool reported it, so consumers must treat
   * an absent value as "not parallel" rather than "unknown". Derived from `parent_controllers`.
   */
  parallel_group?: string | null;
  /**
   * The controllers this request ran under, outermost first, ending at its nearest parent.
   * Null when the run predates the tag, when the tool does not report it, or when the sampler
   * ran under more than one chain — in which case no single chain describes it.
   */
  parent_controllers?: ControllerRef[] | null;
  /**
   * Where this sampler first fired within the scanned slice of the run. A proxy for its
   * position in the test plan — within one pass a thread walks the plan top to bottom —
   * used to order the request table. Absent when the run carries no controller data.
   */
  first_seen?: number;
  /**
   * Which metadata shape `parent_controllers` above was built from. Absent when the run carries
   * no controller data at all.
   */
  chain_source?: ChainSource;
}

/**
 * Grouped error statistics
 */
export interface ErrorStats {
  error_type: string;
  response_code: string;
  response_message: string;
  sampler_name: string;
  url: string;
  url_hash: string | null;
  url_pattern: string | null;
  count: number;
  first_occurrence: string;
  last_occurrence: string;
  sample_response_data: string;
  total_requests: number;
  apdex_score: number;
}

/**
 * Time series data point
 */
export interface TimeSeriesDataPoint {
  time_bucket: string;
  avg_response_time: number;
  median_response_time: number;
  min_response_time: number;
  max_response_time: number;
  p90_response_time: number;
  p95_response_time: number;
  p99_response_time: number;
  total_count: number;
  passed_count: number;
  failed_count: number;
}

/**
 * Transaction time series response
 */
export interface TransactionTimeSeriesData {
  transaction_data: TimeSeriesDataPoint[];
  sampler_data: Record<string, TimeSeriesDataPoint[]>;
  /**
   * The bucket size actually used. Echoed because the caller may omit
   * aggregationSeconds and let the server pick one from the run duration —
   * clients divide counts by it to get throughput, so they must not assume 5.
   */
  aggregation_seconds: number;
}

/**
 * Virtual user statistics
 */
export interface VirtualUserStats {
  overall: {
    peak_active_threads: number;
    avg_active_threads: number;
    peak_started_threads: number;
    avg_started_threads: number;
    peak_finished_threads: number;
    avg_finished_threads: number;
    total_data_points: number;
  };
  by_scenario: Array<{
    scenario_name: string;
    peak_active_threads: number;
    avg_active_threads: number;
    peak_started_threads: number;
    avg_started_threads: number;
    peak_finished_threads: number;
    avg_finished_threads: number;
    total_data_points: number;
  }>;
}

/**
 * Throughput statistics
 */
export interface ThroughputStats {
  overall: {
    peak_transactions_per_second: number;
    peak_requests_per_second: number;
  };
  by_scenario: Array<{
    scenario_name: string;
    peak_transactions_per_second: number;
    peak_requests_per_second: number;
  }>;
}

/**
 * Related test run summary
 */
export interface RelatedTestRun {
  test_run_id: string;
  created_at: string;
  start_time?: string;
  end_time?: string;
  application_release?: string;
  annotations?: string[];
  completed: boolean;
}

/**
 * Systems summary with environments and workloads
 */
export interface SystemsSummary {
  id: string;
  name: string;
  /** The system's description; NULL when none was given. The systems list renders it. */
  description: string | null;
  environments: Array<{
    environment: string;
    workloads: string[];
  }>;
  created_at: string;
  /**
   * Background-deletion state, so the list can show a badge rather than keeping a row that
   * looks ordinary while its cascade runs. NULL when idle. See
   * 1818000000000-AddSystemUnderTestDeletionStatus.
   */
  deletion_status?: 'queued' | 'deleting' | 'failed' | null;
}

/**
 * System Under Test for mutation operations
 */
export interface SystemUnderTest {
  id: string;
  name: string;
  description?: string;
  team_id?: string;
  created_at: string;
  updated_at: string;
}

/**
 * Test Environment for mutation operations
 */
export interface TestEnvironment {
  id: string;
  name: string;
  system_under_test_id: string;
  created_at: string;
}

/**
 * Workload configuration for mutation operations
 */
export interface Workload {
  id: string;
  name: string;
  system_under_test_test_environment_id: string;
  config?: {
    baseline_test_run_id?: string;
    auto_compare_test_runs?: boolean;
    auto_create_snapshots?: boolean;
    difference_score_threshold?: number;
    adaptMode?: string;
    adaptFailTestRun?: boolean;
    baselineTestRunId?: string;
  };
  created_at: string;
}

/** Response time, load and errors of a run, over its analysis window and all its transactions. */
export interface ReleaseFigures {
  /** Milliseconds. */
  p95: number;
  /** Transactions per second; null when the run's length is unknown. */
  throughput: number | null;
  /** Percent. */
  errorRate: number;
}

/** The last run of a system's newest version in one environment and workload. */
export interface ReleaseWorkload extends SystemRunRef {
  startTime: string;
  result: SystemRunResult;
  slo: boolean | null;
  /** Metrics that regressed in this run; null when there was nothing to compare it with. */
  regressions: number | null;
  /** Regressions of earlier runs that this run still shows. */
  openRegressions: number | null;
  figures: ReleaseFigures | null;
  /** The last run before it of another version. */
  previous: { testRunId: string; version: string; figures: ReleaseFigures | null } | null;
}

/** The Home page's Reporting tab. */
export interface ReportingSummary {
  /** Mondays (UTC) as `YYYY-MM-DD`, oldest first; `systems[].weeks` follows them. */
  weeks: string[];
  /** `runs` also counts valid, finished runs without a verdict. */
  systems: Array<{ id: string; name: string; weeks: Array<{ passed: number; failed: number; runs: number }> }>;
  /** Per system with a version tested in these weeks, the latest tested first. */
  releases: Array<{
    systemId: string;
    systemName: string;
    version: string;
    workloads: ReleaseWorkload[];
    /** Workloads that ran in these weeks, but not with this version. */
    untested: Array<{ environment: string; workload: string }>;
  }>;
}

/** A failed run the caller has not opened, on the Home page. */
export interface AttentionRun extends SystemRunRef {
  id: string;
  systemName: string;
  createdAt: string;
  /** Verdicts; null when nothing judged the run. */
  slo: boolean | null;
  anomalyDetection: boolean | null;
}

/** A comment the caller has not read, on the Home page. */
export interface AttentionComment extends SystemRunRef {
  id: string;
  systemName: string;
  card: string;
  /** The first 300 characters. */
  body: string;
  authorName: string;
  authorKind: 'user' | 'agent';
  createdAt: string;
  mentionsMe: boolean;
}

/** What the caller has not looked at. The counts cover everything, the lists the newest ones. */
export interface AttentionSummary {
  unreviewedFailures: { count: number; runs: AttentionRun[] };
  unreadComments: { count: number; mentions: number; comments: AttentionComment[] };
}
