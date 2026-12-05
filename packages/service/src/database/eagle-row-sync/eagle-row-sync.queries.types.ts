/** `board.sync_queued_eagles` returns `int`, which pg parses to a number. */
export interface SyncCountRow {
  readonly synced_row_count: number;
}

/** Database row returned by the sync queue statistics query. */
export interface EagleSyncQueueStatsRow {
  readonly queued_row_count: string;
  readonly failed_row_count: string;
  readonly oldest_fresh_row_age_seconds: number | null;
}
