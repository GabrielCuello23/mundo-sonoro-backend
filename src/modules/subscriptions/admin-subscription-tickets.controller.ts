import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import { UserRole } from '@prisma/client';
import type { AuthenticatedRequest } from '../../common/guards/session.guard';
import { Roles } from '../../common/decorators/roles.decorator';
import { CreateSubscriptionTicketsDto } from './dto/create-subscription-tickets.dto';
import { SubscriptionsService } from './subscriptions.service';
import { ListSubscriptionTicketsDto } from './dto/list-subscription-tickets.dto';
import { UpdateSubscriptionTicketSettingsDto } from './dto/update-subscription-ticket-settings.dto';

@Controller('admin/subscription-tickets')
@Roles(UserRole.SUPERADMIN)
export class AdminSubscriptionTicketsController {
  constructor(private readonly subscriptions: SubscriptionsService) {}

  @Get()
  listTickets(@Query() query: ListSubscriptionTicketsDto) {
    return this.subscriptions.listTickets(query);
  }

  @Get('analytics')
  analytics() {
    return this.subscriptions.getTicketAnalytics();
  }

  @Patch('settings')
  updateSettings(
    @Req() request: AuthenticatedRequest,
    @Body() dto: UpdateSubscriptionTicketSettingsDto,
  ) {
    return this.subscriptions.updateTicketSettings(dto.beatLimit, request.user!.id);
  }

  @Post()
  createTickets(@Req() request: AuthenticatedRequest, @Body() dto: CreateSubscriptionTicketsDto) {
    return this.subscriptions.createTickets(
      dto.quantity,
      dto.plan,
      dto.accessDurationMonths,
      dto.beatLimit,
      request.user!.id,
    );
  }

  @Post('analytics/:userId/notify')
  notifyBeatLimitApproaching(
    @Req() request: AuthenticatedRequest,
    @Param('userId', new ParseUUIDPipe()) userId: string,
  ) {
    return this.subscriptions.notifyBeatLimitApproaching(userId, request.user!.id);
  }

  @Delete(':id')
  deleteTicket(@Req() request: AuthenticatedRequest, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.subscriptions.deleteTicket(id, request.user!.id);
  }
}
