import { Module } from '@nestjs/common';
import { FilesController } from './files.controller';
import { FilesService } from './files.service';
import { FileScanQueueService } from './file-scan-queue.service';
import { FileMaintenanceService } from './file-maintenance.service';

@Module({
  imports: [],
  controllers: [FilesController],
  providers: [FilesService, FileScanQueueService, FileMaintenanceService],
  exports: [FilesService],
})
export class FilesModule {}
