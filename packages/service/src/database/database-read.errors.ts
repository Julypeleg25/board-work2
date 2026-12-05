export const DATABASE_READ_ERROR_REASON = {
  READ_DATABASE_LAGGING: 'read_database_lagging',
  DATABASE_SOURCE_CHANGED: 'database_source_changed',
  CHANGE_TRACKING_UNAVAILABLE: 'change_tracking_unavailable',
  READ_DATABASE_PERMISSION_MISSING: 'read_database_permission_missing',
  READ_CANCELLED: 'read_cancelled',
} as const;

export type DatabaseReadErrorReason =
  (typeof DATABASE_READ_ERROR_REASON)[keyof typeof DATABASE_READ_ERROR_REASON];

/** A database read failed for a reason the service reports to callers and metrics by `reason`. */
export class DatabaseReadError extends Error {
  override readonly name = 'DatabaseReadError';

  constructor(
    readonly reason: DatabaseReadErrorReason,
    message: string,
    options?: ErrorOptions,
  ) {
    super(message, options);
  }
}

export const getDatabaseReadErrorReason = (
  error: unknown,
): DatabaseReadErrorReason | undefined =>
  error instanceof DatabaseReadError ? error.reason : undefined;

/** The caller cancelled or the service is shutting down; `cause` is whatever the interrupted step threw. */
export const createDatabaseReadCancellationError = (cause?: unknown): DatabaseReadError =>
  new DatabaseReadError(DATABASE_READ_ERROR_REASON.READ_CANCELLED, 'Database read cancelled', { cause });
