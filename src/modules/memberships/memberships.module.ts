import { Module } from '@nestjs/common';
import { MembershipsService } from './memberships.service';
import {
  ProducerMembershipsController,
  PublicMembershipsController,
} from './memberships.controller';

@Module({
  imports: [],
  controllers: [ProducerMembershipsController, PublicMembershipsController],
  providers: [MembershipsService],
  exports: [MembershipsService],
})
export class MembershipsModule {}
