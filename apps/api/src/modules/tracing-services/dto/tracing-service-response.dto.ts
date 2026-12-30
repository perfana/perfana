import { ApiProperty } from '@nestjs/swagger';
import { TracingUI } from '@perfana/shared/entities';

class TracingInstanceInfo {
  @ApiProperty({
    description: 'Tracing instance ID',
    example: '550e8400-e29b-41d4-a716-446655440000',
  })
  id!: string;

  @ApiProperty({
    description: 'Tracing instance label',
    example: 'Production Tempo',
  })
  label!: string;

  @ApiProperty({
    description: 'Base URL for the tracing instance',
    example: 'https://tempo.example.com',
  })
  tracingUrl!: string;

  @ApiProperty({
    description: 'Backend API URL, called by the server: the Tempo HTTP API, or the Elasticsearch that holds the data of an Elastic APM instance. Not used for Jaeger.',
    example: 'http://tempo-api.internal:3200',
    required: false,
  })
  tracingApiUrl?: string;

  @ApiProperty({
    description: 'Type of tracing UI',
    enum: TracingUI,
    example: TracingUI.TEMPO,
  })
  tracingUi!: TracingUI;

  @ApiProperty({
    description: 'Whether the tracing UI can be embedded in an iframe',
    example: false,
  })
  tracingIframeAllowed!: boolean;

  @ApiProperty({
    description: 'Grafana datasource UID of this Tempo. Set, a trace point on the graph opens the trace in Grafana Explore.',
    example: 'bcm-tempo',
    required: false,
  })
  tempoDatasourceUid?: string;
}

export class TracingServiceResponseDto {
  @ApiProperty({
    description: 'Unique identifier',
    example: '550e8400-e29b-41d4-a716-446655440000',
  })
  id!: string;

  @ApiProperty({
    description: 'System under test ID',
    example: '550e8400-e29b-41d4-a716-446655440000',
  })
  systemUnderTestId!: string;

  @ApiProperty({
    description: 'Test environment - null means applies to all environments',
    example: 'production',
    nullable: true,
  })
  testEnvironment!: string | null;

  @ApiProperty({
    description: 'Workload - null means applies to all workloads',
    example: 'load-test',
    nullable: true,
  })
  workload!: string | null;

  @ApiProperty({
    description: 'Tracing instance ID',
    example: '550e8400-e29b-41d4-a716-446655440000',
  })
  tracingInstanceId!: string;

  @ApiProperty({
    description: 'Tracing instance information',
    type: TracingInstanceInfo,
  })
  tracingInstance!: TracingInstanceInfo;

  @ApiProperty({
    description: 'Array of service names to trace',
    example: ['user-service', 'order-service', 'payment-service'],
    type: [String],
  })
  serviceNames!: string[];

  @ApiProperty({
    description:
      'Traces analysed per summary or comparison request. null means the default of 20.',
    example: 20,
    nullable: true,
    required: false,
  })
  sampleSize?: number | null;

  @ApiProperty({
    description:
      'Trace bodies fetched from the backend at once per summary or comparison request. null means the default of 5.',
    example: 5,
    nullable: true,
    required: false,
  })
  fetchConcurrency?: number | null;

  @ApiProperty({ description: 'Span attribute that holds the test run id. null means the default name.', nullable: true, required: false })
  testRunIdAttribute?: string | null;

  @ApiProperty({ description: 'Span attribute that holds the request name. null means the default name.', nullable: true, required: false })
  requestNameAttribute?: string | null;

  @ApiProperty({
    description: 'Timestamp when created',
    example: '2024-01-15T10:30:00.000Z',
  })
  createdAt!: Date;

  @ApiProperty({
    description: 'Timestamp when last updated',
    example: '2024-01-15T10:30:00.000Z',
  })
  updatedAt!: Date;
}
