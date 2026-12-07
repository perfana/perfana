import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsString, IsUrl, IsBoolean, IsOptional, IsUUID, MaxLength } from 'class-validator';

export class CreatePyroscopeInstanceDto {
  @ApiProperty({ description: 'Unique label for the Pyroscope instance' })
  @IsString()
  @MaxLength(255)
  label!: string;

  @ApiProperty({ description: 'Pyroscope server URL' })
  @IsUrl({ require_tld: false })
  pyroscopeUrl!: string;

  @ApiPropertyOptional({ description: 'Backend API URL for programmatic access' })
  @IsOptional()
  @IsUrl({ require_tld: false })
  backendUrl?: string;

  @ApiPropertyOptional({ description: 'Whether this is a standalone Pyroscope instance', default: false })
  @IsOptional()
  @IsBoolean()
  pyroscopeStandAlone?: boolean;

  @ApiPropertyOptional({ description: 'Route outbound requests through the organization proxy' })
  @IsOptional()
  @IsBoolean()
  useProxy?: boolean;

  @ApiPropertyOptional({ description: 'Basic auth username for server-side Pyroscope calls (e.g. Grafana Cloud). Sent only together with a password.', nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(255)
  username?: string | null;

  @ApiPropertyOptional({ description: 'Basic auth password. Stored encrypted and never returned.', nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(1024)
  password?: string | null;

  @ApiPropertyOptional({ description: 'Organization ID to assign this instance to' })
  @IsOptional()
  @IsString()
  organizationId?: string;
}

export class UpdatePyroscopeInstanceDto {
  @ApiPropertyOptional({ description: 'Unique label for the Pyroscope instance' })
  @IsOptional()
  @IsString()
  @MaxLength(255)
  label?: string;

  @ApiPropertyOptional({ description: 'Pyroscope server URL' })
  @IsOptional()
  @IsUrl({ require_tld: false })
  pyroscopeUrl?: string;

  @ApiPropertyOptional({ description: 'Backend API URL for programmatic access. null clears it.', nullable: true })
  @IsOptional()
  @IsUrl({ require_tld: false })
  backendUrl?: string | null;

  @ApiPropertyOptional({ description: 'Whether this is a standalone Pyroscope instance' })
  @IsOptional()
  @IsBoolean()
  pyroscopeStandAlone?: boolean;

  @ApiPropertyOptional({ description: 'Route outbound requests through the organization proxy' })
  @IsOptional()
  @IsBoolean()
  useProxy?: boolean;

  @ApiPropertyOptional({ description: 'Basic auth username. Absent keeps the stored value; null or empty clears it.', nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(255)
  username?: string | null;

  @ApiPropertyOptional({ description: 'Basic auth password, stored encrypted. Absent keeps the stored value; null or empty clears it.', nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(1024)
  password?: string | null;
}

export class PyroscopeInstanceQuery {
  @ApiPropertyOptional({ description: 'Filter by instance label' })
  @IsOptional()
  @IsString()
  label?: string;

  @ApiPropertyOptional({ description: 'Filter by standalone flag' })
  @IsOptional()
  @IsBoolean()
  pyroscopeStandAlone?: boolean;
}

export class TestPyroscopeConnectionDto {
  @ApiProperty({ description: 'Pyroscope server URL' })
  @IsUrl({ require_tld: false })
  pyroscopeUrl!: string;

  @ApiPropertyOptional({ description: 'Backend API URL; called instead of pyroscopeUrl when set' })
  @IsOptional()
  @IsUrl({ require_tld: false })
  backendUrl?: string;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(255)
  username?: string | null;

  @ApiPropertyOptional({ description: 'Leave out to use the stored password of instanceId', nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(1024)
  password?: string | null;

  @ApiPropertyOptional({ description: 'Route the test through the organization proxy' })
  @IsOptional()
  @IsBoolean()
  useProxy?: boolean;

  @ApiPropertyOptional({ description: 'Organization whose proxy to use (defaults to the caller\'s first)' })
  @IsOptional()
  @IsUUID()
  organizationId?: string;

  @ApiPropertyOptional({
    description: 'Testing an existing instance: its stored password is used when none is given, '
      + 'but only while the URL Perfana would call is unchanged',
  })
  @IsOptional()
  @IsUUID()
  instanceId?: string;
}
