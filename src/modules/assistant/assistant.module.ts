import { Module } from '@nestjs/common';
import { AdminModule } from '../admin/admin.module';
import { UsersModule } from '../users/users.module';
import { RankingsModule } from '../rankings/rankings.module';
import { AssistantController } from './assistant.controller';
import { AssistantService } from './assistant.service';

@Module({
  imports: [AdminModule, UsersModule, RankingsModule],
  controllers: [AssistantController],
  providers: [AssistantService],
})
export class AssistantModule {}
