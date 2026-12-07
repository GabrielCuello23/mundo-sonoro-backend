import { Type } from 'class-transformer';
import {
  IsBoolean,
  IsIn,
  IsHexColor,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  IsUrl,
  MaxLength,
  Min,
  Max,
  IsArray,
  ArrayMaxSize,
  ValidateNested,
  ValidateIf,
} from 'class-validator';

export const LANDING_BLOCK_TYPES = [
  'hero',
  'richText',
  'image',
  'catalog',
  'stats',
  'cta',
  'spacer',
  'video',
  'services',
  'contact',
  'licenseInfo',
] as const;

export class LandingBlockDto {
  @IsString()
  @MaxLength(80)
  id!: string;

  @IsIn(LANDING_BLOCK_TYPES)
  type!: (typeof LANDING_BLOCK_TYPES)[number];

  @IsObject()
  settings!: Record<string, unknown>;
}

export class LandingDocumentDto {
  @IsInt()
  @Min(1)
  @Max(1)
  version!: 1;

  @IsArray()
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => LandingBlockDto)
  blocks!: LandingBlockDto[];
}

export class UpdateProducerLandingDto {
  @IsOptional()
  @IsBoolean()
  @Type(() => Boolean)
  enabled?: boolean;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  heroTitle?: string;

  @IsOptional()
  @IsString()
  @MaxLength(280)
  heroSubtitle?: string;

  @IsOptional()
  @ValidateIf((_object, value) => value !== '')
  @IsUrl({ protocols: ['https'], require_protocol: true })
  @MaxLength(1024)
  logoUrl?: string;

  @IsOptional()
  @ValidateIf((_object, value) => value !== '')
  @IsUrl({ protocols: ['https'], require_protocol: true })
  @MaxLength(1024)
  coverUrl?: string;

  @IsOptional()
  @IsHexColor()
  primaryColor?: string;

  @IsOptional()
  @IsHexColor()
  secondaryColor?: string;

  @IsOptional()
  @IsString()
  @MaxLength(160)
  seoTitle?: string;

  @IsOptional()
  @IsString()
  @MaxLength(320)
  seoDescription?: string;

  @IsOptional()
  @ValidateNested()
  @Type(() => LandingDocumentDto)
  document?: LandingDocumentDto;
}
