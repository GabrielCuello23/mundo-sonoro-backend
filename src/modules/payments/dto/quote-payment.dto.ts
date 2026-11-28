import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsOptional,
  IsString,
  IsUUID,
  ValidateNested,
} from 'class-validator';

export class QuotePaymentItemDto {
  @IsUUID()
  beatId!: string;

  @IsUUID()
  licenseId!: string;
}

export class QuotePaymentDto {
  @IsOptional()
  @IsUUID()
  digitalProductId?: string;

  @IsOptional()
  @IsUUID()
  digitalProductLicenseId?: string;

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
  @Type(() => QuotePaymentItemDto)
  items?: QuotePaymentItemDto[];

  @IsOptional()
  @IsString()
  couponCode?: string;

  @IsOptional()
  @IsString()
  referralCode?: string;
}
