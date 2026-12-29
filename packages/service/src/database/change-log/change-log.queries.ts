import type { Knex } from 'knex';
import type { ChangeLogRow, OldestOpenTransactionRow } from './change-log.queries.types';
import { fetchRows } from '../sql.utils';

const FETCH_OLDEST_OPEN_TRANSACTION_ID_SQL = `
  SELECT pg_snapshot_xmin(pg_current_snapshot())::text AS "oldestOpenTransactionId"`;

const FETCH_CHANGE_LOG_ROWS_SQL = `
  SELECT sequence::text AS sequence, kind, eagle_id::text AS "changedId", keys AS "changeKeys",
         impact AS "queryImpact", changed_fields AS "changedFields"
    FROM board.change_log
   WHERE transaction_id >= ?::xid8
   ORDER BY sequence`;

export const fetchOldestOpenTransactionId = async (transaction: Knex.Transaction): Promise<string> => {
  const [row] = await fetchRows<OldestOpenTransactionRow>(transaction, {
    sql: FETCH_OLDEST_OPEN_TRANSACTION_ID_SQL,
    bindings: [],
  });

  return row.oldestOpenTransactionId;
};

export const fetchChangeLogRows = async (
  transaction: Knex.Transaction,
  oldestTransactionId: string,
): Promise<ChangeLogRow[]> =>
  fetchRows(transaction, { sql: FETCH_CHANGE_LOG_ROWS_SQL, bindings: [oldestTransactionId] });
