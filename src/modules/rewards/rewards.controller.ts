import { Controller, Get, Post } from '@nestjs/common';
import { UserRole } from '@prisma/client';
import type { AuthenticatedRequest } from '../../common/guards/session.guard';
import { Roles } from '../../common/decorators/roles.decorator';
import { Req } from '@nestjs/common';
import { RewardsService } from './rewards.service';

@Controller('producer/rewards')
@Roles(UserRole.PRODUCER)
export class RewardsController {
  constructor(private readonly rewards: RewardsService) {}

  @Get()
  get(@Req() request: AuthenticatedRequest) {
    return this.rewards.getProducerRewards(request.user!.id);
  }

  @Post('spin')
  spin(@Req() request: AuthenticatedRequest) {
    return this.rewards.spin(request.user!.id);
  }

  @Post('redeem')
  redeem(@Req() request: AuthenticatedRequest) {
    return this.rewards.redeemFreeMonth(request.user!.id);
  }
}
