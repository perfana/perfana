import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiQuery, ApiResponse, ApiTags } from '@nestjs/swagger';
import { UserCtx, UserContext } from '../../common/decorators/user-context.decorator';
import { JiraService } from './jira.service';
import { CreateJiraConfigDto, CreateJiraIssueDto, DraftJiraIssueDto, LinkJiraIssueDto, TestJiraConnectionDto, UpdateJiraConfigDto } from './dto/jira.dto';

@ApiTags('jira')
@ApiBearerAuth()
@Controller('jira')
export class JiraController {
  constructor(private readonly jira: JiraService) {}

  @Get('configs')
  @ApiOperation({ summary: 'List Jira connections in your organizations (token masked)' })
  @ApiQuery({ name: 'organizationId', required: false, description: 'Only connections of this organization (a test run can only use its own)' })
  listConfigs(@UserCtx() ctx: UserContext, @Query('organizationId') organizationId?: string) {
    return this.jira.listConfigs(ctx.userId, ctx.roles, organizationId || undefined);
  }

  @Post('configs')
  @ApiOperation({ summary: 'Create a Jira connection' })
  @ApiResponse({ status: 403, description: 'Missing integration:jira:create in the target organization' })
  createConfig(@Body() dto: CreateJiraConfigDto, @UserCtx() ctx: UserContext) {
    return this.jira.createConfig(dto, ctx.userId, ctx.roles);
  }

  @Post('configs/test-connection')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Test unsaved Jira settings (looks up the project and issue type)' })
  testConnection(@Body() dto: TestJiraConnectionDto, @UserCtx() ctx: UserContext) {
    return this.jira.testConnection(dto, ctx.userId, ctx.roles);
  }

  @Get('configs/:id')
  @ApiOperation({ summary: 'Get a Jira connection (token masked)' })
  getConfig(@Param('id', ParseUUIDPipe) id: string, @UserCtx() ctx: UserContext) {
    return this.jira.getConfig(id, ctx.userId, ctx.roles);
  }

  @Patch('configs/:id')
  @ApiOperation({ summary: 'Update a Jira connection. A token sent back as [MASKED] is left unchanged.' })
  updateConfig(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateJiraConfigDto, @UserCtx() ctx: UserContext) {
    return this.jira.updateConfig(id, dto, ctx.userId, ctx.roles);
  }

  @Delete('configs/:id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Delete a Jira connection. Issues already created stay in Jira and linked to their runs.' })
  deleteConfig(@Param('id', ParseUUIDPipe) id: string, @UserCtx() ctx: UserContext) {
    return this.jira.deleteConfig(id, ctx.userId, ctx.roles);
  }

  @Post('configs/:id/test-connection')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Test a saved Jira connection' })
  testSavedConnection(@Param('id', ParseUUIDPipe) id: string, @UserCtx() ctx: UserContext) {
    return this.jira.testSavedConnection(id, ctx.userId, ctx.roles);
  }

  @Get('configs/:id/create-meta')
  @ApiOperation({ summary: 'Issue types of a project, and the fields Jira requires for the chosen one' })
  @ApiQuery({ name: 'projectKey', required: false, description: "Defaults to the connection's project" })
  @ApiQuery({ name: 'issueTypeId', required: false, description: "Defaults to the connection's issue type" })
  createMeta(
    @Param('id', ParseUUIDPipe) id: string,
    @UserCtx() ctx: UserContext,
    @Query('projectKey') projectKey?: string,
    @Query('issueTypeId') issueTypeId?: string,
  ) {
    return this.jira.createMeta(id, ctx.userId, ctx.roles, projectKey, issueTypeId);
  }

  @Get('test-runs/:id/configs')
  @ApiOperation({ summary: "The Jira connections a test run can use; projectKey is the project of its system, or else the connection's own" })
  @ApiResponse({ status: 403, description: 'Missing test-run:update' })
  listRunConfigs(@Param('id') id: string, @UserCtx() ctx: UserContext) {
    return this.jira.listRunConfigs(id, ctx);
  }

  @Get('test-runs/:id/issues/search')
  @ApiOperation({ summary: "Search the existing issues a test run can be linked to, in the project of its system or else the connection's own" })
  @ApiQuery({ name: 'configId', description: 'The Jira connection to search with' })
  @ApiQuery({ name: 'q', required: false, description: 'A key or the start of one, the address of an issue, or words of its title. Without it: the last changed issues.' })
  @ApiResponse({ status: 400, description: 'An address of another Jira, an issue of another project, or Jira refused the search' })
  searchIssues(@Param('id') id: string, @Query('configId', ParseUUIDPipe) configId: string, @UserCtx() ctx: UserContext, @Query('q') q?: string) {
    return this.jira.searchIssues(id, configId, typeof q === 'string' ? q : '', ctx);
  }

  @Post('test-runs/:id/draft')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Propose a summary and description for an issue about a test run', description: '`:id` is the run uuid or its test_run_id. Nothing is sent to Jira.' })
  draft(@Param('id') id: string, @Body() dto: DraftJiraIssueDto, @UserCtx() ctx: UserContext) {
    return this.jira.draft(id, dto, ctx, process.env.FRONTEND_URL || 'http://localhost:4001');
  }

  @Get('test-runs/:id/issues')
  @ApiOperation({ summary: 'Jira issues created from or linked to a test run, with their current status in Jira' })
  listIssues(@Param('id') id: string, @UserCtx() ctx: UserContext) {
    return this.jira.listIssues(id, ctx);
  }

  @Post('test-runs/:id/issues')
  @ApiOperation({ summary: 'Create a Jira issue from a test run and link it to the run' })
  @ApiResponse({ status: 400, description: 'Jira refused the issue (the reason is in the message), or the connection belongs to another organization' })
  @ApiResponse({ status: 403, description: 'Needs test-run:update; refused for the in-app agent' })
  createIssue(@Param('id') id: string, @Body() dto: CreateJiraIssueDto, @UserCtx() ctx: UserContext) {
    return this.jira.createIssue(id, dto, ctx);
  }

  @Post('test-runs/:id/issues/link')
  @ApiOperation({ summary: 'Link a test run to an existing Jira issue and place a comment about the run on it' })
  @ApiResponse({ status: 400, description: 'The issue is outside the default project of the connection, Jira does not know it or refused the comment, or the connection belongs to another organization' })
  @ApiResponse({ status: 403, description: 'Needs test-run:update; refused for the in-app agent' })
  @ApiResponse({ status: 409, description: 'The run is already linked to this issue and no report was given; nothing was sent' })
  linkIssue(@Param('id') id: string, @Body() dto: LinkJiraIssueDto, @UserCtx() ctx: UserContext) {
    return this.jira.linkIssue(id, dto, ctx);
  }
}
