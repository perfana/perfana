export interface TestRunStatus {
  phase: 'starting' | 'running' | 'completed' | 'failed' | 'aborted';
  progress?: number;
  message?: string;
  evaluatingChecks?: 'IN_PROGRESS' | 'COMPLETED' | 'ERROR' | 'NOT_CONFIGURED' | 'FAILED';
  evaluatingComparisons?: 'IN_PROGRESS' | 'COMPLETED' | 'ERROR' | 'NOT_CONFIGURED' | 'FAILED';
  evaluatingAdapt?: 'IN_PROGRESS' | 'COMPLETED' | 'NO_BASELINES_FOUND' | 'ERROR' | 'NOT_CONFIGURED' | 'FAILED';
  lastUpdate?: string;
}

/** The fields the realtime change hook reads. Narrower card prop types extend or intersect it. */
export interface TestRunChangeSource {
  completed?: boolean;
  status?: Pick<TestRunStatus, 'lastUpdate' | 'evaluatingChecks' | 'evaluatingComparisons' | 'evaluatingAdapt'> | null;
}

export interface ConsolidatedResult {
  passed: boolean;
  score?: number;
  /** Null when the run has no SLOs and ADAPT could not judge it. */
  overall?: boolean | null;
  meetsRequirement?: boolean;
  adaptTestRunOK?: boolean;
  benchmarkBaselineTestRunOK?: boolean;
  benchmarkPreviousTestRunOK?: boolean;
  benchmarkResults?: {
    [key: string]: {
      passed: boolean;
      actualValue: number;
      expectedValue: number;
      operator: 'lt' | 'lte' | 'gt' | 'gte' | 'eq';
    };
  };
  checkResults?: {
    [key: string]: {
      passed: boolean;
      message?: string;
    };
  };
}

export interface AdaptConfig {
  enabled: boolean;
  mode?: 'DEFAULT' | 'BASELINE';
  differencesAccepted?: 'TBD' | 'ACCEPTED' | 'DENIED';
  /** False when anomaly detection reports regressions without failing the run. */
  failTestRun?: boolean;
  baselineTestRunId?: string;
  benchmarkOperator?: 'lt' | 'lte' | 'gt' | 'gte';
  tolerancePercentage?: number;
  minSampleSize?: number;
}

export interface TestRunVariables {
  [key: string]: string | number | boolean;
}

export interface DeepLinks {
  grafana?: string[];
  dynatrace?: string[];
  elastic?: string[];
  custom?: {
    name: string;
    url: string;
  }[];
}

export interface PyroscopeInstance {
  id: string;
  label: string;
  pyroscopeUrl: string;
  backendUrl?: string;
  pyroscopeStandAlone: boolean;
}

export interface PyroscopeConfiguration {
  application: string;
  profiler: string;
}

export interface TracingService {
  id: string;
  system_under_test_id: string;
  test_environment?: string;
  workload?: string;
  tracing_url: string;
  tracing_ui: 'tempo' | 'jaeger' | 'elastic';
  tracing_iframe_allowed: boolean;
  trace_request_name_panel_description?: string;
}

export interface SystemUnderTest {
  id?: string;
  name: string;
  description?: string;
  team_id?: string | null;
  organization_id?: string | null;
  tracing_service?: string;
  pyroscope_instance_id?: string;
  pyroscope_configurations?: PyroscopeConfiguration[];
  pyroscopeInstance?: PyroscopeInstance;
  /** Confluence connection id -> page path this system's reports are published under. */
  confluence_parent_pages?: Record<string, string>;
  /** Confluence connection id -> space key; without one, the connection's space. */
  confluence_space_keys?: Record<string, string>;
  /** Jira connection id -> project key; without one, the connection's project. */
  jira_project_keys?: Record<string, string>;
  /** Alert labels, beside the defaults, that may name the system under test / test environment. */
  alert_system_labels?: string[] | null;
  alert_environment_labels?: string[] | null;
  team?: {
    id: string;
    name: string;
  };
}

export interface TestRun {
  id: string;
  test_run_id: string;
  system_under_test_id: string;
  /**
   * The run's organization (NOT NULL in the database). `GET /test-runs/:id` sends it camelCase
   * (`test-runs-mapper.service`), other routes snake_case (`handlers/entity-mapper`): read both.
   */
  organizationId?: string;
  organization_id?: string;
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
  /** Set when data retention removed the run's raw samples (requests, transactions, errors). */
  samples_purged_at?: string;
  /** Set when data retention removed the run's raw metric series (ds_metrics). */
  metrics_purged_at?: string;
  valid?: boolean;
  reasons_not_valid?: string[];
  data_warnings?: string[];
  adapt_config?: AdaptConfig;
  variables?: TestRunVariables;
  deep_links?: DeepLinks;
  deletion_status?: string;
  created_at: string;
  updated_at: string;
  systems_under_test?: SystemUnderTest;
  system_under_test?: SystemUnderTest;
  tracing_services?: TracingService[];
  is_changepoint?: boolean;
  is_control_group?: boolean;
  /** Comments on the run that are not deleted, summed over cards (list endpoint only). */
  comment_count?: number;
  /** Of those, by others and not yet seen by the caller (list endpoint only). */
  unread_comments?: number;
}