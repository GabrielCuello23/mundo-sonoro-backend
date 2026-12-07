import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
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

@Controller('admin/subscription-tickets')
@Roles(UserRole.SUPERADMIN, UserRole.ADMIN)
export class AdminSubscriptionTicketsController {
  constructor(private readonly subscriptions: SubscriptionsService) {}

  @Get()
  listTickets(@Query() query: ListSubscriptionTicketsDto) {
    return this.subscriptions.listTickets(query);
  }

  @Post()
  createTickets(@Req() request: AuthenticatedRequest, @Body() dto: CreateSubscriptionTicketsDto) {
    return this.subscriptions.createTickets(
      dto.quantity,
      dto.plan,
      dto.accessDurationMonths,
      request.user!.id,
    );
  }

  @Delete(':id')
  deleteTicket(@Req() request: AuthenticatedRequest, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.subscriptions.deleteTicket(id, request.user!.id);
  }
}
