import { BadRequestException, Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiQuery, ApiResponse, ApiTags } from '@nestjs/swagger';
import { FIELD_NAME_RE, type EsMatcher } from '@perfana/shared/services/elasticsearch/client';
import { UserCtx, UserContext } from '../../common/decorators/user-context.decorator';
import { ElasticsearchService } from './elasticsearch.service';
import {
  CopyElasticsearchMappingsDto,
  CreateElasticsearchConfigDto,
  CreateElasticsearchQueryDto,
  CreateElasticsearchMappingDto,
  PreviewElasticsearchQueryDto,
  StarterElasticsearchQueriesDto,
  TestElasticsearchConnectionDto,
  UpdateElasticsearchConfigDto,
  UpdateElasticsearchQueryDto,
} from './dto/elasticsearch.dto';

/** Look-back hours, clamped: part of the per-process cache key. */
const clampHours = (hours?: string): number => {
  const h = Math.floor(Number(hours));
  return Number.isFinite(h) && h > 0 ? Math.min(h, 720) : 24;
};

@ApiTags('elasticsearch')
@ApiBearerAuth()
@Controller('elasticsearch')
export class ElasticsearchController {
  constructor(private readonly es: ElasticsearchService) {}

  // --- connections -----------------------------------------------------------

  @Get('configs')
  @ApiOperation({ summary: 'List Elasticsearch connections (a Elasticsearch datasource on a Grafana instance) in your organizations' })
  listConfigs(@UserCtx() ctx: UserContext) {
    return this.es.listConfigs(ctx.userId, ctx.roles);
  }

  @Get('datasources')
  @ApiOperation({ summary: 'Elasticsearch datasources on a Grafana instance (read through the instance\'s own credentials)' })
  listDatasources(@Query('grafanaInstanceId', ParseUUIDPipe) grafanaInstanceId: string, @UserCtx() ctx: UserContext) {
    return this.es.listDatasources(grafanaInstanceId, ctx.userId, ctx.roles);
  }

  @Post('configs')
  @ApiOperation({ summary: 'Create a Elasticsearch connection' })
  @ApiResponse({ status: 403, description: 'Missing integration:elasticsearch:create in the Grafana instance\'s organization' })
  @ApiResponse({ status: 409, description: 'That datasource is already connected for the instance (nothing returned)' })
  createConfig(@Body() dto: CreateElasticsearchConfigDto, @UserCtx() ctx: UserContext) {
    return this.es.createConfig(dto, ctx.userId, ctx.roles);
  }

  @Post('configs/test-connection')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Test an unsaved connection: list Elasticsearch fields for the last hour through the datasource' })
  testConnection(@Body() dto: TestElasticsearchConnectionDto, @UserCtx() ctx: UserContext) {
    return this.es.testConnection(dto, ctx.userId, ctx.roles);
  }

  @Get('configs/:id')
  getConfig(@Param('id', ParseUUIDPipe) id: string, @UserCtx() ctx: UserContext) {
    return this.es.getConfig(id, ctx.userId, ctx.roles);
  }

  @Patch('configs/:id')
  updateConfig(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateElasticsearchConfigDto, @UserCtx() ctx: UserContext) {
    return this.es.updateConfig(id, dto, ctx.userId, ctx.roles);
  }

  @Delete('configs/:id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Delete a Elasticsearch connection and every mapping and panel that uses it' })
  deleteConfig(@Param('id', ParseUUIDPipe) id: string, @UserCtx() ctx: UserContext) {
    return this.es.deleteConfig(id, ctx.userId, ctx.roles);
  }

  @Post('configs/:id/test-connection')
  @HttpCode(HttpStatus.OK)
  testSavedConnection(@Param('id', ParseUUIDPipe) id: string, @UserCtx() ctx: UserContext) {
    return this.es.testSavedConnection(id, ctx.userId, ctx.roles);
  }

  @Get('configs/:id/fields')
  @ApiOperation({ summary: 'Field names of the newest documents in the look-back window (cached 10 min)' })
  @ApiQuery({ name: 'hours', required: false, description: 'Look-back window, default 24' })
  @ApiQuery({ name: 'refresh', required: false, type: Boolean })
  listFields(@Param('id', ParseUUIDPipe) id: string, @UserCtx() ctx: UserContext, @Query('hours') hours?: string, @Query('refresh') refresh?: string) {
    return this.es.listFields(id, ctx.userId, ctx.roles, clampHours(hours), refresh === 'true');
  }

  @Get('configs/:id/fields/:field/values')
  @ApiOperation({ summary: 'Values of a keyword field, optionally narrowed by matchers already chosen (cached 10 min)' })
  @ApiQuery({ name: 'matchers', required: false, description: 'JSON array of {field, op, value}' })
  listFieldValues(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('field') field: string,
    @UserCtx() ctx: UserContext,
    @Query('hours') hours?: string,
    @Query('matchers') matchers?: string,
  ) {
    if (!FIELD_NAME_RE.test(field) || field.length > 255) throw new BadRequestException('field must be an Elasticsearch field name');
    let parsed: EsMatcher[] | undefined;
    if (matchers) {
      try {
        parsed = JSON.parse(matchers) as EsMatcher[];
      } catch {
        throw new BadRequestException('matchers must be a JSON array');
      }
      if (!Array.isArray(parsed)) throw new BadRequestException('matchers must be a JSON array');
    }
    return this.es.listFieldValues(id, field, ctx.userId, ctx.roles, clampHours(hours), parsed);
  }

  // --- stream mappings -------------------------------------------------------

  @Get('streams/mappings')
  @ApiOperation({ summary: 'Mappings for a system; with environment (+ workload), exactly those a run in that scope uses' })
  listMappings(
    @Query('systemId', ParseUUIDPipe) systemId: string,
    @UserCtx() ctx: UserContext,
    @Query('environment') environment?: string,
    @Query('workload') workload?: string,
  ) {
    return this.es.listMappings(systemId, ctx.userId, ctx.roles, environment || undefined, workload || undefined);
  }

  @Post('streams/mappings')
  @ApiResponse({ status: 409, description: 'These documents are already mapped at that level (nothing returned)' })
  createMapping(@Body() dto: CreateElasticsearchMappingDto, @UserCtx() ctx: UserContext) {
    return this.es.createMapping(dto, ctx.userId, ctx.roles);
  }

  @Post('streams/mappings/copy')
  @HttpCode(HttpStatus.OK)
  copyMappings(@Body() dto: CopyElasticsearchMappingsDto, @UserCtx() ctx: UserContext) {
    return this.es.copyMappings(dto, ctx.userId, ctx.roles);
  }

  @Delete('streams/mappings/:id')
  @HttpCode(HttpStatus.NO_CONTENT)
  deleteMapping(@Param('id', ParseUUIDPipe) id: string, @UserCtx() ctx: UserContext) {
    return this.es.deleteMapping(id, ctx.userId, ctx.roles);
  }

  // --- test run --------------------------------------------------------------

  @Get('runs/:testRunId/panel-links')
  @ApiOperation({ summary: "Each Elasticsearch panel's Grafana Explore link narrowed to one application (the card's application tab)" })
  @ApiQuery({ name: 'service', required: true, description: "A value of the connection's service field, or '(none)' for the lines without it" })
  runPanelLinks(@Param('testRunId') testRunId: string, @Query('service') service: string, @UserCtx() ctx: UserContext) {
    if (typeof service !== 'string' || service.length === 0 || service.length > 255) throw new BadRequestException('service must be 1-255 characters');
    return this.es.runPanelLinks(testRunId, service, ctx.userId, ctx.roles);
  }

  @Get('runs/:testRunId/summary')
  @ApiOperation({ summary: 'What the test run page Elasticsearch card shows: streams, panel totals, error rate vs baseline, top patterns and error lines' })
  @ApiQuery({
    name: 'baseline', required: false,
    description: "What to compare with: 'control-group', or a test run id of the same workload. Absent: the control group, else the 5 previous completed runs.",
  })
  runSummary(@Param('testRunId') testRunId: string, @UserCtx() ctx: UserContext, @Query('baseline') baseline?: string) {
    if (baseline !== undefined && (baseline.length === 0 || baseline.length > 255)) throw new BadRequestException('baseline must be 1-255 characters');
    return this.es.runSummary(testRunId, ctx.userId, ctx.roles, baseline);
  }

  // --- panels ----------------------------------------------------------------

  // Declared before any `queries/:id` route so the literal segment wins.
  @Get('queries/panel-titles')
  @ApiOperation({ summary: 'Distinct Elasticsearch panel titles in your organizations, plus the starter panels — what a profile SLO on every Elasticsearch dashboard can target' })
  listPanelTitles(@UserCtx() ctx: UserContext) {
    return this.es.listPanelTitles(ctx.userId, ctx.roles);
  }

  @Get('queries')
  listQueries(
    @Query('systemId', ParseUUIDPipe) systemUnderTestId: string,
    @Query('environment') testEnvironment: string,
    @Query('workload') workload: string,
    @UserCtx() ctx: UserContext,
  ) {
    return this.es.listQueries({ systemUnderTestId, testEnvironment, workload }, ctx.userId, ctx.roles);
  }

  @Post('queries')
  @ApiResponse({ status: 409, description: 'The panel id is taken on that dashboard for this workload (nothing returned)' })
  createQuery(@Body() dto: CreateElasticsearchQueryDto, @UserCtx() ctx: UserContext) {
    return this.es.createQuery(dto, ctx.userId, ctx.roles);
  }

  @Post('queries/starter')
  @ApiOperation({ summary: 'Create the starter panels (lines by level, error lines, log volume and error rate by service) for a scope' })
  createStarterQueries(@Body() body: StarterElasticsearchQueriesDto, @UserCtx() ctx: UserContext) {
    return this.es.createStarterQueries(body, ctx.userId, ctx.roles);
  }

  @Post('queries/preview')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Run an unsaved panel over the last N minutes: series, totals, the Lucene queries sent and the field names' })
  previewQuery(@Body() dto: PreviewElasticsearchQueryDto, @UserCtx() ctx: UserContext) {
    return this.es.previewQuery(dto, ctx.userId, ctx.roles);
  }

  @Patch('queries/:id')
  @ApiResponse({ status: 409, description: 'The panel id is taken on that dashboard for this workload (nothing returned)' })
  updateQuery(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateElasticsearchQueryDto, @UserCtx() ctx: UserContext) {
    return this.es.updateQuery(id, dto, ctx.userId, ctx.roles);
  }

  @Delete('queries/:id')
  @HttpCode(HttpStatus.NO_CONTENT)
  deleteQuery(@Param('id', ParseUUIDPipe) id: string, @UserCtx() ctx: UserContext) {
    return this.es.deleteQuery(id, ctx.userId, ctx.roles);
  }
}
