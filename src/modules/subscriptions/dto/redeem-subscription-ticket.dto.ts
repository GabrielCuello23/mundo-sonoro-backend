import { ProducerPlan } from '@prisma/client';
import { IsEnum, Matches } from 'class-validator';

export class RedeemSubscriptionTicketDto {
  @Matches(/^\d{9}$/, { message: 'El código debe tener exactamente 9 dígitos.' })
  code!: string;

  @IsEnum(ProducerPlan)
  plan!: ProducerPlan;
}
