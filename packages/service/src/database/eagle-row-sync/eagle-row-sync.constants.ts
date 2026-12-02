export const SYNC_BATCH_SIZE = 500;

/** Batches synced per loop iteration before the loop yields to the event loop and checks whether queue stats are due. */
export const MAX_BATCHES_PER_ITERATION = 20;

export const EAGLE_SYNC_QUEUE_STATS_STATEMENT_TIMEOUT_MS = 5_000;

export const MAX_HEALTHY_QUEUED_AGE_SECONDS = 300;

export const MAX_EAGLE_SYNC_QUEUE_STATS_AGE_MS = 30_000;
