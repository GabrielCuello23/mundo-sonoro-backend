import { ProducerPlan } from '@prisma/client';

export function addCalendarMonths(start: Date, months: number): Date {
  const result = new Date(start);
  const dayOfMonth = result.getUTCDate();
  result.setUTCDate(1);
  result.setUTCMonth(result.getUTCMonth() + months);
  const lastDayOfTargetMonth = new Date(
    Date.UTC(result.getUTCFullYear(), result.getUTCMonth() + 1, 0),
  ).getUTCDate();
  result.setUTCDate(Math.min(dayOfMonth, lastDayOfTargetMonth));
  return result;
}

export const PRODUCER_MONTHLY_PRICE_CENTS = 510_000;
export const PRODUCER_PRO_PRICE_CENTS = 850_000;
export const PRODUCER_PLAN_PRICES = {
  [ProducerPlan.MONTHLY]: PRODUCER_MONTHLY_PRICE_CENTS,
  [ProducerPlan.PRO]: PRODUCER_PRO_PRICE_CENTS,
} as const;
