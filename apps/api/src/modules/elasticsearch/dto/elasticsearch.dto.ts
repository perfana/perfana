import { ApiProperty, ApiPropertyOptional, PartialType, OmitType } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsIn, IsInt, IsNotEmpty, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min, ValidateNested,
} from 'class-validator';
import { ES_MATCHER_OPS, FIELD_NAME_RE, type EsMatcherOp } from '@perfana/shared/services/elasticsearch/client';

export class CreateElasticsearchConfigDto {
  @ApiProperty() @IsString() @IsNotEmpty() @MaxLength(255)
  label!: string;

  @ApiProperty({ description: 'The Grafana instance Perfana queries Elasticsearch through (its credentials are used)' })
  @IsUUID()
  grafanaInstanceId!: string;

  @ApiProperty({ description: 'Uid of the Elasticsearch datasource on that Grafana instance' })
  @IsString() @IsNotEmpty() @MaxLength(255) @Matches(/^[\w.-]+$/)
  datasourceUid!: string;

  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(255)
  datasourceName?: string | null;

  @ApiPropertyOptional({ description: 'Keyword field holding a document\'s log level', default: 'level' })
  @IsOptional() @IsString() @Matches(FIELD_NAME_RE) @MaxLength(255)
  levelField?: string;

  @ApiPropertyOptional({ description: 'Keyword field that names an application, for the per-application view', default: 'service' })
  @IsOptional() @IsString() @Matches(FIELD_NAME_RE) @MaxLength(255)
  serviceField?: string;

  @ApiPropertyOptional({ description: 'Field holding the log line', default: 'message' })
  @IsOptional() @IsString() @Matches(FIELD_NAME_RE) @MaxLength(255)
  messageField?: string;

  @ApiPropertyOptional({ description: 'Date field the date histogram buckets on', default: '@timestamp' })
  @IsOptional() @IsString() @Matches(FIELD_NAME_RE) @MaxLength(255)
  timeField?: string;

  @ApiPropertyOptional({ default: 2 }) @IsOptional() @IsInt() @Min(1) @Max(20)
  maxConcurrentQueries?: number;
}

export class UpdateElasticsearchConfigDto extends PartialType(OmitType(CreateElasticsearchConfigDto, ['grafanaInstanceId'] as const)) {}

export class TestElasticsearchConnectionDto {
  @ApiProperty() @IsUUID() grafanaInstanceId!: string;
  @ApiProperty() @IsString() @IsNotEmpty() @MaxLength(255) @Matches(/^[\w.-]+$/) datasourceUid!: string;

  @ApiPropertyOptional({ description: 'The level field to check (default level)' })
  @IsOptional() @IsString() @Matches(FIELD_NAME_RE) @MaxLength(255)
  levelField?: string;

  @ApiPropertyOptional({ description: 'The service field, used to pick documents for the level check (default service)' })
  @IsOptional() @IsString() @Matches(FIELD_NAME_RE) @MaxLength(255)
  serviceField?: string;

  @ApiPropertyOptional({ description: 'The date field (default @timestamp)' })
  @IsOptional() @IsString() @Matches(FIELD_NAME_RE) @MaxLength(255)
  timeField?: string;
}

export class ElasticsearchMatcherDto {
  @ApiProperty({ example: 'service' }) @IsString() @Matches(FIELD_NAME_RE) @MaxLength(255)
  field!: string;

  @ApiProperty({ enum: ES_MATCHER_OPS }) @IsIn(ES_MATCHER_OPS as unknown as string[])
  op!: EsMatcherOp;

  @ApiProperty({ example: 'checkout' }) @IsString() @MaxLength(500)
  value!: string;
}

const LEVELS = ['sut', 'environment', 'workload'] as const;

export class CreateElasticsearchMappingDto {
  @ApiProperty() @IsUUID() elasticsearchConfigId!: string;
  @ApiProperty() @IsUUID() systemUnderTestId!: string;

  @ApiProperty({ enum: LEVELS }) @IsIn(LEVELS)
  level!: (typeof LEVELS)[number];

  @ApiPropertyOptional({ description: 'Required for level environment and workload' })
  @IsOptional() @IsString() @MaxLength(255)
  testEnvironment?: string | null;

  @ApiPropertyOptional({ description: 'Required for level workload' })
  @IsOptional() @IsString() @MaxLength(255)
  workload?: string | null;

  @ApiProperty({ type: [ElasticsearchMatcherDto], description: 'Field matchers, AND-ed into one Lucene filter' })
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(20) @ValidateNested({ each: true }) @Type(() => ElasticsearchMatcherDto)
  matchers!: ElasticsearchMatcherDto[];

  @ApiPropertyOptional({ type: [String], description: 'Perfana tags a panel can target with $entities[tag]' })
  @IsOptional() @IsArray() @ArrayMaxSize(20) @IsString({ each: true }) @MaxLength(50, { each: true })
  labels?: string[];
}

export class CopyElasticsearchMappingsDto {
  @ApiProperty({ type: [String] }) @IsArray() @ArrayMaxSize(500) @IsUUID('all', { each: true })
  mappingIds!: string[];

  @ApiProperty() @IsString() @IsNotEmpty() @MaxLength(255) targetEnvironment!: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @IsNotEmpty() @MaxLength(255) targetWorkload?: string;
}

export class CreateElasticsearchQueryDto {
  @ApiProperty() @IsUUID() elasticsearchConfigId!: string;
  @ApiProperty() @IsUUID() systemUnderTestId!: string;
  @ApiProperty() @IsString() @IsNotEmpty() @MaxLength(255) testEnvironment!: string;
  @ApiProperty() @IsString() @IsNotEmpty() @MaxLength(255) workload!: string;

  @ApiPropertyOptional({ default: 'Elasticsearch logs' }) @IsOptional() @IsString() @MaxLength(255)
  dashboardLabel?: string;

  @ApiProperty() @IsString() @IsNotEmpty() @MaxLength(500) panelTitle!: string;

  @ApiPropertyOptional({ description: 'Assigned automatically when omitted' }) @IsOptional() @IsInt() @Min(1)
  panelId?: number;

  @ApiProperty({ description: '$entities plus an optional Lucene filter, e.g. `$entities level:ERROR`. Perfana adds the aggregation and date histogram.' })
  @IsString() @IsNotEmpty() @MaxLength(4000)
  query!: string;

  @ApiPropertyOptional({ description: 'Keyword field to split series on' }) @IsOptional() @IsString() @Matches(FIELD_NAME_RE) @MaxLength(255)
  splitBy?: string | null;

  @ApiPropertyOptional({ default: 'count', example: 'p95(duration_ms)' }) @IsOptional() @IsString() @MaxLength(255)
  aggregation?: string;

  @ApiPropertyOptional({ default: 'short' }) @IsOptional() @IsString() @MaxLength(50)
  metricUnit?: string;

  @ApiPropertyOptional({ default: 20 }) @IsOptional() @IsInt() @Min(1) @Max(100)
  maxSeries?: number;

  @ApiPropertyOptional({ default: true }) @IsOptional() @IsBoolean()
  enabled?: boolean;
}

export class UpdateElasticsearchQueryDto extends PartialType(
  // dashboardLabel is fixed at create: it is hashed into the artificial dashboard's id.
  OmitType(CreateElasticsearchQueryDto, ['elasticsearchConfigId', 'systemUnderTestId', 'testEnvironment', 'workload', 'dashboardLabel'] as const),
) {}

export class PreviewElasticsearchQueryDto {
  @ApiProperty() @IsUUID() elasticsearchConfigId!: string;
  @ApiProperty() @IsUUID() systemUnderTestId!: string;
  @ApiProperty() @IsString() @IsNotEmpty() testEnvironment!: string;
  @ApiProperty() @IsString() @IsNotEmpty() workload!: string;
  @ApiProperty() @IsString() @IsNotEmpty() @MaxLength(4000) query!: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @Matches(FIELD_NAME_RE) splitBy?: string | null;
  @ApiPropertyOptional() @IsOptional() @IsString() aggregation?: string;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(1) @Max(100) maxSeries?: number;
  @ApiPropertyOptional({ description: 'Minutes back from now, default 60' }) @IsOptional() @IsInt() @Min(5) @Max(1440)
  minutes?: number;
}

export class StarterElasticsearchQueriesDto {
  @ApiProperty() @IsUUID() elasticsearchConfigId!: string;
  @ApiProperty() @IsUUID() systemUnderTestId!: string;
  @ApiProperty() @IsString() @IsNotEmpty() @MaxLength(255) testEnvironment!: string;
  @ApiProperty() @IsString() @IsNotEmpty() @MaxLength(255) workload!: string;

  @ApiPropertyOptional({ description: 'Field that names a service in these documents; defaults to the connection\'s service field' })
  @IsOptional() @IsString() @Matches(FIELD_NAME_RE) @MaxLength(255)
  serviceField?: string;
}
