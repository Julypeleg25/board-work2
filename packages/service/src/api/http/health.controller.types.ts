import type { DatabaseChangeMonitorHealth } from '../../database/change-log/database-change-monitor.types';
import type { ChangeLogCleanupHealth } from '../../database/change-log/change-log-cleanup.types';
import type { EagleRowSyncHealth } from '../../database/eagle-row-sync/eagle-row-sync.types';

export interface HealthCheckResponse {
  readonly status: 'ok';
}

// Used only for diagnostic health reporting.
export interface DependencyHealthResponse {
  readonly healthy: boolean;
  readonly isShuttingDown: boolean;
  readonly walHistoryChanged: boolean;
  readonly databaseChangeMonitorHealth: DatabaseChangeMonitorHealth;
  readonly eagleRowSyncHealth: EagleRowSyncHealth;
  readonly changeLogCleanupHealth: ChangeLogCleanupHealth;
}
