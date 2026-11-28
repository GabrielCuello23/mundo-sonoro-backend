import { BeatFileRole } from '@prisma/client';
import { IsEnum, IsInt, IsOptional, IsString, IsUUID, Max, Min } from 'class-validator';

export class AttachBeatFileDto {
  @IsUUID()
  assetId!: string;

  @IsEnum(BeatFileRole)
  role!: BeatFileRole;

  @IsOptional()
  @IsString()
  label?: string;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(99)
  sortOrder?: number;
}
