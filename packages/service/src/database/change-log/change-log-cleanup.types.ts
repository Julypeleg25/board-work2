// Used only for diagnostic health reporting.
export interface ChangeLogCleanupHealth {
  readonly lastSuccessfulCleanupAt?: number;
  readonly lastFailedCleanupAt?: number;
}
