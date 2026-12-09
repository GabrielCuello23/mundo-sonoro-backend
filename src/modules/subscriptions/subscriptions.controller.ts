import { Body, Controller, Get, Post, Req, UnauthorizedException } from '@nestjs/common';
import { UserRole } from '@prisma/client';
import type { AuthenticatedRequest } from '../../common/guards/session.guard';
import { Roles } from '../../common/decorators/roles.decorator';
import { RedeemSubscriptionTicketDto } from './dto/redeem-subscription-ticket.dto';
import { SubscriptionsService } from './subscriptions.service';

@Controller('producer/subscription')
@Roles(UserRole.PRODUCER)
export class SubscriptionsController {
  constructor(private readonly subscriptions: SubscriptionsService) {}

  @Get()
  async getStatus(@Req() request: AuthenticatedRequest) {
    return this.subscriptions.getStatus(await this.userId(request));
  }

  @Post('redeem-ticket')
  async redeemTicket(
    @Req() request: AuthenticatedRequest,
    @Body() dto: RedeemSubscriptionTicketDto,
  ) {
    return this.subscriptions.redeemTicket(await this.userId(request), dto);
  }

  private async userId(request: AuthenticatedRequest) {
    if (!request.user) throw new UnauthorizedException('Sesión requerida');
    return request.user.id;
  }
}
