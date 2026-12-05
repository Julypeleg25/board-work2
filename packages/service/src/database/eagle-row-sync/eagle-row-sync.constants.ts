/** Rows requested by each queue synchronization batch. */
export const SYNC_BATCH_SIZE = 500;

/** Maximum full batches per loop iteration before yielding and checking whether queue statistics are due. */
export const MAX_BATCHES_PER_ITERATION = 20;

/** Statement timeout for fetching synchronization-queue statistics. */
export const SYNC_QUEUE_STATS_STATEMENT_TIMEOUT_MS = 5_000;

/** Maximum age of a never-failed queued row for healthy status. */
export const MAX_HEALTHY_QUEUED_AGE_SECONDS = 300;

/** Maximum age of the last successful statistics fetch for healthy status. */
export const MAX_SYNC_QUEUE_STATS_AGE_MS = 30_000;
