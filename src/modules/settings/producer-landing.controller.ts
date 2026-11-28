import { Body, Controller, Get, Patch, Req, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { UserRole } from '@prisma/client';
import type { Request } from 'express';
import { Roles } from '../../common/decorators/roles.decorator';
import { IdentityService } from '../identity/identity.service';
import { UpdateProducerLandingDto } from './dto/update-producer-landing.dto';
import { SettingsService } from './settings.service';

@Controller('settings/landing')
@Roles(UserRole.PRODUCER)
export class ProducerLandingController {
  constructor(
    private readonly settings: SettingsService,
    private readonly identity: IdentityService,
    private readonly config: ConfigService,
  ) {}

  @Get()
  async get(@Req() request: Request) {
    return this.settings.getProducerLanding(await this.userId(request));
  }

  @Patch()
  async update(@Req() request: Request, @Body() dto: UpdateProducerLandingDto) {
    return this.settings.updateProducerLanding(await this.userId(request), dto);
  }

  private async userId(request: Request) {
    const token = request.cookies?.[this.config.getOrThrow<string>('auth.sessionCookieName')];
    if (!token) throw new UnauthorizedException('Sesión requerida');
    return (await this.identity.userFromToken(token)).id;
  }
}
