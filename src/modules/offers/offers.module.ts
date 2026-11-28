import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { IdentityModule } from '../identity/identity.module';
import { OffersController } from './offers.controller';
import { NegotiationsController } from './negotiations.controller';
import { OffersService } from './offers.service';

@Module({
  imports: [ConfigModule, IdentityModule],
  controllers: [OffersController, NegotiationsController],
  providers: [OffersService],
  exports: [OffersService],
})
export class OffersModule {}
