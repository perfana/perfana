import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, LessThan } from 'typeorm';
import { withRequestEm } from '../../../common/db/request-em';
import { ConfigService } from '@nestjs/config';
import { TestRun as TestRunEntity } from '../../../entities';
import { BullMQClientService } from '../../data-science/services/bullmq-client.service';
import { TestRunsGateway } from '../gateways/test-runs.gateway';
import { TestRunEventType } from '../types/realtime-events.types';
import { mapEntityToTestRun } from '../handlers/entity-mapper';
import { AuthorizationService } from '../../../common/services/authorization.service';
import { withOrgFilter } from '../../../common/utils/with-org-filter';

/**
 * How long a manual run waits for grafana-sync's auto-config pass before stale detection completes
 * it anyway. The pass runs every two minutes, so this is several missed passes, not one slow one.
 */
const AUTO_CONFIG_WAIT_MINUTES = 10;

@Injectable()
export class TestRunsStaleDetectionService {
  private readonly logger = new Logger(TestRunsStaleDetectionService.name);
  private readonly staleTimeoutMinutes: number;

  constructor(
    @InjectRepository(TestRunEntity)
    private testRunRepo: Repository<TestRunEntity>,
    private bullmqClientService: BullMQClientService,
    private configService: ConfigService,
    private testRunsGateway: TestRunsGateway,
    private readonly authzService: AuthorizationService,
  ) {
    // Get stale timeout from environment with default of 2 minutes
    this.staleTimeoutMinutes = this.configService.get<number>('STALE_TIMEOUT_MINUTES', 2);
    this.logger.log(`Stale timeout configured to ${this.staleTimeoutMinutes} minutes`);
  }

  /**
   * Find and mark test runs as stale if they haven't been updated within the timeout period
   * @returns Array of test run IDs that were marked as stale
   */
  async detectAndMarkStaleTestRuns(): Promise<string[]> {
    try {
      const staleThresholdDate = new Date(Date.now() - this.staleTimeoutMinutes * 60 * 1000);

      const autoConfigWaitDate = new Date(Date.now() - AUTO_CONFIG_WAIT_MINUTES * 60 * 1000);
      const open = { completed: false, isStale: false, abort: false };

      // Find incomplete test runs that haven't been updated in a while and aren't already marked as stale.
      // A manual run autoconfig has not reached yet is held until the wait is over; grafana-sync clears
      // auto_config_pending after the run's pass, which also bumps updatedAt, so the quiet period starts then.
      const staleTestRuns = await withRequestEm(this.testRunRepo).find({
        where: [
          { ...open, autoConfigPending: false, updatedAt: LessThan(staleThresholdDate) },
          { ...open, autoConfigPending: true, updatedAt: LessThan(autoConfigWaitDate) },
        ],
        select: ['id', 'testRunId', 'systemUnderTestId', 'testEnvironment', 'workload', 'startTime', 'endTime', 'updatedAt'],
      });

      if (staleTestRuns.length === 0) {
        this.logger.debug('No stale test runs detected');
        return [];
      }

      this.logger.log(`Found ${staleTestRuns.length} stale test run(s)`);

      const markedTestRunIds: string[] = [];

      for (const testRun of staleTestRuns) {
        try {
          await this.markTestRunAsStale(testRun);
          markedTestRunIds.push(testRun.testRunId);

          // Trigger analysis for the stale test run
          await this.triggerAnalysisForStaleRun(testRun);
        } catch (error) {
          this.logger.error(
            `Failed to process stale test run ${testRun.testRunId}: ${error instanceof Error ? error.message : String(error)}`,
            error instanceof Error ? error.stack : undefined
          );
        }
      }

      this.logger.log(`Successfully marked ${markedTestRunIds.length} test run(s) as stale`);
      return markedTestRunIds;
    } catch (error) {
      this.logger.error(
        `Error detecting stale test runs: ${error instanceof Error ? error.message : String(error)}`,
        error instanceof Error ? error.stack : undefined
      );
      throw error;
    }
  }

  /**
   * Mark a single test run as stale and completed
   */
  private async markTestRunAsStale(testRun: TestRunEntity): Promise<void> {
    const now = new Date();

    await withRequestEm(this.testRunRepo).update(testRun.id, {
      isStale: true,
      staleDetectedAt: now,
      completed: true,
      endTime: testRun.endTime || now, // Set end time to now if not already set
    });

    this.logger.log(
      `Marked test run ${testRun.testRunId} as stale (last updated: ${testRun.updatedAt.toISOString()})`
    );

    // Emit real-time event so the frontend moves the test run from "Running" to "Completed"
    try {
      const updatedEntity = await withRequestEm(this.testRunRepo).findOne({
        where: { id: testRun.id },
        relations: ['systemUnderTest'],
      });

      if (updatedEntity) {
        const testRunData = mapEntityToTestRun(updatedEntity);
        this.testRunsGateway.emitTestRunUpdated(
          {
            eventType: TestRunEventType.UPDATED,
            timestamp: now.toISOString(),
            testRun: testRunData,
            teamId: updatedEntity.systemUnderTest?.team_id,
          },
          undefined,
          updatedEntity.organizationId ?? undefined,
          updatedEntity.systemUnderTest?.team_id,
        );
      }
    } catch (error) {
      this.logger.warn(
        `Failed to emit real-time event for stale test run ${testRun.testRunId}: ${
          error && typeof error === 'object' && 'message' in error
            ? (error as Error).message
            : String(error)
        }`,
      );
    }
  }

  /**
   * Trigger automated analysis for a stale test run.
   *
   * This MUST enqueue exactly what the normal-completion path enqueues. Until #584 it
   * published `analyzeTestRun` to `perfana-jobs`, a queue with no consumer anywhere in
   * the monorepo — the worker only ever creates workers for `perfana-analyze` and
   * `perfana-batch` (`apps/worker/src/workers/simple-workers.ts`). So every run that
   * ended via stale detection rather than a clean completion POST was silently never
   * analysed: no SLO check results, no ADAPT conclusion, and a queue that only grew.
   *
   * That path is far easier to hit than "the client went away": STALE_TIMEOUT_MINUTES
   * defaults to 2, so a client whose request timeout equals its keep-alive interval
   * exhausts the window after two slow responses.
   *
   * The reference implementation is `TestRunsMutationService.handleCompletedTest()`;
   * keep the options identical to it.
   */
  private async triggerAnalysisForStaleRun(testRun: TestRunEntity): Promise<void> {
    try {
      const result = await this.bullmqClientService.analyzeTest(testRun.testRunId, {
        adapt: true,
        benchmarksOnly: false,
      });

      this.logger.log(
        `Triggered analysis for stale test run ${testRun.testRunId} (job ID: ${result.jobId})`
      );
    } catch (error) {
      this.logger.error(
        `Failed to trigger analysis for stale test run ${testRun.testRunId}: ${error instanceof Error ? error.message : String(error)}`,
        error instanceof Error ? error.stack : undefined
      );
      // Don't throw - we still want to mark the test run as stale even if analysis fails to trigger
    }
  }

  /**
   * Get statistics about stale test runs with optional organization filtering
   *
   * @param userId - User ID for authorization checks
   * @param roles - User roles for authorization checks
   */
  async getStaleTestRunStats(
    userId: string = '',
    roles: string[] = [],
  ): Promise<{
    totalStale: number;
    staleInLast24Hours: number;
  }> {
    const orgIds = await withOrgFilter(userId, roles, this.authzService);

    // Non-admin users with no organization memberships see zeros
    if (orgIds !== null && orgIds.length === 0) {
      this.logger.debug('User has no organization memberships, returning zero stale stats');
      return {
        totalStale: 0,
        staleInLast24Hours: 0,
      };
    }

    const oneDayAgo = new Date(Date.now() - 24 * 60 * 60 * 1000);

    // Build query for total stale count with organization filtering
    const totalStaleQuery = withRequestEm(this.testRunRepo)
      .createQueryBuilder('tr')
      .where('tr.isStale = :isStale', { isStale: true });

    if (orgIds !== null) {
      totalStaleQuery
        .leftJoin('tr.systemUnderTest', 'sut')
        .leftJoin('sut.team', 'team')
        .andWhere('sut.organization_id IN (:...orgIds)', { orgIds });
    }

    const totalStale = await totalStaleQuery.getCount();

    // Build query for stale in last 24 hours with organization filtering
    const staleInLast24HoursQuery = withRequestEm(this.testRunRepo)
      .createQueryBuilder('tr')
      .where('tr.isStale = :isStale', { isStale: true })
      .andWhere('tr.staleDetectedAt >= :oneDayAgo', { oneDayAgo });

    if (orgIds !== null) {
      staleInLast24HoursQuery
        .leftJoin('tr.systemUnderTest', 'sut')
        .leftJoin('sut.team', 'team')
        .andWhere('sut.organization_id IN (:...orgIds)', { orgIds });
    }

    const staleInLast24Hours = await staleInLast24HoursQuery.getCount();

    this.logger.debug(
      `Stale stats: total=${totalStale}, last24h=${staleInLast24Hours}${orgIds === null ? ' (admin)' : ` (orgs: ${orgIds.length})`}`
    );

    return {
      totalStale,
      staleInLast24Hours,
    };
  }
}
