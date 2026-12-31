/**
 * Thin HTTP client for the Perfana REST API.
 * All methods throw on non-2xx responses.
 */
export class PerfanaClient {
  constructor(
    private readonly baseUrl: string,
    private readonly apiKey: string,
    /** Per-request budget; a hung API call would otherwise hang the tool call forever. */
    private readonly timeoutMs = 30_000,
    /** Set when Perfana's in-app agent runs this server with a user's token: writes are labelled AI. */
    private readonly asAgent = false,
  ) {}

  // ─── Test runs ─────────────────────────────────────────────────────────────

  async getTestRun(testRunId: string): Promise<TestRun> {
    return this.get<TestRun>(`/test-runs/${encodeURIComponent(testRunId)}`);
  }

  async getRecentRuns(
    systemUnderTest: string,
    testEnvironment: string,
    workload: string,
    limit: number = 5,
  ): Promise<TestRunListItem[]> {
    // Fetch a larger page and filter client-side, since the listing endpoint
    // doesn't support systemUnderTest/testEnvironment/workload filters yet.
    const params = new URLSearchParams({
      pageSize: String(Math.min(limit * 10, 100)),
      sortBy: 'startTime',
      sortOrder: 'DESC',
    });
    const result = await this.get<{ data: TestRunListItem[] }>(`/test-runs?${params}`);
    const filtered = (result.data ?? []).filter(
      (r) =>
        r.systems_under_test?.name === systemUnderTest &&
        r.test_environment === testEnvironment &&
        r.workload === workload,
    );
    return filtered.slice(0, limit);
  }

  /** One of the organization's skills for the in-app agent. */
  async getAgentSkill(skillId: string): Promise<{ name: string; content: string }> {
    return this.get<{ name: string; content: string }>(`/agent/skills/${encodeURIComponent(skillId)}/content`);
  }

  // ─── Transactions ──────────────────────────────────────────────────────────

  async getTransactionStats(
    testRunId: string,
    sinceMinutes?: number,
  ): Promise<TransactionStats[]> {
    const params = new URLSearchParams({ excludeRampUp: 'true' });
    if (sinceMinutes !== undefined) params.set('sinceMinutes', String(sinceMinutes));
    return this.get<TransactionStats[]>(
      `/test-runs/${encodeURIComponent(testRunId)}/transactions?${params}`,
    );
  }

  // ─── Config & check results ────────────────────────────────────────────────

  async getTestRunConfigs(testRunId: string): Promise<TestRunConfigItem[]> {
    return this.get<TestRunConfigItem[]>(`/test-runs/${encodeURIComponent(testRunId)}/configs`);
  }

  async getCheckResults(testRunId: string): Promise<CheckResult[]> {
    return this.get<CheckResult[]>(`/test-runs/${encodeURIComponent(testRunId)}/check-results`);
  }

  // ─── Metrics time-series ─────────────────────────────────────────────────

  async getAvailableMetrics(testRunId: string): Promise<AvailablePanel[]> {
    return this.get<AvailablePanel[]>(
      `/metrics/ds-metrics/available/${encodeURIComponent(testRunId)}`,
    );
  }

  async getMetricTimeSeries(
    testRunId: string,
    dashboardLabel: string,
    panelTitle: string,
    metricName?: string,
    excludeRampUp: boolean = true,
  ): Promise<MetricDataPoint[]> {
    const params = new URLSearchParams({
      dashboardLabel,
      panelTitle,
      excludeRampUp: String(excludeRampUp),
    });
    if (metricName) params.set('metricName', metricName);
    return this.get<MetricDataPoint[]>(
      `/metrics/ds-metrics/time-series/${encodeURIComponent(testRunId)}?${params}`,
    );
  }

  // ─── Adapt (regression analysis) ──────────────────────────────────────────

  async getAdaptConclusion(testRunId: string): Promise<AdaptConclusion> {
    return this.get<AdaptConclusion>(`/adapt/conclusion/${encodeURIComponent(testRunId)}/enriched`);
  }

  /** The runs anomaly detection compared this run with, or null when it has none (an empty body). */
  async getControlGroup(testRunId: string): Promise<ControlGroup | null> {
    const res = await this.fetch(`/metrics/control-group/${encodeURIComponent(testRunId)}`);
    const text = await res.text();
    if (!res.ok) throw new Error(`Perfana API error ${res.status} for the control group: ${text}`);
    return text.trim() ? (JSON.parse(text) as ControlGroup | null) : null;
  }

  async getTrackedRegressions(testRunId: string): Promise<TrackedRegressionsResponse> {
    const params = new URLSearchParams({ testRunId });
    return this.get<TrackedRegressionsResponse>(`/adapt/tracked-regressions?${params}`);
  }

  // ─── Error analysis ──────────────────────────────────────────────────────

  async getErrorSummary(testRunId: string): Promise<ErrorSummary> {
    return this.get<ErrorSummary>(
      `/test-runs/${encodeURIComponent(testRunId)}/error-analysis/summary`,
    );
  }

  async getErrorsByCode(testRunId: string): Promise<ErrorByCode[]> {
    return this.get<ErrorByCode[]>(
      `/test-runs/${encodeURIComponent(testRunId)}/error-analysis/by-code`,
    );
  }

  async getErrorsByTransaction(testRunId: string): Promise<ErrorByTransaction[]> {
    return this.get<ErrorByTransaction[]>(
      `/test-runs/${encodeURIComponent(testRunId)}/error-analysis/by-transaction`,
    );
  }

  async getErrorDetails(
    testRunId: string,
    transactionName: string,
    samplerName: string,
    url: string,
  ): Promise<ErrorDetail[]> {
    const params = new URLSearchParams({ transaction: transactionName, sampler: samplerName, url });
    return this.get<ErrorDetail[]>(
      `/test-runs/${encodeURIComponent(testRunId)}/error-analysis/details?${params}`,
    );
  }

  // ─── Deep links ────────────────────────────────────────────────────────────

  async getDeepLinks(testRunId: string): Promise<ResolvedDeepLink[]> {
    // First get the test run to extract sut/env/workload
    const run = await this.getTestRun(testRunId);

    const params = new URLSearchParams({
      systemUnderTestId: run.system_under_test_id,
      testEnvironment: run.test_environment,
      workload: run.workload,
    });

    const deepLinks = await this.get<DeepLink[]>(`/deep-links?${params}`);

    // Resolve each link with the testRunId
    const resolved = await Promise.allSettled(
      deepLinks.map((link) =>
        this.get<ResolvedDeepLink>(
          `/deep-links/${link.id}/resolve?testRunId=${encodeURIComponent(testRunId)}`,
        ),
      ),
    );

    return resolved
      .filter((r): r is PromiseFulfilledResult<ResolvedDeepLink> => r.status === 'fulfilled')
      .map((r) => r.value);
  }

  // ─── Data sources & cross-source investigation ───────────────────────────

  async getConnectedSources(testRunId: string): Promise<ConnectedSources> {
    return this.get<ConnectedSources>(
      `/test-runs/${encodeURIComponent(testRunId)}/data-sources`,
    );
  }

  async getSlowTraces(
    testRunId: string,
    service?: string,
    limit: number = 10,
    scenario?: string,
    transaction?: string,
  ): Promise<TraceSearchResult[]> {
    const params = new URLSearchParams({ limit: String(limit) });
    if (service) params.set('service', service);
    if (scenario) params.set('scenario', scenario);
    if (transaction) params.set('transaction', transaction);
    return this.get<TraceSearchResult[]>(
      `/test-runs/${encodeURIComponent(testRunId)}/traces/slow?${params}`,
    );
  }

  async getErrorTraces(
    testRunId: string,
    service?: string,
    limit: number = 10,
    scenario?: string,
    transaction?: string,
  ): Promise<TraceSearchResult[]> {
    const params = new URLSearchParams({ limit: String(limit) });
    if (service) params.set('service', service);
    if (scenario) params.set('scenario', scenario);
    if (transaction) params.set('transaction', transaction);
    return this.get<TraceSearchResult[]>(
      `/test-runs/${encodeURIComponent(testRunId)}/traces/errors?${params}`,
    );
  }

  async getTraceDetail(testRunId: string, traceId: string): Promise<TraceDetail> {
    return this.get<TraceDetail>(
      `/test-runs/${encodeURIComponent(testRunId)}/traces/${encodeURIComponent(traceId)}`,
    );
  }

  /** Summary of one run's traces for one request, optionally for one window of the run (ISO 8601). */
  async getTraceSummary(
    testRunId: string,
    request: TraceRequestFilter & { startTime?: string; endTime?: string },
  ): Promise<TraceRunSummary> {
    const query = queryString({ ...request });
    return this.get<TraceRunSummary>(`/test-runs/${encodeURIComponent(testRunId)}/traces/summary?${query}`);
  }

  /** Traces of this run against a baseline run for one request. */
  async compareTraces(
    testRunId: string,
    baselineTestRunId: string,
    request: TraceRequestFilter,
  ): Promise<TraceComparison> {
    const query = queryString({ ...request, baselineTestRunId });
    return this.get<TraceComparison>(`/test-runs/${encodeURIComponent(testRunId)}/traces/compare?${query}`);
  }

  async getFlamegraph(
    testRunId: string,
    service: string,
    detailLevel: 'summary' | 'full' = 'summary',
  ): Promise<FlamegraphResponse> {
    const params = new URLSearchParams({ service, detailLevel });
    return this.get<FlamegraphResponse>(
      `/test-runs/${encodeURIComponent(testRunId)}/flamegraph?${params}`,
    );
  }

  async compareFlamegraphs(
    testRunId: string,
    baselineTestRunId: string,
    service: string,
    profiler?: string,
  ): Promise<FlamegraphComparison> {
    const params = new URLSearchParams({ baselineTestRunId, service, ...(profiler ? { profiler } : {}) });
    return this.get<FlamegraphComparison>(
      `/test-runs/${encodeURIComponent(testRunId)}/flamegraph/compare?${params}`,
    );
  }

  async getHotspots(
    testRunId: string,
    service: string,
    limit: number = 20,
  ): Promise<HotspotEntry[]> {
    const params = new URLSearchParams({ service, limit: String(limit) });
    return this.get<HotspotEntry[]>(
      `/test-runs/${encodeURIComponent(testRunId)}/hotspots?${params}`,
    );
  }

  async getDashboardSnapshot(
    testRunId: string,
    dashboard: string,
  ): Promise<DashboardSnapshot> {
    const params = new URLSearchParams({ dashboard });
    return this.get<DashboardSnapshot>(
      `/test-runs/${encodeURIComponent(testRunId)}/dashboard-snapshot?${params}`,
    );
  }

  async getDynatraceProblems(testRunId: string): Promise<DynatraceProblem[]> {
    return this.get<DynatraceProblem[]>(
      `/test-runs/${encodeURIComponent(testRunId)}/dynatrace/problems`,
    );
  }

  // ─── Comments ──────────────────────────────────────────────────────────────

  /** Threads on a run (optionally one card), roots with their replies, oldest first. */
  async getTestRunComments(testRunId: string, card?: string): Promise<CommentThreadsResponse> {
    const q = card ? `?card=${encodeURIComponent(card)}` : '';
    return this.get<CommentThreadsResponse>(`/test-runs/${encodeURIComponent(testRunId)}/comments${q}`);
  }

  /**
   * Post a root comment. The anchor is passed through untouched: the API resolves it into the
   * card's item key and view, so this client never needs the web's key formats.
   */
  async addTestRunComment(testRunId: string, input: AddCommentInput): Promise<RunComment> {
    return this.send<RunComment>('POST', `/test-runs/${encodeURIComponent(testRunId)}/comments`, input);
  }

  async replyToTestRunComment(commentId: string, input: { body: string; clientRef?: string }): Promise<RunComment> {
    return this.send<RunComment>('POST', `/comments/${encodeURIComponent(commentId)}/replies`, input);
  }

  async updateTestRunComment(commentId: string, input: { body?: string; tag?: string | null }): Promise<RunComment> {
    return this.send<RunComment>('PATCH', `/comments/${encodeURIComponent(commentId)}`, input);
  }

  // ─── Analysis stories ──────────────────────────────────────────────────────

  /** Published stories, AI agents' drafts and this key's own drafts on a run, without steps. */
  async getAnalysisStories(testRunId: string): Promise<RunStorySummary[]> {
    return this.get<RunStorySummary[]>(`/test-runs/${encodeURIComponent(testRunId)}/stories`);
  }

  async getAnalysisStory(storyId: string): Promise<RunStory> {
    return this.get<RunStory>(`/stories/${encodeURIComponent(storyId)}`);
  }

  /** Start a draft; the API marks it as an AI agent's and caps a key at 10 per run. */
  async createAnalysisStory(testRunId: string, input: { title: string; summary?: string | null; steps: StoryStepInput[] }): Promise<RunStory> {
    return this.send<RunStory>('POST', `/test-runs/${encodeURIComponent(testRunId)}/stories`, input);
  }

  /** Title and summary only: a key never publishes, so this never sends `status`. */
  async updateAnalysisStory(storyId: string, input: { title?: string; summary?: string | null }): Promise<RunStory> {
    return this.send<RunStory>('PATCH', `/stories/${encodeURIComponent(storyId)}`, input);
  }

  /** Replace every step, in order. */
  async replaceAnalysisStorySteps(storyId: string, steps: StoryStepInput[]): Promise<RunStory> {
    return this.send<RunStory>('PUT', `/stories/${encodeURIComponent(storyId)}/steps`, { steps });
  }

  // ─── Reports ───────────────────────────────────────────────────────────────

  /** Report templates of a system/environment/workload (the API also matches its `*` wildcard templates). */
  async getReportTemplates(systemId: string, testEnvironment: string, workload: string): Promise<ReportTemplateSummary[]> {
    const q = new URLSearchParams({ system_id: systemId, test_environment: testEnvironment, workload });
    return this.get<ReportTemplateSummary[]>(`/report-templates/summaries?${q}`);
  }

  /** Start generating a report from a template; the HTML is rendered by a background job. */
  async generateReport(input: GenerateReportInput): Promise<{ report_id: string; status: string }> {
    return this.send('POST', '/reports/generate', input);
  }

  async getReport(reportId: string): Promise<ReportDetail> {
    return this.get<ReportDetail>(`/reports/${encodeURIComponent(reportId)}`);
  }

  /** Generate a report from inline sections (optionally saved as a template); same lifecycle as generateReport. */
  async generateAdHocReport(input: GenerateAdHocReportInput): Promise<{ report_id: string; status: string }> {
    return this.send('POST', '/reports/generate/ad-hoc', input);
  }

  // ─── Saved views (Graphs, Compare, Trends presets) ─────────────────────────

  /** As the agent, the API stores these run-only and marks them AI (author_kind 'agent'). */
  async createGraphPreset(body: Record<string, unknown>): Promise<{ id: string; name: string }> {
    return this.send('POST', '/graph-presets', body);
  }

  async createComparePreset(body: Record<string, unknown>): Promise<{ id: string; name: string }> {
    return this.send('POST', '/compare-presets', body);
  }

  async createTrendsPreset(body: Record<string, unknown>): Promise<{ id: string; name: string }> {
    return this.send('POST', '/trends-presets', body);
  }

  async getComparePreset(id: string): Promise<ComparePresetDetail> {
    return this.get<ComparePresetDetail>(`/compare-presets/${encodeURIComponent(id)}`);
  }

  // ─── Log cards (Loki, Splunk, Elasticsearch) ───────────────────────────────

  /** What a log card shows for a run; `{ configured: false }` when the source is not set up for it. */
  async getLogSummary(source: LogSource, testRunId: string, baseline?: string): Promise<Record<string, unknown>> {
    const q = baseline ? `?baseline=${encodeURIComponent(baseline)}` : '';
    return this.get<Record<string, unknown>>(`/${source}/runs/${encodeURIComponent(testRunId)}/summary${q}`);
  }

  // ─── HTTP ──────────────────────────────────────────────────────────────────

  private headers(): Record<string, string> {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
    };
    if (this.apiKey) {
      headers['Authorization'] = `Bearer ${this.apiKey}`;
    }
    if (this.asAgent) headers['X-Perfana-Agent'] = '1';
    return headers;
  }

  private async fetch(path: string, init: RequestInit = {}): Promise<Response> {
    try {
      return await fetch(`${this.baseUrl}${path}`, { ...init, headers: this.headers(), signal: AbortSignal.timeout(this.timeoutMs) });
    } catch (err) {
      if (err instanceof Error && err.name === 'TimeoutError') {
        throw new Error(`Perfana API did not answer ${path} within ${this.timeoutMs} ms (raise PERFANA_TIMEOUT_MS if this is a large run)`);
      }
      throw err;
    }
  }

  /**
   * A write. A 403 for a missing role is answered with what the key lacks; any other 403 (editing a
   * story a person already published, say) is passed through as the API words it.
   */
  private async send<T>(method: 'POST' | 'PATCH' | 'PUT', path: string, body: unknown): Promise<T> {
    const res = await this.fetch(path, { method, body: JSON.stringify(body) });
    const text = await res.text().catch(() => '');
    if (!res.ok) {
      const message = apiMessage(text);
      if (res.status === 403 && lacksWriteRole(message)) {
        throw new Error(
          `Perfana refused the write (403): ${message}. Writing comments needs an API key with the ` +
            `${COMMENTS_WRITE_ROLE} role (it also covers stories); ask a Perfana user to create one (Settings, API keys, "Allow writing comments") and set PERFANA_API_KEY to it.`,
        );
      }
      if (res.status === 403) throw new Error(`Perfana refused the write (403): ${message}`);
      throw new Error(`Perfana API error ${res.status} for ${path}: ${message}`);
    }
    try {
      return JSON.parse(text) as T;
    } catch {
      throw new Error(`Perfana API returned invalid JSON for ${path}: ${text.slice(0, 200)}`);
    }
  }

  private async get<T>(path: string): Promise<T> {
    const res = await this.fetch(path);

    if (!res.ok) {
      const body = await res.text().catch(() => '');
      throw new Error(`Perfana API error ${res.status} for ${path}: ${body}`);
    }

    const text = await res.text();
    if (!text.trim()) {
      throw new Error(`Perfana API returned empty body for ${path} (status: ${res.status})`);
    }
    try {
      return JSON.parse(text) as T;
    } catch {
      throw new Error(`Perfana API returned invalid JSON for ${path}: ${text.slice(0, 200)}`);
    }
  }
}

// ─── Types ──────────────────────────────────────────────────────────────────

/**
 * The API-key role that lets a key write comments. A copy of `API_KEY_COMMENTS_WRITE_ROLE` in
 * `@perfana/shared/constants/comment-cards`: apps/mcp cannot import the shared package.
 */
export const COMMENTS_WRITE_ROLE = 'comments:write';

/** True when a 403's text says the key lacks the write role, rather than refusing this one write. */
export function lacksWriteRole(message: string): boolean {
  return message.includes(COMMENTS_WRITE_ROLE) || /can read comments but not write/i.test(message);
}

/** The API's error text out of a NestJS error body, or the raw text. */
export function apiMessage(text: string): string {
  try {
    const parsed = JSON.parse(text) as { message?: unknown };
    if (typeof parsed.message === 'string') return parsed.message;
    if (Array.isArray(parsed.message)) return parsed.message.join('; ');
  } catch {
    /* not JSON */
  }
  return text || 'no details';
}

/** What a root comment is about; resolved by the API (see add_test_run_comment). */
export type CommentAnchor =
  | { type: 'card'; card: string }
  | { type: 'transaction'; name: string; scenario?: string }
  | { type: 'config'; key: string; comparedToTestRunId?: string }
  | { type: 'adapt-filter'; conclusion?: string; dashboard?: string }
  | { type: 'dashboard'; applicationDashboardId: string }
  | { type: 'slo'; checkResultId: string }
  | {
      type: 'marker';
      time: string;
      series: Array<{ dashboardLabel: string; panelId: number; metricName: string; applicationDashboardId?: string }>;
      range?: [string, string];
    }
  | { type: 'adapt'; applicationDashboardId: string; panelId: number; metricName: string }
  | { type: 'tracing'; serviceName: string; scenario?: string; transaction?: string; sampler?: string }
  | { type: 'pyroscope'; application: string; profiler: string; view: 'single' | 'diff' };

export interface AddCommentInput {
  body: string;
  /** Required unless `anchor` names it. */
  card?: string;
  tag?: string;
  anchor?: CommentAnchor;
  clientRef?: string;
}

export interface RunComment {
  id: string;
  testRunId: string;
  cardKey: string;
  parentId: string | null;
  itemKey: string | null;
  itemLabel: string | null;
  body: string | null;
  deleted: boolean;
  authorId: string;
  authorName: string;
  authorKind?: 'user' | 'agent';
  markerSeq: number | null;
  markerTime: string | null;
  chartContext: Record<string, unknown> | null;
  tag: string | null;
  createdAt: string;
  editedAt: string | null;
}

export interface CommentThread extends RunComment {
  replies: RunComment[];
}

/** One step as the API takes it: a root comment on the same run (any author) and optional connecting words. */
export interface StoryStepInput {
  commentId: string;
  note?: string | null;
}

export interface RunStorySummary {
  id: string;
  testRunId: string;
  title: string;
  summary: string | null;
  status: 'draft' | 'published';
  authorId: string;
  authorName: string;
  authorKind: 'user' | 'agent';
  publishedAt: string | null;
  publishedById?: string | null;
  publishedByName?: string | null;
  createdAt: string;
  updatedAt: string;
  stepCount: number;
  /** For an API key: true only on its own drafts. */
  canEdit: boolean;
  canDelete: boolean;
}

export interface RunStory extends RunStorySummary {
  steps: Array<{ position: number; note: string | null; comment: RunComment & { replyCount?: number } }>;
}

export interface CommentThreadsResponse {
  threads: CommentThread[];
  lastSeenAt: string | null;
  canModerate: boolean;
}

export interface TestRun {
  test_run_id: string;
  system_under_test_id: string;
  test_environment: string;
  workload: string;
  start_time: string;
  end_time: string | null;
  completed: boolean;
  abort?: boolean;
  /** Why the run was aborted: the alert that fired, or who stopped it. */
  abort_message?: string | null;
  duration: number | null;
  duration_seconds: number | null;
  /** Ramp-up / ramp-down seconds the analysis window leaves out (`ramp_up` / `ramp_down`). */
  analysis_start_offset?: number | null;
  analysis_end_offset?: number | null;
  annotations: string[] | null;
  tags: string[];
  application_release: string | null;
  ci_build_results_url: string | null;
}

export interface TestRunListItem {
  test_run_id: string;
  system_under_test_id: string;
  systems_under_test?: { name: string };
  test_environment: string;
  workload: string;
  start_time: string;
  end_time: string | null;
  completed: boolean;
  duration?: number | null;
  duration_seconds?: number | null;
  abort?: boolean;
  abort_message?: string | null;
  application_release?: string | null;
  annotations?: string[] | string | null;
  consolidated_result?: { meetsRequirement?: boolean | null; adaptTestRunOK?: boolean | null; overall?: boolean | null } | null;
  valid?: boolean;
  reasons_not_valid?: string[] | null;
}

export interface TransactionStats {
  transaction_name: string;
  scenario_name: string;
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

export interface DeepLink {
  id: string;
  name: string;
  url: string;
  tags: string[];
}

export interface TestRunConfigItem {
  key: string;
  value: string;
  category?: string;
}

export interface CheckResultTarget {
  target: string;
  value: number | string | null;
  /** null when the SLO's pattern left the series out. */
  meets_requirement: boolean | null;
  weak_trend?: boolean;
}

/** One `check_results` row. The API returns every column; these are the ones read here. */
export interface CheckResult {
  /** The check result's id: what an `slo` comment anchor names (`checkResultId`). */
  id?: string;
  dashboard_label?: string | null;
  panel_title?: string | null;
  metric_name?: string | null;
  metric_unit?: string | null;
  evaluate_type?: string | null;
  average_all?: boolean;
  requirement?: unknown;
  panel_average?: number | string | null;
  /** null when nothing could be judged. */
  meets_requirement?: boolean | null;
  message?: string | null;
  targets?: CheckResultTarget[] | null;
}

export interface AdaptMetricSummary {
  /** With panelId and metric_name, what an `adapt` comment anchor names. Absent on an older API. */
  applicationDashboardId?: string;
  panelId?: number;
  metric_name: string;
  dashboard: string;
  panel: string;
  unit: string;
  current: number | null;
  baseline: number | null;
  change_pct: number | null;
  absolute_change: number | null;
  conclusion: string | null;
}

export interface AdaptConclusion {
  test_run_id: string;
  conclusion: string;
  control_group_id?: string;
  updated_at: string;
  regressions: AdaptMetricSummary[];
  improvements: AdaptMetricSummary[];
  differences: AdaptMetricSummary[];
}

export interface ControlGroupRun {
  test_run_id: string;
  start_time: string | null;
  application_release: string | null;
  aborted: boolean;
  slos_passed: boolean | null;
  anomaly_verdict: string | null;
  regression_count: number;
  differences_accepted: boolean;
}

export interface ControlGroup {
  control_group_id: string;
  test_runs: string[];
  /** Absent on a Perfana API older than v0.2.97.214. */
  runs?: ControlGroupRun[];
}

export interface TrackedRegressionsResponse {
  regressions: TrackedRegression[];
  unresolvedCount: number;
  totalTracked: number;
}

export interface TrackedRegression {
  id: string;
  metricName: string;
  dashboardLabel?: string;
  panelTitle?: string;
  unit?: string;
  status: 'UNRESOLVED' | 'RESOLVED' | 'ACCEPTED';
  severity: string;
  percentageChange: number;
  conclusion?: {
    label: string;       // e.g. "regression", "improvement", "no_change"
    confidence: number;
  };
  trackedConclusion?: {
    label: string;
    confidence: number;
  };
}

export interface ResolvedDeepLink {
  id: string;
  name: string;
  url: string;
  tags: string[];
  hasUnresolvedVariables: boolean;
}

export interface AvailablePanel {
  dashboard_label: string;
  panel_title: string;
  panel_id: number;
  unit: string | null;
  metric_count: string;
  metric_names: string[];
  /** The application dashboard behind the label, when exactly one has it. */
  application_dashboard_id?: string | null;
  /** Every application dashboard with this label (more than one: name the id in a marker series). */
  application_dashboard_ids?: string[];
  /** The series source a saved view needs ('grafana', 'performance-metrics', ...), set with a unique dashboard. */
  source?: string;
  metrics_source_id?: string | null;
}

export interface MetricDataPoint {
  time: string;
  metric_name: string;
  value: number | null;
  timestep: number;
  ramp_up: boolean;
  unit: string;
}

export interface ErrorSummary {
  totalErrors: number;
  uniqueResponseCodes: number;
  transactionsWithErrors: number;
  uniqueErrorUrls: number;
  totalRequests: number;
  errorRate: number;
}

export interface ErrorByCode {
  responseCode: string;
  errorCount: number;
  avgResponseTime: number;
  minResponseTime?: number;
  maxResponseTime?: number;
}

export interface ErrorByTransaction {
  transactionName: string;
  samplerName: string;
  url: string;
  responseCode: string;
  errorCount: number;
  avgResponseTime: number;
}

export interface ErrorDetail {
  time: string;
  transactionName: string;
  samplerName: string;
  responseCode: string;
  responseTime: number;
  url: string;
  responseMessage: string;
  responseData: string;
  requestHeaders: string;
  responseHeaders: string;
  sessionVariables?: Record<string, string> | null;
}

// ─── Data sources & cross-source investigation types ─────────────────────

export interface ConnectedSources {
  grafana: {
    available: boolean;
    instances: Array<{ id: string; label: string; url: string }>;
    dashboardCount: number;
  };
  tempo: {
    available: boolean;
    instances: Array<{ id: string; label: string; apiUrl: string }>;
  };
  pyroscope: {
    available: boolean;
    instance: { id: string; label: string; backendUrl: string } | null;
    configurations: Array<{ application: string; profiler: string }>;
  };
  dynatrace: {
    available: boolean;
    configs: Array<{ id: string; label: string; host: string }>;
  };
}

export interface TraceSearchResult {
  traceId: string;
  durationMs: number;
  startTimeUnixNano: string;
  spanCount: number;
  rootServiceName: string;
  rootTraceName: string;
}

export interface TraceSpan {
  traceId: string;
  spanId: string;
  parentSpanId?: string;
  operationName: string;
  serviceName: string;
  startTimeUnixNano: string;
  endTimeUnixNano: string;
  durationNanos: number;
  status?: { code: number; message?: string };
  attributes: Record<string, unknown>;
}

export interface TraceDetail {
  traceId: string;
  spans: TraceSpan[];
  durationMs: number;
  spanCount: number;
}

/** The request a trace question is about: one service, scenario and transaction, optionally one sampler. */
export interface TraceRequestFilter {
  service: string;
  scenario: string;
  transaction: string;
  sampler?: string;
}

/** Drops absent values: URLSearchParams would write an unset one as the text "undefined". */
function queryString(values: Record<string, string | undefined>): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(values)) {
    if (value) params.set(key, value);
  }
  return params.toString();
}

export interface TraceRunSummary {
  totalCount: number;
  analyzedCount: number;
  durationMs: { min: number; p50: number; p90: number; p95: number; max: number; avg: number } | null;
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
  /** Every candidate trace on the run's clock; large, so the MCP tool leaves it out. */
  samples: Array<{ traceId: string; startMs: number; durationMs: number }>;
  runTraces?: { count: number; nearestStartMs: number | null };
  warnings?: string[];
}

export interface TraceComparison {
  summary: Record<string, number>;
  spanComposition: { newSpans: string[]; missingSpans: string[]; commonSpans: string[] };
  executionPatterns: Record<string, unknown>;
  spanComparison: Array<{
    spanName: string;
    serviceName: string;
    currentAvgDuration: number;
    baselineAvgDuration: number;
    durationChange: number;
    durationChangePercent: number;
    isNewSpan: boolean;
    isMissingSpan: boolean;
    depth: number;
  }>;
  rootCauses: Array<{
    spanName: string;
    serviceName: string;
    durationIncrease: number;
    percentIncrease: number;
    selfDurationIncrease: number;
    isLikelyRootCause: boolean;
    confidence: 'high' | 'medium' | 'low';
    explanation: string;
    contributionToTotalIncrease: number;
    depth: number;
  }>;
  contentionAnalysis: Array<{
    spanName: string;
    parentSpanName: string;
    startDelayIncrease: number;
    isContentionIndicator: boolean;
    confidence: 'high' | 'medium' | 'low';
    explanation: string;
  }>;
  errorAnalysis: {
    current: Record<string, unknown>;
    baseline: Record<string, unknown>;
    comparison: Array<{ spanName: string; currentErrorCount: number; baselineErrorCount: number; errorChange: number; isNewError: boolean }>;
    newErrors: string[];
    resolvedErrors: string[];
  };
  samplerBreakdown?: Array<Record<string, unknown>>;
  warnings?: string[];
  error?: string;
}

export interface FlamegraphResponse {
  collapsedStacks: string;
  stackCount: number;
  truncated: boolean;
  totalSamples: number;
  /** Absent on an API older than v0.2.97.212. */
  callers?: Array<{
    function: string;
    percentage: number;
    calledFrom: Array<{ percentage: number; path: string }>;
  }>;
}

export interface FlamegraphChange {
  function: string;
  baselineShare: number;
  currentShare: number;
  baselinePerSecond: number;
  currentPerSecond: number;
  calledFrom: Array<{ percentage: number; path: string }>;
}

export interface FlamegraphComparison {
  testRunId: string;
  baselineTestRunId: string;
  profiler: string;
  unit: string;
  totals: { baselinePerSecond: number; currentPerSecond: number; changePercent: number };
  increases: FlamegraphChange[];
  decreases: FlamegraphChange[];
}

export interface HotspotEntry {
  function: string;
  samples: number;
  percentage: number;
}

export interface DashboardSnapshot {
  dashboardName: string;
  panels: Array<{
    title: string;
    metrics: Array<{
      name: string;
      min: number | null;
      max: number | null;
      avg: number | null;
      last: number | null;
    }>;
  }>;
}

export interface DynatraceProblem {
  problemId: string;
  title: string;
  severity: string;
  status: string;
  impact: string;
  startTime: string;
  endTime: string | null;
  affectedEntities: Array<{ entityId: string; name: string }>;
}

// ─── Reports ─────────────────────────────────────────────────────────────────

export interface ReportTemplateSummary {
  id: string;
  name: string;
  section_count: number;
  is_default: boolean;
}

export type LogSource = 'loki' | 'splunk' | 'elasticsearch';

export interface ReportSectionInput {
  type: string;
  order: number;
  title?: string;
  text?: string;
  config?: Record<string, unknown>;
}

export interface GenerateAdHocReportInput {
  test_run_id: string;
  name: string;
  sections: ReportSectionInput[];
  save_as_template?: boolean;
  template_name?: string;
  template_description?: string;
  language?: 'en' | 'nl';
}

/** The fields of a compare preset a report Comparisons section is built from. */
export interface ComparePresetDetail {
  id: string;
  name: string;
  baseline_test_run_id?: string | null;
  series_config?: Array<{ dashboardLabel: string; panelId: number; panelTitle: string; metricName: string; source: string }>;
}

export interface GenerateReportInput {
  test_run_id: string;
  template_id?: string;
  template_name?: string;
  name?: string;
  language?: 'en' | 'nl';
}

/** The fields of GET /reports/:id an agent needs; `html_content` is left out on purpose. */
export interface ReportDetail {
  id: string;
  name: string;
  status: string;
  error_message?: string | null;
  share_enabled?: boolean;
}
