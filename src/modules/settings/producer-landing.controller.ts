import { Body, Controller, Get, Patch, Req, UnauthorizedException } from '@nestjs/common';
import { UserRole } from '@prisma/client';
import type { AuthenticatedRequest } from '../../common/guards/session.guard';
import { Roles } from '../../common/decorators/roles.decorator';
import { UpdateProducerLandingDto } from './dto/update-producer-landing.dto';
import { SettingsService } from './settings.service';

@Controller('settings/landing')
@Roles(UserRole.PRODUCER)
export class ProducerLandingController {
  constructor(private readonly settings: SettingsService) {}

  @Get()
  async get(@Req() request: AuthenticatedRequest) {
    return this.settings.getProducerLanding(await this.userId(request));
  }

  @Patch()
  async update(@Req() request: AuthenticatedRequest, @Body() dto: UpdateProducerLandingDto) {
    return this.settings.updateProducerLanding(await this.userId(request), dto);
  }

  private async userId(request: AuthenticatedRequest) {
    if (!request.user) throw new UnauthorizedException('Sesión requerida');
    return request.user.id;
  }
}
