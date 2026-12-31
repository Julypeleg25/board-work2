import type { Knex } from 'knex';
import { fetchRows } from '../sql.utils';
import type {
  ChangeLogCursor,
  ChangeLogFetchResult,
  ChangeLogRow,
  OldestOpenTransactionRow,
} from './fetch-change-log.types';

const FETCH_OLDEST_OPEN_TRANSACTION_ID_SQL = `
  SELECT pg_snapshot_xmin(pg_current_snapshot())::text AS "oldestOpenTransactionId"`;

const FETCH_CHANGE_LOG_ROWS_SQL = `
  SELECT sequence::text AS sequence, kind, eagle_id::text AS "changedId", keys AS "changeKeys",
         impact AS "queryImpact", changed_fields AS "changedFields"
    FROM board.change_log
   WHERE transaction_id >= ?::xid8
   ORDER BY sequence`;

export const fetchChangeLog = async (
  transaction: Knex.Transaction,
  previousCursor?: ChangeLogCursor,
): Promise<ChangeLogFetchResult> => {
  const [{ oldestOpenTransactionId }] = await fetchRows<OldestOpenTransactionRow>(transaction, {
    sql: FETCH_OLDEST_OPEN_TRANSACTION_ID_SQL,
    bindings: [],
  });
  const changeLogRows = await fetchRows<ChangeLogRow>(transaction, {
    sql: FETCH_CHANGE_LOG_ROWS_SQL,
    bindings: [previousCursor?.oldestOpenTransactionId ?? oldestOpenTransactionId],
  });
  const newRows = changeLogRows.filter((row) => !previousCursor?.previousSequences.has(row.sequence));

  return {
    changes: newRows.map(({ sequence: _sequence, ...change }) => change),
    nextCursor: {
      oldestOpenTransactionId,
      previousSequences: new Set(changeLogRows.map((row) => row.sequence)),
    },
  };
};
