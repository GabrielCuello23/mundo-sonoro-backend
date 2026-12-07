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
import { ProducerProspectsController } from './producer-prospects.controller';
import { ProducerProspectsService } from './producer-prospects.service';
import { ProducerProspectBeatCheckService } from './producer-prospect-beat-check.service';

@Module({
  imports: [ConfigModule, IdentityModule, CatalogModule],
  controllers: [
    AdminController,
    ProducerDashboardController,
    OperationsController,
    BuyerDashboardController,
    SuperadminController,
    ProducerProspectsController,
  ],
  providers: [AdminService, ProducerProspectsService, ProducerProspectBeatCheckService],
  exports: [AdminService],
})
export class AdminModule {}
