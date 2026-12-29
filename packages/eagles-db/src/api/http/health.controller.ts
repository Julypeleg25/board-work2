import { Controller, Get } from '@nestjs/common';
import type { HealthCheckResponse } from './health.controller.types';

@Controller()
export class HealthController {
  @Get('liveness')
  getLiveness(): HealthCheckResponse {
    return { status: 'ok' };
  }
}
