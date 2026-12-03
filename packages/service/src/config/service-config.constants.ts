export const BYTES_PER_MEBIBYTE = 1024 * 1024;

export const LISTEN_HOST = '0.0.0.0';

export const MAX_REQUEST_SIZE_BYTES = 16 * BYTES_PER_MEBIBYTE;

export const DATABASE_CHANGE_MONITOR_SETTINGS = {
  pollIntervalMs: 250,
} as const;

export const CHANGE_MONITOR_STATEMENT_TIMEOUT_MS = 5000;

/**
 * Every source change reaches `board.eagle_row` through the sync queue, so the idle interval is the worst-case wait
 * before a change starts to be synced. At 200 ms an idle pod runs five short transactions a second against the
 * primary (each finds no pending row through a partial index); queue statistics keep their own 5 s interval.
 */
export const EAGLE_ROW_SYNC_SETTINGS = {
  syncIntervalMs: 200,
  queueStatsIntervalMs: 5_000,
  statementTimeoutMs: 600_000,
} as const;
