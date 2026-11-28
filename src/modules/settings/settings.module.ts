import { Module } from '@nestjs/common';
import { IdentityModule } from '../identity/identity.module';
import { SubscriptionsModule } from '../subscriptions/subscriptions.module';
import { ProducerLandingController } from './producer-landing.controller';
import { SettingsController } from './settings.controller';
import { SettingsService } from './settings.service';

@Module({
  imports: [IdentityModule, SubscriptionsModule],
  controllers: [SettingsController, ProducerLandingController],
  providers: [SettingsService],
})
export class SettingsModule {}
