import { Module } from '@nestjs/common';
import { FilesController } from './files.controller';
import { FilesService } from './files.service';
import { FileScanQueueService } from './file-scan-queue.service';

@Module({
  imports: [],
  controllers: [FilesController],
  providers: [FilesService, FileScanQueueService],
  exports: [FilesService],
})
export class FilesModule {}
