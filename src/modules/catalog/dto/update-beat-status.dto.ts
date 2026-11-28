import { IsDateString, IsEnum, IsOptional } from 'class-validator';
import { BeatStatus } from '@prisma/client';

export class UpdateBeatStatusDto {
  @IsEnum(BeatStatus)
  status!: BeatStatus;

  @IsOptional()
  @IsDateString()
  scheduledAt?: string | null;
}
