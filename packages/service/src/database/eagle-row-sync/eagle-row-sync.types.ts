export interface EagleRowSyncConfig {
  /** Wait between sync passes while the queue is empty. */
  readonly syncIntervalMs: number;
  /** Minimum time between two queue statistics fetches. */
  readonly queueStatsIntervalMs: number;
  readonly statementTimeoutMs: number;
}

/** Statistics of `board.eagle_sync_queue` at the last successful fetch. */
export interface EagleSyncQueueStats {
  /** Eagles with a pending refresh. The queue holds one row per eagle, however many source changes asked for it. */
  readonly queuedRowCount: number;
  /** Pending eagles whose latest request failed at least once; SQL retries them with a growing delay. */
  readonly failedRowCount: number;
  /**
   * Longest time a not-failing eagle has waited for a refresh covering all its requests; undefined when there is
   * none. Repeated requests do not restart it; a completed refresh that leaves a newer request does.
   */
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
