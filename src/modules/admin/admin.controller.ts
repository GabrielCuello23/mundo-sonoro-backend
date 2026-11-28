import { Controller, Get, Req, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { UserRole } from '@prisma/client';
import type { Request } from 'express';
import { IdentityService } from '../identity/identity.service';
import { AdminService } from './admin.service';
import { Roles } from '../../common/decorators/roles.decorator';

@Controller('admin/dashboard')
export class AdminController {
  constructor(
    private readonly admin: AdminService,
    private readonly identity: IdentityService,
    private readonly config: ConfigService,
  ) {}

  @Get()
  @Roles(UserRole.SUPERADMIN)
  async dashboard(@Req() request: Request) {
    await this.userId(request);
    return this.admin.getDashboard();
  }

  private async userId(request: Request): Promise<string> {
    const token = request.cookies?.[this.config.getOrThrow<string>('auth.sessionCookieName')];
    if (!token) throw new UnauthorizedException('Sesión requerida');
    return (await this.identity.userFromToken(token)).id;
  }
}
