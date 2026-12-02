export interface EagleRowSyncConfig {
  readonly syncIntervalMs: number;
  readonly statementTimeoutMs: number;
}

/** Statistics of `board.eagle_sync_queue` at the last successful fetch. */
export interface EagleSyncQueueStats {
  readonly queuedRowCount: number;
  /** Queued rows whose sync failed at least once; SQL keeps retrying them. */
  readonly failedRowCount: number;
  /** Age of the oldest row that has not failed yet; undefined when there is none. */
  readonly oldestFreshRowAgeSeconds?: number;
  readonly fetchedAt: number;
}

export interface EagleRowSyncHealth {
  readonly healthy: boolean;
  readonly queuedRowCount?: number;
  readonly failedRowCount?: number;
  readonly oldestFreshRowAgeSeconds?: number;
  readonly fetchedAt?: number;
}
