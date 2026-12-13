import {
  IsDateString,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  MinLength,
  NotEquals,
  ValidateIf,
} from 'class-validator';
import { ListQueryDto } from '../../../common/dto/list-query.dto';

export class AdminListQueryDto extends ListQueryDto {
  @IsOptional()
  @IsString()
  @MaxLength(120)
  q?: string;

  @IsOptional()
  @IsDateString()
  from?: string;

  @IsOptional()
  @IsDateString()
  to?: string;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  entityType?: string;
}

export class BusinessOverviewQueryDto {
  @IsDateString()
  from!: string;

  @IsDateString()
  to!: string;
}

export class RewardTransactionsQueryDto extends AdminListQueryDto {
  @IsOptional()
  @IsIn(['all', 'REFERRAL_PURCHASE', 'DAILY_SPIN', 'MONTH_REDEEMED', 'ADMIN_ADJUSTMENT'])
  type?: 'all' | 'REFERRAL_PURCHASE' | 'DAILY_SPIN' | 'MONTH_REDEEMED' | 'ADMIN_ADJUSTMENT';
}

export class AdjustRewardPointsDto {
  @IsInt()
  @NotEquals(0)
  @Min(-1000)
  @Max(1000)
  pointsDelta!: number;

  @IsString()
  @MinLength(5)
  @MaxLength(240)
  reason!: string;
}

export class ReviewBeatDto {
  @IsIn(['approve', 'reject'])
  decision!: 'approve' | 'reject';

  @ValidateIf((value) => value.decision === 'reject')
  @IsString()
  @MinLength(5)
  @MaxLength(500)
  reason?: string;
}
