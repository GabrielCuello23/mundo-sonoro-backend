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
import type { Response } from 'express';
import type { AuthenticatedRequest } from '../../common/guards/session.guard';
import { NotificationsService } from './notifications.service';

@Controller('notifications')
export class NotificationsController {
  constructor(private readonly notifications: NotificationsService) {}

  @Get()
  async list(@Req() request: AuthenticatedRequest) {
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
  async markAllRead(@Req() request: AuthenticatedRequest) {
    return this.notifications.markAllRead(await this.userId(request));
  }

  @Patch(':id/read')
  async markRead(
    @Req() request: AuthenticatedRequest,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.notifications.markRead(await this.userId(request), id);
  }

  private async userId(request: AuthenticatedRequest) {
    if (!request.user) throw new UnauthorizedException('Sesión requerida');
    return request.user.id;
  }
}
