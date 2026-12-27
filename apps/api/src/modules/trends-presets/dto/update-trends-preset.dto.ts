import { PartialType, OmitType } from '@nestjs/swagger';
import { CreateTrendsPresetDto } from './create-trends-preset.dto';

/**
 * Every field of a create, all optional, except `created_for_test_run_id`: the run decides which
 * system and organization own the preset, so moving a preset is a delete and a re-save.
 */
export class UpdateTrendsPresetDto extends PartialType(
  OmitType(CreateTrendsPresetDto, ['created_for_test_run_id'] as const),
) {}
