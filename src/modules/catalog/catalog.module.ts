import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { IdentityModule } from '../identity/identity.module';
import { FilesModule } from '../files/files.module';
import {
  CatalogController,
  PublicCatalogController,
  PublicProducerController,
} from './catalog.controller';
import { CatalogService } from './catalog.service';
import { SubscriptionsModule } from '../subscriptions/subscriptions.module';
import { NotificationsModule } from '../notifications/notifications.module';

@Module({
  imports: [ConfigModule, IdentityModule, FilesModule, SubscriptionsModule, NotificationsModule],
  controllers: [CatalogController, PublicProducerController, PublicCatalogController],
  providers: [CatalogService],
  exports: [CatalogService],
})
export class CatalogModule {}
