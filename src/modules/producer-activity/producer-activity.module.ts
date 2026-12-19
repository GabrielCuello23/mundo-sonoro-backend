import { Module } from '@nestjs/common';
import { ProducerActivityController } from './producer-activity.controller';
import { ProducerActivityService } from './producer-activity.service';

@Module({ controllers: [ProducerActivityController], providers: [ProducerActivityService] })
export class ProducerActivityModule {}
