import { IsNotEmpty, IsString, IsOptional, MaxLength, IsIn } from 'class-validator';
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
}
