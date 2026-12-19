import { Module } from '@nestjs/common';
import { AdminBugReportsController, SupportReportsController } from './support-reports.controller';
import { SupportReportsService } from './support-reports.service';
import { NotificationsModule } from '../notifications/notifications.module';

@Module({
  imports: [NotificationsModule],
  controllers: [SupportReportsController, AdminBugReportsController],
  providers: [SupportReportsService],
})
export class SupportReportsModule {}
