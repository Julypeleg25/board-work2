import { DATABASE_READ_FAILURE_REASON } from './database-read.errors.constants';
import type { DatabaseReadFailureReason } from './database-read.errors.types';

/** A database read failed for a reason the service reports to callers and metrics by `reason`. */
export class DatabaseReadError extends Error {
  override readonly name = 'DatabaseReadError';

  constructor(
    readonly reason: DatabaseReadFailureReason,
    message: string,
    errorOptions?: ErrorOptions,
  ) {
    super(message, errorOptions);
  }
}

export const getDatabaseReadFailureReason = (error: unknown): DatabaseReadFailureReason | undefined =>
  error instanceof DatabaseReadError ? error.reason : undefined;

/** The caller cancelled or the service is shutting down; `cause` is whatever the interrupted step threw. */
export const createDatabaseReadCancelledError = (cause?: unknown): DatabaseReadError =>
  new DatabaseReadError(DATABASE_READ_FAILURE_REASON.READ_CANCELLED, 'Database read cancelled', { cause });
