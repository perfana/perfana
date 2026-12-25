import { ApiProperty, ApiPropertyOptional, OmitType, PartialType, PickType } from '@nestjs/swagger';
import { ArrayUnique, IsArray, IsBoolean, IsIn, IsNotEmpty, IsObject, IsOptional, IsString, IsUrl, IsUUID, Matches, MaxLength } from 'class-validator';
import { ISSUE_SECTIONS, IssueSection, JIRA_SUMMARY_LIMIT, JIRA_TEXT_LIMIT } from '../issue-content';

const DEPLOYMENTS = ['cloud', 'datacenter'] as const;
const URL_RULE = { protocols: ['http', 'https'], require_protocol: true, require_tld: false };
const PROJECT_KEY = /^[A-Za-z][A-Za-z0-9_]*$/;
const PROJECT_KEY_MESSAGE = { message: 'projectKey must be a Jira project key, e.g. PERF' };

export class CreateJiraConfigDto {
  @ApiProperty() @IsString() @IsNotEmpty() @MaxLength(255)
  label!: string;

  @ApiProperty({ description: 'Cloud: https://<site>.atlassian.net. Data Center: the base URL including any context path.', example: 'https://acme.atlassian.net' })
  @IsUrl(URL_RULE) @MaxLength(500)
  baseUrl!: string;

  @ApiProperty({ enum: DEPLOYMENTS }) @IsIn(DEPLOYMENTS)
  deployment!: (typeof DEPLOYMENTS)[number];

  @ApiPropertyOptional({ description: 'Cloud only, for a token with scopes (a service account): the site\'s cloud id. Requests then go through api.atlassian.com.' })
  @IsOptional() @Matches(/^[A-Za-z0-9-]*$/, { message: 'cloudId must be the id of your Atlassian site' }) @MaxLength(64)
  cloudId?: string | null;

  @ApiPropertyOptional({ description: 'Atlassian account email (Cloud only; optional with a cloudId)' })
  @IsOptional() @IsString() @MaxLength(255)
  username?: string | null;

  @ApiProperty({ description: 'Cloud API token, or Data Center personal access token (Jira 8.14+)' })
  @IsString() @IsNotEmpty() @MaxLength(2000)
  apiToken!: string;

  @ApiProperty({ example: 'PERF' }) @IsString() @Matches(PROJECT_KEY, PROJECT_KEY_MESSAGE) @MaxLength(255)
  projectKey!: string;

  @ApiProperty({ example: 'Bug', description: 'Name of the default issue type' }) @IsString() @IsNotEmpty() @MaxLength(255)
  issueType!: string;

  @ApiPropertyOptional({ default: false }) @IsOptional() @IsBoolean()
  useProxy?: boolean;

  @ApiPropertyOptional() @IsOptional() @IsUUID()
  organizationId?: string;
}

export class UpdateJiraConfigDto extends PartialType(OmitType(CreateJiraConfigDto, ['organizationId'] as const)) {}

export class TestJiraConnectionDto extends OmitType(CreateJiraConfigDto, ['label'] as const) {}

export class DraftJiraIssueDto {
  @ApiProperty({ enum: ISSUE_SECTIONS, isArray: true, description: 'What to put in the description besides the run itself' })
  @IsArray() @ArrayUnique() @IsIn(ISSUE_SECTIONS, { each: true })
  include!: IssueSection[];

  @ApiPropertyOptional({ description: 'A published investigation on this run to build the issue from' })
  @IsOptional() @IsUUID()
  storyId?: string;

  @ApiPropertyOptional({ description: 'A generated report of this run to use as the description instead of the sections in `include`' })
  @IsOptional() @IsUUID()
  reportId?: string;

  @ApiPropertyOptional({ description: 'Write a comment for an existing issue: it opens with the result of the run, and lists passed SLOs too' })
  @IsOptional() @IsBoolean()
  asComment?: boolean;
}

export class CreateJiraIssueDto {
  @ApiProperty() @IsUUID()
  configId!: string;

  @ApiProperty() @IsString() @Matches(PROJECT_KEY, PROJECT_KEY_MESSAGE) @MaxLength(255)
  projectKey!: string;

  @ApiProperty({ description: 'Id of the issue type, from create-meta' }) @IsString() @Matches(/^\d+$/, { message: 'issueTypeId must be numeric' }) @MaxLength(32)
  issueTypeId!: string;

  @ApiProperty({ maxLength: JIRA_SUMMARY_LIMIT }) @IsString() @IsNotEmpty() @MaxLength(JIRA_SUMMARY_LIMIT)
  summary!: string;

  @ApiProperty({ description: 'Jira wiki markup' }) @IsString() @MaxLength(JIRA_TEXT_LIMIT)
  description!: string;

  @ApiPropertyOptional() @IsOptional() @IsUUID()
  storyId?: string;

  @ApiPropertyOptional({ description: 'The report the description was made from: the charts the description names, and the report PDF, are attached' })
  @IsOptional() @IsUUID()
  reportId?: string;

  @ApiPropertyOptional({ description: 'Values for the required fields create-meta names, by field key; option fields take option ids' })
  @IsOptional() @IsObject()
  fields?: Record<string, string | string[]>;
}

export class LinkJiraIssueDto extends PickType(CreateJiraIssueDto, ['configId', 'storyId', 'reportId'] as const) {
  @ApiProperty({ description: 'Key of the issue, or its address in the Jira of the connection', example: 'PERF-123' })
  @IsString() @IsNotEmpty() @MaxLength(1000)
  issue!: string;

  @ApiProperty({ description: 'The comment to place on the issue, as Jira wiki markup' })
  @IsString() @IsNotEmpty() @MaxLength(JIRA_TEXT_LIMIT)
  comment!: string;
}
