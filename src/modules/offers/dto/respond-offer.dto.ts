import { IsEnum, IsInt, IsOptional, IsString, Max, Min } from 'class-validator';

export enum OfferResponseAction {
  ACCEPT = 'ACCEPT',
  REJECT = 'REJECT',
  COUNTER = 'COUNTER',
}

export class RespondOfferDto {
  @IsEnum(OfferResponseAction)
  action!: OfferResponseAction;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(100000000)
  amountCents?: number;

  @IsOptional()
  @IsString()
  message?: string;
}
