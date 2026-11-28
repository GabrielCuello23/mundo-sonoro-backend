import { Controller, Get, Req } from '@nestjs/common';
import { UserRole } from '@prisma/client';
import type { AuthenticatedRequest } from '../../common/guards/session.guard';
import { Roles } from '../../common/decorators/roles.decorator';
import { AdminService } from './admin.service';

@Controller('buyer/dashboard')
@Roles(UserRole.BUYER)
export class BuyerDashboardController {
  constructor(private readonly admin: AdminService) {}

  @Get()
  dashboard(@Req() request: AuthenticatedRequest) {
    return this.admin.getBuyerDashboard(request.user!.id);
  }
}
