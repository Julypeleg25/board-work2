/** `board.sync_queued_eagles` returns `int`, which pg parses to a number. */
export interface SyncedRowCountRow {
  readonly synced_row_count: number;
}

export interface EagleSyncQueueStatsRow {
  readonly queued_row_count: string;
  readonly failed_row_count: string;
  readonly oldest_fresh_row_age_seconds: number | null;
}
