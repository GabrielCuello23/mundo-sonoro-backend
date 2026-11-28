import { IsInt, IsOptional, IsString, Max, Min } from 'class-validator';

export class CreateSubscriptionPaymentDto {
  @IsString()
  token!: string;

  @IsString()
  paymentMethodId!: string;

  @IsInt()
  @Min(1)
  @Max(1)
  installments!: number;

  @IsOptional()
  @IsInt()
  issuerId?: number;
}
