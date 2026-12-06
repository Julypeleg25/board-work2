import type { Knex } from 'knex';
import { readPrimaryWalPosition } from '../wal/database-wal-state';
import { toChangeEvent } from './change-event.utils';
import { CHANGE_LOG_READ_RESULT } from './change-log.constants';
import { readChangeLogRows, readChangeLogState } from './change-log.queries';
import type { ChangeLogReadPosition, ChangeLogReadResult } from './read-change-log.types';

export const readChangeLog = async (
  transaction: Knex.Transaction,
  previousReadPosition?: ChangeLogReadPosition,
): Promise<ChangeLogReadResult> => {
  const readState = await readChangeLogState(transaction, previousReadPosition);
  if (readState.hasMissedChanges) {
    return {
      kind: CHANGE_LOG_READ_RESULT.MISSED_CHANGES,
      nextReadPosition: readState.readPosition,
      requiredWalPosition: await readPrimaryWalPosition(transaction),
    };
  }

  const changeLogRows =
    !!previousReadPosition && previousReadPosition !== readState.readPosition
      ? await readChangeLogRows(transaction, previousReadPosition)
      : [];

  const requiredWalPosition = await readPrimaryWalPosition(transaction);

  return {
    kind: CHANGE_LOG_READ_RESULT.READ,
    changes: changeLogRows.map(toChangeEvent),
    nextReadPosition: readState.readPosition,
    requiredWalPosition,
  };
};
