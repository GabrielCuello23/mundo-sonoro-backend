import { BeatEventType } from '@prisma/client';
import { IsEnum, IsObject, IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';

export class TrackBeatEventDto {
  @IsEnum(BeatEventType)
  type!: BeatEventType;

  @IsOptional()
  @IsUUID()
  visitorId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  sessionId?: string;

  @IsOptional()
  @IsObject()
  metadata?: Record<string, unknown>;
}
