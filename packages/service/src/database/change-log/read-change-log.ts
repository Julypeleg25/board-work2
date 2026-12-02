import type { Knex } from 'knex';
import { readPrimaryWalPosition } from '../wal/database-wal-state';
import { toChangeEvent } from './change-event.utils';
import { CHANGE_LOG_READ_RESULT } from './change-log.constants';
import { readChangeLogRows, readChangeLogState } from './change-log.queries';
import type { ChangeLogReadPosition, ChangeLogReadResult } from './read-change-log.types';

/**
 * Reads the changes that became visible since `previousReadPosition`, inside one read-only repeatable-read transaction
 * on the primary. `sequence` order is not commit order, so rows are selected by transaction visibility, not by a
 * sequence cursor. Without a previous position it only records where to start: nothing from the past is replayed.
 */
export const readChangeLog = async (
  transaction: Knex.Transaction,
  previousReadPosition?: ChangeLogReadPosition,
): Promise<ChangeLogReadResult> => {
  const changeLogState = await readChangeLogState(transaction, previousReadPosition);
  // Unread rows may be gone: the current snapshot becomes the new read position, and the WAL position sampled after it
  // is the requirement for fetching every active result again. It also lets the monitor check the database history.
  if (changeLogState.hasMissedChanges) {
    return {
      kind: CHANGE_LOG_READ_RESULT.MISSED_CHANGES,
      nextReadPosition: changeLogState.readPosition,
      requiredWalPosition: await readPrimaryWalPosition(transaction),
    };
  }

  // An unchanged native transaction snapshot needs no additional change-log row read.
  const rows =
    !!previousReadPosition && previousReadPosition !== changeLogState.readPosition
      ? await readChangeLogRows(transaction, previousReadPosition)
      : [];

  // Read after the rows: a replica at this position includes every row read so far.
  const requiredWalPosition = await readPrimaryWalPosition(transaction);

  return {
    kind: CHANGE_LOG_READ_RESULT.READ,
    changes: rows.map(toChangeEvent),
    nextReadPosition: changeLogState.readPosition,
    requiredWalPosition,
  };
};
