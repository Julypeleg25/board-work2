export interface SyncCountRow {
  readonly synced_row_count: number;
}

export interface EagleSyncQueueStatsRow {
  readonly queued_row_count: string;
  readonly failed_row_count: string;
  readonly oldest_fresh_row_age_seconds: number | null;
}
