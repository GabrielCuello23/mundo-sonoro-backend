import { Type } from 'class-transformer';
import {
  IsBoolean,
  IsEmail,
  IsInt,
  IsOptional,
  IsIn,
  IsString,
  IsUUID,
  Max,
  Min,
  ValidateNested,
  ArrayMaxSize,
  ArrayMinSize,
} from 'class-validator';

export class CartPaymentItemDto {
  @IsUUID()
  beatId!: string;

  @IsUUID()
  licenseId!: string;
}

export class CreateMercadoPagoPaymentDto {
  @IsOptional()
  @IsIn(['es', 'en', 'pt', 'it', 'de', 'fr'])
  language?: string;

  @IsOptional()
  @IsUUID()
  digitalProductId?: string;

  @IsOptional()
  @IsUUID()
  digitalProductLicenseId?: string;

  @IsOptional()
  @IsUUID()
  serviceOrderId?: string;

  @IsOptional()
  @IsUUID()
  offerId?: string;

  @IsOptional()
  @IsUUID()
  beatId?: string;

  @IsOptional()
  @IsUUID()
  licenseId?: string;

  @IsOptional()
  @IsUUID()
  bundleId?: string;

  @IsOptional()
  @ArrayMinSize(1)
  @ArrayMaxSize(20)
  @ValidateNested({ each: true })
  @Type(() => CartPaymentItemDto)
  items?: CartPaymentItemDto[];

  @IsOptional()
  @IsString()
  couponCode?: string;

  @IsOptional()
  @IsString()
  referralCode?: string;

  @IsEmail()
  buyerEmail!: string;

  @IsBoolean()
  acceptLicenseTerms!: boolean;

  @IsBoolean()
  acceptPlatformTerms!: boolean;

  @IsString()
  token!: string;

  @IsString()
  paymentMethodId!: string;

  @IsInt()
  @Min(1)
  @Max(12)
  installments!: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  issuerId?: number;
}
