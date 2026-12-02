export const CLEANUP_INTERVAL_MS = 60 * 60 * 1000;

/** Delay after a full batch: more expired rows probably remain. */
export const CLEANUP_BATCH_DELAY_MS = 1_000;

export const CLEANUP_RETRY_DELAY_MS = 60_000;

export const CLEANUP_STATEMENT_TIMEOUT_MS = 5_000;

export const CLEANUP_LOCK_TIMEOUT_MS = 1_000;

/** Passed to `board.delete_expired_change_log_rows()`, the only place the batch size is defined. */
export const CHANGE_LOG_CLEANUP_BATCH_SIZE = 10_000;
