import { Module } from '@nestjs/common';
import { FilesModule } from '../files/files.module';
import { IdentityModule } from '../identity/identity.module';
import {
  DigitalProductsController,
  PublicDigitalProductsController,
  PublicProducerProductsController,
  PublicServicesController,
  ServiceOfferingsController,
  ServiceOrdersController,
  DigitalPurchasesController,
} from './products.controller';
import { ProductsService } from './products.service';

@Module({
  imports: [FilesModule, IdentityModule],
  controllers: [
    DigitalProductsController,
    PublicDigitalProductsController,
    ServiceOfferingsController,
    PublicServicesController,
    PublicProducerProductsController,
    ServiceOrdersController,
    DigitalPurchasesController,
  ],
  providers: [ProductsService],
  exports: [ProductsService],
})
export class ProductsModule {}
