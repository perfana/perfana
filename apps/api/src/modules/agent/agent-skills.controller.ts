import { Body, Controller, Delete, ForbiddenException, Get, HttpCode, HttpStatus, Param, ParseUUIDPipe, Post, Put, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiQuery, ApiResponse, ApiTags, PartialType } from '@nestjs/swagger';
import { IsBoolean, IsOptional, IsString, MaxLength } from 'class-validator';
import { UserCtx, UserContext } from '../../common/decorators/user-context.decorator';
import { AgentSkillsService, AgentSkillsView, CustomSkillView } from './agent-skills.service';

/** About 10,000 tokens. The built-in skill is about 13,000 characters. */
const MAX_CONTENT = 40_000;

class SaveBuiltinSkillDto {
  @IsString()
  @MaxLength(MAX_CONTENT)
  content!: string;
}

class CreateSkillDto {
  @IsString()
  @MaxLength(80)
  name!: string;

  /** When the agent should use the skill. */
  @IsString()
  @MaxLength(500)
  description!: string;

  @IsString()
  @MaxLength(MAX_CONTENT)
  content!: string;

  @IsOptional()
  @IsBoolean()
  enabled?: boolean;
}

class UpdateSkillDto extends PartialType(CreateSkillDto) {}

/** Skills steer every chat of the organization, so the agent may not write them on a user's behalf. */
function assertNotAgent(ctx: UserContext): void {
  if (ctx.viaAgent) throw new ForbiddenException('The AI agent cannot change its own skills');
}

@ApiTags('agent')
@ApiBearerAuth()
@Controller('agent/skills')
export class AgentSkillsController {
  constructor(private readonly skills: AgentSkillsService) {}

  @Get()
  @ApiOperation({ summary: 'Skills of the AI agent in an organization: the built-in one and its own (organization admins)' })
  @ApiQuery({ name: 'organizationId', required: true })
  async list(@UserCtx() ctx: UserContext, @Query('organizationId', new ParseUUIDPipe()) organizationId: string): Promise<AgentSkillsView> {
    return this.skills.list(organizationId, ctx.userId, ctx.roles);
  }

  @Get(':id/content')
  @ApiOperation({ summary: 'Text of one enabled skill, for the agent to load during a chat (organization members)' })
  @ApiResponse({ status: 404, description: 'Unknown, switched off, or outside your organizations' })
  async content(@UserCtx() ctx: UserContext, @Param('id', new ParseUUIDPipe()) id: string): Promise<{ name: string; content: string }> {
    return this.skills.load(id, ctx.userId, ctx.roles);
  }

  // Before ':id', which would otherwise take "builtin" for an id.
  @Put('builtin')
  @ApiOperation({ summary: "Save the organization's version of the built-in skill (organization admins). Saving Perfana's own text removes that version." })
  @ApiQuery({ name: 'organizationId', required: true })
  async saveBuiltin(
    @UserCtx() ctx: UserContext,
    @Query('organizationId', new ParseUUIDPipe()) organizationId: string,
    @Body() dto: SaveBuiltinSkillDto,
  ): Promise<AgentSkillsView> {
    assertNotAgent(ctx);
    return this.skills.saveBuiltin(organizationId, dto.content, ctx.userId, ctx.roles);
  }

  @Post()
  @ApiOperation({ summary: 'Add a skill to an organization (organization admins)' })
  @ApiQuery({ name: 'organizationId', required: true })
  @ApiResponse({ status: 409, description: 'The organization already has a skill with this name; nothing is created' })
  async create(
    @UserCtx() ctx: UserContext,
    @Query('organizationId', new ParseUUIDPipe()) organizationId: string,
    @Body() dto: CreateSkillDto,
  ): Promise<CustomSkillView> {
    assertNotAgent(ctx);
    return this.skills.create(organizationId, dto, ctx.userId, ctx.roles);
  }

  @Put(':id')
  @ApiOperation({ summary: 'Change a skill, or switch it on or off (organization admins). An absent field keeps its value.' })
  @ApiResponse({ status: 409, description: 'The organization already has a skill with this name; nothing is changed' })
  async update(@UserCtx() ctx: UserContext, @Param('id', new ParseUUIDPipe()) id: string, @Body() dto: UpdateSkillDto): Promise<CustomSkillView> {
    assertNotAgent(ctx);
    return this.skills.updateCustom(id, dto, ctx.userId, ctx.roles);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Delete a skill (organization admins)' })
  async remove(@UserCtx() ctx: UserContext, @Param('id', new ParseUUIDPipe()) id: string): Promise<void> {
    assertNotAgent(ctx);
    return this.skills.remove(id, ctx.userId, ctx.roles);
  }
}
