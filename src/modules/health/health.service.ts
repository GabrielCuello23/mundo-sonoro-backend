import { Injectable } from '@nestjs/common';

@Injectable()
export class HealthService {
  getStatus() {
    return {
      status: 'ok',
      service: 'mundo-sonoro-api',
      timestamp: new Date().toISOString(),
    };
  }
}
