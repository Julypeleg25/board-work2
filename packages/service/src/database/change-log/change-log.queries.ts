import type { Knex } from 'knex';
import type { ChangeLogRow } from './change-log.queries.types';

const READ_OLDEST_RUNNING_TRANSACTION_ID_SQL = `
  SELECT pg_snapshot_xmin(pg_current_snapshot())::text AS oldest_running_transaction_id`;

const READ_CHANGE_LOG_ROWS_SQL = `
  SELECT sequence::text AS sequence, kind, eagle_id::text AS eagle_id, keys, impact, changed_fields,
         source_table, EXTRACT(EPOCH FROM clock_timestamp() - changed_at)::float8 AS detection_delay_seconds
    FROM board.change_log
   WHERE transaction_id >= ?::xid8
   ORDER BY sequence`;

export const readOldestRunningTransactionId = async (transaction: Knex.Transaction): Promise<string> => {
  const {
    rows: [row],
  } = await transaction.raw<{ rows: { oldest_running_transaction_id: string }[] }>(
    READ_OLDEST_RUNNING_TRANSACTION_ID_SQL,
  );

  return row.oldest_running_transaction_id;
};

export const readChangeLogRows = async (
  transaction: Knex.Transaction,
  oldestTransactionId: string,
): Promise<ChangeLogRow[]> => {
  const { rows } = await transaction.raw<{ rows: ChangeLogRow[] }>(READ_CHANGE_LOG_ROWS_SQL, [
    oldestTransactionId,
  ]);

  return rows;
};
