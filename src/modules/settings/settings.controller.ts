import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Req,
  UnauthorizedException,
} from '@nestjs/common';
import { UserRole } from '@prisma/client';
import type { AuthenticatedRequest } from '../../common/guards/session.guard';
import { CreateLicensePresetDto, UpdateLicensePresetDto } from './dto/license-preset.dto';
import { SettingsService } from './settings.service';
import { Roles } from '../../common/decorators/roles.decorator';

@Controller('settings/license-presets')
@Roles(UserRole.PRODUCER, UserRole.SUPERADMIN)
export class SettingsController {
  constructor(private readonly settings: SettingsService) {}

  @Get()
  async list(@Req() request: AuthenticatedRequest) {
    return this.settings.listPresets(await this.userId(request));
  }

  @Get('audit')
  async audit(@Req() request: AuthenticatedRequest) {
    return this.settings.listLicenseAudit(await this.userId(request));
  }

  @Post()
  async create(@Req() request: AuthenticatedRequest, @Body() dto: CreateLicensePresetDto) {
    return this.settings.create(await this.userId(request), dto);
  }

  @Patch(':id')
  async update(
    @Req() request: AuthenticatedRequest,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: UpdateLicensePresetDto,
  ) {
    return this.settings.update(await this.userId(request), id, dto);
  }

  @Delete(':id')
  async remove(@Req() request: AuthenticatedRequest, @Param('id', new ParseUUIDPipe()) id: string) {
    await this.settings.remove(await this.userId(request), id);
  }

  private async userId(request: AuthenticatedRequest): Promise<string> {
    if (!request.user) throw new UnauthorizedException('Sesión requerida');
    return request.user.id;
  }
}
