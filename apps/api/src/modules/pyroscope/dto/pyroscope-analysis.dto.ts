import { ApiProperty } from '@nestjs/swagger';
import { IsNotEmpty, IsString, IsNumber, Min, IsOptional, IsUUID, ValidateIf } from 'class-validator';

/**
 * Request DTO for analyzing Pyroscope flamegraphs between two test runs
 */
export class AnalyzeFlamegraphDto {
  @ApiProperty({
    description:
      'Id of the Pyroscope instance to query (the system under test\'s pyroscope_instance_id). ' +
      'When given, the instance is looked up by id within the caller\'s organizations (404 outside ' +
      'them) and its own backend URL (else Pyroscope URL) and proxy settings are used; backendUrl is ignored.',
    example: '3f1c2a9e-7b4d-4e2a-9c1f-0a1b2c3d4e5f',
    required: false,
  })
  @IsOptional()
  @IsUUID()
  pyroscopeInstanceId?: string;

  @ApiProperty({
    description:
      'Pyroscope backend API URL. Required only when pyroscopeInstanceId is absent (older clients): ' +
      'the instance is then matched by URL, which is ambiguous when two instances share one.',
    example: 'http://localhost:4040',
    required: false,
  })
  @ValidateIf((o: AnalyzeFlamegraphDto) => !o.pyroscopeInstanceId)
  @IsString()
  @IsNotEmpty()
  backendUrl?: string;

  @ApiProperty({
    description: 'Application name in Pyroscope',
    example: 'my-application'
  })
  @IsString()
  @IsNotEmpty()
  application: string;

  @ApiProperty({
    description: 'Profiler label (e.g., process_cpu)',
    example: 'process_cpu'
  })
  @IsString()
  @IsNotEmpty()
  profilerLabel: string;

  @ApiProperty({
    description: 'Baseline start time (Unix timestamp in milliseconds)',
    example: 1704067200000
  })
  @IsNumber()
  @Min(0)
  baselineStartTime: number;

  @ApiProperty({
    description: 'Baseline end time (Unix timestamp in milliseconds)',
    example: 1704070800000
  })
  @IsNumber()
  @Min(0)
  baselineEndTime: number;

  @ApiProperty({
    description: 'Current test start time (Unix timestamp in milliseconds)',
    example: 1704153600000
  })
  @IsNumber()
  @Min(0)
  currentStartTime: number;

  @ApiProperty({
    description: 'Current test end time (Unix timestamp in milliseconds)',
    example: 1704157200000
  })
  @IsNumber()
  @Min(0)
  currentEndTime: number;

  @ApiProperty({
    description: 'Ignored. Changes are judged by share of the profile; still accepted from older clients.',
    deprecated: true,
    required: false,
  })
  @IsOptional()
  @IsNumber()
  @Min(0)
  significanceThreshold?: number;

  @ApiProperty({
    description: 'Optional symbol filter to include only functions matching this pattern',
    example: 'java.lang.',
    required: false
  })
  @IsOptional()
  @IsString()
  symbolFilter?: string;

}

/**
 * Individual function difference in flamegraph comparison
 */
export class FlamegraphDiffDto {
  @ApiProperty({
    description: 'Function name',
    example: 'com.example.Service.processRequest'
  })
  function: string;

  @ApiProperty({
    description: 'Number of samples in baseline',
    example: 1500
  })
  baselineSamples: number;

  @ApiProperty({
    description: 'Number of samples in current test',
    example: 2300
  })
  currentSamples: number;

  @ApiProperty({
    description: 'Absolute difference in samples',
    example: 800
  })
  delta: number;

  @ApiProperty({
    description: 'Percentage change',
    example: 53.33
  })
  deltaPercent: number;

  @ApiProperty({
    description: 'Significance level of the change',
    example: 'high',
    enum: ['high', 'medium', 'low']
  })
  significance: 'high' | 'medium' | 'low';

  @ApiProperty({
    description: 'Change type classification for differential flame graph visualization',
    example: 'regression',
    enum: ['regression', 'improvement', 'new', 'removed', 'stable']
  })
  changeType: 'regression' | 'improvement' | 'new' | 'removed' | 'stable';

  @ApiProperty({
    description: 'Share of the baseline profile (%)',
    example: 8.4,
  })
  baselinePercent: number;

  @ApiProperty({
    description: 'Share of the current profile (%)',
    example: 71.4,
  })
  currentPercent: number;

  @ApiProperty({
    description: 'Change of the share, in percentage points. The lists are ordered by it.',
    example: 63.0,
  })
  deltaPoints: number;

  @ApiProperty({
    description: 'Samples per second of the baseline window, in summary.unit',
    example: 2982455,
  })
  baselinePerSecond: number;

  @ApiProperty({
    description: 'Samples per second of the current window, in summary.unit',
    example: 83618416,
  })
  currentPerSecond: number;

  @ApiProperty({
    description:
      'What called the function, at most two paths: `percentage` of its samples and the nearest callers, ' +
      'outermost first. Read from the current profile for an increase and from the baseline for a decrease.',
    type: 'array',
    items: { type: 'object', properties: { percentage: { type: 'number' }, path: { type: 'string' } } },
  })
  calledFrom: Array<{ percentage: number; path: string }>;
}

/**
 * Summary statistics for flamegraph comparison
 */
export class FlamegraphSummaryDto {
  @ApiProperty({
    description: 'Total samples in baseline profile',
    example: 10000
  })
  baselineTotal: number;

  @ApiProperty({
    description: 'Total samples in current profile',
    example: 15000
  })
  currentTotal: number;

  @ApiProperty({
    description: 'Absolute difference in total samples',
    example: 5000
  })
  totalDelta: number;

  @ApiProperty({
    description: 'Percentage change in total samples',
    example: 50.0
  })
  totalDeltaPercent: number;

  @ApiProperty({
    description: 'What the samples count; empty when the profile type does not say',
    example: 'nanoseconds',
  })
  unit: string;

  @ApiProperty({ description: 'Samples per second of the baseline window', example: 35679822 })
  baselinePerSecond: number;

  @ApiProperty({ description: 'Samples per second of the current window', example: 117105256 })
  currentPerSecond: number;

  @ApiProperty({
    description: 'Change per second (%), which does not depend on the length of the windows',
    example: 228.2,
  })
  perSecondDeltaPercent: number;
}

/**
 * Response DTO for flamegraph analysis
 */
export class FlamegraphAnalysisResponseDto {
  @ApiProperty({
    description: 'Summary statistics',
    type: FlamegraphSummaryDto
  })
  summary: FlamegraphSummaryDto;

  @ApiProperty({
    description: 'Largest changes: functions with at least 1% of either profile, by change of their share',
    type: [FlamegraphDiffDto]
  })
  topFunctionChanges: FlamegraphDiffDto[];

  @ApiProperty({
    description: 'Performance regressions - widened or new hot paths (red in differential flame graph)',
    type: [FlamegraphDiffDto],
    required: false
  })
  regressions?: FlamegraphDiffDto[];

  @ApiProperty({
    description: 'Performance improvements - narrowed or removed paths (blue in differential flame graph)',
    type: [FlamegraphDiffDto],
    required: false
  })
  improvements?: FlamegraphDiffDto[];

  @ApiProperty({
    description: 'New hotspots (functions with significant increase)',
    type: [String],
    example: ['com.example.NewService.slowMethod']
  })
  newHotspots: string[];

  @ApiProperty({
    description: 'Improved functions (functions with significant decrease)',
    type: [String],
    example: ['com.example.OldService.optimizedMethod']
  })
  improvedFunctions: string[];

  @ApiProperty({
    description: 'Formatted markdown table report',
    example: '| Function | Type | Baseline share | Current share | Points |\\n|---|---|---|---|---|\\n| ... | ... | ... | ... | ... |'
  })
  tableReport: string;

  @ApiProperty({
    description: 'Error message if analysis failed',
    required: false
  })
  error?: string;
}
