import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsBoolean,
  IsArray,
  IsDateString,
  IsEmail,
  IsEnum,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  Min,
  ValidateNested,
} from 'class-validator';
import {
  DigitalProductFileRole,
  DigitalProductStatus,
  DigitalProductType,
  DigitalProductVisibility,
  SoundKitLicenseKind,
  ServiceCategory,
  ServiceOfferingStatus,
  ServiceOrderStatus,
} from '@prisma/client';
import { PartialType } from '@nestjs/mapped-types';

export class CreateDigitalProductDto {
  @IsString() @IsNotEmpty() title!: string;
  @IsOptional() @IsString() description?: string;
  @IsOptional() @IsEnum(DigitalProductType) type?: DigitalProductType;
  @IsArray() @ArrayMaxSize(30) @IsString({ each: true }) tags!: string[];
  @IsOptional() @IsString() genre?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(400) bpm?: number;
  @Type(() => Number) @IsInt() @Min(0) priceCents!: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) soundCount?: number;
  @IsString() @IsNotEmpty() licenseName!: string;
  @IsOptional() @IsString() licenseTerms?: string;
  @IsOptional() @IsString() clearanceNote?: string;
  @IsUUID() previewAudioAssetId!: string;
  @IsOptional() @IsUUID() coverAssetId?: string;
  @IsOptional() @IsUUID('4', { each: true }) @ArrayMaxSize(20) previewAudioAssetIds?: string[];
  @IsOptional()
  @ValidateNested({ each: true })
  @Type(() => CreateDigitalProductLicenseDto)
  @ArrayMaxSize(10)
  licenses?: CreateDigitalProductLicenseDto[];
  @IsOptional()
  @ValidateNested({ each: true })
  @Type(() => CreateDigitalProductCollaboratorDto)
  @ArrayMaxSize(30)
  collaborators?: CreateDigitalProductCollaboratorDto[];
  @IsOptional() @IsDateString() scheduledAt?: string | null;
  @IsOptional() @IsEnum(DigitalProductVisibility) visibility?: DigitalProductVisibility;
  @IsOptional() @IsEnum(DigitalProductStatus) status?: DigitalProductStatus;
}

export class UpdateDigitalProductDto {
  @IsOptional() @IsString() @IsNotEmpty() title?: string;
  @IsOptional() @IsString() description?: string | null;
  @IsOptional() @IsEnum(DigitalProductType) type?: DigitalProductType;
  @IsOptional() @IsArray() @ArrayMaxSize(30) @IsString({ each: true }) tags?: string[];
  @IsOptional() @IsString() genre?: string | null;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(400) bpm?: number | null;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) priceCents?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) soundCount?: number;
  @IsOptional() @IsString() licenseName?: string;
  @IsOptional() @IsString() licenseTerms?: string | null;
  @IsOptional() @IsString() clearanceNote?: string | null;
  @IsOptional() @IsUUID() previewAudioAssetId?: string;
  @IsOptional() @IsUUID() coverAssetId?: string | null;
  @IsOptional() @IsDateString() scheduledAt?: string | null;
  @IsOptional() @IsEnum(DigitalProductVisibility) visibility?: DigitalProductVisibility;
  @IsOptional() @IsEnum(DigitalProductStatus) status?: DigitalProductStatus;
}

export class CreateDigitalProductLicenseDto {
  @IsEnum(SoundKitLicenseKind) kind!: SoundKitLicenseKind;
  @IsString() @IsNotEmpty() name!: string;
  @Type(() => Number) @IsInt() @Min(0) priceCents!: number;
  @IsOptional() @IsString() deliveryFormat?: string;
  @IsOptional() @IsString() terms?: string | null;
  @IsOptional() @IsBoolean() royaltyFree?: boolean;
  @IsOptional() @IsBoolean() futureParticipation?: boolean;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(10000) profitShareBps?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(10000) publishingShareBps?: number;
  @IsOptional() @IsBoolean() commercialUse?: boolean;
  @IsOptional() @IsBoolean() requiresCredit?: boolean;
  @IsOptional() @IsString() contractVersion?: string;
  @IsOptional() @IsBoolean() enabled?: boolean;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) sortOrder?: number;
}

export class UpdateDigitalProductLicenseDto extends PartialType(CreateDigitalProductLicenseDto) {}

export class CreateDigitalProductCollaboratorDto {
  @IsString() @IsNotEmpty() name!: string;
  @IsOptional() @IsUUID() userId?: string;
  @IsOptional() @IsEmail() email?: string;
  @IsOptional() @IsString() role?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(10000) profitShareBps?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(10000) publishingShareBps?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) sortOrder?: number;
}

export class AttachDigitalProductPreviewDto {
  @IsUUID() assetId!: string;
  @IsOptional() @IsString() label?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) sortOrder?: number;
}

export class AttachDigitalProductFileDto {
  @IsUUID() assetId!: string;
  @IsOptional() @IsEnum(DigitalProductFileRole) role?: DigitalProductFileRole;
  @IsOptional() @IsString() label?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) sortOrder?: number;
}

export class CreateServiceOfferingDto {
  @IsString() @IsNotEmpty() title!: string;
  @IsEnum(ServiceCategory) category!: ServiceCategory;
  @IsString() @IsNotEmpty() description!: string;
  @Type(() => Number) @IsInt() @Min(0) priceCents!: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) minimumPriceCents?: number;
  @Type(() => Number) @IsInt() @Min(1) @Max(365) deliveryDays!: number;
  @Type(() => Number) @IsInt() @Min(0) @Max(20) revisionsIncluded!: number;
  @IsOptional() @IsString() licenseName?: string;
  @IsOptional() @IsString() licenseTerms?: string;
  @IsOptional() @IsString() contractVersion?: string;
  @IsArray() @ArrayMaxSize(20) @IsString({ each: true }) includes!: string[];
  @IsOptional() packages?: Record<string, unknown>;
  @IsOptional() @IsEnum(ServiceOfferingStatus) status?: ServiceOfferingStatus;
}

export class UpdateServiceOfferingDto extends PartialType(CreateServiceOfferingDto) {}

export class CreateServiceOrderDto {
  @IsUUID() offeringId!: string;
  @IsEmail() buyerEmail!: string;
  @IsString() @IsNotEmpty() brief!: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) priceCents?: number;
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @IsUUID('4', { each: true })
  referenceAssetIds?: string[];
}

export class UpdateServiceOrderStatusDto {
  @IsEnum(ServiceOrderStatus) status!: ServiceOrderStatus;
}

export class DeliverServiceOrderDto {
  @IsOptional() @IsUUID() assetId?: string;
  @IsOptional() @IsString() message?: string;
}

export class AttachServiceOrderFileDto {
  @IsUUID() assetId!: string;
  @IsOptional() @IsString() label?: string;
}
