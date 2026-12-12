import type { LogFields } from '../common/logging/logging.types';

export const DATABASE_READ_ERROR_REASON = {
  READ_DATABASE_LAGGING: 'read_database_lagging',
  DATABASE_SOURCE_CHANGED: 'database_source_changed',
  READ_CANCELLED: 'read_cancelled',
} as const;

export type DatabaseReadErrorReason =
  (typeof DATABASE_READ_ERROR_REASON)[keyof typeof DATABASE_READ_ERROR_REASON];

export class DatabaseReadError extends Error {
  override readonly name = 'DatabaseReadError';
  readonly details?: LogFields;

  constructor(
    readonly reason: DatabaseReadErrorReason,
    message: string,
    options?: ErrorOptions & { readonly details?: LogFields },
  ) {
    super(message, options);
    this.details = options?.details;
  }
}

export const getDatabaseReadErrorReason = (error: unknown): DatabaseReadErrorReason | undefined =>
  error instanceof DatabaseReadError ? error.reason : undefined;
