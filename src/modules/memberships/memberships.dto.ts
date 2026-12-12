import { MembershipContentType } from '@prisma/client';
import { PartialType } from '@nestjs/mapped-types';
import { Type } from 'class-transformer';
import {
  IsBoolean,
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  IsUrl,
  MaxLength,
  Min,
} from 'class-validator';

export class CreateMembershipPlanDto {
  @IsString()
  @MaxLength(120)
  name!: string;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  description?: string;

  @IsInt()
  @Min(0)
  priceCents!: number;

  @IsOptional()
  @IsString()
  @MaxLength(3)
  currency?: string;

  @IsOptional()
  @IsInt()
  @Min(0)
  monthlyDownloads?: number;

  @IsOptional()
  @IsString({ each: true })
  @MaxLength(160, { each: true })
  benefits?: string[];

  @IsOptional()
  @IsInt()
  @Min(0)
  sortOrder?: number;

  @IsOptional()
  @IsBoolean()
  active?: boolean;
}

export class UpdateMembershipPlanDto extends PartialType(CreateMembershipPlanDto) {}

export class CreateMembershipContentDto {
  @IsString()
  @MaxLength(160)
  title!: string;

  @IsOptional()
  @IsString()
  @MaxLength(4000)
  description?: string;

  @IsOptional()
  @IsEnum(MembershipContentType)
  type?: MembershipContentType;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  @IsUrl({ require_protocol: true }, { message: 'externalUrl debe ser una URL válida.' })
  externalUrl?: string;

  @IsOptional()
  @IsString()
  planId?: string;

  @IsOptional()
  @Type(() => Date)
  publishedAt?: Date;
}

export class UpdateMembershipContentDto extends PartialType(CreateMembershipContentDto) {}
