/**
 * Retry window after the first read attempt returns no usable WAL position. The initial attempt is immediate; retries
 * wait WAL_POSITION_RETRY_DELAY_MS and check the deadline before waiting, so the final delay and read may extend past
 * it. Each read also has its own acquisition and statement timeouts.
 */
export const WAL_POSITION_RETRY_TIMEOUT_MS = 5_000;

/** Delay between individual read attempts while waiting for the required WAL position. */
export const WAL_POSITION_RETRY_DELAY_MS = 100;

/** Delay before scheduling another attempt after a failed fetch, separate from the WAL-position retry loop. */
export const FAILED_FETCH_RETRY_DELAY_MS = 1_000;
