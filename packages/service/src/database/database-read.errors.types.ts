import type { DATABASE_READ_FAILURE_REASON } from './database-read.errors.constants';

export type DatabaseReadFailureReason =
  (typeof DATABASE_READ_FAILURE_REASON)[keyof typeof DATABASE_READ_FAILURE_REASON];
