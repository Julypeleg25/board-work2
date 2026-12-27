import type { Knex } from 'knex';
import { toChangeEvent } from './change-event.utils';
import { fetchChangeLogRows, fetchOldestOpenTransactionId } from './change-log.queries';
import type { ChangeLogCursor, ChangeLogFetchResult } from './fetch-change-log.types';

export const fetchChangeLog = async (
  transaction: Knex.Transaction,
  previousCursor?: ChangeLogCursor,
): Promise<ChangeLogFetchResult> => {
  const oldestOpenTransactionId = await fetchOldestOpenTransactionId(transaction);
  const changeLogRows = await fetchChangeLogRows(
    transaction,
    previousCursor?.oldestOpenTransactionId ?? oldestOpenTransactionId,
  );
  const newRows = changeLogRows.filter((row) => !previousCursor?.previousSequences.has(row.sequence));

  return {
    changes: newRows.map(toChangeEvent),
    nextCursor: {
      oldestOpenTransactionId,
      previousSequences: new Set(changeLogRows.map((row) => row.sequence)),
    },
  };
};
