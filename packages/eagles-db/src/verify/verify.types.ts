export interface VerifyCheck {
  readonly name: string;
  readonly passed: boolean;
  readonly detail?: string;
}

export interface SyncQueueState {
  readonly queuedRows: number;
  readonly failingRows: number;
  readonly oldestAgeSeconds: number;
}

export interface VerifyResult {
  readonly checks: readonly VerifyCheck[];
  readonly syncQueue?: SyncQueueState;
}

export interface BoardCatalogRow {
  readonly objects_installed: boolean;
  readonly trigger_count: number;
  readonly not_always_enabled_count: number;
  readonly invalid_indexes: string | null;
}

export interface SyncQueueStateRow {
  readonly queued_rows: number;
  readonly failing_rows: number;
  readonly oldest_age_seconds: number;
}

export type ReportVerifyResult = (verifyResult: VerifyResult) => void;
