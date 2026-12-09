import { Controller, Get, Req, UnauthorizedException } from '@nestjs/common';
import { UserRole } from '@prisma/client';
import type { AuthenticatedRequest } from '../../common/guards/session.guard';
import { Roles } from '../../common/decorators/roles.decorator';
import { AdminService } from './admin.service';

@Controller('producer/dashboard')
export class ProducerDashboardController {
  constructor(private readonly admin: AdminService) {}

  @Get()
  @Roles(UserRole.PRODUCER)
  async dashboard(@Req() request: AuthenticatedRequest) {
    const user = request.user;
    if (!user) throw new UnauthorizedException('Sesión requerida');
    return this.admin.getProducerDashboard(user.id);
  }
}
