export interface EagleSyncQueueStats {
  readonly queuedRowCount: number;
  readonly failedRowCount: number;
  readonly oldestFreshRowAgeSeconds?: number;
}
