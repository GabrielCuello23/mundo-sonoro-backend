import { ResponseCacheService } from '../common/services/response-cache.service';
import { Global, Module } from '@nestjs/common';
import { PrismaService } from './prisma.service';

@Global()
@Module({
  providers: [PrismaService, ResponseCacheService],
  exports: [PrismaService, ResponseCacheService],
})
export class PrismaModule {}
