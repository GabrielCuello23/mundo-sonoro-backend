import { IsString, MaxLength, MinLength } from 'class-validator';

export class ClaimPurchaseDto {
  @IsString()
  @MinLength(32)
  @MaxLength(128)
  accessToken!: string;
}
