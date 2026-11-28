import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Request } from 'express';
import { isAllowedOrigin } from '../security/origin.util';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

@Injectable()
export class CsrfGuard implements CanActivate {
  constructor(private readonly config: ConfigService) {}

  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<Request>();
    if (SAFE_METHODS.has(request.method)) return true;

    const cookieName = this.config.getOrThrow<string>('auth.sessionCookieName');
    if (!request.cookies?.[cookieName]) return true;

    const origin = request.get('origin') ?? this.originFromReferer(request.get('referer'));
    const corsOrigins = this.config.getOrThrow<string[]>('app.corsOrigins');
    const corsStoreDomain = this.config
      .get<string>('app.corsStoreDomain')
      ?.toLowerCase()
      .replace(/^https?:\/\//, '')
      .replace(/\/$/, '');
    if (!origin || !isAllowedOrigin(origin, corsOrigins, corsStoreDomain)) {
      throw new ForbiddenException('Origen no autorizado para esta sesión.');
    }
    return true;
  }

  private originFromReferer(referer: string | undefined): string | undefined {
    if (!referer) return undefined;
    try {
      return new URL(referer).origin;
    } catch {
      return undefined;
    }
  }
}
