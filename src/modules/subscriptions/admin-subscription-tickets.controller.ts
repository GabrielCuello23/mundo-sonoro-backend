import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { UserRole } from '@prisma/client';
import { Roles } from '../../common/decorators/roles.decorator';
import { CreateSubscriptionTicketsDto } from './dto/create-subscription-tickets.dto';
import { SubscriptionsService } from './subscriptions.service';

@Controller('admin/subscription-tickets')
@Roles(UserRole.SUPERADMIN, UserRole.ADMIN)
export class AdminSubscriptionTicketsController {
  constructor(private readonly subscriptions: SubscriptionsService) {}

  @Get()
  listTickets() {
    return this.subscriptions.listTickets();
  }

  @Post()
  createTickets(@Body() dto: CreateSubscriptionTicketsDto) {
    return this.subscriptions.createTickets(dto.quantity);
  }

  @Delete(':id')
  deleteTicket(@Param('id', new ParseUUIDPipe()) id: string) {
    return this.subscriptions.deleteTicket(id);
  }
}
