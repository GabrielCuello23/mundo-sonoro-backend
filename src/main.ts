import { ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import compression from 'compression';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import { AppModule } from './app.module';
import { HttpExceptionFilter } from './common/filters/http-exception.filter';
import { RequestIdInterceptor } from './common/interceptors/request-id.interceptor';

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create<NestExpressApplication>(AppModule);
  const configService = app.get(ConfigService);
  const port = configService.getOrThrow<number>('app.port');
  const apiPrefix = configService.getOrThrow<string>('app.apiPrefix');
  const docsPath = configService.getOrThrow<string>('app.docsPath');
  const corsOrigins = configService.getOrThrow<string[]>('app.corsOrigins');
  const corsStoreDomain = configService
    .get<string>('app.corsStoreDomain')
    ?.toLowerCase()
    .replace(/^https?:\/\//, '')
    .replace(/\/$/, '');
  app.set('trust proxy', configService.get<boolean>('app.trustProxy') === true);

  app.use(helmet());
  app.use(compression());
  app.use(cookieParser());
  app.enableCors({
    origin: (origin, callback) => {
      if (!origin || corsOrigins.includes(origin)) return callback(null, true);
      if (!corsStoreDomain) return callback(null, false);
      try {
        const hostname = new URL(origin).hostname.toLowerCase();
        const suffix = `.${corsStoreDomain}`;
        const label = hostname.endsWith(suffix) ? hostname.slice(0, -suffix.length) : '';
        const reserved = new Set(['www', 'app', 'api', 'admin', 'mail', 'assets']);
        return callback(null, Boolean(label) && !label.includes('.') && !reserved.has(label));
      } catch {
        return callback(null, false);
      }
    },
    credentials: true,
  });
  app.setGlobalPrefix(apiPrefix);
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
      transformOptions: { enableImplicitConversion: true },
    }),
  );
  app.useGlobalFilters(new HttpExceptionFilter());
  app.useGlobalInterceptors(new RequestIdInterceptor());

  const swaggerConfig = new DocumentBuilder()
    .setTitle('Mundo Sonoro API')
    .setDescription('API REST del marketplace musical multi-tenant')
    .setVersion('1.0')
    .addBearerAuth()
    .build();
  const document = SwaggerModule.createDocument(app, swaggerConfig);
  SwaggerModule.setup(docsPath, app, document);

  await app.listen(port);
}

void bootstrap();
