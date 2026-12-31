import { Controller, Get, ServiceUnavailableException } from '@nestjs/common';
import { DatabaseChangeMonitor } from '../../database/change-log/database-change-monitor';
import type { HealthResponse } from './health.controller.types';

@Controller()
export class HealthController {
  constructor(private readonly databaseChangeMonitor: DatabaseChangeMonitor) {}

  @Get('liveness')
  getLiveness(): HealthResponse {
    return { status: 'ok' };
  }

  @Get('readiness')
  getReadiness(): HealthResponse {
    if (!this.databaseChangeMonitor.getIsChangePollingAvailable()) {
      throw new ServiceUnavailableException('Database change polling is not available');
    }

    return { status: 'ok' };
  }
}
