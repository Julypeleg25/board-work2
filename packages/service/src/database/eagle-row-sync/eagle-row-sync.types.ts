export interface EagleRowSyncConfig {
  readonly syncIntervalMs: number;
  readonly statementTimeoutMs: number;
}

export interface EagleSyncQueueStats {
  readonly queuedRowCount: number;
  readonly failedRowCount: number;
  readonly oldestFreshRowAgeSeconds?: number;
  readonly fetchedAt: number;
}

export interface EagleRowSyncHealth {
  isHealthy: boolean;
  queuedRowCount?: number;
  failedRowCount?: number;
  oldestFreshRowAgeSeconds?: number;
  fetchedAt?: number;
}
