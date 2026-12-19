import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import type { Request, Response } from 'express';

@Catch()
export class HttpExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(HttpExceptionFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const context = host.switchToHttp();
    const request = context.getRequest<Request>();
    const response = context.getResponse<Response>();
    const status =
      exception instanceof HttpException ? exception.getStatus() : HttpStatus.INTERNAL_SERVER_ERROR;
    const exceptionResponse =
      exception instanceof HttpException ? exception.getResponse() : undefined;
    if (status >= HttpStatus.INTERNAL_SERVER_ERROR) {
      const error = exception instanceof Error ? exception : new Error('Unknown server exception');
      const requestId = request.header('x-request-id') ?? response.getHeader('x-request-id');
      const route = request.route?.path;
      const frames = error.stack?.split('\n').slice(1).join('\n');
      this.logger.error(
        JSON.stringify({
          event: 'http_exception',
          requestId,
          method: request.method,
          route: route ? `${request.baseUrl ?? ''}${route}` : request.path,
          statusCode: status,
          errorName: error.name,
        }),
        frames,
      );
    }

    response.status(status).json({
      statusCode: status,
      code:
        typeof exceptionResponse === 'object' &&
        exceptionResponse !== null &&
        'code' in exceptionResponse
          ? exceptionResponse.code
          : `HTTP_${status}`,
      timestamp: new Date().toISOString(),
      path: request.path,
      error: exceptionResponse ?? 'Internal Server Error',
    });
  }
}
