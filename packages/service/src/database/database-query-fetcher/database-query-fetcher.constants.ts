/**
 * How long a read keeps retrying while the read replica is behind the required WAL position, counted from the first
 * attempt that found it behind. Each attempt keeps its own connection-acquisition and statement timeouts.
 */
export const REPLICA_LAG_TIMEOUT_MS = 5_000;

/** Pause between attempts while the read replica is behind the required WAL position. */
export const REPLICA_LAG_RETRY_DELAY_MS = 100;

/** Delay before retrying a failed fetch. */
export const FETCH_RETRY_DELAY_MS = 1_000;
