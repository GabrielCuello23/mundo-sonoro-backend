import { Module } from '@nestjs/common';
import { HealthController } from './health.controller';
import { HealthService } from './health.service';
import { WebVitalsController } from './web-vitals.controller';
import { OperationsMonitorService } from './operations-monitor.service';

@Module({
  controllers: [HealthController, WebVitalsController],
  providers: [HealthService, OperationsMonitorService],
})
export class HealthModule {}
