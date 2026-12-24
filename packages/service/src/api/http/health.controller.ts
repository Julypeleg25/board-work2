import { Controller, Get, Inject, ServiceUnavailableException } from '@nestjs/common';
import { DatabaseChangeMonitor } from '../../database/change-log/database-change-monitor';
import { DatabaseQueryFetcher } from '../../database/database-query-fetcher/database-query-fetcher';
import { SERVICE_SHUTDOWN_CONTROLLER } from '../../app/eagles.tokens';

interface HealthCheckResponse {
  status: 'ok';
}

@Controller()
export class HealthController {
  constructor(
    private readonly databaseChangeMonitor: DatabaseChangeMonitor,
    private readonly databaseQueryFetcher: DatabaseQueryFetcher,
    @Inject(SERVICE_SHUTDOWN_CONTROLLER) private readonly serviceShutdownController: AbortController,
  ) {}

  @Get('liveness')
  checkLiveness(): HealthCheckResponse {
    return { status: 'ok' };
  }

  @Get('readiness')
  checkReadiness(): HealthCheckResponse {
    if (this.serviceShutdownController.signal.aborted) {
      throw new ServiceUnavailableException('Service is shutting down');
    }
    if (!this.databaseChangeMonitor.isReady()) {
      throw new ServiceUnavailableException('Database change monitoring is not ready');
    }
    if (!this.databaseQueryFetcher.getIsReadDatabaseAvailable()) {
      throw new ServiceUnavailableException('Read database is not available');
    }

    return { status: 'ok' };
  }
}
