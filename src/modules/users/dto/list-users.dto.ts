import { Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';

export class ListUsersDto {
  @IsOptional()
  @IsString()
  @MaxLength(120)
  q?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page = 1;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(50)
  pageSize = 10;

  @IsOptional()
  @IsIn(['all', 'paid', 'code', 'free', 'unpaid'])
  paymentSource: 'all' | 'paid' | 'code' | 'free' | 'unpaid' = 'all';

  @IsOptional()
  @IsIn(['all', 'verified', 'unverified'])
  emailVerification: 'all' | 'verified' | 'unverified' = 'all';
}
