import { BeatLicenseType } from '@prisma/client';
import { Type } from 'class-transformer';
import {
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  IsUUID,
  IsEnum,
} from 'class-validator';

export class ListPublicCatalogDto {
  @IsOptional() @IsUUID() cursor?: string;
  @IsOptional() @IsUUID() ownerId?: string;
  @IsOptional() @IsEnum(BeatLicenseType) licenseType?: BeatLicenseType;
  @IsOptional() @IsIn(['free', 'under-10k', 'under-25k', 'over-25k']) priceRange?: string;
  @IsOptional() @IsIn(['wav', 'stems', 'midi']) fileType?: string;
  @IsOptional() @IsIn(['true', 'false']) verifiedOnly?: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  q?: string;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  genre?: string;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  mood?: string;

  @IsOptional()
  @IsString()
  @MaxLength(40)
  musicalKey?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  minBpm?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Max(300)
  maxBpm?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  maxPriceCents?: number;

  @IsOptional()
  @IsIn(['newest', 'oldest', 'popular', 'title', 'priceAsc', 'priceDesc'])
  sort?: 'newest' | 'oldest' | 'popular' | 'title' | 'priceAsc' | 'priceDesc';

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(1000)
  page?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  pageSize?: number;
}
