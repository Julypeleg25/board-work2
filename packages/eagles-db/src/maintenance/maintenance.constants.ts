import type { MaintenanceJob } from './maintenance.types';

export const SYNC_QUEUE_DRAIN_JOB: MaintenanceJob = {
  name: 'queue drain',
  statement: 'SELECT board.sync_queued_eagles(?) AS handled_rows',
  rowLimit: 500,
  parametersAfterRowLimit: [],
  intervalMs: 1_000,
};

export const CHANGE_LOG_CLEANUP_JOB_NAME = 'change-log cleanup';
export const CHANGE_LOG_CLEANUP_STATEMENT =
  'SELECT board.delete_expired_change_log_rows(?, make_interval(hours => ?)) AS handled_rows';
export const CHANGE_LOG_CLEANUP_ROW_LIMIT = 10_000;
export const CHANGE_LOG_CLEANUP_INTERVAL_MS = 3_600_000;
