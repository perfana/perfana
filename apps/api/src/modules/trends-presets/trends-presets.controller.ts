import {
  Controller,
  Get,
  Post,
  Patch,
  Body,
  Param,
  Delete,
  Query,
  HttpCode,
  HttpStatus,
  ForbiddenException,
} from '@nestjs/common';
import {
  ApiTags,
  ApiOperation,
  ApiResponse,
  ApiBearerAuth,
  ApiParam,
  ApiQuery
} from '@nestjs/swagger';
import { TrendsPresetsService } from './trends-presets.service';
import { CreateTrendsPresetDto, PresetType } from './dto/create-trends-preset.dto';
import { UpdateTrendsPresetDto } from './dto/update-trends-preset.dto';
import { TrendsPresetResponseDto } from './dto/trends-preset-response.dto';
import { UserCtx, UserContext, authorKindOf } from '../../common/decorators/user-context.decorator';
import { AuthorizationService } from '../../common/services/authorization.service';
import { withOrgFilter } from '../../common/utils/with-org-filter';

@ApiTags('Trends Presets')
@ApiBearerAuth()
@Controller('trends-presets')
export class TrendsPresetsController {
  constructor(
    private readonly trendsPresetsService: TrendsPresetsService,
    private readonly authzService: AuthorizationService,
  ) {}

  /**
   * The caller's accessible organizations, or `null` for a global admin. The service needs the
   * list, not just the admin flag: a global preset is shared within its organization only.
   */
  private resolveOrgScope(ctx: UserContext): Promise<string[] | null> {
    return withOrgFilter(ctx.userId, ctx.roles, this.authzService);
  }

  @Post()
  @ApiOperation({
    summary: 'Create a new trends filter preset',
    description: 'Save a trends filter configuration as a named preset that can be reused'
  })
  @ApiResponse({
    status: 201,
    description: 'Trends preset created successfully',
    type: TrendsPresetResponseDto
  })
  @ApiResponse({
    status: 400,
    description: 'Invalid input data'
  })
  @ApiResponse({
    status: 401,
    description: 'Unauthorized'
  })
  async create(
    @Body() createTrendsPresetDto: CreateTrendsPresetDto,
    @UserCtx() ctx: UserContext
  ): Promise<TrendsPresetResponseDto> {
    const orgIds = await this.resolveOrgScope(ctx);
    return this.trendsPresetsService.create(createTrendsPresetDto, ctx.userId, orgIds, authorKindOf(ctx));
  }

  @Get()
  @ApiOperation({
    summary: 'Get all trends filter presets',
    description: 'Retrieve all trends presets accessible to the current user, always scoped to their organizations. If testRunId is provided, specific presets are filtered to only show those for that test run. Global admins see all presets.'
  })
  @ApiQuery({
    name: 'testRunId',
    description: 'Optional test run ID to filter test run-specific presets',
    required: false,
    example: 'MyApp-prod-loadTest-00042'
  })
  @ApiQuery({
    name: 'metricsSourceId',
    description: 'Optional metrics source ID to filter presets',
    required: false,
  })
  @ApiResponse({
    status: 200,
    description: 'Trends presets retrieved successfully',
    type: [TrendsPresetResponseDto]
  })
  @ApiResponse({
    status: 401,
    description: 'Unauthorized'
  })
  async findAll(
    @UserCtx() ctx: UserContext,
    @Query('testRunId') testRunId?: string,
    @Query('metricsSourceId') metricsSourceId?: string,
  ): Promise<TrendsPresetResponseDto[]> {
    const orgIds = await this.resolveOrgScope(ctx);
    return this.trendsPresetsService.findAll(ctx.userId, orgIds, testRunId, metricsSourceId);
  }

  @Get(':id')
  @ApiOperation({
    summary: 'Get a specific trends filter preset',
    description: 'Retrieve a single trends preset by ID. User must own the preset, it must be global within one of their organizations, or user must be a global admin.'
  })
  @ApiParam({
    name: 'id',
    description: 'UUID of the trends preset',
    example: '550e8400-e29b-41d4-a716-446655440000'
  })
  @ApiResponse({
    status: 200,
    description: 'Trends preset retrieved successfully',
    type: TrendsPresetResponseDto
  })
  @ApiResponse({
    status: 403,
    description: 'Forbidden - access denied to this preset'
  })
  @ApiResponse({
    status: 404,
    description: 'Trends preset not found'
  })
  @ApiResponse({
    status: 401,
    description: 'Unauthorized'
  })
  async findOne(
    @Param('id') id: string,
    @UserCtx() ctx: UserContext
  ): Promise<TrendsPresetResponseDto> {
    const orgIds = await this.resolveOrgScope(ctx);
    return this.trendsPresetsService.findOne(id, ctx.userId, orgIds);
  }

  @Patch(':id')
  @ApiOperation({
    summary: 'Update a trends filter preset',
    description:
      'Update an existing trends preset. Only owner or global admin can update. `created_for_test_run_id` is not updatable: a preset belongs to the system under test it was saved from. The time range is replaced as a whole: send `time_range_unit` with its values, or `time_range_unit: null` to clear it.'
  })
  @ApiParam({
    name: 'id',
    description: 'UUID of the trends preset',
    example: '550e8400-e29b-41d4-a716-446655440000'
  })
  @ApiResponse({
    status: 200,
    description: 'Trends preset updated successfully',
    type: TrendsPresetResponseDto
  })
  @ApiResponse({
    status: 400,
    description: 'Invalid request body'
  })
  @ApiResponse({
    status: 403,
    description: 'Forbidden - can only update own presets (unless global admin)'
  })
  @ApiResponse({
    status: 404,
    description: 'Trends preset not found'
  })
  @ApiResponse({
    status: 401,
    description: 'Unauthorized'
  })
  async update(
    @Param('id') id: string,
    @Body() updateTrendsPresetDto: UpdateTrendsPresetDto,
    @UserCtx() ctx: UserContext
  ): Promise<TrendsPresetResponseDto> {
    // The agent and API keys save run-only drafts (see create); widening one is a person's decision.
    if (
      authorKindOf(ctx) === 'agent' &&
      (updateTrendsPresetDto.is_global === true || updateTrendsPresetDto.preset_type === PresetType.GENERIC)
    ) {
      throw new ForbiddenException('The Perfana agent and API keys cannot make a preset global: a person widens it');
    }
    const orgIds = await this.resolveOrgScope(ctx);
    return this.trendsPresetsService.update(id, updateTrendsPresetDto, ctx.userId, orgIds);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: 'Delete a trends filter preset',
    description: 'Delete an existing trends preset. Only owner or global admin can delete.'
  })
  @ApiParam({
    name: 'id',
    description: 'UUID of the trends preset',
    example: '550e8400-e29b-41d4-a716-446655440000'
  })
  @ApiResponse({
    status: 204,
    description: 'Trends preset deleted successfully'
  })
  @ApiResponse({
    status: 403,
    description: 'Forbidden - can only delete own presets (unless global admin)'
  })
  @ApiResponse({
    status: 404,
    description: 'Trends preset not found'
  })
  @ApiResponse({
    status: 401,
    description: 'Unauthorized'
  })
  async remove(
    @Param('id') id: string,
    @UserCtx() ctx: UserContext
  ): Promise<void> {
    const orgIds = await this.resolveOrgScope(ctx);
    return this.trendsPresetsService.remove(id, ctx.userId, orgIds);
  }
}
