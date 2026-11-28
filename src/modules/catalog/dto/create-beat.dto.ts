import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsDateString,
  IsEnum,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { BeatLicenseType, BeatStatus, FreeDownloadMode } from '@prisma/client';

export class CreateBeatLicenseDto {
  @IsEnum(BeatLicenseType)
  type!: BeatLicenseType;

  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  name!: string;

  @Type(() => Number)
  @IsInt()
  @Min(0)
  priceCents!: number;

  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  deliveryFormat!: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  maxStreams?: number | null;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  maxDownloads?: number | null;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  maxVideos?: number | null;

  @IsBoolean()
  commercialUse!: boolean;

  @IsBoolean()
  exclusive!: boolean;

  @IsOptional()
  @IsBoolean()
  includesStems?: boolean;

  @IsOptional()
  @IsString()
  @MaxLength(10000)
  terms?: string;

  @IsOptional()
  @IsBoolean()
  requiresCredit?: boolean;

  @IsOptional()
  @IsString()
  @MaxLength(24)
  contractVersion?: string;

  @IsOptional()
  @IsBoolean()
  enabled?: boolean;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(99)
  sortOrder?: number;
}

export class CreateBeatDto {
  @IsUUID()
  audioAssetId!: string;

  @IsOptional()
  @IsUUID()
  coverAssetId?: string;

  @IsOptional()
  @IsUUID()
  licensePresetId?: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(160)
  title!: string;

  @IsOptional()
  @IsString()
  @MaxLength(5000)
  description?: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @IsString({ each: true })
  @MaxLength(40, { each: true })
  tags!: string[];

  @IsOptional()
  @IsString()
  @MaxLength(80)
  genre?: string;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  mood?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(300)
  bpm?: number;

  @IsOptional()
  @IsString()
  @MaxLength(20)
  musicalKey?: string;

  @IsOptional()
  @IsEnum(BeatStatus)
  status?: BeatStatus;

  @IsOptional()
  @IsDateString()
  scheduledAt?: string | null;

  @IsOptional()
  @IsBoolean()
  freeDownloadEnabled?: boolean;

  @IsOptional()
  @IsEnum(FreeDownloadMode)
  freeDownloadMode?: FreeDownloadMode;

  @IsArray()
  @ArrayMaxSize(4)
  @ValidateNested({ each: true })
  @Type(() => CreateBeatLicenseDto)
  licenses?: CreateBeatLicenseDto[];
}
