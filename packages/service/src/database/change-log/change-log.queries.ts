import type { Knex } from 'knex';
import type { ChangeLogRow } from './change-log.queries.types';

const READ_OLDEST_OPEN_TRANSACTION_ID_SQL = `
  SELECT pg_snapshot_xmin(pg_current_snapshot())::text AS oldest_open_transaction_id`;

const READ_CHANGE_LOG_ROWS_SQL = `
  SELECT sequence::text AS sequence, kind, eagle_id::text AS eagle_id, keys, impact, changed_fields,
         source_table
    FROM board.change_log
   WHERE transaction_id >= ?::xid8
   ORDER BY sequence`;

export const readOldestOpenTransactionId = async (transaction: Knex.Transaction): Promise<string> => {
  const {
    rows: [row],
  } = await transaction.raw<{ rows: { oldest_open_transaction_id: string }[] }>(
    READ_OLDEST_OPEN_TRANSACTION_ID_SQL,
  );

  return row.oldest_open_transaction_id;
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
