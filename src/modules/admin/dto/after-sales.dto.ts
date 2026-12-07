import { AfterSalesCaseStatus, AfterSalesCaseType } from '@prisma/client';
import { Type } from 'class-transformer';
import {
  IsEmail,
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import { ListQueryDto } from '../../../common/dto/list-query.dto';

export class ListAfterSalesCasesDto extends ListQueryDto {
  @IsOptional()
  @IsEnum(AfterSalesCaseType)
  type?: AfterSalesCaseType;

  @IsOptional()
  @IsEnum(AfterSalesCaseStatus)
  status?: AfterSalesCaseStatus;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  q?: string;
}

export class CreateAfterSalesCaseDto {
  @IsEnum(AfterSalesCaseType)
  type!: AfterSalesCaseType;

  @IsString()
  @MinLength(3)
  @MaxLength(180)
  subject!: string;

  @IsString()
  @MinLength(5)
  @MaxLength(10000)
  description!: string;

  @IsEmail()
  @MaxLength(320)
  contactEmail!: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(1000000000)
  amountCents?: number;

  @IsOptional()
  @IsString()
  @MaxLength(3)
  currency?: string;

  @IsOptional()
  @IsUUID()
  orderId?: string;

  @IsOptional()
  @IsUUID()
  paymentId?: string;
}

export class UpdateAfterSalesCaseDto {
  @IsOptional()
  @IsEnum(AfterSalesCaseStatus)
  status?: AfterSalesCaseStatus;

  @IsOptional()
  @IsString()
  @MaxLength(10000)
  internalNote?: string;
}
