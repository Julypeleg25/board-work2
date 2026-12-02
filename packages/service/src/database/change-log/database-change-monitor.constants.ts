export const POLL_RETRY_DELAY_MS = 1_000;

export const POLL_ERROR_LOG_INTERVAL_MS = 10_000;

export const CHANGE_POLL_STATUS = {
  SUCCESS: 'success',
  FAILED: 'failed',
  /** Unread rows may have been deleted; every active result was invalidated at a new baseline. */
  RECOVERED: 'recovered',
} as const;

export const CHANGE_MONITOR_STATUS = {
  STARTING: 'STARTING',
  HEALTHY: 'HEALTHY',
  UNAVAILABLE: 'UNAVAILABLE',
  WAL_HISTORY_CHANGED: 'WAL_HISTORY_CHANGED',
  STOPPED: 'STOPPED',
} as const;
