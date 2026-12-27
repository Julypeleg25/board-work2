import type { Knex } from 'knex';
import { toChangeEvent } from './change-event.utils';
import { readChangeLogRows, readOldestOpenTransactionId } from './change-log.queries';
import type { ChangeLogCursor, ChangeLogReadResult } from './read-change-log.types';

export const readChangeLog = async (
  transaction: Knex.Transaction,
  previousCursor?: ChangeLogCursor,
): Promise<ChangeLogReadResult> => {
  const oldestOpenTransactionId = await readOldestOpenTransactionId(transaction);
  const changeLogRows = await readChangeLogRows(
    transaction,
    previousCursor?.fromTransactionId ?? oldestOpenTransactionId,
  );
  const newRows = changeLogRows.filter((row) => !previousCursor?.previousSequences.has(row.sequence));

  return {
    changes: newRows.map(toChangeEvent),
    nextCursor: {
      fromTransactionId: oldestOpenTransactionId,
      previousSequences: new Set(changeLogRows.map((row) => row.sequence)),
    },
  };
};
