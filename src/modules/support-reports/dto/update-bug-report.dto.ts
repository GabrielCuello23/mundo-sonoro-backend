import { IsIn, IsInt, IsOptional, IsString, MaxLength, Max, Min } from 'class-validator';

export class UpdateBugReportDto {
  @IsIn(['IN_REVIEW', 'RESOLVED'])
  status!: 'IN_REVIEW' | 'RESOLVED';

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(5)
  reportQuality?: number;

  @IsOptional()
  @IsString()
  @MaxLength(1500)
  responseMessage?: string;
}
