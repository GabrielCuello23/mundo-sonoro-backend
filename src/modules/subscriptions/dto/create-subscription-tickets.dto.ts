import { Type } from 'class-transformer';
import { ProducerPlan } from '@prisma/client';
import { IsEnum, IsInt, Max, Min } from 'class-validator';

export class CreateSubscriptionTicketsDto {
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(500)
  quantity!: number;

  @IsEnum(ProducerPlan)
  plan!: ProducerPlan;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(120)
  accessDurationMonths!: number;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(10_000)
  beatLimit!: number;
}
