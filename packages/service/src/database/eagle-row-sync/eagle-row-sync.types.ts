export interface EagleRowSyncConfig {
  readonly syncIntervalMs: number;
  readonly statementTimeoutMs: number;
}

/** Statistics of `board.eagle_sync_queue` from the last successful fetch. */
export interface EagleSyncQueueStats {
  readonly queuedRowCount: number;
  /**
   * Queued rows whose queued sync failed at least once; SQL keeps retrying them. A row queued because its inline
   * sync failed in a source write is not counted until a queued attempt fails too.
   */
  readonly failedRowCount: number;
  /** Age of the oldest queued row with no previous failed attempts; undefined when none qualify. */
  readonly oldestFreshRowAgeSeconds?: number;
  /** Completion time of this successful statistics fetch. */
  readonly fetchedAt: number;
}

/** Diagnostic snapshot returned by health reporting. */
export interface EagleRowSyncHealth {
  isHealthy: boolean;
  queuedRowCount?: number;
  failedRowCount?: number;
  oldestFreshRowAgeSeconds?: number;
  fetchedAt?: number;
}
