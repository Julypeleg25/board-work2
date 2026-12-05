/** Cleanup timestamps reported through `/health/dependencies`. */
export interface ChangeLogCleanupHealth {
  readonly lastSuccessfulCleanupAt?: number;
  readonly lastFailedCleanupAt?: number;
}

export interface DeletedChangeLogCountRow {
  readonly deleted_row_count: string;
}
