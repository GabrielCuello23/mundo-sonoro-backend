import { Controller, Get, Post, Req, UnauthorizedException } from '@nestjs/common';
import { UserRole } from '@prisma/client';
import type { AuthenticatedRequest } from '../../common/guards/session.guard';
import { Roles } from '../../common/decorators/roles.decorator';
import { AdminService } from './admin.service';

@Controller('producer/dashboard')
export class ProducerDashboardController {
  constructor(private readonly admin: AdminService) {}

  @Get('onboarding')
  @Roles(UserRole.PRODUCER)
  onboarding(@Req() request: AuthenticatedRequest) {
    return this.admin.getProducerOnboarding(request.user!.id);
  }

  @Post('onboarding/shared')
  @Roles(UserRole.PRODUCER)
  shared(@Req() request: AuthenticatedRequest) {
    return this.admin.markProducerStoreShared(request.user!.id);
  }

  @Get()
  @Roles(UserRole.PRODUCER)
  async dashboard(@Req() request: AuthenticatedRequest) {
    const user = request.user;
    if (!user) throw new UnauthorizedException('Sesión requerida');
    return this.admin.getProducerDashboard(user.id);
  }
}
