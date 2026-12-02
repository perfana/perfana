import { IsBoolean, IsNotEmpty, IsOptional, IsUUID } from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class CopyNotificationChannelDto {
  @ApiProperty({ description: 'System under test to copy the channel to' })
  @IsNotEmpty()
  @IsUUID()
  targetSystemUnderTestId!: string;

  @ApiPropertyOptional({
    description: 'Replace a channel of the same name on the target system (otherwise it is skipped)',
    default: false,
  })
  @IsOptional()
  @IsBoolean()
  overwrite?: boolean;
}
