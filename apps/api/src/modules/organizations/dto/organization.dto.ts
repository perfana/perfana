import { IsNotEmpty, IsString, IsOptional, MaxLength, IsIn, IsArray, ArrayMaxSize, Matches } from 'class-validator';
import { REPORT_LANGUAGES, type ReportLanguage } from '@perfana/shared';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class CreateOrganizationDto {
  @ApiProperty({ description: 'Organization name', example: 'Acme Corp' })
  @IsNotEmpty()
  @IsString()
  @MaxLength(255)
  name!: string;

  @ApiPropertyOptional({ description: 'Organization description' })
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  description?: string;

  @ApiPropertyOptional({ description: 'Default language of generated reports', enum: REPORT_LANGUAGES, example: 'en' })
  @IsOptional()
  @IsIn(REPORT_LANGUAGES)
  report_language?: ReportLanguage;
}

export class UpdateOrganizationDto {
  @ApiPropertyOptional({ description: 'Organization name', example: 'Acme Corp' })
  @IsOptional()
  @IsString()
  @MaxLength(255)
  name?: string;

  @ApiPropertyOptional({ description: 'Organization description' })
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  description?: string;

  @ApiPropertyOptional({ description: 'Default language of generated reports', enum: REPORT_LANGUAGES, example: 'en' })
  @IsOptional()
  @IsIn(REPORT_LANGUAGES)
  report_language?: ReportLanguage;

  @ApiPropertyOptional({
    description:
      'Alert labels that name the system under test, in order: the first one an alert carries is used. ' +
      'null or [] restores the defaults (system_under_test, systemUnderTest).',
    type: [String],
    nullable: true,
    example: ['system_under_test', 'job'],
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(10)
  @IsString({ each: true })
  @MaxLength(255, { each: true })
  @Matches(/^\S+$/, { each: true, message: 'Alert label names cannot be empty or contain spaces' })
  alert_system_labels?: string[] | null;

  @ApiPropertyOptional({
    description:
      'Alert labels that name the test environment, in order: the first one an alert carries is used. ' +
      'null or [] restores the defaults (test_environment, testEnvironment).',
    type: [String],
    nullable: true,
    example: ['test_environment', 'namespace'],
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(10)
  @IsString({ each: true })
  @MaxLength(255, { each: true })
  @Matches(/^\S+$/, { each: true, message: 'Alert label names cannot be empty or contain spaces' })
  alert_environment_labels?: string[] | null;
}
