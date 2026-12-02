export const BYTES_PER_MEBIBYTE = 1024 * 1024;

export const LISTEN_HOST = '0.0.0.0';

export const MAX_REQUEST_SIZE_BYTES = 16 * BYTES_PER_MEBIBYTE;

export const DATABASE_CHANGE_MONITOR_SETTINGS = {
  pollIntervalMs: 250,
} as const;

export const CHANGE_MONITOR_STATEMENT_TIMEOUT_MS = 5000;

export const EAGLE_ROW_SYNC_SETTINGS = {
  syncIntervalMs: 5_000,
  statementTimeoutMs: 600_000,
} as const;
