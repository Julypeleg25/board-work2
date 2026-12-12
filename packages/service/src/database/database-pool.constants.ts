export const IDLE_TRANSACTION_TIMEOUT_MS = 60_000;

export const WORK_MEM = '16MB';

export const CLIENT_CONNECTION_CHECK_INTERVAL_MS = 1_000;

export const DATABASE_POOL_NAMES = {
  READ: 'herd-board-read',
  CHANGE_MONITOR: 'herd-board-change-monitor',
  WRITE: 'herd-board-write',
} as const;

export const MAX_CHANGE_MONITOR_CONNECTIONS = 1;

export const MAX_WRITE_CONNECTIONS = 2;

export const CHANGE_MONITOR_STATEMENT_TIMEOUT_MS = 5_000;
