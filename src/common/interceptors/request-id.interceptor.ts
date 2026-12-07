import {
  CallHandler,
  ExecutionContext,
  HttpException,
  Injectable,
  Logger,
  NestInterceptor,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Observable, throwError } from 'rxjs';
import { catchError, finalize } from 'rxjs/operators';

type InstrumentedRequest = {
  headers: Record<string, string | undefined>;
  method: string;
  baseUrl?: string;
  route?: { path?: string };
};

type InstrumentedResponse = {
  statusCode: number;
  setHeader: (name: string, value: string) => void;
};

let activeRequests = 0;

@Injectable()
export class RequestIdInterceptor implements NestInterceptor {
  private readonly logger = new Logger(RequestIdInterceptor.name);

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const request = context.switchToHttp().getRequest<InstrumentedRequest>();
    const response = context.switchToHttp().getResponse<InstrumentedResponse>();
    const requestId = request.headers['x-request-id'] ?? randomUUID();
    const startedAt = performance.now();
    let statusCode: number | undefined;
    activeRequests += 1;
    const inFlightAtStart = activeRequests;

    response.setHeader('x-request-id', requestId);
    return next.handle().pipe(
      catchError((error: unknown) => {
        statusCode = error instanceof HttpException ? error.getStatus() : 500;
        return throwError(() => error);
      }),
      finalize(() => {
        activeRequests = Math.max(0, activeRequests - 1);
        const route = request.route?.path;
        this.logger.log(
          JSON.stringify({
            event: 'http_request',
            requestId,
            method: request.method,
            route: route ? `${request.baseUrl ?? ''}${route}` : 'unmatched',
            statusCode: statusCode ?? response.statusCode,
            durationMs: Math.round((performance.now() - startedAt) * 100) / 100,
            inFlightAtStart,
          }),
        );
      }),
    );
  }
}
