import { IsDateString, IsInt, IsOptional, IsString, IsUUID, Max, Min } from 'class-validator';

export class CreateOfferDto {
  @IsUUID()
  beatId!: string;

  @IsUUID()
  licenseId!: string;

  @IsInt()
  @Min(1)
  @Max(100000000)
  amountCents!: number;

  @IsOptional()
  @IsString()
  message?: string;

  @IsOptional()
  @IsDateString()
  expiresAt?: string;
}
