import { CanActivate, ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { IdentityService, type PublicUser } from '../../modules/identity/identity.service';
import { IS_PUBLIC_KEY, PUBLIC_SESSION_KEY } from '../decorators/public.decorator';

export type AuthenticatedRequest = Request & { user?: PublicUser };

@Injectable()
export class SessionGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly identity: IdentityService,
    private readonly config: ConfigService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const cookieName = this.config.getOrThrow<string>('auth.sessionCookieName');
    const token = request.cookies?.[cookieName];
    if (isPublic) {
      const needsSession = this.reflector.getAllAndOverride<boolean>(PUBLIC_SESSION_KEY, [
        context.getHandler(),
        context.getClass(),
      ]);
      if (needsSession === false) return true;
      if (token) {
        try {
          request.user = await this.identity.userFromToken(token);
        } catch {
          // Public endpoints continue as anonymous when the optional session is invalid.
        }
      }
      return true;
    }
    if (!token) throw new UnauthorizedException('Sesión requerida');

    request.user = await this.identity.userFromToken(token);
    return true;
  }
}
