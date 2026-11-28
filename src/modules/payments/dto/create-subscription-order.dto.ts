import { ProducerPlan } from '@prisma/client';
import { IsEnum, IsOptional } from 'class-validator';

export class CreateSubscriptionOrderDto {
  @IsOptional()
  @IsEnum(ProducerPlan)
  plan?: ProducerPlan;
}
