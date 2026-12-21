import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsDateString,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Matches,
  Min,
  Max,
} from 'class-validator';

/** One week. A planned duration is an int4 column downstream; this keeps a typo out of it. */
export const MAX_PLANNED_DURATION_SECONDS = 7 * 24 * 60 * 60;

/**
 * Body of `POST /test-runs/manual`: a test that runs without perfana-cli, created from the UI.
 * Without `startTime` and `endTime` the run starts now. With both, it is recorded as that window
 * (a finished test that ran earlier). Tags are required because grafana-sync's auto-config only
 * configures runs that carry tags (or an additional-monitoring entry with tags).
 */
export class ManualTestRunDto {
  @ApiProperty({ description: 'System under test name (created if it does not exist yet)', example: 'PaymentService' })
  @IsString()
  @Length(1, 255)
  @Matches(/^[a-zA-Z0-9._-]+$/, { message: 'System under test name must contain only alphanumeric characters, dots, hyphens, and underscores' })
  systemUnderTest!: string;

  @ApiProperty({ description: 'Test environment (created if it does not exist yet)', example: 'acceptance' })
  @IsString()
  @Length(1, 255)
  @Matches(/^[a-zA-Z0-9._-]+$/, { message: 'Test environment must contain only alphanumeric characters, dots, hyphens, and underscores' })
  testEnvironment!: string;

  @ApiProperty({ description: 'Workload (created if it does not exist yet)', example: 'loadTest' })
  @IsString()
  @Length(1, 255)
  @Matches(/^[a-zA-Z0-9._-]+$/, { message: 'Workload must contain only alphanumeric characters, dots, hyphens, and underscores' })
  workload!: string;

  @ApiProperty({
    description: 'Tags that choose the profiles, dashboards and SLOs auto-config applies to this run (1 to 50)',
    type: [String],
    example: ['checkout'],
  })
  @IsArray()
  @ArrayMinSize(1, { message: 'At least one tag is required, so auto-config has a profile to apply' })
  @ArrayMaxSize(50, { message: 'Maximum 50 tags allowed' })
  @IsString({ each: true })
  @Length(1, 100, { each: true, message: 'Each tag must be between 1 and 100 characters' })
  @Matches(/\S/, { each: true, message: 'A tag must not be blank' })
  tags!: string[];

  @ApiPropertyOptional({
    description: 'Planned test duration in seconds. Required unless startTime and endTime are given; the window is then the duration.',
    example: 1800,
  })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(MAX_PLANNED_DURATION_SECONDS)
  plannedDuration?: number;

  @ApiPropertyOptional({
    description: 'When the test started (ISO 8601). Give it with endTime; leave both out to start the run now.',
    example: '2026-12-08T09:00:00Z',
  })
  @IsOptional()
  @IsDateString()
  startTime?: string;

  @ApiPropertyOptional({
    description: 'When the test ended (ISO 8601), not in the future. Give it with startTime; leave both out to start the run now.',
    example: '2026-12-08T09:30:00Z',
  })
  @IsOptional()
  @IsDateString()
  endTime?: string;

  @ApiPropertyOptional({ description: 'Application version', example: '1.2.3' })
  @IsOptional()
  @IsString()
  @Length(1, 100)
  @Matches(/^[a-zA-Z0-9._-]+$/, { message: 'Version must contain only alphanumeric characters, dots, hyphens, and underscores' })
  version?: string;

  @ApiPropertyOptional({ description: 'Organization to create the run in; defaults to the caller\'s own' })
  @IsOptional()
  @IsUUID()
  organizationId?: string;
}
