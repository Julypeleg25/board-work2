import type { DatabaseChangeMonitorHealth } from '../../database/change-log/database-change-monitor.types';
import type { ChangeLogCleanupHealth } from '../../database/change-log/change-log-cleanup.types';
import type { EagleRowSyncHealth } from '../../database/eagle-row-sync/eagle-row-sync.types';

export interface HealthCheckResponse {
  status: 'ok';
}

export interface DependencyHealthResponse {
  isHealthy: boolean;
  isShuttingDown: boolean;
  hasWalSourceChanged: boolean;
  databaseChangeMonitorHealth: DatabaseChangeMonitorHealth;
  eagleRowSyncHealth: EagleRowSyncHealth;
  changeLogCleanupHealth: ChangeLogCleanupHealth;
}
