import { ApiPropertyOptional } from '@nestjs/swagger';
import { ArrayMaxSize, IsArray, IsOptional, IsUUID } from 'class-validator';

export class MarkReviewedDto {
  @ApiPropertyOptional({ description: 'Ids of failed test runs (`unreviewedFailures.runs[].id`)', type: [String] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(100)
  @IsUUID(undefined, { each: true })
  testRunIds?: string[];

  @ApiPropertyOptional({ description: 'Ids of comments (`unreadComments.comments[].id`)', type: [String] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(100)
  @IsUUID(undefined, { each: true })
  commentIds?: string[];
}
