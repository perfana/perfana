import { BadRequestException, ForbiddenException, Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { withRequestQuery } from '../../common/db/request-em';
import { commentCountsByRun } from '../comments/comment-unread.sql';
import { TestRunsQueryService } from './services/test-runs-query.service';
import { RollupPendingResult } from './services/test-runs-performance-query.types';
import { SummaryTimeseriesResponse } from './services/test-runs-performance-query.service';
import type { RunSamplerStats, TransactionPercentiles } from './types/test-run.types';
import { TestRunsMutationService } from './services/test-runs-mutation.service';
import { TestRunsConfigService } from './services/test-runs-config.service';
import { TestRunsAnomalyService } from './services/test-runs-anomaly.service';
import { TestRunsChangepointService } from './services/test-runs-changepoint.service';
import { TestRunsMetricsService } from './services/test-runs-metrics.service';
import { TestRunsApdexService } from './services/test-runs-apdex.service';
import { AuthorizationService } from '../../common/services/authorization.service';
import { withOrgFilter } from '../../common/utils/with-org-filter';
import { UpdateRunningTestDto } from './dto/update-running-test.dto';
import { ManualTestRunDto, MAX_PLANNED_DURATION_SECONDS } from './dto/manual-test-run.dto';
import { Capability } from '../../constants/capabilities.constants';
import { AddTestRunConfigDto, AddTestRunConfigsDto, AddTestRunConfigJsonDto } from './dto/test-run-config.dto';
import { InitTestDto, InitTestResponse } from './dto/init-test.dto';
import { CreateExpectedConfigChangeDto, ExpectedConfigChangeDto } from './dto/expected-config-change.dto';
import { CreateSparseMetricExclusionDto, SparseMetricExclusionDto } from './dto/sparse-metric-exclusion.dto';
import { CreateMetricClassificationDto, MetricClassificationDto } from './dto/metric-classification.dto';
import { CreateDsCompareConfigDto, UpdateDsCompareConfigDto, DsCompareConfigDto } from './dto/ds-compare-config.dto';
import { DeleteAnomalyDto } from './dto/delete-anomaly.dto';
import { SetApdexThresholdDto, WorkloadApdexThresholdDto, WorkloadTransactionApdexThresholdDto } from './dto/apdex-threshold.dto';
import { PaginationQueryDto, PaginatedResponseDto } from '../../common/dto';
import type { AnalysisTimeRangeScopeEntry } from './handlers/update-analysis-time-range.handler';
import {
  TestRunStatus,
  ConsolidatedResult,
  AdaptConfig,
  TestRunVariables,
  DeepLinksCollection
} from '../../types';

export interface TestRun {
  id: string;
  test_run_id: string;
  system_under_test_id: string;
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
  /** Why the run was aborted: the alert that fired, or who stopped it. */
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
  /**
   * Ownership, carried on the payload so the realtime gateway can target the
   * owning organization's room. Mirrors the same two fields on the OTHER
   * `TestRun` interface (`types/test-run.types.ts`), which the entity mappers
   * return and which carries the full rationale; both copies are needed or the
   * mappers do not compile.
   */
  organizationId?: string;
  teamId?: string;
}

/**
 * TestRunsService - Main facade for test run operations.
 *
 * Authorization:
 * - All methods accept userId and roles parameters for authorization
 * - Parameters are passed through to sub-services for filtering and permission checks
 * - Global admins bypass all authorization checks
 *
 * Sub-services:
 * - TestRunsQueryService: Query operations (list, find, search)
 * - TestRunsMutationService: Mutation operations (create, update, delete)
 * - TestRunsConfigService: Configuration management
 * - TestRunsAnomalyService: Anomaly detection results
 * - TestRunsChangepointService: Changepoint management
 * - TestRunsMetricsService: Metrics classification and comparison
 * - TestRunsApdexService: Apdex threshold management
 */
@Injectable()
export class TestRunsService {

  constructor(
    private queryService: TestRunsQueryService,
    private mutationService: TestRunsMutationService,
    private configService: TestRunsConfigService,
    private anomalyService: TestRunsAnomalyService,
    private changepointService: TestRunsChangepointService,
    private metricsService: TestRunsMetricsService,
    private apdexService: TestRunsApdexService,
    private authzService: AuthorizationService,
    @InjectDataSource() private dataSource: DataSource,
  ) {}

  /** Set once `test_run_comments` is seen to exist; only a positive probe is cached. */
  private commentTablesPresent = false;

  // ========== Authorization ==========

  /**
   * Verify the current user can access a test run.
   * Throws ForbiddenException if access denied.
   */
  async verifyTestRunAccess(testRunId: string, userId: string, roles: string[]): Promise<void> {
    return this.queryService.verifyTestRunAccess(testRunId, userId, roles);
  }

  // ========== Query Methods (delegated to QueryService) ==========

  async findAllPaginated(userId: string, roles: string[], paginationDto?: PaginationQueryDto, organizationId?: string): Promise<PaginatedResponseDto<TestRun>> {
    const page = await this.queryService.findAllPaginated(userId, roles, paginationDto, organizationId);
    const db = withRequestQuery(this.dataSource);
    // An API that starts before migration 1827 would otherwise turn the whole list into a 500, and
    // abort the request's RLS transaction. to_regclass cannot fail, so the probe is safe to run there.
    if (!this.commentTablesPresent) {
      // The count also reads author_kind (migration 1831), so probe the column, not just the table.
      const [probe] = (await db.query(
        `SELECT EXISTS (SELECT 1 FROM pg_attribute
                         WHERE attrelid = to_regclass('public.test_run_comments')
                           AND attname = 'author_kind' AND NOT attisdropped) AS present`,
      )) as { present: boolean }[];
      this.commentTablesPresent = Boolean(probe?.present);
    }
    // One grouped query over this page's runs; the rows were already org-filtered above.
    const counts = this.commentTablesPresent
      ? await commentCountsByRun(db, page.data.map((r) => r.id), userId)
      : new Map<string, { total: number; unread: number; unreadAgent: number }>();
    for (const run of page.data) {
      const c = counts.get(run.id);
      run.comment_count = c?.total ?? 0;
      run.unread_comments = c?.unread ?? 0;
    }
    return page;
  }

  async getFilterOptions(userId: string, roles: string[], organizationId?: string, selected?: { system?: string; environment?: string; workload?: string }): Promise<{ systems: string[]; environments: string[]; workloads: string[] }> {
    return this.queryService.getFilterOptions(userId, roles, organizationId, selected);
  }

  async findAll(userId: string, roles: string[]): Promise<TestRun[]> {
    return this.queryService.findAll(userId, roles);
  }

  async findByTestRunId(testRunId: string, userId: string, roles: string[]): Promise<TestRun> {
    return this.queryService.findByTestRunId(testRunId, userId, roles);
  }

  async findOne(id: string, userId: string, roles: string[]): Promise<TestRun> {
    return this.queryService.findOne(id, userId, roles);
  }

  async getTestRunByTestRunId(testRunId: string, userId: string, roles: string[]): Promise<TestRun | null> {
    return this.queryService.getTestRunByTestRunId(testRunId, userId, roles);
  }

  async findByTestRunIdAndParams(testRunId: string, systemName: string, environment: string, workload: string, userId: string, roles: string[], organizationId?: string): Promise<TestRun> {
    return this.queryService.findByTestRunIdAndParams(testRunId, systemName, environment, workload, userId, roles, organizationId);
  }

  async getRelatedTestRuns(testRunId: string, userId: string, roles: string[], system?: string, environment?: string, workload?: string): Promise<Array<{test_run_id: string; created_at: string}>> {
    return this.queryService.getRelatedTestRuns(testRunId, userId, roles, system, environment, workload);
  }

  async getSystemsSummary(userId: string, roles: string[], organizationId?: string): Promise<Array<{
    id: string;
    name: string;
    environments: Array<{
      environment: string;
      workloads: string[];
    }>;
    created_at: string;
  }>> {
    return this.queryService.getSystemsSummary(userId, roles, organizationId);
  }

  async getAllTags(userId: string, roles: string[]): Promise<string[]> {
    return this.queryService.getAllTags(userId, roles);
  }

  async getAllAnnotations(userId: string, roles: string[]): Promise<string[]> {
    return this.queryService.getAllAnnotations(userId, roles);
  }

  async getTransactionPercentiles(
    testRunId: string,
    userId: string,
    roles: string[],
    excludeRampUp: boolean = false,
    sinceMinutes?: number,
    scenarios?: string[],
  ): Promise<TransactionPercentiles | RollupPendingResult> {
    return this.queryService.getTransactionPercentiles(testRunId, userId, roles, excludeRampUp, sinceMinutes, scenarios);
  }

  async getTransactionStats(testRunId: string, userId: string, roles: string[], excludeRampUp: boolean = false, sinceMinutes?: number): Promise<Array<{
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
  }> | RollupPendingResult> {
    return this.queryService.getTransactionStats(testRunId, userId, roles, excludeRampUp, sinceMinutes);
  }

  async getAggregatedMetricTimeseries(
    testRunId: string,
    userId: string,
    roles: string[],
    metric: 'transaction_response_time' | 'request_response_time' | 'error_percentage',
    stat: 'avg' | 'p50' | 'p90' | 'p95' | 'p99' | 'max',
    applyAnalysisWindow: boolean,
  ): Promise<{ bucketSizeSeconds: number; buckets: Array<{ time: string; value: number }> }> {
    return this.queryService.getAggregatedMetricTimeseries(
      testRunId, userId, roles, metric, stat, applyAnalysisWindow,
    );
  }

  async getAggregatedMetricStatistics(
    testRunIds: string[],
    userId: string,
    roles: string[],
    metric: 'transaction_response_time' | 'request_response_time' | 'error_percentage',
    stat: 'avg' | 'p50' | 'p90' | 'p95' | 'p99' | 'max',
  ): Promise<Array<{ testRunId: string; value: number | null; values: Record<string, number | null> }>> {
    return this.queryService.getAggregatedMetricStatistics(testRunIds, userId, roles, metric, stat);
  }

  async getUrlMetricStatistics(
    testRunIds: string[],
    userId: string,
    roles: string[],
    metric: 'response_time' | 'error_percentage' | 'throughput' | 'latency' | 'connect_time',
  ) {
    return this.queryService.getUrlMetricStatistics(testRunIds, userId, roles, metric);
  }

  async getUrlDistinctNames(testRunId: string, userId: string, roles: string[]) {
    return this.queryService.getUrlDistinctNames(testRunId, userId, roles);
  }

  async getSamplerUrlMap(testRunId: string, userId: string, roles: string[]) {
    return this.queryService.getSamplerUrlMap(testRunId, userId, roles);
  }

  async getRunSamplers(testRunId: string, userId: string, roles: string[], excludeRampUp: boolean = false): Promise<RunSamplerStats[] | RollupPendingResult | null> {
    return this.queryService.getRunSamplers(testRunId, userId, roles, excludeRampUp);
  }

  async getTransactionSamples(testRunId: string, transactionName: string, userId: string, roles: string[], excludeRampUp: boolean = false, sinceMinutes?: number): Promise<Array<{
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
  }> | RollupPendingResult> {
    return this.queryService.getTransactionSamples(testRunId, transactionName, userId, roles, excludeRampUp, sinceMinutes);
  }

  async getTransactionErrors(testRunId: string, userId: string, roles: string[], transactionName?: string, samplerName?: string, excludeRampUp?: boolean): Promise<Array<{
    error_type: string;
    response_code: string;
    response_message: string;
    sampler_name: string;
    url: string;
    count: number;
    first_occurrence: string;
    last_occurrence: string;
    sample_response_data: string;
  }>> {
    return this.queryService.getTransactionErrors(testRunId, userId, roles, transactionName, samplerName, excludeRampUp);
  }

  async getTransactionTimeSeries(testRunId: string, transactionName: string, userId: string, roles: string[], aggregationSeconds?: number, excludeRampUp: boolean = false) {
    return this.queryService.getTransactionTimeSeries(testRunId, transactionName, userId, roles, aggregationSeconds, excludeRampUp);
  }

  async getSamplerTimeSeries(testRunId: string, transactionName: string, samplerName: string, userId: string, roles: string[], aggregationSeconds: number = 5, excludeRampUp: boolean = false) {
    return this.queryService.getSamplerTimeSeries(testRunId, transactionName, samplerName, userId, roles, aggregationSeconds, excludeRampUp);
  }

  async getVirtualUserStats(testRunId: string, userId: string, roles: string[], excludeRampUp: boolean = false) {
    return this.queryService.getVirtualUserStats(testRunId, userId, roles, excludeRampUp);
  }

  async getThroughputStats(testRunId: string, userId: string, roles: string[], excludeRampUp: boolean = false) {
    return this.queryService.getThroughputStats(testRunId, userId, roles, excludeRampUp);
  }

  async getSummaryTimeseries(testRunId: string): Promise<SummaryTimeseriesResponse | null> {
    return this.queryService.getSummaryTimeseries(testRunId);
  }

  // ========== Dashboard Methods (delegated to QueryService) ==========

  async getDashboardStatistics(userId: string, roles: string[], timePeriod: '24h' | '7d' | '30d' | 'all' | 'custom' = '7d', from?: string, to?: string, organizationId?: string) {
    return this.queryService.getDashboardStatistics(userId, roles, timePeriod, from, to, organizationId);
  }

  async getRecentFailures(userId: string, roles: string[], limit: number = 5, timePeriod: '24h' | '7d' | '30d' | 'all' | 'custom' = '7d', from?: string, to?: string, organizationId?: string) {
    return this.queryService.getRecentFailures(userId, roles, limit, timePeriod, from, to, organizationId);
  }

  async recordTestRunView(userId: string, testRunId: string): Promise<void> {
    return this.queryService.recordTestRunView(userId, testRunId);
  }

  async getAttention(userId: string, roles: string[], organizationId?: string) {
    return this.queryService.getAttention(userId, roles, organizationId);
  }

  async markReviewed(userId: string, roles: string[], items: { testRunIds?: string[]; commentIds?: string[] }, organizationId?: string): Promise<void> {
    return this.queryService.markReviewed(userId, roles, items, organizationId);
  }

  async getReportingSummary(userId: string, roles: string[], organizationId?: string) {
    return this.queryService.getReportingSummary(userId, roles, organizationId);
  }

  async getDashboardSystemsSummary(userId: string, roles: string[], organizationId?: string) {
    return this.queryService.getDashboardSystemsSummary(userId, roles, organizationId);
  }

  async getBaselineCandidates(systemUnderTestId: string, testEnvironment: string | undefined, workload: string | undefined, userId: string, roles: string[], excludeTestRunId?: string, limit?: number): Promise<TestRun[]> {
    return this.queryService.getBaselineCandidates(systemUnderTestId, testEnvironment, workload, userId, roles, excludeTestRunId, limit);
  }

  // ========== Mutation Methods (delegated to MutationService) ==========

  async updateRunningTest(
    updateDto: UpdateRunningTestDto,
    userId: string,
    roles: string[],
    organizationId: string,
  ): Promise<TestRun> {
    const testRun = await this.mutationService.updateRunningTest(
      updateDto,
      userId,
      roles,
      organizationId,
    );

    // Associate string-based configs if this is a new test run
    if (testRun) {
      await this.configService.associateStringBasedConfigs(updateDto.testRunId, testRun.id);
    }

    return testRun;
  }

  async initTest(initDto: InitTestDto, userId: string, roles: string[], organizationId: string): Promise<InitTestResponse> {
    return this.mutationService.initTest(initDto, userId, roles, organizationId);
  }

  /**
   * A test run started without perfana-cli (`POST /test-runs/manual`). Reserves the id the way
   * `/init` does and creates the run through `updateRunningTest`, so the system, environment and
   * workload are found or created exactly as on the CLI path, config association included.
   *
   * Without a window the run starts and ends now. With `startTime` and `endTime` it is recorded as
   * that window, for a test that already ran. Either way the run is created now, and grafana-sync's
   * auto-config pass selects runs by `endTime` in the last five minutes or by `createdAt` in that
   * window, so the next tick (every two minutes) configures it. Nothing calls grafana-sync
   * directly; the database is the only channel between the two services.
   */
  async createManualTestRun(dto: ManualTestRunDto, userId: string, roles: string[], callerOrganizationId?: string): Promise<TestRun> {
    let organizationId: string | undefined;
    if (userId.startsWith('api-key:')) {
      // An API key is bound to one organization and may name no other.
      if (dto.organizationId && dto.organizationId !== callerOrganizationId) {
        throw new ForbiddenException('This API key cannot create test runs in another organization');
      }
      organizationId = callerOrganizationId;
    } else {
      organizationId = dto.organizationId ?? callerOrganizationId ?? (await this.authzService.getAccessibleOrganizations(userId))[0];
      if (organizationId) {
        // Membership and role in one check: a non-member gets no capabilities at all.
        const caps = await this.authzService.getCapabilities(userId, roles, organizationId);
        if (!caps.includes(Capability.TestRunUpdate)) {
          throw new ForbiddenException('You need test-run:update in this organization to create a test run');
        }
      }
    }
    if (!organizationId) {
      throw new BadRequestException('User must belong to an organization to create test runs');
    }

    // Checked before anything is written, so a refused window reserves no id.
    const now = new Date();
    let start = now;
    let end = now;
    let plannedDuration = dto.plannedDuration;
    if (dto.startTime !== undefined || dto.endTime !== undefined) {
      if (dto.startTime === undefined || dto.endTime === undefined) {
        throw new BadRequestException('Give both startTime and endTime, or neither');
      }
      start = new Date(dto.startTime);
      end = new Date(dto.endTime);
      // A clock a little ahead of the API is not a reason to refuse, as in UpdateTestRunTimesHandler.
      if (end.getTime() > now.getTime() + 60 * 1000) {
        throw new BadRequestException('endTime cannot be in the future');
      }
      if (end.getTime() <= start.getTime()) {
        throw new BadRequestException('endTime must be after startTime');
      }
      plannedDuration = Math.round((end.getTime() - start.getTime()) / 1000);
      // The DTO's @Min(1) only sees a duration the caller typed, not one derived here.
      if (plannedDuration < 1) {
        throw new BadRequestException('The test window must last at least one second');
      }
      if (plannedDuration > MAX_PLANNED_DURATION_SECONDS) {
        throw new BadRequestException('The test window cannot be longer than one week');
      }
    }
    if (plannedDuration === undefined) {
      throw new BadRequestException('plannedDuration is required unless startTime and endTime are given');
    }

    const { testRunId } = await this.initTest(
      { systemUnderTest: dto.systemUnderTest, testEnvironment: dto.testEnvironment, workload: dto.workload },
      userId,
      roles,
      organizationId,
    );
    const run = await this.updateRunningTest(
      {
        systemUnderTest: dto.systemUnderTest,
        testEnvironment: dto.testEnvironment,
        workload: dto.workload,
        testRunId,
        version: dto.version,
        duration: plannedDuration,
        start: start.toISOString(),
        end: end.toISOString(),
        completed: false,
        tags: dto.tags,
      },
      userId,
      roles,
      organizationId,
    );
    // Held from stale detection until grafana-sync's auto-config pass has seen the run, so analysis
    // cannot start before the dashboards and SLOs for its tags exist. See TestRunsStaleDetectionService.
    await withRequestQuery(this.dataSource).query('UPDATE test_runs SET auto_config_pending = true WHERE id = $1', [run.id]);
    return run;
  }

  /** 404 for a run the caller cannot see, 403 without `test-run:delete`; see the mutation service. */
  async assertCanDeleteTestRuns(
    ids: string[],
    userId: string,
    roles: string[],
  ): Promise<Array<{ id: string; deletionStatus: string | null }>> {
    return this.mutationService.assertCanDeleteTestRuns(ids, userId, roles);
  }

  async deleteTestRun(id: string, userId: string, roles: string[]): Promise<void> {
    return this.mutationService.deleteTestRun(id, userId, roles);
  }

  async abortTestRun(id: string, userId: string, roles: string[], userIdentifier: string): Promise<TestRun> {
    return this.mutationService.abortTestRun(id, userId, roles, userIdentifier);
  }

  async updateTags(id: string, tags: string[], userId: string, roles: string[]): Promise<TestRun> {
    return this.mutationService.updateTags(id, tags, userId, roles);
  }

  async updateApplicationRelease(id: string, applicationRelease: string, userId: string, roles: string[]): Promise<TestRun> {
    return this.mutationService.updateApplicationRelease(id, applicationRelease, userId, roles);
  }

  async updateAnnotations(id: string, annotations: string[], userId: string, roles: string[]): Promise<TestRun> {
    return this.mutationService.updateAnnotations(id, annotations, userId, roles);
  }

  async updateAnalysisStartOffset(id: string, analysisStartOffset: number, userId: string, roles: string[]): Promise<TestRun> {
    return this.mutationService.updateAnalysisStartOffset(id, analysisStartOffset, userId, roles);
  }

  async updateTestRunTimes(id: string, times: { startTime?: Date; endTime?: Date }, userId: string, roles: string[]): Promise<TestRun> {
    return this.mutationService.updateTestRunTimes(id, times, userId, roles);
  }

  async previewAnalysisTimeRangeScope(id: string, analysisStartOffset: number, analysisEndOffset: number, userId: string, roles: string[]) {
    return this.mutationService.previewAnalysisTimeRangeScope(id, analysisStartOffset, analysisEndOffset, userId, roles);
  }

  async updateAnalysisTimeRange(id: string, analysisStartOffset: number, analysisEndOffset: number, userId: string, roles: string[], applyToAll = false): Promise<TestRun & { affectedCount?: number; skipped?: AnalysisTimeRangeScopeEntry[] }> {
    return this.mutationService.updateAnalysisTimeRange(id, analysisStartOffset, analysisEndOffset, userId, roles, applyToAll);
  }

  async updateAdaptConfig(testRunId: string, differencesAccepted: 'ACCEPTED' | 'DENIED' | 'TBD', userId: string, roles: string[], systemUnderTestId?: string, environment?: string, workload?: string, mode?: 'DEFAULT' | 'BASELINE'): Promise<TestRun> {
    return this.mutationService.updateAdaptConfig(testRunId, differencesAccepted, userId, roles, systemUnderTestId, environment, workload, mode);
  }

  async getWorkloadAdaptSettings(systemUnderTestId: string, testEnvironment: string, workload: string, userId: string, roles: string[]): Promise<Record<string, unknown> | null> {
    return this.mutationService.getWorkloadConfig(systemUnderTestId, testEnvironment, workload, userId, roles);
  }

  async updateWorkloadAdaptSettings(systemUnderTestId: string, testEnvironment: string, workload: string, adaptMode: string, userId: string, roles: string[], failTestRun?: boolean): Promise<void> {
    return this.mutationService.updateWorkloadConfig(systemUnderTestId, testEnvironment, workload, adaptMode, userId, roles, failTestRun);
  }

  // ========== Config Methods (delegated to ConfigService) ==========

  async getTestRunConfigs(
    testRunId: string,
    system?: string,
    environment?: string,
    workload?: string,
    userId?: string,
    roles: string[] = [],
    _organizationId?: string, // Deprecated - no longer used, kept for backward compatibility
  ): Promise<Array<{key: string; value: string; tags: string[]}>> {
    return this.configService.getTestRunConfigs(testRunId, system, environment, workload, userId, roles);
  }

  async addTestRunConfig(configDto: AddTestRunConfigDto, userId?: string, roles: string[] = []): Promise<void> {
    return this.configService.addTestRunConfig(configDto, userId, roles);
  }

  async addTestRunConfigs(configsDto: AddTestRunConfigsDto, userId?: string, roles: string[] = []): Promise<void> {
    return this.configService.addTestRunConfigs(configsDto, userId, roles);
  }

  async addTestRunConfigJson(configJsonDto: AddTestRunConfigJsonDto, userId?: string, roles: string[] = []): Promise<void> {
    return this.configService.addTestRunConfigJson(configJsonDto, userId, roles);
  }

  async getLatestConfigKeys(system: string, environment: string, workload: string, userId?: string, roles: string[] = []): Promise<string[]> {
    return this.configService.getLatestConfigKeys(system, environment, workload, userId, roles);
  }

  async getExpectedConfigChanges(system: string, environment: string, workload: string, userId?: string, roles: string[] = []): Promise<ExpectedConfigChangeDto[]> {
    return this.configService.getExpectedConfigChanges(system, environment, workload, userId, roles);
  }

  async createExpectedConfigChange(createDto: CreateExpectedConfigChangeDto, userId?: string, roles: string[] = []): Promise<ExpectedConfigChangeDto> {
    return this.configService.createExpectedConfigChange(createDto, userId, roles);
  }

  async deleteExpectedConfigChange(system: string, environment: string, workload: string, configKey: string, userId?: string, roles: string[] = []): Promise<void> {
    return this.configService.deleteExpectedConfigChange(system, environment, workload, configKey, userId, roles);
  }

  // ========== Sparse Metric Exclusion Methods (delegated to ConfigService) ==========

  async getSparseMetricExclusions(system: string, environment: string, workload: string, userId?: string, roles: string[] = []): Promise<SparseMetricExclusionDto[]> {
    return this.configService.getSparseMetricExclusions(system, environment, workload, userId, roles);
  }

  async createSparseMetricExclusion(createDto: CreateSparseMetricExclusionDto, userId?: string, roles: string[] = []): Promise<SparseMetricExclusionDto> {
    return this.configService.createSparseMetricExclusion(createDto, userId, roles);
  }

  async deleteSparseMetricExclusion(system: string, environment: string, workload: string, dashboardLabel: string, metricName: string, userId?: string, roles: string[] = []): Promise<void> {
    return this.configService.deleteSparseMetricExclusion(system, environment, workload, dashboardLabel, metricName, userId, roles);
  }

  // ========== Anomaly Methods (delegated to AnomalyService) ==========
  // Note: Anomaly methods don't require authorization yet (will be added when entity has org_id)

  async getTestRunCheckResults(testRunId: string, system?: string, environment?: string, workload?: string): Promise<Record<string, unknown>[]> {
    return this.anomalyService.getTestRunCheckResults(testRunId, system, environment, workload);
  }

  async getAnomalyDetectionSummary(testRunId: string) {
    return this.anomalyService.getAnomalyDetectionSummary(testRunId);
  }

  async getAnomalyDetectionResults(testRunId: string, system?: string, environment?: string, workload?: string) {
    return this.anomalyService.getAnomalyDetectionResults(testRunId, system, environment, workload);
  }

  async deleteAnomalyData(testRunId: string, deleteDto: DeleteAnomalyDto): Promise<{ deletedCount: number }> {
    return this.anomalyService.deleteAnomalyData(testRunId, deleteDto);
  }

  async getDsAdaptResult(testRunId: string, applicationDashboardId: string, panelId: string, metricName: string) {
    return this.anomalyService.getDsAdaptResult(testRunId, applicationDashboardId, panelId, metricName);
  }

  // ========== Changepoint Methods (delegated to ChangepointService) ==========
  // Note: Changepoint methods don't require authorization yet (will be added when entity has org_id)

  async isTestRunChangepoint(systemUnderTestId: string, testEnvironment: string, workload: string, testRunId: string): Promise<boolean> {
    return this.changepointService.isTestRunChangepoint(systemUnderTestId, testEnvironment, workload, testRunId);
  }

  async getTestRunsMoreRecentThan(systemUnderTestId: string, testEnvironment: string, workload: string, baseTestRunId: string, _userId?: string, _roles?: string[]): Promise<{ testRunIds: string[] }> {
    return this.changepointService.getTestRunsMoreRecentThan(systemUnderTestId, testEnvironment, workload, baseTestRunId);
  }

  async markAsChangepoint(systemUnderTestId: string, testEnvironment: string, workload: string, testRunId: string): Promise<{ message: string; jobId?: string; jobDetails?: unknown }> {
    return this.changepointService.markAsChangepoint(systemUnderTestId, testEnvironment, workload, testRunId);
  }

  async removeChangepoint(systemUnderTestId: string, testEnvironment: string, workload: string, testRunId: string): Promise<{ message: string; jobId?: string; jobDetails?: unknown }> {
    return this.changepointService.removeChangepoint(systemUnderTestId, testEnvironment, workload, testRunId);
  }

  async getTestRunsAfterMostRecentChangepoint(systemUnderTestId: string, testEnvironment: string, workload: string, _userId?: string, _roles?: string[]): Promise<{ changepointTestRunId?: string; testRunIds: string[] }> {
    return this.changepointService.getTestRunsAfterMostRecentChangepoint(systemUnderTestId, testEnvironment, workload);
  }

  // ========== Metrics Methods (delegated to MetricsService) ==========

  /**
   * Resolve admin state at this facade boundary so the metrics sub-service can stay
   * role-list agnostic. `withOrgFilter` returns `null` iff the user is a global admin;
   * we forward that boolean. Non-admins still load their org list inside metrics.
   */
  private async resolveIsAdmin(userId: string, roles: string[]): Promise<boolean> {
    return (await withOrgFilter(userId, roles, this.authzService)) === null;
  }

  async classifyMetric(testRunId: string, createDto: CreateMetricClassificationDto, system?: string, environment?: string, workload?: string, userId?: string, roles?: string[]): Promise<MetricClassificationDto> {
    const isAdmin = await this.resolveIsAdmin(userId ?? '', roles ?? []);
    return this.metricsService.classifyMetric(testRunId, createDto, system, environment, workload, userId, isAdmin);
  }

  async createOrUpdateDsCompareConfig(createDto: CreateDsCompareConfigDto, userId: string, roles: string[]): Promise<DsCompareConfigDto> {
    const isAdmin = await this.resolveIsAdmin(userId, roles);
    return this.metricsService.createOrUpdateDsCompareConfig(createDto, userId, isAdmin);
  }

  async getDsCompareConfig(systemUnderTestId: string, testEnvironment: string, workload: string, applicationDashboardId: string, panelId: string, metricName?: string, userId?: string, roles?: string[]): Promise<DsCompareConfigDto> {
    const isAdmin = await this.resolveIsAdmin(userId ?? '', roles ?? []);
    return this.metricsService.getDsCompareConfig(systemUnderTestId, testEnvironment, workload, applicationDashboardId, panelId, metricName, userId, isAdmin);
  }

  async updateDsCompareConfig(id: string, updateDto: UpdateDsCompareConfigDto, userId: string, roles: string[]): Promise<DsCompareConfigDto> {
    const isAdmin = await this.resolveIsAdmin(userId, roles);
    return this.metricsService.updateDsCompareConfig(id, updateDto, userId, isAdmin);
  }

  async deleteDsCompareConfig(id: string, userId: string, roles: string[]): Promise<void> {
    const isAdmin = await this.resolveIsAdmin(userId, roles);
    return this.metricsService.deleteDsCompareConfig(id, userId, isAdmin);
  }

  // ========== Apdex Methods (workload-scoped, delegated to ApdexService) ==========

  async getTestApdexThreshold(testRunId: string, userId: string, roles: string[]): Promise<WorkloadApdexThresholdDto> {
    // Fetch test run to extract workload properties
    const testRun = await this.queryService.findByTestRunId(testRunId, userId, roles);

    if (!testRun.system_under_test_id) {
      throw new Error('System under test ID not found for test run');
    }

    return this.apdexService.getWorkloadApdexThreshold(
      testRun.system_under_test_id,
      testRun.test_environment,
      testRun.workload,
      userId,
      roles,
    );
  }

  async setTestApdexThreshold(testRunId: string, dto: SetApdexThresholdDto, userId: string, roles: string[]): Promise<WorkloadApdexThresholdDto> {
    // Fetch test run to extract workload properties
    const testRun = await this.queryService.findByTestRunId(testRunId, userId, roles);

    if (!testRun.system_under_test_id) {
      throw new Error('System under test ID not found for test run');
    }

    return this.apdexService.setWorkloadApdexThreshold(
      testRun.system_under_test_id,
      testRun.test_environment,
      testRun.workload,
      dto,
      userId,
      roles,
    );
  }

  async getTransactionApdexThresholds(testRunId: string, userId: string, roles: string[]): Promise<WorkloadTransactionApdexThresholdDto[]> {
    // Fetch test run to extract workload properties
    const testRun = await this.queryService.findByTestRunId(testRunId, userId, roles);

    if (!testRun.system_under_test_id) {
      throw new Error('System under test ID not found for test run');
    }

    return this.apdexService.getWorkloadTransactionApdexThresholds(
      testRun.system_under_test_id,
      testRun.test_environment,
      testRun.workload,
      userId,
      roles,
    );
  }

  async setTransactionApdexThreshold(testRunId: string, transactionName: string, dto: SetApdexThresholdDto, userId: string, roles: string[]): Promise<WorkloadTransactionApdexThresholdDto> {
    // Fetch test run to extract workload properties
    const testRun = await this.queryService.findByTestRunId(testRunId, userId, roles);

    if (!testRun.system_under_test_id) {
      throw new Error('System under test ID not found for test run');
    }

    return this.apdexService.setWorkloadTransactionApdexThreshold(
      testRun.system_under_test_id,
      testRun.test_environment,
      testRun.workload,
      transactionName,
      dto,
      userId,
      roles,
    );
  }

  async deleteTransactionApdexThreshold(testRunId: string, transactionName: string, userId: string, roles: string[]): Promise<{ message: string }> {
    // Fetch test run to extract workload properties
    const testRun = await this.queryService.findByTestRunId(testRunId, userId, roles);

    if (!testRun.system_under_test_id) {
      throw new Error('System under test ID not found for test run');
    }

    return this.apdexService.deleteWorkloadTransactionApdexThreshold(
      testRun.system_under_test_id,
      testRun.test_environment,
      testRun.workload,
      transactionName,
      userId,
      roles,
    );
  }

  async getRequestNames(testRunId: string, userId: string, roles: string[], panelDescription?: string): Promise<string[]> {
    return this.queryService.getRequestNames(testRunId, userId, roles, panelDescription);
  }
}
