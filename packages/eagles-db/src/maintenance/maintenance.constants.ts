import type { MaintenanceJob } from './maintenance.types';

export const SYNC_QUEUE_DRAIN_JOB: MaintenanceJob = {
  name: 'queue drain',
  statement: 'SELECT board.sync_queued_eagles(?) AS handled_rows',
  rowLimit: 500,
  intervalMs: 1_000,
};

export const CHANGE_LOG_CLEANUP_JOB: MaintenanceJob = {
  name: 'change-log cleanup',
  statement: 'SELECT board.delete_expired_change_log_rows(?) AS handled_rows',
  rowLimit: 10_000,
  intervalMs: 3_600_000,
};

export const MAINTENANCE_JOBS: readonly MaintenanceJob[] = [SYNC_QUEUE_DRAIN_JOB, CHANGE_LOG_CLEANUP_JOB];
