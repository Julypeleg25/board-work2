export const POLL_RETRY_DELAY_MS = 1_000;

export const CHANGE_POLL_STATUS = {
  SUCCESS: 'success',
  FAILED: 'failed',
  RECOVERED: 'recovered',
} as const;

export const CHANGE_MONITOR_STATUS = {
  STARTING: 'STARTING',
  HEALTHY: 'HEALTHY',
  UNAVAILABLE: 'UNAVAILABLE',
  WAL_HISTORY_CHANGED: 'WAL_HISTORY_CHANGED',
  STOPPED: 'STOPPED',
} as const;
