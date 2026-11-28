import { ProducerPlan } from '@prisma/client';
import { IsEnum, IsInt, IsOptional, IsString, Max, Min } from 'class-validator';

export class CreateSubscriptionPaymentDto {
  @IsOptional()
  @IsEnum(ProducerPlan)
  plan?: ProducerPlan;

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
