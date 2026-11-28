import { Module } from '@nestjs/common';
import { IdentityModule } from '../identity/identity.module';
import { SettingsController } from './settings.controller';
import { SettingsService } from './settings.service';

@Module({
  imports: [IdentityModule],
  controllers: [SettingsController],
  providers: [SettingsService],
})
export class SettingsModule {}
