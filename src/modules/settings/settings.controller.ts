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
import { ConfigService } from '@nestjs/config';
import { UserRole } from '@prisma/client';
import type { Request } from 'express';
import { IdentityService } from '../identity/identity.service';
import { CreateLicensePresetDto, UpdateLicensePresetDto } from './dto/license-preset.dto';
import { SettingsService } from './settings.service';
import { Roles } from '../../common/decorators/roles.decorator';

@Controller('settings/license-presets')
@Roles(UserRole.PRODUCER, UserRole.SUPERADMIN)
export class SettingsController {
  constructor(
    private readonly settings: SettingsService,
    private readonly identity: IdentityService,
    private readonly config: ConfigService,
  ) {}

  @Get()
  async list(@Req() request: Request) {
    return this.settings.listPresets(await this.userId(request));
  }

  @Get('audit')
  async audit(@Req() request: Request) {
    return this.settings.listLicenseAudit(await this.userId(request));
  }

  @Post()
  async create(@Req() request: Request, @Body() dto: CreateLicensePresetDto) {
    return this.settings.create(await this.userId(request), dto);
  }

  @Patch(':id')
  async update(
    @Req() request: Request,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: UpdateLicensePresetDto,
  ) {
    return this.settings.update(await this.userId(request), id, dto);
  }

  @Delete(':id')
  async remove(@Req() request: Request, @Param('id', new ParseUUIDPipe()) id: string) {
    await this.settings.remove(await this.userId(request), id);
  }

  private async userId(request: Request): Promise<string> {
    const token = request.cookies?.[this.config.getOrThrow<string>('auth.sessionCookieName')];
    if (!token) throw new UnauthorizedException('Sesión requerida');
    return (await this.identity.userFromToken(token)).id;
  }
}
