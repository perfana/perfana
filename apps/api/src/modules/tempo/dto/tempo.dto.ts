import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsString, IsOptional, IsDateString, IsUUID, IsInt, IsNumber, Matches, Min } from 'class-validator';
import { TRACE_ATTRIBUTE_NAME } from '@perfana/shared/entities';

/** The span attributes a tracing service is configured with. Omitted means the backend's default names. */
export class TraceAttributeNamesDto {
  @ApiPropertyOptional({ description: 'Span attribute that holds the test run id, from the tracing service' })
  @IsOptional()
  @Matches(TRACE_ATTRIBUTE_NAME)
  testRunIdAttribute?: string;

  @ApiPropertyOptional({ description: 'Span attribute that holds the request name, from the tracing service' })
  @IsOptional()
  @Matches(TRACE_ATTRIBUTE_NAME)
  requestNameAttribute?: string;
}

/** A tracing service row's attribute names as request fields. */
export function traceAttributesOf(
  service: { testRunIdAttribute?: string | null; requestNameAttribute?: string | null } | undefined,
): TraceAttributeNamesDto {
  return {
    testRunIdAttribute: service?.testRunIdAttribute ?? undefined,
    requestNameAttribute: service?.requestNameAttribute ?? undefined,
  };
}

/** The card's Min/Max Duration filter, taken by every request that searches traces. */
export class TraceDurationRangeDto extends TraceAttributeNamesDto {
  @ApiPropertyOptional({ description: 'Only traces that took at least this long, in milliseconds', minimum: 0 })
  @IsOptional()
  @IsNumber()
  @Min(0)
  minDurationMs?: number;

  @ApiPropertyOptional({ description: 'Only traces that took at most this long, in milliseconds', minimum: 0 })
  @IsOptional()
  @IsNumber()
  @Min(0)
  maxDurationMs?: number;
}

export class SearchTracesDto extends TraceDurationRangeDto {
  @ApiProperty({ description: 'Tracing instance UUID' })
  @IsUUID()
  tracingInstanceId: string;

  @ApiProperty({ description: 'Service name to filter traces' })
  @IsString()
  serviceName: string;

  @ApiProperty({ description: 'Test run ID for perfana-test-run-id tag' })
  @IsString()
  testRunId: string;

  @ApiProperty({ description: 'Scenario name (first part of perfana-request-name)' })
  @IsString()
  scenario: string;

  @ApiProperty({ description: 'Transaction name (second part of perfana-request-name)' })
  @IsString()
  transaction: string;

  @ApiPropertyOptional({ description: 'Sampler name (third part of perfana-request-name)' })
  @IsString()
  @IsOptional()
  sampler?: string;

  @ApiProperty({ description: 'Start time (ISO 8601)' })
  @IsDateString()
  startTime: string;

  @ApiProperty({ description: 'End time (ISO 8601)' })
  @IsDateString()
  endTime: string;

  @ApiPropertyOptional({ description: 'Maximum number of traces to return' })
  @IsOptional()
  @IsInt()
  @Min(1)
  limit?: number;
}

export class GetTraceDto {
  @ApiProperty({ description: 'Tracing instance UUID' })
  @IsUUID()
  tracingInstanceId: string;
}

export class TraceSearchResultDto {
  @ApiProperty({ description: 'Trace ID' })
  traceId: string;

  @ApiProperty({ description: 'Trace duration in milliseconds' })
  durationMs: number;

  @ApiProperty({ description: 'Start time in Unix nanoseconds' })
  startTimeUnixNano: string;

  @ApiProperty({ description: 'Number of spans in the trace' })
  spanCount: number;

  @ApiProperty({ description: 'Root service name' })
  rootServiceName: string;

  @ApiPropertyOptional({ description: 'Root span name' })
  rootTraceName?: string;
}

export class SearchTracesResponseDto {
  @ApiProperty({ description: 'List of matching traces', type: [TraceSearchResultDto] })
  traces: TraceSearchResultDto[];

  @ApiProperty({ description: 'Total number of traces found' })
  totalCount: number;
}

// OpenTelemetry trace structure types
export interface OTelSpan {
  traceId: string;
  spanId: string;
  parentSpanId?: string;
  operationName: string;
  serviceName: string;
  startTimeUnixNano: string;
  endTimeUnixNano: string;
  durationNanos: number;
  status?: {
    code: number;
    message?: string;
  };
  attributes?: Record<string, string | number | boolean>;
  events?: Array<{
    timeUnixNano: string;
    name: string;
    attributes?: Record<string, string | number | boolean | null>;
  }>;
}

export interface OTelTrace {
  traceId: string;
  spans: OTelSpan[];
  rootSpan?: OTelSpan;
  durationMs: number;
  spanCount: number;
}

export class TraceDetailsResponseDto {
  @ApiProperty({ description: 'Trace ID' })
  traceId: string;

  @ApiProperty({ description: 'All spans in the trace' })
  spans: OTelSpan[];

  @ApiProperty({ description: 'Total duration in milliseconds' })
  durationMs: number;

  @ApiProperty({ description: 'Total span count' })
  spanCount: number;
}
