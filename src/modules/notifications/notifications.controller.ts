import {
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Req,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Request } from 'express';
import { IdentityService } from '../identity/identity.service';
import { NotificationsService } from './notifications.service';

@Controller('notifications')
export class NotificationsController {
  constructor(
    private readonly notifications: NotificationsService,
    private readonly identity: IdentityService,
    private readonly config: ConfigService,
  ) {}

  @Get()
  async list(@Req() request: Request) {
    return this.notifications.list(await this.userId(request));
  }

  @Patch('read-all')
  async markAllRead(@Req() request: Request) {
    return this.notifications.markAllRead(await this.userId(request));
  }

  @Patch(':id/read')
  async markRead(@Req() request: Request, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.notifications.markRead(await this.userId(request), id);
  }

  private async userId(request: Request) {
    const token = request.cookies?.[this.config.getOrThrow<string>('auth.sessionCookieName')];
    if (!token) throw new UnauthorizedException('Sesión requerida');
    return (await this.identity.userFromToken(token)).id;
  }
}
