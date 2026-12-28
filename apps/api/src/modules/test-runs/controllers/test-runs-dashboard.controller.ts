import { Body, Controller, ForbiddenException, Get, HttpCode, HttpStatus, Put, Query } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiResponse, ApiQuery, ApiBearerAuth } from '@nestjs/swagger';
import { TestRunsService } from '../test-runs.service';
import { MarkReviewedDto } from '../dto/mark-reviewed.dto';
import { UserCtx, UserContext } from '../../../common/decorators/user-context.decorator';

const RUN_REF_PROPERTIES = {
  testRunId: { type: 'string', example: 'PaymentService-production-loadTest-001' },
  environment: { type: 'string', example: 'production' },
  workload: { type: 'string', example: 'loadTest' },
};

const RUN_SUMMARY_PROPERTIES = {
  ...RUN_REF_PROPERTIES,
  result: { type: 'string', enum: ['passed', 'failed', 'invalid', 'none', 'running'] },
  createdAt: { type: 'string', example: '2025-01-15T10:00:00.000Z' },
};

const RUN_DETAIL_SCHEMA = {
  type: 'object',
  properties: {
    ...RUN_SUMMARY_PROPERTIES,
    version: { type: 'string', nullable: true, example: '2.15.0' },
    startTime: { type: 'string', nullable: true, example: '2025-01-15T09:30:00.000Z' },
    endTime: { type: 'string', nullable: true, example: '2025-01-15T10:00:00.000Z' },
    duration: { type: 'number', nullable: true, description: 'Seconds', example: 1804 },
    plannedDuration: { type: 'number', nullable: true, description: 'Seconds', example: 1800 },
    slo: { type: 'boolean', nullable: true, description: 'The SLO verdict; null when nothing judged the run' },
    anomalyDetection: { type: 'boolean', nullable: true, description: 'The anomaly detection verdict; null when it did not judge the run' },
    aborted: { type: 'boolean', example: false },
    abortMessage: { type: 'string', nullable: true },
    reasonsNotValid: { type: 'array', items: { type: 'string' } },
    annotations: { type: 'array', items: { type: 'string' } },
    tags: { type: 'array', items: { type: 'string' } },
    ciBuildResultsUrl: { type: 'string', nullable: true },
    unreviewed: { type: 'boolean', description: 'Failed in the last 30 days and not opened by the caller' },
    unreadComments: { type: 'number', description: 'Comments on this run that the caller has not read', example: 0 },
  },
};

const WORKLOAD_SCHEMA = {
  type: 'object',
  properties: {
    ...RUN_SUMMARY_PROPERTIES,
    runs: { type: 'array', description: 'The last 8 runs, running ones included, newest first', items: RUN_DETAIL_SCHEMA },
  },
};

const ATTENTION_SCHEMA = {
  type: 'object',
  properties: {
    count: { type: 'number', example: 2 },
    latest: { type: 'object', nullable: true, description: 'The newest run it concerns', properties: RUN_REF_PROPERTIES },
  },
};

@ApiTags('test-runs-dashboard')
@ApiBearerAuth()
@Controller('test-runs')
export class TestRunsDashboardController {
  constructor(private readonly testRunsService: TestRunsService) {}

  @Get('dashboard/statistics')
  @ApiOperation({
    summary: 'Get dashboard statistics',
    description: 'Retrieves aggregated statistics for dashboard including total tests, pass/fail counts, active tests, SLO compliance rate, and most tested system. Supports both preset time periods and custom date ranges.'
  })
  @ApiQuery({ name: 'timePeriod', required: false, type: String, description: 'Time period for statistics', example: '7d', enum: ['24h', '7d', '30d', 'all', 'custom'] })
  @ApiQuery({ name: 'from', required: false, type: String, description: 'Start date for custom range (ISO 8601)', example: '2025-01-01T00:00:00Z' })
  @ApiQuery({ name: 'to', required: false, type: String, description: 'End date for custom range (ISO 8601)', example: '2025-01-31T23:59:59Z' })
  @ApiResponse({
    status: 200,
    description: 'Dashboard statistics retrieved successfully',
    schema: {
      type: 'object',
      properties: {
        totalTests: { type: 'number', example: 150 },
        passedTests: { type: 'number', example: 120 },
        failedTests: { type: 'number', example: 25 },
        activeTests: { type: 'number', example: 5 },
        sloComplianceRate: { type: 'number', example: 85 },
        mostTestedSystem: {
          type: 'object',
          properties: {
            name: { type: 'string', example: 'PaymentService' },
            count: { type: 'number', example: 45 }
          }
        },
        timePeriod: { type: 'string', example: '7d' }
      }
    }
  })
  async getDashboardStatistics(
    @UserCtx() ctx: UserContext,
    @Query('timePeriod') timePeriod: '24h' | '7d' | '30d' | 'all' | 'custom' = '7d',
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('organizationId') organizationId?: string,
  ) {
    return this.testRunsService.getDashboardStatistics(ctx.userId, ctx.roles, timePeriod, from, to, organizationId);
  }

  @Get('dashboard/recent-failures')
  @ApiOperation({
    summary: 'Get recent failed test runs',
    description: 'Retrieves the most recent failed test runs for dashboard display. Supports both preset time periods and custom date ranges.'
  })
  @ApiQuery({ name: 'limit', required: false, type: Number, description: 'Number of unreviewed failures to return', example: 5 })
  @ApiQuery({ name: 'timePeriod', required: false, type: String, description: 'Time period filter', example: '7d', enum: ['24h', '7d', '30d', 'all', 'custom'] })
  @ApiQuery({ name: 'from', required: false, type: String, description: 'Start date for custom range (ISO 8601)', example: '2025-01-01T00:00:00Z' })
  @ApiQuery({ name: 'to', required: false, type: String, description: 'End date for custom range (ISO 8601)', example: '2025-01-31T23:59:59Z' })
  @ApiResponse({
    status: 200,
    description: 'Recent failures retrieved successfully',
    schema: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          id: { type: 'string', example: '550e8400-e29b-41d4-a716-446655440000' },
          test_run_id: { type: 'string', example: 'PaymentService-production-loadTest-001' },
          system_name: { type: 'string', example: 'PaymentService' },
          test_environment: { type: 'string', example: 'production' },
          workload: { type: 'string', example: 'loadTest' },
          start_time: { type: 'string', example: '2025-01-15T10:00:00Z' },
          end_time: { type: 'string', example: '2025-01-15T11:00:00Z' },
          consolidated_result: { type: 'object' },
          created_at: { type: 'string', example: '2025-01-15T10:00:00Z' }
        }
      }
    }
  })
  async getRecentFailures(
    @UserCtx() ctx: UserContext,
    @Query('limit') limit: number = 5,
    @Query('timePeriod') timePeriod: '24h' | '7d' | '30d' | 'all' | 'custom' = '7d',
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('organizationId') organizationId?: string,
  ) {
    return this.testRunsService.getRecentFailures(ctx.userId, ctx.roles, limit, timePeriod, from, to, organizationId);
  }

  @Get('dashboard/attention')
  @ApiOperation({
    summary: 'Get what the caller has not looked at',
    description: 'Failed runs of the last 30 days the caller has not opened, and comments by others in the last 30 days they have not read, over every system they may see. `count` covers all of them; each list holds at most 50, newest first, comments that mention the caller before the rest.'
  })
  @ApiQuery({ name: 'organizationId', required: false, type: String })
  @ApiResponse({
    status: 200,
    schema: {
      type: 'object',
      properties: {
        unreviewedFailures: {
          type: 'object',
          properties: {
            count: { type: 'number', example: 2 },
            runs: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  id: { type: 'string' },
                  ...RUN_REF_PROPERTIES,
                  systemName: { type: 'string', example: 'PaymentService' },
                  createdAt: { type: 'string', example: '2025-01-15T10:00:00.000Z' },
                  slo: { type: 'boolean', nullable: true },
                  anomalyDetection: { type: 'boolean', nullable: true },
                },
              },
            },
          },
        },
        unreadComments: {
          type: 'object',
          properties: {
            count: { type: 'number', example: 3 },
            mentions: { type: 'number', description: 'How many of them mention the caller', example: 1 },
            comments: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  id: { type: 'string' },
                  ...RUN_REF_PROPERTIES,
                  systemName: { type: 'string', example: 'PaymentService' },
                  card: { type: 'string', example: 'graphs' },
                  body: { type: 'string', description: 'The first 300 characters' },
                  authorName: { type: 'string' },
                  authorKind: { type: 'string', enum: ['user', 'agent'] },
                  createdAt: { type: 'string', example: '2025-01-15T10:00:00.000Z' },
                  mentionsMe: { type: 'boolean' },
                },
              },
            },
          },
        },
      },
    },
  })
  async getAttention(@UserCtx() ctx: UserContext, @Query('organizationId') organizationId?: string) {
    return this.testRunsService.getAttention(ctx.userId, ctx.roles, organizationId);
  }

  @Put('dashboard/attention/reviewed')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: 'Mark failed runs and comments as reviewed by the caller',
    description: 'Takes them off `GET dashboard/attention`, for the caller only: a run counts as opened, and a comment as read together with the older comments on the same card of that run. Ids the caller may not see are ignored.'
  })
  @ApiQuery({ name: 'organizationId', required: false, type: String })
  @ApiResponse({ status: 204, description: 'Marked as reviewed' })
  @ApiResponse({ status: 403, description: 'An API key or the Perfana agent: only a person reviews' })
  async markReviewed(@UserCtx() ctx: UserContext, @Body() dto: MarkReviewedDto, @Query('organizationId') organizationId?: string): Promise<void> {
    if (ctx.viaAgent || ctx.userId.startsWith('api-key:')) {
      throw new ForbiddenException('Only a person can mark something as reviewed');
    }
    return this.testRunsService.markReviewed(ctx.userId, ctx.roles, dto, organizationId);
  }

  @Get('dashboard/reporting')
  @ApiOperation({
    summary: 'Get pass rates per week and the newest version of every system',
    description: 'Over every system the caller may see. `systems`: how many valid, finished runs passed and failed in each of the last 12 weeks (Mondays in UTC). `releases`: per system the version tested last, with its last run of every environment and workload, the last run before that of another version, response time, load and errors of both, and the workloads that ran in these weeks but not with this version.'
  })
  @ApiQuery({ name: 'organizationId', required: false, type: String })
  @ApiResponse({ status: 200, description: 'Reporting summary retrieved successfully' })
  async getReportingSummary(@UserCtx() ctx: UserContext, @Query('organizationId') organizationId?: string) {
    return this.testRunsService.getReportingSummary(ctx.userId, ctx.roles, organizationId);
  }

  @Get('dashboard/systems-summary')
  @ApiOperation({
    summary: 'Get systems under test with a summary of their runs',
    description: 'Per system: test run counts, the latest run and the last 8 runs of every environment and workload, the results per version, and the failed runs of the last 30 days and unread comments that the caller has not looked at.'
  })
  @ApiResponse({
    status: 200,
    description: 'Systems summary retrieved successfully',
    schema: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          id: { type: 'string', example: '550e8400-e29b-41d4-a716-446655440000' },
          name: { type: 'string', example: 'PaymentService' },
          testRunCount: { type: 'number', example: 45 },
          lastTestRun: { type: 'string', example: '2025-01-15T10:00:00Z' },
          passFailRatio: {
            type: 'object',
            properties: {
              passed: { type: 'number', example: 40 },
              failed: { type: 'number', example: 5 }
            }
          },
          description: { type: 'string', nullable: true, example: 'Payment API' },
          deletionStatus: { type: 'string', nullable: true, enum: ['queued', 'deleting', 'failed'] },
          environmentCount: { type: 'number', example: 2 },
          runningCount: { type: 'number', example: 0 },
          workloads: { type: 'array', description: 'The latest run per environment and workload', items: WORKLOAD_SCHEMA },
          versions: {
            type: 'object',
            description: 'Passed and failed counts over all runs of each version shown, by version',
            additionalProperties: { type: 'object', properties: { passed: { type: 'number' }, failed: { type: 'number' } } }
          },
          unreviewedFailures: ATTENTION_SCHEMA,
          unreadComments: ATTENTION_SCHEMA
        }
      }
    }
  })
  async getDashboardSystemsSummary(
    @UserCtx() ctx: UserContext,
    @Query('organizationId') organizationId?: string,
  ) {
    return this.testRunsService.getDashboardSystemsSummary(ctx.userId, ctx.roles, organizationId);
  }
}
