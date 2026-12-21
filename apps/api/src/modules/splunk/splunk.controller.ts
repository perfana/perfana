import { BadRequestException, Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, ParseUUIDPipe, Patch, Post, Put, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiQuery, ApiResponse, ApiTags } from '@nestjs/swagger';
import { UserCtx, UserContext } from '../../common/decorators/user-context.decorator';
import { SplunkService } from './splunk.service';
import {
  CopySplunkEntityMappingsDto,
  CreateSplunkConfigDto,
  CreateSplunkEntityMappingDto,
  UpdateSplunkEntityMappingDto,
  SplunkSystemLogFieldsDto,
  CreateSplunkQueryDto,
  PreviewSplunkQueryDto,
  StarterSplunkQueriesDto,
  TestSplunkConnectionDto,
  UpdateSplunkConfigDto,
  UpdateSplunkQueryDto,
} from './dto/splunk.dto';

@ApiTags('splunk')
@ApiBearerAuth()
@Controller('splunk')
export class SplunkController {
  constructor(private readonly splunk: SplunkService) {}

  // --- connections -----------------------------------------------------------

  @Get('configs')
  @ApiOperation({ summary: 'List Splunk connections in your organizations (credentials masked)' })
  listConfigs(@UserCtx() ctx: UserContext) {
    return this.splunk.listConfigs(ctx.userId, ctx.roles);
  }

  @Post('configs')
  @ApiOperation({ summary: 'Create a Splunk connection' })
  @ApiResponse({ status: 403, description: 'Missing integration:splunk:create in the target organization' })
  createConfig(@Body() dto: CreateSplunkConfigDto, @UserCtx() ctx: UserContext) {
    return this.splunk.createConfig(dto, ctx.userId, ctx.roles);
  }

  @Post('configs/test-connection')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Test unsaved Splunk connection settings (GET /services/server/info)' })
  testConnection(@Body() dto: TestSplunkConnectionDto, @UserCtx() ctx: UserContext) {
    return this.splunk.testConnection(dto, ctx.userId, ctx.roles);
  }

  @Get('configs/:id')
  getConfig(@Param('id', ParseUUIDPipe) id: string, @UserCtx() ctx: UserContext) {
    return this.splunk.getConfig(id, ctx.userId, ctx.roles);
  }

  @Patch('configs/:id')
  @ApiOperation({ summary: 'Update a Splunk connection. A credential sent back as [MASKED] is left unchanged.' })
  updateConfig(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateSplunkConfigDto, @UserCtx() ctx: UserContext) {
    return this.splunk.updateConfig(id, dto, ctx.userId, ctx.roles);
  }

  @Delete('configs/:id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Delete a Splunk connection and every mapping and query that uses it' })
  deleteConfig(@Param('id', ParseUUIDPipe) id: string, @UserCtx() ctx: UserContext) {
    return this.splunk.deleteConfig(id, ctx.userId, ctx.roles);
  }

  @Post('configs/:id/test-connection')
  @HttpCode(HttpStatus.OK)
  testSavedConnection(@Param('id', ParseUUIDPipe) id: string, @UserCtx() ctx: UserContext) {
    return this.splunk.testSavedConnection(id, ctx.userId, ctx.roles);
  }

  @Get('configs/:id/sources')
  @ApiOperation({ summary: 'Discover index / sourcetype / host with event counts (one tstats search, cached 10 min)' })
  @ApiQuery({ name: 'hours', required: false, description: 'Look-back window, default 24' })
  @ApiQuery({ name: 'refresh', required: false, type: Boolean })
  discoverSources(
    @Param('id', ParseUUIDPipe) id: string,
    @UserCtx() ctx: UserContext,
    @Query('hours') hours?: string,
    @Query('refresh') refresh?: string,
  ) {
    // Clamped: hours is part of the per-process cache key and bounds the tstats look-back.
    const h = Math.floor(Number(hours));
    return this.splunk.discoverSources(id, ctx.userId, ctx.roles, Number.isFinite(h) && h > 0 ? Math.min(h, 720) : 24, refresh === 'true');
  }

  // --- a system's log fields ------------------------------------------------

  @Get('systems/:systemId/log-fields')
  @ApiOperation({ summary: "The system's own Splunk level and application fields; null = the connection's apply" })
  getSystemLogFields(@Param('systemId', ParseUUIDPipe) systemId: string, @UserCtx() ctx: UserContext) {
    return this.splunk.getSystemLogFields(systemId, ctx.userId, ctx.roles);
  }

  @Put('systems/:systemId/log-fields')
  @ApiOperation({ summary: "Set or clear the system's Splunk level and application fields" })
  setSystemLogFields(@Param('systemId', ParseUUIDPipe) systemId: string, @Body() dto: SplunkSystemLogFieldsDto, @UserCtx() ctx: UserContext) {
    return this.splunk.setSystemLogFields(systemId, dto, ctx.userId, ctx.roles);
  }

  // --- entity mappings -------------------------------------------------------

  @Get('entities/mappings')
  @ApiOperation({ summary: 'Mappings for a system; with environment (+ workload), exactly those a run in that scope uses' })
  listMappings(
    @Query('systemId', ParseUUIDPipe) systemId: string,
    @UserCtx() ctx: UserContext,
    @Query('environment') environment?: string,
    @Query('workload') workload?: string,
  ) {
    return this.splunk.listMappings(systemId, ctx.userId, ctx.roles, environment || undefined, workload || undefined);
  }

  @Post('entities/mappings')
  @ApiResponse({ status: 409, description: 'This source is already mapped at that level (nothing returned)' })
  createMapping(@Body() dto: CreateSplunkEntityMappingDto, @UserCtx() ctx: UserContext) {
    return this.splunk.createMapping(dto, ctx.userId, ctx.roles);
  }

  @Post('entities/mappings/copy')
  @HttpCode(HttpStatus.OK)
  copyMappings(@Body() dto: CopySplunkEntityMappingsDto, @UserCtx() ctx: UserContext) {
    return this.splunk.copyMappings(dto, ctx.userId, ctx.roles);
  }

  @Patch('entities/mappings/:id')
  @ApiOperation({ summary: 'Edit a source: level and scope, index, sourcetype, host, labels' })
  @ApiResponse({ status: 409, description: 'Another source is already mapped like this at that level (nothing returned)' })
  updateMapping(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateSplunkEntityMappingDto, @UserCtx() ctx: UserContext) {
    return this.splunk.updateMapping(id, dto, ctx.userId, ctx.roles);
  }

  @Delete('entities/mappings/:id')
  @HttpCode(HttpStatus.NO_CONTENT)
  deleteMapping(@Param('id', ParseUUIDPipe) id: string, @UserCtx() ctx: UserContext) {
    return this.splunk.deleteMapping(id, ctx.userId, ctx.roles);
  }

  @Get('entities/filter')
  @ApiOperation({ summary: 'The SPL that $entities expands to for a scope (for "Open in Splunk")' })
  entitiesFilter(
    @Query('systemId', ParseUUIDPipe) systemUnderTestId: string,
    @Query('environment') testEnvironment: string,
    @Query('workload') workload: string,
    @UserCtx() ctx: UserContext,
  ) {
    return this.splunk.entitiesFilter({ systemUnderTestId, testEnvironment, workload }, ctx.userId, ctx.roles);
  }

  // --- test run --------------------------------------------------------------

  @Get('runs/:testRunId/summary')
  @ApiOperation({ summary: 'What the test run page Splunk card shows: sources, panel totals, error rate vs baseline, patterns, samples and applications' })
  @ApiQuery({
    name: 'baseline', required: false,
    description: "What to compare with: 'control-group', or a test run id of the same workload. Absent: the control group, else the previous completed runs.",
  })
  runSummary(@Param('testRunId') testRunId: string, @UserCtx() ctx: UserContext, @Query('baseline') baseline?: string) {
    if (baseline !== undefined && (baseline.length === 0 || baseline.length > 255)) throw new BadRequestException('baseline must be 1-255 characters');
    return this.splunk.runSummary(testRunId, ctx.userId, ctx.roles, baseline);
  }

  @Get('runs/:testRunId/panel-links')
  @ApiOperation({ summary: "Each Splunk panel's Splunk Web search narrowed to one application (the card's application tab)" })
  @ApiQuery({ name: 'service', required: true, description: "A value of the connection's service field, or '(none)' for the events without one" })
  runPanelLinks(@Param('testRunId') testRunId: string, @Query('service') service: string, @UserCtx() ctx: UserContext) {
    if (typeof service !== 'string' || service.length === 0 || service.length > 255) throw new BadRequestException('service must be 1-255 characters');
    return this.splunk.runPanelLinks(testRunId, service, ctx.userId, ctx.roles);
  }

  // --- queries ---------------------------------------------------------------

  // Declared before any `queries/:id` route so the literal segment wins.
  @Get('queries/panel-titles')
  @ApiOperation({ summary: 'Distinct Splunk panel titles in your organizations, plus the starter panels — what a profile SLO on every Splunk dashboard can target' })
  listPanelTitles(@UserCtx() ctx: UserContext) {
    return this.splunk.listPanelTitles(ctx.userId, ctx.roles);
  }

  @Get('queries')
  listQueries(
    @Query('systemId', ParseUUIDPipe) systemUnderTestId: string,
    @Query('environment') testEnvironment: string,
    @Query('workload') workload: string,
    @UserCtx() ctx: UserContext,
  ) {
    return this.splunk.listQueries({ systemUnderTestId, testEnvironment, workload }, ctx.userId, ctx.roles);
  }

  @Post('queries')
  @ApiResponse({ status: 409, description: 'The panel id is taken on that dashboard for this workload (nothing returned)' })
  createQuery(@Body() dto: CreateSplunkQueryDto, @UserCtx() ctx: UserContext) {
    return this.splunk.createQuery(dto, ctx.userId, ctx.roles);
  }

  @Post('queries/starter')
  @ApiOperation({ summary: 'Create the starter panels (events by level, errors by host, exceptions by type) for a scope' })
  createStarterQueries(
    @Body() body: StarterSplunkQueriesDto,
    @UserCtx() ctx: UserContext,
  ) {
    return this.splunk.createStarterQueries(body, ctx.userId, ctx.roles);
  }

  @Post('queries/preview')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Run an unsaved query over the last N minutes: series, totals and candidate split fields' })
  previewQuery(@Body() dto: PreviewSplunkQueryDto, @UserCtx() ctx: UserContext) {
    return this.splunk.previewQuery(dto, ctx.userId, ctx.roles);
  }

  @Patch('queries/:id')
  @ApiResponse({ status: 409, description: 'The panel id is taken on that dashboard for this workload (nothing returned)' })
  updateQuery(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateSplunkQueryDto, @UserCtx() ctx: UserContext) {
    return this.splunk.updateQuery(id, dto, ctx.userId, ctx.roles);
  }

  @Delete('queries/:id')
  @HttpCode(HttpStatus.NO_CONTENT)
  deleteQuery(@Param('id', ParseUUIDPipe) id: string, @UserCtx() ctx: UserContext) {
    return this.splunk.deleteQuery(id, ctx.userId, ctx.roles);
  }
}
