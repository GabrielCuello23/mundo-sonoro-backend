import { Controller, Get, Req, UnauthorizedException } from '@nestjs/common';
import { UserRole } from '@prisma/client';
import type { AuthenticatedRequest } from '../../common/guards/session.guard';
import { AdminService } from './admin.service';
import { Roles } from '../../common/decorators/roles.decorator';

@Controller('admin/dashboard')
export class AdminController {
  constructor(private readonly admin: AdminService) {}

  @Get()
  @Roles(UserRole.SUPERADMIN)
  async dashboard(@Req() request: AuthenticatedRequest) {
    await this.userId(request);
    return this.admin.getDashboard();
  }

  private async userId(request: AuthenticatedRequest): Promise<string> {
    if (!request.user) throw new UnauthorizedException('Sesión requerida');
    return request.user.id;
  }
}
