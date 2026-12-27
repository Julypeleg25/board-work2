import type { Knex } from 'knex';
import type { ChangeLogRow, OldestOpenTransactionRow } from './change-log.queries.types';
import type { QueryRows, SingleQueryRow } from '../sql.types';

const FETCH_OLDEST_OPEN_TRANSACTION_ID_SQL = `
  SELECT pg_snapshot_xmin(pg_current_snapshot())::text AS oldest_open_transaction_id`;

const FETCH_CHANGE_LOG_ROWS_SQL = `
  SELECT sequence::text AS sequence, kind, eagle_id::text AS eagle_id, keys, impact, changed_fields,
         source_table
    FROM board.change_log
   WHERE transaction_id >= ?::xid8
   ORDER BY sequence`;

export const fetchOldestOpenTransactionId = async (transaction: Knex.Transaction): Promise<string> => {
  const {
    rows: [row],
  } = await transaction.raw<SingleQueryRow<OldestOpenTransactionRow>>(FETCH_OLDEST_OPEN_TRANSACTION_ID_SQL);

  return row.oldest_open_transaction_id;
};

export const fetchChangeLogRows = async (
  transaction: Knex.Transaction,
  oldestTransactionId: string,
): Promise<ChangeLogRow[]> => {
  const { rows } = await transaction.raw<QueryRows<ChangeLogRow>>(FETCH_CHANGE_LOG_ROWS_SQL, [
    oldestTransactionId,
  ]);

  return rows;
};
