export const IDLE_IN_TRANSACTION_TIMEOUT_MS = 60_000;

/**
 * Provisional session tuning retained from the existing service. PostgreSQL applies it to each sort or hash
 * operation of a statement; it is not a total query, connection or Node.js memory limit.
 */
export const WORK_MEM = '16MB';

/** PostgreSQL 14 on Linux checks for a disconnected client during a statement instead of waiting for socket I/O. */
export const CLIENT_CONNECTION_CHECK_INTERVAL_MS = 1_000;

export const DATABASE_APPLICATION_NAMES = {
  READ: 'eagles-bff-read',
  CHANGE_MONITOR: 'eagles-bff-change-monitor',
  WRITE: 'eagles-bff-write',
} as const;

export const MAX_CHANGE_MONITOR_CONNECTIONS = 1;

export const MAX_WRITE_CONNECTIONS = 2;
