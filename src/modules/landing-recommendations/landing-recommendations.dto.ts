import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import { PartialType } from '@nestjs/mapped-types';

export class SaveLandingRecommendationDto {
  @IsString() @MinLength(3) @MaxLength(500) quote!: string;
  @IsString() @MinLength(2) @MaxLength(120) authorName!: string;
  @IsString() @MinLength(2) @MaxLength(120) authorRole!: string;
  @Type(() => Number) @IsInt() @Min(1) @Max(5) rating!: number;
  @IsOptional() @IsBoolean() enabled?: boolean;
}

export class UpdateLandingRecommendationDto extends PartialType(SaveLandingRecommendationDto) {}

export class UpdateLandingRecommendationSettingsDto {
  @Type(() => Number) @IsInt() @Min(1) @Max(12) displayCount!: number;
}

export class ReorderLandingRecommendationsDto {
  @IsArray() @ArrayMaxSize(500) @ArrayUnique() @IsString({ each: true }) ids!: string[];
}
