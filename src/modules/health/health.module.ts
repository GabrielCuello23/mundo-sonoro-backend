import { Module } from '@nestjs/common';
import { HealthController } from './health.controller';
import { HealthService } from './health.service';
import { WebVitalsController } from './web-vitals.controller';

@Module({ controllers: [HealthController, WebVitalsController], providers: [HealthService] })
export class HealthModule {}
