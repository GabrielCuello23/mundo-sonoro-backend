import { PurchaseRecoveryService } from './purchase-recovery.service';
import { Module } from '@nestjs/common';
import { PurchasesController } from './purchases.controller';
import { PurchasesService } from './purchases.service';
import { FilesModule } from '../files/files.module';

@Module({
  imports: [FilesModule],
  controllers: [PurchasesController],
  providers: [PurchasesService, PurchaseRecoveryService],
  exports: [PurchasesService],
})
export class PurchasesModule {}
