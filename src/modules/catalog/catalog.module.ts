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

@Module({
  imports: [ConfigModule, IdentityModule, FilesModule, SubscriptionsModule],
  controllers: [CatalogController, PublicProducerController, PublicCatalogController],
  providers: [CatalogService],
})
export class CatalogModule {}
