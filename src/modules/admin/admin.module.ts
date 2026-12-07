import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { IdentityModule } from '../identity/identity.module';
import { AdminController } from './admin.controller';
import { AdminService } from './admin.service';
import { ProducerDashboardController } from './producer-dashboard.controller';
import { OperationsController } from './operations.controller';
import { BuyerDashboardController } from './buyer-dashboard.controller';
import { SuperadminController } from './superadmin.controller';
import { CatalogModule } from '../catalog/catalog.module';

@Module({
  imports: [ConfigModule, IdentityModule, CatalogModule],
  controllers: [
    AdminController,
    ProducerDashboardController,
    OperationsController,
    BuyerDashboardController,
    SuperadminController,
  ],
  providers: [AdminService],
  exports: [AdminService],
})
export class AdminModule {}
