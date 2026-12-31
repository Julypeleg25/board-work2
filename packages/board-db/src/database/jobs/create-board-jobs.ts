import type { BoardDbConfig } from '../../config/board-db-config.types';
import {
  CHANGE_LOG_CLEANUP_INTERVAL_MS,
  CHANGE_LOG_CLEANUP_MAX_ROWS,
  REBUILD_INTERVAL_MS,
  REBUILD_MAX_ROWS,
  SYNC_QUEUE_DRAIN_INTERVAL_MS,
  SYNC_QUEUE_DRAIN_MAX_ROWS,
} from './board-jobs.constants';
import type { BoardJob } from './board-jobs.types';

export const createBoardJobs = ({ changeLogRetentionMs }: BoardDbConfig): BoardJob[] => [
  {
    name: 'sync queue drain',
    statement: 'SELECT board.sync_queued_eagles(:maxRows)::int AS "handledRows"',
    parameters: { maxRows: SYNC_QUEUE_DRAIN_MAX_ROWS },
    intervalMs: SYNC_QUEUE_DRAIN_INTERVAL_MS,
    isSyncQueueStateRecorded: true,
  },
  {
    name: 'change-log cleanup',
    statement: `SELECT board.delete_expired_change_log_rows(:maxRows, :changeLogRetentionMs * interval '1 millisecond')::int AS "handledRows"`,
    parameters: { maxRows: CHANGE_LOG_CLEANUP_MAX_ROWS, changeLogRetentionMs },
    intervalMs: CHANGE_LOG_CLEANUP_INTERVAL_MS,
    isSyncQueueStateRecorded: false,
  },
  {
    name: 'rebuild',
    statement: 'SELECT board.rebuild_next_eagles(:maxRows)::int AS "handledRows"',
    parameters: { maxRows: REBUILD_MAX_ROWS },
    intervalMs: REBUILD_INTERVAL_MS,
    isSyncQueueStateRecorded: false,
  },
];
