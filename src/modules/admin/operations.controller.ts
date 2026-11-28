import { Controller, Get, Req } from '@nestjs/common';
import { UserRole } from '@prisma/client';
import type { AuthenticatedRequest } from '../../common/guards/session.guard';
import { Roles } from '../../common/decorators/roles.decorator';
import { AdminService } from './admin.service';

@Controller('admin/operations')
@Roles(UserRole.PRODUCER, UserRole.SUPERADMIN)
export class OperationsController {
  constructor(private readonly admin: AdminService) {}

  @Get('orders')
  orders(@Req() request: AuthenticatedRequest) {
    return this.admin.listOrders(request.user!.id, request.user!.role);
  }

  @Get('payments')
  payments(@Req() request: AuthenticatedRequest) {
    return this.admin.listPayments(request.user!.id, request.user!.role);
  }
}
