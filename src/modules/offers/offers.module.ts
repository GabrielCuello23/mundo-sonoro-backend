import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { IdentityModule } from '../identity/identity.module';
import { FilesModule } from '../files/files.module';
import { OffersController } from './offers.controller';
import { NegotiationsController } from './negotiations.controller';
import { OffersService } from './offers.service';

@Module({
  imports: [ConfigModule, IdentityModule, FilesModule],
  controllers: [OffersController, NegotiationsController],
  providers: [OffersService],
  exports: [OffersService],
})
export class OffersModule {}
