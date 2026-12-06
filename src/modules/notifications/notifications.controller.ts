import {
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Req,
  Res,
  Sse,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Request, Response } from 'express';
import type { AuthenticatedRequest } from '../../common/guards/session.guard';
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

  @Sse('stream')
  stream(@Req() request: AuthenticatedRequest, @Res({ passthrough: true }) response: Response) {
    const userId = request.user?.id;
    if (!userId) throw new UnauthorizedException('Sesión requerida');

    response.setHeader('Cache-Control', 'no-cache, no-transform');
    response.setHeader('X-Accel-Buffering', 'no');
    return this.notifications.stream(userId);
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
