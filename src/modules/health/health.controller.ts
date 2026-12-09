import { Controller, Get } from '@nestjs/common';
import { Public } from '../../common/decorators/public.decorator';
import { HealthService } from './health.service';

@Controller('health')
export class HealthController {
  constructor(private readonly healthService: HealthService) {}

  @Public({ session: false })
  @Get()
  getStatus() {
    return this.healthService.getStatus();
  }

  @Public({ session: false })
  @Get('live')
  getLiveness() {
    return this.healthService.getLiveness();
  }
}
