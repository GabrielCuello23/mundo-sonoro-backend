import { Body, Controller, Get, Post, Req, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { UserRole } from '@prisma/client';
import type { Request } from 'express';
import { Roles } from '../../common/decorators/roles.decorator';
import { IdentityService } from '../identity/identity.service';
import { RedeemSubscriptionTicketDto } from './dto/redeem-subscription-ticket.dto';
import { SubscriptionsService } from './subscriptions.service';

@Controller('producer/subscription')
@Roles(UserRole.PRODUCER)
export class SubscriptionsController {
  constructor(
    private readonly subscriptions: SubscriptionsService,
    private readonly identity: IdentityService,
    private readonly config: ConfigService,
  ) {}

  @Get()
  async getStatus(@Req() request: Request) {
    return this.subscriptions.getStatus(await this.userId(request));
  }

  @Post('redeem-ticket')
  async redeemTicket(@Req() request: Request, @Body() dto: RedeemSubscriptionTicketDto) {
    return this.subscriptions.redeemTicket(await this.userId(request), dto);
  }

  private async userId(request: Request) {
    const token = request.cookies?.[this.config.getOrThrow<string>('auth.sessionCookieName')];
    if (!token) throw new UnauthorizedException('Sesión requerida');
    return (await this.identity.userFromToken(token)).id;
  }
}
