export interface Check {
  readonly name: string;
  readonly passed: boolean;
  readonly detail: string;
}

export interface QueueState {
  readonly queuedRows: number;
  readonly failingRows: number;
  readonly oldestAgeSeconds: number;
}

export interface VerifyResult {
  readonly checks: readonly Check[];
  readonly queue?: QueueState;
}

export interface CatalogRow {
  readonly objects_installed: boolean;
  readonly trigger_count: number;
  readonly not_always_count: number;
  readonly invalid_indexes: string | null;
}

export interface QueueRow {
  readonly queued_rows: number;
  readonly failing_rows: number;
  readonly oldest_age_seconds: number;
}

export type ReportVerifyResult = (result: VerifyResult) => void;
