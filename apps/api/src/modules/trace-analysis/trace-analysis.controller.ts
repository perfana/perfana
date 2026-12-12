import { Controller, Post, Body } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiResponse } from '@nestjs/swagger';
import { TraceAnalysisService } from './trace-analysis.service';
import { TempoService } from '../tempo/tempo.service';
import { UserCtx, UserContext } from '../../common/decorators/user-context.decorator';
import {
  CompareTracesDto,
  SummarizeTracesDto,
  TraceAnalysisResponseDto,
  TraceRunSummary,
} from './dto/trace-analysis.dto';

@ApiTags('trace-analysis')
@Controller('trace-analysis')
export class TraceAnalysisController {
  constructor(
    private readonly traceAnalysisService: TraceAnalysisService,
    private readonly tempoService: TempoService,
  ) {}

  @Post('compare')
  @ApiOperation({
    summary: 'Compare traces between two test runs',
    description:
      'Performs comprehensive trace comparison including span-level analysis, ' +
      'root cause detection, contention analysis, and error comparison. ' +
      'Requires scenario and transaction to filter traces for the same request type.',
  })
  @ApiResponse({
    status: 200,
    description: 'Trace comparison completed successfully',
    type: TraceAnalysisResponseDto,
  })
  @ApiResponse({ status: 400, description: 'Invalid request parameters' })
  @ApiResponse({ status: 404, description: 'Tracing instance not found or outside the caller\'s access' })
  @ApiResponse({ status: 500, description: 'Analysis failed' })
  async compareTraces(
    @Body() dto: CompareTracesDto,
    @UserCtx() ctx: UserContext,
  ): Promise<TraceAnalysisResponseDto> {
    // The server queries this instance's Tempo with its stored credentials, so the
    // caller must have access to it. No RLS backstop on a default deploy.
    await this.tempoService.assertTracingInstanceAccess(dto.tracingInstanceId, ctx.userId, ctx.roles);
    return this.traceAnalysisService.compareTraces(dto);
  }

  @Post('summary')
  @ApiOperation({
    summary: 'Summarise the traces of one test run for one request',
    description:
      'Counts, duration percentiles, error rate, the spans where time goes and the most frequent ' +
      'error spans, for the traces of this run only. Compare against another run with compare.',
  })
  @ApiResponse({ status: 200, description: 'Summary computed', type: Object })
  @ApiResponse({ status: 400, description: 'Invalid request parameters' })
  @ApiResponse({ status: 404, description: 'Tracing instance not found or outside the caller\'s access' })
  async summarizeTraces(
    @Body() dto: SummarizeTracesDto,
    @UserCtx() ctx: UserContext,
  ): Promise<TraceRunSummary> {
    await this.tempoService.assertTracingInstanceAccess(dto.tracingInstanceId, ctx.userId, ctx.roles);
    return this.traceAnalysisService.summarizeTraces(dto);
  }
}
