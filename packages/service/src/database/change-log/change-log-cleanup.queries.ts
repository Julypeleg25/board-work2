import type { Knex } from 'knex';
import { CLEANUP_BATCH_SIZE, CLEANUP_STATEMENT_TIMEOUT_MS } from './change-log-cleanup.constants';

const SET_CLEANUP_STATEMENT_TIMEOUT_SQL = "SELECT set_config('statement_timeout', ?, true)";

const DELETE_EXPIRED_CHANGE_LOG_ROWS_SQL = `
  SELECT board.delete_expired_change_log_rows(?)::int AS deleted_row_count`;

export const deleteExpiredChangeLogRows = (writeDatabasePool: Knex): Promise<number> =>
  writeDatabasePool.transaction(
    async (transaction) => {
      await transaction.raw(SET_CLEANUP_STATEMENT_TIMEOUT_SQL, [`${CLEANUP_STATEMENT_TIMEOUT_MS}ms`]);
      const {
        rows: [{ deleted_row_count: deletedRowCount }],
      } = await transaction.raw<{ rows: { deleted_row_count: number }[] }>(
        DELETE_EXPIRED_CHANGE_LOG_ROWS_SQL,
        [CLEANUP_BATCH_SIZE],
      );

      return deletedRowCount;
    },
    { isolationLevel: 'read committed' },
  );
