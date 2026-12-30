import { Body, Controller, Get, HttpException, HttpStatus, Logger, ParseUUIDPipe, Post, Put, Query, Req, Res } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiQuery, ApiResponse, ApiTags } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsIn, IsObject, IsOptional, IsString, MaxLength, ValidateIf } from 'class-validator';
import type { Request, Response } from 'express';
import { SkipRls } from '../../common/db/skip-rls.decorator';
import { UserCtx, UserContext } from '../../common/decorators/user-context.decorator';
import { AGENT_PROVIDERS, AgentProvider } from './agent-config';
import { AgentService, AgentSettingsView } from './agent.service';
import { AgentSkillsService } from './agent-skills.service';
import { AgentTelemetryService } from './agent-telemetry';
import { agentErrorForClient, perfanaMcpSpec, startAgentRun } from './agent-runtime';
import { buildAgentInstructions, withViewState } from './performance-engineer.skill';

class AgentChatDto {
  /** AI SDK UIMessage[]: the whole conversation so far, as useChat sends it. */
  @IsArray()
  @ArrayMaxSize(200)
  messages!: unknown[];

  @IsOptional()
  @IsString()
  @MaxLength(255)
  testRunId?: string;

  /** The run page's cards as the user left them, `{ [card]: { title, state } }`. Shape is not checked here: it is formatted as data. */
  @IsOptional()
  @IsObject()
  viewState?: Record<string, unknown>;
}

class UpdateAgentSettingsDto {
  @ValidateIf((_, v) => v !== null)
  @IsIn(AGENT_PROVIDERS as unknown as string[])
  provider!: AgentProvider | null;

  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsString()
  @MaxLength(200)
  model?: string | null;

  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsString()
  @MaxLength(500)
  baseUrl?: string | null;

  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsString()
  @MaxLength(4000)
  @Type(() => String)
  apiKey?: string | null;
}

// ponytail: in-process cap, per API instance. Each chat holds one MCP child process (~60 MB).
const MAX_CONCURRENT = Number(process.env.AGENT_MAX_CONCURRENT) || 10;
let running = 0;

@ApiTags('agent')
@ApiBearerAuth()
@Controller('agent')
export class AgentController {
  private readonly logger = new Logger(AgentController.name);

  constructor(
    private readonly agent: AgentService,
    private readonly skills: AgentSkillsService,
    private readonly telemetry: AgentTelemetryService,
  ) {}

  @Get('status')
  @ApiOperation({ summary: 'Whether the AI agent can run for this run (or the caller\'s organization), and on which model' })
  @ApiQuery({ name: 'testRunId', required: false })
  async status(@UserCtx() ctx: UserContext, @Query('testRunId') testRunId?: string) {
    const org = await this.agent.chatOrganization(ctx.userId, ctx.roles, testRunId);
    const resolved = await this.agent.configFor(org);
    return resolved.ok
      ? { available: true, provider: resolved.config.provider, model: resolved.config.model, source: resolved.config.source }
      : { available: false, reason: resolved.reason };
  }

  @Get('settings')
  @ApiOperation({ summary: 'AI agent settings of an organization (organization admins)' })
  @ApiQuery({ name: 'organizationId', required: true })
  async getSettings(@UserCtx() ctx: UserContext, @Query('organizationId', new ParseUUIDPipe()) organizationId: string): Promise<AgentSettingsView> {
    return this.agent.getSettings(organizationId, ctx.userId, ctx.roles);
  }

  @Put('settings')
  @ApiOperation({ summary: 'Set the AI agent provider, model, base URL and key of an organization (organization admins). apiKey: a string sets it, null clears it, absent keeps it.' })
  @ApiQuery({ name: 'organizationId', required: true })
  async putSettings(
    @UserCtx() ctx: UserContext,
    @Query('organizationId', new ParseUUIDPipe()) organizationId: string,
    @Body() dto: UpdateAgentSettingsDto,
  ): Promise<AgentSettingsView> {
    return this.agent.updateSettings(organizationId, dto, ctx.userId, ctx.roles);
  }

  /**
   * One chat turn, streamed as an AI SDK UI message stream. `@SkipRls()` because a turn can run
   * for minutes and the RLS interceptor would hold a pooled connection in a transaction for all of
   * it; this route reads only the organization's settings and skills and the run's access check, and every
   * tool call goes back through the API as the user.
   */
  @Post('chat')
  @SkipRls()
  @ApiOperation({ summary: 'Chat with the AI agent (UI message stream)' })
  @ApiResponse({ status: 404, description: 'Test run not found or outside your organizations' })
  @ApiResponse({ status: 409, description: 'No AI model is configured for this organization' })
  @ApiResponse({ status: 429, description: 'Too many agent chats are running on this API instance' })
  async chat(@UserCtx() ctx: UserContext, @Body() dto: AgentChatDto, @Req() req: Request, @Res() res: Response): Promise<void> {
    const token = /^Bearer (.+)$/i.exec(req.headers.authorization ?? '')?.[1];
    if (!token) throw new HttpException('A bearer token is required', HttpStatus.UNAUTHORIZED);

    const org = await this.agent.chatOrganization(ctx.userId, ctx.roles, dto.testRunId);
    const resolved = await this.agent.configFor(org);
    if (!resolved.ok) throw new HttpException(resolved.reason, HttpStatus.CONFLICT);
    if (running >= MAX_CONCURRENT) throw new HttpException('The AI agent is busy; try again in a minute', HttpStatus.TOO_MANY_REQUESTS);

    running++;
    const abort = new AbortController();
    res.on('close', () => abort.abort());
    let close: () => Promise<void> = async () => undefined;
    let finished = false;
    const finish = (): void => {
      if (finished) return;
      finished = true;
      running--;
      close().catch((e: unknown) => this.logger.warn(`Closing agent run failed: ${e instanceof Error ? e.message : String(e)}`));
    };
    // Also on a client hang-up before the stream ends (onEnd may not fire for an aborted stream).
    res.on('close', finish);
    try {
      const apiUrl = process.env.AGENT_PERFANA_API_URL || `http://127.0.0.1:${process.env.PORT || 3001}/api`;
      const webUrl = process.env.FRONTEND_URL || 'http://localhost:4001';
      const skills = await this.skills.forPrompt(org);
      const mcp = perfanaMcpSpec(token, apiUrl, webUrl, skills.custom.length > 0);
      const instructions = buildAgentInstructions({ testRunId: dto.testRunId, webUrl, today: new Date(), skills });
      const run = await startAgentRun(resolved.config, mcp, instructions);
      close = run.close;

      const ai = await import('ai');
      const result = ai.streamText({
        model: run.model,
        ...(run.instructions ? { instructions: run.instructions } : {}),
        ...(run.tools ? { tools: run.tools } : {}),
        messages: await ai.convertToModelMessages(withViewState(dto.messages, dto.viewState) as never),
        telemetry: await this.telemetry.forChat({ messages: dto.messages, testRunId: dto.testRunId, organizationId: org }),
        stopWhen: ai.isStepCount(40),
        abortSignal: abort.signal,
        onEnd: finish,
        onError: ({ error }) => {
          this.logger.warn(`Agent chat failed for ${ctx.userId}: ${error instanceof Error ? error.message : String(error)}`);
          finish();
        },
      });
      this.logger.log(`Agent chat by ${ctx.userId} on ${resolved.config.provider}/${resolved.config.model}${dto.testRunId ? ` for ${dto.testRunId}` : ''}`);
      await ai.pipeUIMessageStreamToResponse({
        response: res,
        stream: ai.toUIMessageStream({
          stream: result.stream,
          onError: (error) => agentErrorForClient(error),
        }),
      });
    } catch (err) {
      finish();
      this.logger.error(`Agent chat could not start for ${ctx.userId}: ${err instanceof Error ? err.message : String(err)}`);
      const message = agentErrorForClient(err);
      if (res.headersSent) {
        res.end();
        return;
      }
      res.status(HttpStatus.BAD_GATEWAY).json({ statusCode: HttpStatus.BAD_GATEWAY, message });
    }
  }
}
