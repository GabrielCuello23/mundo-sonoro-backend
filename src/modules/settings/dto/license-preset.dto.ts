import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsEnum,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { BeatLicenseType } from '@prisma/client';

export class LicensePresetItemDto {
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

export class CreateLicensePresetDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  name!: string;

  @IsOptional()
  @IsString()
  @MaxLength(300)
  description?: string;

  @IsOptional()
  @IsBoolean()
  isDefault?: boolean;

  @IsOptional()
  @IsString()
  @MaxLength(24)
  contractVersion?: string;

  @IsArray()
  @ArrayMaxSize(4)
  @ValidateNested({ each: true })
  @Type(() => LicensePresetItemDto)
  items!: LicensePresetItemDto[];
}

export class UpdateLicensePresetDto {
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  name?: string;

  @IsOptional()
  @IsString()
  @MaxLength(300)
  description?: string;

  @IsOptional()
  @IsBoolean()
  isDefault?: boolean;

  @IsOptional()
  @IsString()
  @MaxLength(24)
  contractVersion?: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(4)
  @ValidateNested({ each: true })
  @Type(() => LicensePresetItemDto)
  items?: LicensePresetItemDto[];
}
