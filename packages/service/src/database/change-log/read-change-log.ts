import type { Knex } from 'knex';
import { readPrimaryWalPosition } from '../wal/database-wal-state.queries';
import { toChangeEvent } from './change-event.utils';
import { readChangeLogPosition, readChangeLogRows } from './change-log.queries';
import type { ChangeLogReadPosition, ChangeLogReadResult } from './read-change-log.types';

export const readChangeLog = async (
  transaction: Knex.Transaction,
  previousReadPosition?: ChangeLogReadPosition,
): Promise<ChangeLogReadResult> => {
  const readPosition = await readChangeLogPosition(transaction);

  const changeLogRows =
    !!previousReadPosition && previousReadPosition !== readPosition
      ? await readChangeLogRows(transaction, previousReadPosition)
      : [];

  const requiredWalPosition = await readPrimaryWalPosition(transaction);

  return {
    changes: changeLogRows.map(toChangeEvent),
    changeDetectionDelaySeconds: changeLogRows.reduce(
      (detectionDelay, row) => Math.max(detectionDelay, row.detection_delay_seconds),
      0,
    ),
    nextReadPosition: readPosition,
    requiredWalPosition,
  };
};
