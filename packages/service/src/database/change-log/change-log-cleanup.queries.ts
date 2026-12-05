import type { Knex } from 'knex';
import {
  CLEANUP_BATCH_SIZE,
  CLEANUP_LOCK_TIMEOUT_MS,
  CLEANUP_STATEMENT_TIMEOUT_MS,
} from './change-log-cleanup.constants';
import type { DeletedChangeLogCountRow } from './change-log-cleanup.types';

// Transaction-local (`true`): the shared write-pool connection keeps its own settings for the next borrower.
const SET_CLEANUP_TIMEOUTS_SQL = `
  SELECT set_config('statement_timeout', ?, true), set_config('lock_timeout', ?, true)`;

const DELETE_EXPIRED_CHANGE_LOG_ROWS_SQL = `
  SELECT board.delete_expired_change_log_rows(?) AS deleted_row_count`;

/** Deletes one batch of expired rows and advances the deletion progress; resolves once the transaction committed. */
export const deleteExpiredChangeLogRows = (writeDatabasePool: Knex): Promise<number> =>
  writeDatabasePool.transaction(
    async (transaction) => {
      await transaction.raw(SET_CLEANUP_TIMEOUTS_SQL, [
        `${CLEANUP_STATEMENT_TIMEOUT_MS}ms`,
        `${CLEANUP_LOCK_TIMEOUT_MS}ms`,
      ]);
      const {
        rows: [{ deleted_row_count: deletedRowCount }],
      } = await transaction.raw<{ rows: DeletedChangeLogCountRow[] }>(
        DELETE_EXPIRED_CHANGE_LOG_ROWS_SQL,
        [CLEANUP_BATCH_SIZE],
      );
      return Number(deletedRowCount);
    },
    { isolationLevel: 'read committed' },
  );
