import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsUUID, IsString, IsOptional, IsObject, IsArray, ArrayMaxSize, Matches } from 'class-validator';

/**
 * DTO for updating general System Under Test properties
 *
 * This DTO allows updating core system properties like name, description,
 * team assignment, and tracing service.
 */
export class UpdateSystemUnderTestDto {
  @ApiPropertyOptional({
    description: 'System name',
    example: 'Payment API',
  })
  @IsOptional()
  @IsString()
  name?: string;

  @ApiPropertyOptional({
    description: 'System description',
    example: 'Core payment processing system',
  })
  @IsOptional()
  @IsString()
  description?: string;

  @ApiPropertyOptional({
    description: 'Team ID (UUID) or null to unassign from team',
    example: '550e8400-e29b-41d4-a716-446655440000',
    type: String,
    nullable: true,
  })
  @IsOptional()
  @IsUUID('4', { message: 'team_id must be a valid UUID or null' })
  team_id?: string | null;

  @ApiPropertyOptional({
    description: 'Tracing service identifier',
    example: 'tempo-prod',
  })
  @IsOptional()
  @IsString()
  tracing_service?: string;

  @ApiPropertyOptional({
    description:
      'Confluence parent page per connection: connection id -> page path, levels separated by "/". ' +
      'Reports of this system are published under that path, below the connection\'s parent page; ' +
      'missing levels are created. Replaces the whole map; an empty path removes the entry.',
    example: { '550e8400-e29b-41d4-a716-446655440000': 'Performance / Payment API' },
    type: 'object',
    additionalProperties: { type: 'string' },
  })
  @IsOptional()
  @IsObject()
  confluence_parent_pages?: Record<string, string>;

  @ApiPropertyOptional({
    description:
      'Confluence space per connection: connection id -> space key. Replaces the whole map; an empty key removes the entry, ' +
      "and the connection's own space is used again. Changing it needs integration:confluence:update.",
    example: { '550e8400-e29b-41d4-a716-446655440000': 'PAY' },
    type: 'object',
    additionalProperties: { type: 'string' },
  })
  @IsOptional()
  @IsObject()
  confluence_space_keys?: Record<string, string>;

  @ApiPropertyOptional({
    description:
      'Jira project per connection: connection id -> project key. New issues go there by default, and only its issues can be linked. ' +
      "Replaces the whole map; an empty key removes the entry, and the connection's own project is used again. Changing it needs integration:jira:update.",
    example: { '550e8400-e29b-41d4-a716-446655440000': 'PAY' },
    type: 'object',
    additionalProperties: { type: 'string' },
  })
  @IsOptional()
  @IsObject()
  jira_project_keys?: Record<string, string>;

  @ApiPropertyOptional({
    description:
      'Alert labels, beside system_under_test, that may name the system under test: of this system\'s test runs, ' +
      'or of an additionalSutMonitoring entry on them. Replaces the list; null or [] clears it.',
    type: [String],
    nullable: true,
    example: ['job'],
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @Matches(/^\S{1,255}$/, { each: true, message: 'An alert label name is 1 to 255 characters without spaces' })
  alert_system_labels?: string[] | null;

  @ApiPropertyOptional({
    description:
      'Alert labels, beside test_environment, that may name the test environment: of this system\'s test runs, ' +
      'or of an additionalSutMonitoring entry on them. Replaces the list; null or [] clears it.',
    type: [String],
    nullable: true,
    example: ['namespace'],
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @Matches(/^\S{1,255}$/, { each: true, message: 'An alert label name is 1 to 255 characters without spaces' })
  alert_environment_labels?: string[] | null;
}
