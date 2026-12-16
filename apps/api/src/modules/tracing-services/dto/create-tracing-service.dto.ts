import {
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  IsArray,
  ArrayMinSize,
  IsInt,
  Min,
  Max,
} from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';
import { TRACE_SAMPLE_SIZE } from '@perfana/shared/entities';

const SAMPLE_SIZE_DESCRIPTION =
  `Traces analysed per summary or comparison request, ${TRACE_SAMPLE_SIZE.MIN}-${TRACE_SAMPLE_SIZE.MAX}. ` +
  `null (or omitted on create) means the default of ${TRACE_SAMPLE_SIZE.DEFAULT}.`;

export class CreateTracingServiceDto {
  @ApiProperty({
    description: 'System under test ID',
    example: '550e8400-e29b-41d4-a716-446655440000',
  })
  @IsNotEmpty()
  @IsUUID()
  systemUnderTestId!: string;

  @ApiProperty({
    description: 'Test environment - null means applies to all environments',
    example: 'production',
    required: false,
    nullable: true,
  })
  @IsOptional()
  @IsString()
  testEnvironment?: string | null;

  @ApiProperty({
    description: 'Workload - null means applies to all workloads',
    example: 'load-test',
    required: false,
    nullable: true,
  })
  @IsOptional()
  @IsString()
  workload?: string | null;

  @ApiProperty({
    description: 'Tracing instance ID to use',
    example: '550e8400-e29b-41d4-a716-446655440000',
  })
  @IsNotEmpty()
  @IsUUID()
  tracingInstanceId!: string;

  @ApiProperty({
    description: 'Array of service names to trace',
    example: ['user-service', 'order-service', 'payment-service'],
    type: [String],
  })
  @IsArray()
  @ArrayMinSize(1)
  @IsString({ each: true })
  serviceNames!: string[];

  @ApiProperty({
    description: SAMPLE_SIZE_DESCRIPTION,
    example: 20,
    required: false,
    nullable: true,
    minimum: TRACE_SAMPLE_SIZE.MIN,
    maximum: TRACE_SAMPLE_SIZE.MAX,
  })
  @IsOptional()
  @IsInt()
  @Min(TRACE_SAMPLE_SIZE.MIN)
  @Max(TRACE_SAMPLE_SIZE.MAX)
  sampleSize?: number | null;
}

export class UpdateTracingServiceDto {
  @ApiProperty({
    description: 'Test environment - null means applies to all environments',
    example: 'production',
    required: false,
    nullable: true,
  })
  @IsOptional()
  @IsString()
  testEnvironment?: string | null;

  @ApiProperty({
    description: 'Workload - null means applies to all workloads',
    example: 'load-test',
    required: false,
    nullable: true,
  })
  @IsOptional()
  @IsString()
  workload?: string | null;

  @ApiProperty({
    description: 'Tracing instance ID to use',
    example: '550e8400-e29b-41d4-a716-446655440000',
    required: false,
  })
  @IsOptional()
  @IsUUID()
  tracingInstanceId?: string;

  @ApiProperty({
    description: 'Array of service names to trace',
    example: ['user-service', 'order-service'],
    type: [String],
    required: false,
  })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  serviceNames?: string[];

  @ApiProperty({
    description: SAMPLE_SIZE_DESCRIPTION,
    example: 50,
    required: false,
    nullable: true,
    minimum: TRACE_SAMPLE_SIZE.MIN,
    maximum: TRACE_SAMPLE_SIZE.MAX,
  })
  @IsOptional()
  @IsInt()
  @Min(TRACE_SAMPLE_SIZE.MIN)
  @Max(TRACE_SAMPLE_SIZE.MAX)
  sampleSize?: number | null;
}
