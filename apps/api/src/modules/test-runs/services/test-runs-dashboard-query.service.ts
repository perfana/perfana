import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, SelectQueryBuilder, ObjectLiteral } from 'typeorm';
import { withRequestEm } from '../../../common/db/request-em';
import {
  TestRun as TestRunEntity,
  SystemUnderTest,
  TestRunView,
} from '../../../entities';
import { DatabaseException } from '../../../common/exceptions/business.exception';
import { TestRunsMapperService } from './test-runs-mapper.service';
import {
  TimePeriod,
  DashboardStatistics,
  RecentFailure,
  SystemSummary,
  SystemRunRef,
  SystemRunDetail,
  SystemRunResult,
  SystemVersionResult,
  SystemWorkload,
  AttentionSummary,
  ReportingSummary,
} from '../types/test-run.types';
import { COMMENT_UNREAD_WINDOW_DAYS } from '@perfana/shared/constants/comment-cards';
import { commentCountsByRun, markCommentsReviewed, unreadComments, unreadCommentsBySystem } from '../../comments/comment-unread.sql';
import { reportingSummary } from './reporting-summary.sql';

/** How many runs per environment and workload a system's card shows. */
const RUNS_PER_WORKLOAD = 8;

/** How many failed runs, and how many comments, the Home page can list. */
const ATTENTION_LIST_LIMIT = 50;

interface SystemRunRow {
  id: string;
  unreviewed: boolean;
  system_id: string;
  test_run_id: string;
  test_environment: string;
  workload: string;
  completed: boolean | null;
  valid: boolean | null;
  overall: string | null;
  slo: string | null;
  anomaly_detection: string | null;
  version: string | null;
  start_time: Date | null;
  end_time: Date | null;
  duration: number | null;
  planned_duration: number | null;
  abort: boolean | null;
  abort_message: string | null;
  reasons_not_valid: string[] | null;
  annotations: string[] | null;
  tags: string[] | null;
  ci_build_results_url: string | null;
  created_at: Date;
}

/** "Failed and not opened", as in getRecentFailures. $2 is the user. */
const UNREVIEWED = `tr.consolidated_result->>'overall' = 'false'
              AND tr.created_at > now() - make_interval(days => ${COMMENT_UNREAD_WINDOW_DAYS})
              AND NOT EXISTS (SELECT 1 FROM test_run_views v WHERE v.test_run_id = tr.id AND v.user_id = $2)`;

const RUN_COLUMNS = `tr.id, (${UNREVIEWED}) AS unreviewed, tr.system_under_test_id AS system_id, tr.test_run_id, tr.test_environment, tr.workload,
       tr.completed, tr.valid, tr.consolidated_result->>'overall' AS overall,
       tr.consolidated_result->>'meetsRequirement' AS slo, tr.consolidated_result->>'adaptTestRunOK' AS anomaly_detection,
       NULLIF(tr.application_release, '') AS version, tr.start_time, tr.end_time, tr.duration, tr.planned_duration,
       tr.abort, tr.abort_message, tr.reasons_not_valid, tr.annotations, tr.tags, tr.ci_build_results_url, tr.created_at`;

function runResult(row: SystemRunRow): SystemRunResult {
  if (!row.completed) return 'running';
  if (row.valid === false) return 'invalid';
  if (row.overall === 'true') return 'passed';
  return row.overall === 'false' ? 'failed' : 'none';
}

const verdict = (value: string | null): boolean | null => (value === 'true' ? true : value === 'false' ? false : null);
const iso = (value: Date | null): string | null => (value ? new Date(value).toISOString() : null);
const texts = (values: string[] | null): string[] => (values ?? []).filter((v) => v?.trim());

function toRunDetail(row: SystemRunRow, unreadComments: number): SystemRunDetail {
  return {
    testRunId: row.test_run_id,
    environment: row.test_environment,
    workload: row.workload,
    result: runResult(row),
    createdAt: new Date(row.created_at).toISOString(),
    version: row.version,
    startTime: iso(row.start_time),
    endTime: iso(row.end_time),
    duration: row.duration,
    plannedDuration: row.planned_duration,
    slo: verdict(row.slo),
    anomalyDetection: verdict(row.anomaly_detection),
    aborted: row.abort === true,
    abortMessage: row.abort_message,
    reasonsNotValid: texts(row.reasons_not_valid),
    annotations: texts(row.annotations),
    tags: texts(row.tags),
    ciBuildResultsUrl: row.ci_build_results_url,
    unreviewed: row.unreviewed === true,
    unreadComments,
  };
}

/** Rows must be ordered by system, environment and workload, then newest first. */
function workloadsBySystem(rows: SystemRunRow[], unreadComments: (runId: string) => number): Map<string, SystemWorkload[]> {
  const map = new Map<string, SystemWorkload[]>();
  for (const row of rows) {
    const run = toRunDetail(row, unreadComments(row.id));
    const workloads = map.get(row.system_id) ?? [];
    map.set(row.system_id, workloads);
    let current = workloads[workloads.length - 1];
    if (!current || current.environment !== run.environment || current.workload !== run.workload) {
      const { testRunId, environment, workload, result, createdAt } = run;
      current = { testRunId, environment, workload, result, createdAt, runs: [] };
      workloads.push(current);
    } else if (current.result === 'running' && run.result !== 'running') {
      // The newest finished run stands for the workload, not the one in progress.
      Object.assign(current, { testRunId: run.testRunId, result: run.result, createdAt: run.createdAt });
    }
    current.runs.push(run);
  }
  return map;
}

/**
 * Service responsible for dashboard statistics and summary queries
 * Handles: getDashboardStatistics, getRecentFailures, getDashboardSystemsSummary
 */
@Injectable()
export class TestRunsDashboardQueryService {
  private readonly logger = new Logger(TestRunsDashboardQueryService.name);

  constructor(
    @InjectRepository(TestRunEntity)
    private readonly testRunRepo: Repository<TestRunEntity>,
    @InjectRepository(SystemUnderTest)
    private readonly systemRepo: Repository<SystemUnderTest>,
    @InjectRepository(TestRunView)
    private readonly testRunViewRepo: Repository<TestRunView>,
    private readonly mapper: TestRunsMapperService,
  ) {}

  /**
   * Apply organization filtering to a query builder
   * Filters by systemUnderTest.organization_id directly
   */
  private applyOrganizationFilter(
    queryBuilder: SelectQueryBuilder<ObjectLiteral>,
    organizationIds: string[],
  ): void {
    queryBuilder
      .leftJoin('tr.systemUnderTest', 'sut')
      .andWhere('sut.organization_id IN (:...orgIds)', { orgIds: organizationIds });
  }

  /**
   * Apply team-level access restriction to a query builder.
   * Ensures non-admin users can only see resources from teams they belong to
   * when the team has restrict_to_team_members enabled.
   * Must be called after the SUT alias is already joined.
   */
  private applyTeamRestriction(
    queryBuilder: SelectQueryBuilder<ObjectLiteral>,
    sutAlias: string,
    userTeamIds: string[],
  ): void {
    queryBuilder.leftJoin('teams', 'team', `team.id = ${sutAlias}.team_id`);
    queryBuilder.andWhere(
      '(' +
        `${sutAlias}.team_id IS NULL` +
        ' OR team.restrict_to_team_members = false' +
        (userTeamIds.length > 0
          ? ` OR ${sutAlias}.team_id IN (:...userTeamIds)`
          : '') +
      ')',
      userTeamIds.length > 0 ? { userTeamIds } : {},
    );
  }

  /**
   * Get dashboard statistics with optional time period filtering
   * Time periods: '24h', '7d', '30d', 'all', 'custom'
   *
   * @param timePeriod - Time period filter
   * @param from - Custom start date (for 'custom' period)
   * @param to - Custom end date (for 'custom' period)
   * @param isAdmin - Whether the caller has global admin privileges (resolved by the parent
   *   facade via `withOrgFilter`); admins skip the team-membership restriction and are not
   *   subject to the "no orgs → return zeros" early exit.
   * @param organizationIds - User's accessible organization IDs (or `[organizationId]` if explicit)
   */
  async getDashboardStatistics(
    timePeriod: TimePeriod = '7d',
    from?: string,
    to?: string,
    isAdmin: boolean = false,
    organizationIds: string[] = [],
    userTeamIds: string[] = [],
  ): Promise<DashboardStatistics> {
    try {
      const shouldFilter = organizationIds.length > 0;
      const shouldFilterTeams = !isAdmin;
      this.logger.log(`[getDashboardStatistics] START - timePeriod=${timePeriod}, isAdmin=${isAdmin}, organizationIds=${JSON.stringify(organizationIds)}, shouldFilter=${shouldFilter}`);

      // Non-admin users with no organization memberships see zeros
      if (!isAdmin && !shouldFilter) {
        this.logger.log('[getDashboardStatistics] User has no organization memberships, returning zero statistics');
        return {
          totalTests: 0,
          passedTests: 0,
          failedTests: 0,
          activeTests: 0,
          sloComplianceRate: 0,
          mostTestedSystem: null,
          timePeriod,
        };
      }

      const { dateThreshold, dateUpperBound } = this.mapper.calculateDateBounds(timePeriod, from, to);

      // Helper to apply org + team filters to a test_runs query builder
      const applyAccessFilters = (qb: SelectQueryBuilder<TestRunEntity>) => {
        if (shouldFilter) {
          this.applyOrganizationFilter(qb, organizationIds);
        }
        if (shouldFilterTeams) {
          this.applyTeamRestriction(qb, 'sut', userTeamIds);
        }
      };

      // Get total count
      const baseQuery = withRequestEm(this.testRunRepo).createQueryBuilder('tr');
      applyAccessFilters(baseQuery);
      this.mapper.applyDateFilters(baseQuery, dateThreshold, dateUpperBound);

      const totalTests = await baseQuery.getCount();

      // Get passed tests (where consolidated_result.overall === true)
      const passedQuery = withRequestEm(this.testRunRepo).createQueryBuilder('tr');
      applyAccessFilters(passedQuery);
      this.mapper.applyDateFilters(passedQuery, dateThreshold, dateUpperBound);
      passedQuery.andWhere("tr.consolidated_result->>'overall' = 'true'");
      const passedTests = await passedQuery.getCount();

      // Get failed tests (where consolidated_result.overall === false)
      const failedQuery = withRequestEm(this.testRunRepo).createQueryBuilder('tr');
      applyAccessFilters(failedQuery);
      this.mapper.applyDateFilters(failedQuery, dateThreshold, dateUpperBound);
      failedQuery.andWhere("tr.consolidated_result->>'overall' = 'false'");
      const failedTests = await failedQuery.getCount();

      // Get active tests (where completed === false)
      const activeQuery = withRequestEm(this.testRunRepo).createQueryBuilder('tr');
      applyAccessFilters(activeQuery);
      this.mapper.applyDateFilters(activeQuery, dateThreshold, dateUpperBound);
      activeQuery.andWhere('tr.completed = false');
      const activeTests = await activeQuery.getCount();

      // Get SLO compliance rate
      const sloQuery = withRequestEm(this.testRunRepo).createQueryBuilder('tr');
      applyAccessFilters(sloQuery);
      this.mapper.applyDateFilters(sloQuery, dateThreshold, dateUpperBound);
      sloQuery.andWhere("tr.consolidated_result->>'meetsRequirement' = 'true'");
      const sloCompliantTests = await sloQuery.getCount();
      const sloComplianceRate = totalTests > 0 ? Math.round((sloCompliantTests / totalTests) * 100) : 0;

      // Get most tested system
      const systemCountQuery = withRequestEm(this.testRunRepo)
        .createQueryBuilder('tr')
        .leftJoin('tr.systemUnderTest', 'sut')
        .select('sut.name', 'system_name')
        .addSelect('COUNT(*)', 'test_count')
        .groupBy('sut.name')
        .orderBy('test_count', 'DESC')
        .limit(1);

      if (shouldFilter) {
        systemCountQuery
          .andWhere('sut.organization_id IN (:...orgIds)', { orgIds: organizationIds });
      }
      if (shouldFilterTeams) {
        this.applyTeamRestriction(systemCountQuery, 'sut', userTeamIds);
      }
      this.mapper.applyDateFilters(systemCountQuery, dateThreshold, dateUpperBound);

      const mostTestedResult = await systemCountQuery.getRawOne();
      const mostTestedSystem = mostTestedResult
        ? { name: mostTestedResult.system_name, count: this.mapper.parseInt(mostTestedResult.test_count) }
        : null;

      this.logger.log(`Dashboard statistics calculated for period: ${timePeriod} - Total: ${totalTests}, Passed: ${passedTests}, Failed: ${failedTests}${shouldFilter ? ` (orgs: ${organizationIds.join(',')})` : ' (all orgs)'}`);

      return {
        totalTests,
        passedTests,
        failedTests,
        activeTests,
        sloComplianceRate,
        mostTestedSystem,
        timePeriod,
      };
    } catch (error) {
      this.logger.error('Failed to get dashboard statistics:', error);
      throw new DatabaseException('Failed to retrieve dashboard statistics', error);
    }
  }

  /**
   * Record that a user has viewed a specific test run.
   * Uses upsert to update viewed_at if the record already exists.
   */
  async recordView(userId: string, testRunId: string): Promise<void> {
    try {
      await withRequestEm(this.testRunViewRepo)
        .createQueryBuilder()
        .insert()
        .into(TestRunView)
        .values({ userId, testRunId, viewedAt: new Date() })
        .orUpdate(['viewed_at'], ['user_id', 'test_run_id'])
        .execute();
    } catch (error) {
      // Fire-and-forget: log but don't throw
      this.logger.warn(`Failed to record test run view for user=${userId} testRun=${testRunId}:`, error);
    }
  }

  /**
   * Get recent failed test runs for dashboard, excluding those the user has already viewed.
   *
   * @param limit - Maximum number of failures to return
   * @param timePeriod - Time period filter
   * @param from - Custom start date (for 'custom' period)
   * @param to - Custom end date (for 'custom' period)
   * @param isAdmin - Whether the caller has global admin privileges (see `getDashboardStatistics`)
   * @param organizationIds - User's accessible organization IDs from JWT token
   * @param userTeamIds - User's accessible team IDs
   * @param userId - Current user ID (for filtering out viewed failures)
   */
  async getRecentFailures(
    limit: number = 5,
    timePeriod: TimePeriod = '7d',
    from?: string,
    to?: string,
    isAdmin: boolean = false,
    organizationIds: string[] = [],
    userTeamIds: string[] = [],
    userId?: string,
  ): Promise<RecentFailure[]> {
    try {
      const shouldFilter = organizationIds.length > 0;
      const shouldFilterTeams = !isAdmin;

      // Non-admin users with no organization memberships see empty results
      if (!isAdmin && !shouldFilter) {
        this.logger.debug('User has no organization memberships, returning empty failures list');
        return [];
      }

      const { dateThreshold, dateUpperBound } = this.mapper.calculateDateBounds(timePeriod, from, to);

      const query = withRequestEm(this.testRunRepo)
        .createQueryBuilder('tr')
        .leftJoinAndSelect('tr.systemUnderTest', 'sut')
        .where("tr.consolidated_result->>'overall' = 'false'")
        .orderBy('tr.created_at', 'DESC')
        .limit(limit);

      // Exclude test runs the user has already viewed (anti-join pattern)
      if (userId) {
        query
          .leftJoin('test_run_views', 'trv', 'trv.test_run_id = tr.id AND trv.user_id = :viewUserId', { viewUserId: userId })
          .andWhere('trv.user_id IS NULL');
      }

      // Apply organization filter when org IDs are specified (explicit selection or non-admin's orgs)
      if (shouldFilter) {
        query
          .andWhere('sut.organization_id IN (:...orgIds)', { orgIds: organizationIds });
      }
      // Apply team restriction for non-admin users
      if (shouldFilterTeams) {
        this.applyTeamRestriction(query, 'sut', userTeamIds);
      }

      // Apply date filters
      if (dateThreshold) {
        query.andWhere('tr.created_at >= :dateThreshold', { dateThreshold });
      }
      if (dateUpperBound) {
        query.andWhere('tr.created_at <= :dateUpperBound', { dateUpperBound });
      }

      const failures = await query.getMany();

      const result = failures.map(tr => ({
        id: tr.id,
        test_run_id: tr.testRunId,
        system_name: tr.systemUnderTest?.name || 'Unknown',
        test_environment: tr.testEnvironment,
        workload: tr.workload,
        start_time: tr.startTime?.toISOString() || null,
        end_time: tr.endTime?.toISOString() || null,
        consolidated_result: tr.consolidatedResult || null,
        created_at: tr.createdAt.toISOString(),
      }));

      this.logger.log(`Retrieved ${result.length} recent failures for period: ${timePeriod}${shouldFilter ? ` (orgs: ${organizationIds.join(',')})` : ' (all orgs)'}`);
      return result;
    } catch (error) {
      this.logger.error('Failed to get recent failures:', error);
      throw new DatabaseException('Failed to retrieve recent failures', error);
    }
  }

  /**
   * Get the systems the caller may see, with what their cards on the Systems Under Test page show:
   * run counts, the last runs per workload, results per version, and what this user has not looked at.
   *
   * @param isAdmin - Whether the caller has global admin privileges (see `getDashboardStatistics`)
   * @param organizationIds - User's accessible organization IDs from JWT token
   * @param userId - Whose unreviewed failures and unread comments to count; none without it
   */
  async getDashboardSystemsSummary(
    isAdmin: boolean = false,
    organizationIds: string[] = [],
    userTeamIds: string[] = [],
    userId?: string,
  ): Promise<SystemSummary[]> {
    try {
      const shouldFilter = organizationIds.length > 0;
      const shouldFilterTeams = !isAdmin;

      // Non-admin users with no organization memberships see empty results
      if (!isAdmin && !shouldFilter) {
        this.logger.debug('User has no organization memberships, returning empty systems summary');
        return [];
      }

      // Query systems with organization + team filtering
      const systems = await this.visibleSystems(isAdmin, organizationIds, userTeamIds).orderBy('sut.name', 'ASC').getMany();

      // Query test run stats with organization + team filtering
      const statsQuery = withRequestEm(this.testRunRepo)
        .createQueryBuilder('tr')
        .leftJoin('tr.systemUnderTest', 'sut')
        .select('tr.system_under_test_id', 'system_id')
        .addSelect('COUNT(*)', 'total_count')
        .addSelect(
          `SUM(CASE WHEN tr.consolidated_result->>'overall' = 'true' THEN 1 ELSE 0 END)`,
          'passed_count'
        )
        .addSelect(
          `SUM(CASE WHEN tr.consolidated_result->>'overall' = 'false' THEN 1 ELSE 0 END)`,
          'failed_count'
        )
        .addSelect('SUM(CASE WHEN tr.completed = false THEN 1 ELSE 0 END)', 'running_count')
        .addSelect('MAX(tr.created_at)', 'last_test_run')
        .groupBy('tr.system_under_test_id');

      if (shouldFilter) {
        statsQuery
          .andWhere('sut.organization_id IN (:...orgIds)', { orgIds: organizationIds });
      }
      if (shouldFilterTeams) {
        this.applyTeamRestriction(statsQuery, 'sut', userTeamIds);
      }

      const systemStats = await statsQuery.getRawMany();

      const statsMap = new Map(
        systemStats.map(stat => [
          stat.system_id,
          {
            totalCount: this.mapper.parseInt(stat.total_count),
            passedCount: this.mapper.parseInt(stat.passed_count),
            failedCount: this.mapper.parseInt(stat.failed_count),
            runningCount: this.mapper.parseInt(stat.running_count),
            lastTestRun: stat.last_test_run,
          },
        ])
      );

      const { workloads, versions, unreviewed, unread } = await this.getSystemCardData(systems.map(s => s.id), userId);

      const result = systems.map(system => {
        const stats = statsMap.get(system.id);
        const systemWorkloads = workloads.get(system.id) ?? [];
        return {
          id: system.id,
          name: system.name,
          testRunCount: stats?.totalCount || 0,
          lastTestRun: stats?.lastTestRun || null,
          passFailRatio: {
            passed: stats?.passedCount || 0,
            failed: stats?.failedCount || 0,
          },
          description: system.description || null,
          deletionStatus: system.deletion_status ?? null,
          environmentCount: new Set(systemWorkloads.map(w => w.environment)).size,
          runningCount: stats?.runningCount || 0,
          workloads: systemWorkloads,
          versions: versions.get(system.id) ?? {},
          unreviewedFailures: unreviewed.get(system.id) ?? { count: 0, latest: null },
          unreadComments: unread.get(system.id) ?? { count: 0, latest: null },
        };
      });

      this.logger.log(`Retrieved dashboard systems summary for ${result.length} systems${shouldFilter ? ` (orgs: ${organizationIds.join(',')})` : ' (all orgs)'}`);
      return result;
    } catch (error) {
      this.logger.error('Failed to get dashboard systems summary:', error);
      throw new DatabaseException('Failed to retrieve dashboard systems summary', error);
    }
  }

  /** The systems the caller may see. A non-admin without organizations must be turned away first. */
  private visibleSystems(isAdmin: boolean, organizationIds: string[], userTeamIds: string[]): SelectQueryBuilder<SystemUnderTest> {
    const query = withRequestEm(this.systemRepo).createQueryBuilder('sut');
    if (organizationIds.length > 0) {
      query.where('sut.organization_id IN (:...orgIds)', { orgIds: organizationIds });
    }
    if (!isAdmin) {
      this.applyTeamRestriction(query, 'sut', userTeamIds);
    }
    return query;
  }

  /**
   * The failed runs this user has not opened and the comments they have not read, by the same rules
   * as the system cards. Behind the Home page's list and the sidebar's badge.
   */
  async getAttention(isAdmin: boolean, organizationIds: string[], userTeamIds: string[], userId: string): Promise<AttentionSummary> {
    try {
      const systems = !isAdmin && organizationIds.length === 0 ? [] : await this.visibleSystems(isAdmin, organizationIds, userTeamIds).getMany();
      const systemIds = systems.map(s => s.id);
      const db = withRequestEm(this.testRunRepo);
      const runs: Array<Pick<SystemRunRow, 'id' | 'test_run_id' | 'test_environment' | 'workload' | 'slo' | 'anomaly_detection' | 'created_at'> & { system_name: string; total: number }> =
        systemIds.length === 0
          ? []
          : await db.query(
              `SELECT tr.id, tr.test_run_id, tr.test_environment, tr.workload, tr.created_at, sut.name AS system_name,
                      tr.consolidated_result->>'meetsRequirement' AS slo, tr.consolidated_result->>'adaptTestRunOK' AS anomaly_detection,
                      count(*) OVER ()::int AS total
                 FROM test_runs tr
                 JOIN systems_under_test sut ON sut.id = tr.system_under_test_id
                WHERE tr.system_under_test_id = ANY($1::uuid[])
                  AND ${UNREVIEWED}
                ORDER BY tr.created_at DESC
                LIMIT ${ATTENTION_LIST_LIMIT}`,
              [systemIds, userId],
            );
      const comments = await unreadComments(db, systemIds, userId, ATTENTION_LIST_LIMIT);
      return {
        unreviewedFailures: {
          count: runs[0]?.total ?? 0,
          runs: runs.map(r => ({
            id: r.id,
            testRunId: r.test_run_id,
            environment: r.test_environment,
            workload: r.workload,
            systemName: r.system_name,
            createdAt: new Date(r.created_at).toISOString(),
            slo: verdict(r.slo),
            anomalyDetection: verdict(r.anomaly_detection),
          })),
        },
        unreadComments: {
          count: comments[0]?.total ?? 0,
          mentions: comments[0]?.total_mentions ?? 0,
          comments: comments.map(c => ({
            id: c.id,
            testRunId: c.test_run_id,
            environment: c.test_environment,
            workload: c.workload,
            systemName: c.system_name,
            card: c.card_key,
            body: c.body,
            authorName: c.author_name,
            authorKind: c.author_kind === 'agent' ? 'agent' : 'user',
            createdAt: new Date(c.created_at).toISOString(),
            mentionsMe: c.mentions_me,
          })),
        },
      };
    } catch (error) {
      this.logger.error('Failed to get attention summary:', error);
      throw new DatabaseException('Failed to retrieve what needs attention', error);
    }
  }

  /**
   * Records these failed runs as opened and these comments as read, as if the user had looked at
   * them. Ids outside the systems the user may see are ignored.
   */
  async markReviewed(
    isAdmin: boolean, organizationIds: string[], userTeamIds: string[], userId: string,
    { testRunIds = [], commentIds = [] }: { testRunIds?: string[]; commentIds?: string[] },
  ): Promise<void> {
    if (!isAdmin && organizationIds.length === 0) return;
    try {
      const systemIds = (await this.visibleSystems(isAdmin, organizationIds, userTeamIds).getMany()).map(s => s.id);
      const db = withRequestEm(this.testRunRepo);
      if (testRunIds.length > 0) {
        await db.query(
          `INSERT INTO test_run_views (user_id, test_run_id)
           SELECT $2, tr.id FROM test_runs tr
            WHERE tr.id = ANY($3::uuid[]) AND tr.system_under_test_id = ANY($1::uuid[])
           ON CONFLICT (user_id, test_run_id) DO UPDATE SET viewed_at = now()`,
          [systemIds, userId, testRunIds],
        );
      }
      await markCommentsReviewed(db, systemIds, userId, commentIds);
    } catch (error) {
      this.logger.error('Failed to mark as reviewed:', error);
      throw new DatabaseException('Failed to mark as reviewed', error);
    }
  }

  /** What the Home page's Reporting tab shows, over the systems the caller may see. */
  async getReportingSummary(isAdmin: boolean, organizationIds: string[], userTeamIds: string[]): Promise<ReportingSummary> {
    try {
      const systems = !isAdmin && organizationIds.length === 0
        ? []
        : await this.visibleSystems(isAdmin, organizationIds, userTeamIds).orderBy('sut.name', 'ASC').getMany();
      return await reportingSummary(withRequestEm(this.testRunRepo), systems);
    } catch (error) {
      this.logger.error('Failed to get reporting summary:', error);
      throw new DatabaseException('Failed to retrieve the reporting summary', error);
    }
  }

  /**
   * The per-system lists and counts behind the cards, one statement each over all systems.
   * `systemIds` must already be limited to what the caller may see. The statements run one after
   * another because under RLS they share the request's single connection.
   */
  private async getSystemCardData(systemIds: string[], userId?: string) {
    const db = withRequestEm(this.testRunRepo);
    // One index range per workload (idx_test_runs_system_env_workload_created), not a sort of all runs.
    const workloadRows: SystemRunRow[] = await db.query(
      `SELECT r.*
         FROM (SELECT DISTINCT system_under_test_id, test_environment, workload
                 FROM test_runs
                WHERE system_under_test_id = ANY($1::uuid[])) w
        CROSS JOIN LATERAL (
          SELECT ${RUN_COLUMNS}
            FROM test_runs tr
           WHERE tr.system_under_test_id = w.system_under_test_id
             AND tr.test_environment = w.test_environment
             AND tr.workload = w.workload
           ORDER BY tr.created_at DESC
           LIMIT ${RUNS_PER_WORKLOAD}
        ) r
        ORDER BY r.system_id, r.test_environment, r.workload, r.created_at DESC`,
      [systemIds, userId ?? null],
    );
    // Counted over all runs of a version: the card shows only the last few of each workload.
    const shownVersions = [...new Set(workloadRows.flatMap(r => (r.version ? [r.version] : [])))];
    const versionRows: Array<{ system_id: string; version: string; passed: number; failed: number }> = shownVersions.length
      ? await db.query(
          `SELECT tr.system_under_test_id AS system_id, tr.application_release AS version,
                  (count(*) FILTER (WHERE tr.consolidated_result->>'overall' = 'true'))::int AS passed,
                  (count(*) FILTER (WHERE tr.consolidated_result->>'overall' = 'false'))::int AS failed
             FROM test_runs tr
            WHERE tr.system_under_test_id = ANY($1::uuid[])
              AND tr.application_release = ANY($2::text[])
              AND tr.completed = true
              AND tr.valid IS DISTINCT FROM false
            GROUP BY tr.system_under_test_id, tr.application_release`,
          [systemIds, shownVersions],
        )
      : [];
    const versions = new Map<string, Record<string, SystemVersionResult>>();
    for (const { system_id, version, passed, failed } of versionRows) {
      versions.set(system_id, { ...versions.get(system_id), [version]: { passed, failed } });
    }
    const unreviewedRows: Array<{ system_id: string; count: number; latest: SystemRunRef }> = userId
      ? await db.query(
          `SELECT tr.system_under_test_id AS system_id,
                  count(*)::int AS count,
                  (array_agg(json_build_object('testRunId', tr.test_run_id, 'environment', tr.test_environment, 'workload', tr.workload)
                             ORDER BY tr.created_at DESC))[1] AS latest
             FROM test_runs tr
            WHERE tr.system_under_test_id = ANY($1::uuid[])
              AND ${UNREVIEWED}
            GROUP BY tr.system_under_test_id`,
          [systemIds, userId],
        )
      : [];
    const unreadRows = userId ? await unreadCommentsBySystem(db, systemIds, userId) : [];
    const runComments = userId ? await commentCountsByRun(db, workloadRows.map(r => r.id), userId) : null;

    return {
      workloads: workloadsBySystem(
        userId ? workloadRows : workloadRows.map(r => ({ ...r, unreviewed: false })),
        id => runComments?.get(id)?.unread ?? 0,
      ),
      versions,
      unreviewed: new Map(unreviewedRows.map(r => [r.system_id, { count: r.count, latest: r.latest }])),
      unread: new Map(unreadRows.map(r => [r.system_id, { count: r.count, latest: r.latest }])),
    };
  }
}
