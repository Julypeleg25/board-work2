import { Controller, Get, Inject, ServiceUnavailableException } from '@nestjs/common';
import { DatabaseChangeMonitor } from '../../database/change-log/database-change-monitor';
import { EagleRowSync } from '../../database/eagle-row-sync/eagle-row-sync';
import { ChangeLogCleanup } from '../../database/change-log/change-log-cleanup';
import { SERVICE_SHUTDOWN_CONTROLLER } from '../../app/eagles.tokens';
import type { HealthCheckResponse, DependencyHealthResponse } from './health.controller.types';

@Controller()
export class HealthController {
  constructor(
    private readonly databaseChangeMonitor: DatabaseChangeMonitor,
    private readonly eagleRowSync: EagleRowSync,
    private readonly changeLogCleanup: ChangeLogCleanup,
    @Inject(SERVICE_SHUTDOWN_CONTROLLER) private readonly serviceShutdownController: AbortController,
  ) {}

  /** A WAL source change fails liveness. */
  @Get('liveness')
  checkLiveness(): HealthCheckResponse {
    if (this.databaseChangeMonitor.hasWalSourceChanged()) {
      throw new ServiceUnavailableException('Database source changed; service restart required');
    }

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

    return { status: 'ok' };
  }

  @Get('health/dependencies')
  getDependencyHealth(): DependencyHealthResponse {
    const databaseChangeMonitorHealth = this.databaseChangeMonitor.getHealth();
    const eagleRowSyncHealth = this.eagleRowSync.getHealth();
    const isShuttingDown = this.serviceShutdownController.signal.aborted;

    return {
      isHealthy: !isShuttingDown && databaseChangeMonitorHealth.isHealthy && eagleRowSyncHealth.isHealthy,
      isShuttingDown,
      hasWalSourceChanged: this.databaseChangeMonitor.hasWalSourceChanged(),
      databaseChangeMonitorHealth,
      eagleRowSyncHealth,
      changeLogCleanupHealth: this.changeLogCleanup.getHealth(),
    };
  }
}
