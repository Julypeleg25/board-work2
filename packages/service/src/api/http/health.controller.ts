import { Controller, Get, Inject, ServiceUnavailableException } from '@nestjs/common';
import { DatabaseChangeMonitor } from '../../database/change-log/database-change-monitor';
import { SERVICE_SHUTDOWN_SIGNAL } from '../../common/shutdown.tokens';
import type { HealthCheckResponse } from './health.controller.types';

@Controller()
export class HealthController {
  constructor(
    private readonly databaseChangeMonitor: DatabaseChangeMonitor,
    @Inject(SERVICE_SHUTDOWN_SIGNAL) private readonly shutdownSignal: AbortSignal,
  ) {}

  @Get('liveness')
  getLiveness(): HealthCheckResponse {
    return { status: 'ok' };
  }

  @Get('readiness')
  getReadiness(): HealthCheckResponse {
    if (this.shutdownSignal.aborted) {
      throw new ServiceUnavailableException('Service is shutting down');
    }
    if (!this.databaseChangeMonitor.getIsReady()) {
      throw new ServiceUnavailableException('Database change monitoring is not ready');
    }

    return { status: 'ok' };
  }
}
