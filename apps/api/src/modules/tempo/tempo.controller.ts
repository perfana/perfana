import { Controller, Post, Body, Param } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiResponse, ApiParam } from '@nestjs/swagger';
import { TempoService } from './tempo.service';
import {
  SearchTracesDto,
  GetTraceDto,
  SearchTracesResponseDto,
  TraceDetailsResponseDto,
} from './dto/tempo.dto';
import { UserCtx, UserContext } from '../../common/decorators/user-context.decorator';

@ApiTags('tempo')
@Controller('tempo')
export class TempoController {
  constructor(private readonly tempoService: TempoService) {}

  @Post('search')
  @ApiOperation({
    summary: 'Search for traces in Tempo',
    description:
      'Search for traces matching the given criteria using TraceQL. ' +
      'Requires scenario and transaction to filter by perfana-request-name tag.',
  })
  @ApiResponse({
    status: 200,
    description: 'Traces found successfully',
    type: SearchTracesResponseDto,
  })
  @ApiResponse({ status: 400, description: 'Invalid request parameters' })
  @ApiResponse({ status: 500, description: 'Failed to search Tempo' })
  @ApiResponse({ status: 404, description: 'Tracing instance not found or outside the caller\'s access' })
  async searchTraces(@Body() dto: SearchTracesDto, @UserCtx() ctx: UserContext): Promise<SearchTracesResponseDto> {
    await this.tempoService.assertTracingInstanceAccess(dto.tracingInstanceId, ctx.userId, ctx.roles);
    return this.tempoService.searchTraces(dto);
  }

  // Above ':traceId', which would otherwise take 'health' as a trace id.
  @Post('health')
  @ApiOperation({
    summary: 'Check Tempo health',
    description: 'Test connectivity to a Tempo or Elastic APM instance',
  })
  @ApiResponse({
    status: 200,
    description: 'Health check result',
    schema: {
      type: 'object',
      properties: {
        success: { type: 'boolean' },
        message: { type: 'string' },
      },
    },
  })
  async healthCheck(
    @Body() dto: GetTraceDto,
    @UserCtx() ctx: UserContext,
  ): Promise<{ success: boolean; message: string }> {
    await this.tempoService.assertTracingInstanceAccess(dto.tracingInstanceId, ctx.userId, ctx.roles);
    return this.tempoService.healthCheck(dto.tracingInstanceId);
  }

  @Post(':traceId')
  @ApiOperation({
    summary: 'Get trace details by trace ID',
    description: 'Fetch full trace details including all spans from Tempo',
  })
  @ApiParam({ name: 'traceId', description: 'Trace ID to fetch' })
  @ApiResponse({
    status: 200,
    description: 'Trace details retrieved successfully',
    type: TraceDetailsResponseDto,
  })
  @ApiResponse({ status: 404, description: 'Trace not found' })
  @ApiResponse({ status: 500, description: 'Failed to fetch trace' })
  async getTraceDetails(
    @Param('traceId') traceId: string,
    @Body() dto: GetTraceDto,
    @UserCtx() ctx: UserContext,
  ): Promise<TraceDetailsResponseDto> {
    await this.tempoService.assertTracingInstanceAccess(dto.tracingInstanceId, ctx.userId, ctx.roles);
    return this.tempoService.getTraceDetails(dto.tracingInstanceId, traceId);
  }
}
