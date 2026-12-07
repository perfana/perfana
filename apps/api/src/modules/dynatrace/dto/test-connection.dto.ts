import { IsString, IsNotEmpty, IsUrl, IsOptional, IsBoolean, IsUUID } from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class TestConnectionDto {
  @ApiProperty({
    description: 'Dynatrace host URL',
    example: 'https://abc12345.live.dynatrace.com',
  })
  @IsString()
  @IsNotEmpty()
  @IsUrl({ require_tld: false }, { message: 'Host must be a valid URL' })
  host!: string;

  @ApiProperty({
    description: 'Dynatrace API token',
    example: 'dt0c01.ST2EY72KQINMH574WMNVI7YN.G3DFPBEJYMODIDAEX454M7YWBUVEFOWKPRVMWFASS64NFH52PX6BNDVFFM572RZH',
  })
  @IsString()
  @IsNotEmpty()
  apiToken!: string;

  @ApiPropertyOptional({
    description:
      "Send the test through the organization's configured proxy, as collection does when the " +
      "configuration's use_proxy is on. Requires integration:dynatrace:create on that organization.",
    default: false,
  })
  @IsOptional()
  @IsBoolean()
  useProxy?: boolean;

  @ApiPropertyOptional({
    description: "Organization whose proxy to use with useProxy. Defaults to the caller's first organization.",
  })
  @IsOptional()
  @IsUUID()
  organizationId?: string;
}
