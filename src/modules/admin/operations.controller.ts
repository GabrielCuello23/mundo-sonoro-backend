import { Controller, Get, Query, Req } from '@nestjs/common';
import { UserRole } from '@prisma/client';
import type { AuthenticatedRequest } from '../../common/guards/session.guard';
import { Roles } from '../../common/decorators/roles.decorator';
import { AdminService } from './admin.service';
import { ListOperationsDto } from './dto/list-operations.dto';

@Controller('admin/operations')
@Roles(UserRole.PRODUCER, UserRole.SUPERADMIN)
export class OperationsController {
  constructor(private readonly admin: AdminService) {}

  @Get('orders')
  orders(@Req() request: AuthenticatedRequest, @Query() query: ListOperationsDto) {
    return this.admin.listOrders(request.user!.id, request.user!.role, query.page, query.pageSize);
  }

  @Get('payments')
  payments(@Req() request: AuthenticatedRequest, @Query() query: ListOperationsDto) {
    return this.admin.listPayments(
      request.user!.id,
      request.user!.role,
      query.page,
      query.pageSize,
    );
  }
}
