import {
  CanActivate,
  ExecutionContext,
  HttpException,
  HttpStatus,
  Injectable,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { RedisRateLimitService } from '../services/redis-rate-limit.service';

type Policy = { name: string; limit: number; windowSeconds: number };

@Injectable()
export class RateLimitGuard implements CanActivate {
  constructor(private readonly limiter: RedisRateLimitService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<Request>();
    const response = context.switchToHttp().getResponse<Response>();
    const policy = this.policyFor(request);
    if (!policy) return true;

    const result = await this.limiter.consume(
      `mundo-sonoro:rl:${policy.name}:${request.ip}`,
      policy.limit,
      policy.windowSeconds,
    );
    response.setHeader('X-RateLimit-Limit', String(policy.limit));
    response.setHeader('X-RateLimit-Remaining', String(result.remaining));
    if (!result.allowed) {
      response.setHeader('Retry-After', String(result.retryAfterSeconds));
      throw new HttpException(
        'Demasiadas solicitudes. Probá nuevamente más tarde.',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    return true;
  }

  private policyFor(request: Request): Policy | undefined {
    const path = request.path;
    const method = request.method;
    if (method === 'POST' && path.endsWith('/assistant/messages'))
      return { name: 'assistant', limit: 15, windowSeconds: 60 };
    if (method === 'POST' && path.endsWith('/support/reports'))
      return { name: 'support-reports', limit: 10, windowSeconds: 600 };
    if (method === 'POST' && path.endsWith('/auth/register'))
      return { name: 'auth-register', limit: 30, windowSeconds: 900 };
    if (method === 'POST' && path.endsWith('/launch/waitlist'))
      return { name: 'launch-waitlist', limit: 20, windowSeconds: 3600 };
    if (method === 'POST' && path.includes('/auth/login/'))
      return { name: 'auth-login', limit: 30, windowSeconds: 900 };
    if (method === 'POST' && path.includes('/public/catalog/beats/') && path.endsWith('/events'))
      return { name: 'public-events', limit: 120, windowSeconds: 60 };
    if (method === 'POST' && path.includes('/public/catalog/beats/') && path.endsWith('/like'))
      return { name: 'public-likes', limit: 60, windowSeconds: 60 };
    if (method === 'POST' && path.includes('/public/catalog/beats/') && path.endsWith('/comments'))
      return { name: 'public-comments', limit: 10, windowSeconds: 600 };
    if (
      method === 'POST' &&
      path.includes('/public/catalog/beats/') &&
      path.endsWith('/free-download')
    )
      return { name: 'free-download', limit: 5, windowSeconds: 600 };
    if (method === 'POST' && path.endsWith('/payments/mercadopago/quote'))
      return { name: 'payment-quote', limit: 60, windowSeconds: 60 };
    if (method === 'POST' && path.endsWith('/payments/mercadopago'))
      return { name: 'payment-create', limit: 10, windowSeconds: 60 };
    if (
      method === 'POST' &&
      (path.endsWith('/payments/mercadopago/subscription') ||
        path.endsWith('/payments/mercadopago/subscription-order'))
    )
      return { name: 'subscription-payment-create', limit: 10, windowSeconds: 60 };
    if (method === 'POST' && path.endsWith('/metrics/web-vitals'))
      return { name: 'web-vitals', limit: 120, windowSeconds: 60 };
    if (method === 'POST' && path.endsWith('/producer-activity'))
      return { name: 'producer-activity', limit: 120, windowSeconds: 60 };
    if (method === 'POST' && path.endsWith('/files/upload-intents'))
      return { name: 'file-upload-intent', limit: 30, windowSeconds: 60 };
    if (method === 'POST' && path.includes('/files/') && path.endsWith('/complete'))
      return { name: 'file-upload-complete', limit: 30, windowSeconds: 60 };
    if (
      method === 'GET' &&
      (path.includes('/public/catalog') ||
        path.includes('/public/services') ||
        path.includes('/public/digital-products') ||
        path.includes('/public/producers'))
    ) {
      return { name: 'public-search', limit: 1800, windowSeconds: 60 };
    }
    return undefined;
  }
}
