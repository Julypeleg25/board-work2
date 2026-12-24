import type { Knex } from 'knex';
import { readReplayedWalLsnInTransaction } from '../wal/wal-lsn.queries';
import { toChangeEvent } from './change-event.utils';
import { readChangeLogRows, readOldestRunningTransactionId } from './change-log.queries';
import type { ChangeLogReadPosition, ChangeLogReadResult } from './read-change-log.types';

export const readChangeLog = async (
  transaction: Knex.Transaction,
  previousReadPosition?: ChangeLogReadPosition,
): Promise<ChangeLogReadResult> => {
  const oldestRunningTransactionId = await readOldestRunningTransactionId(transaction);
  const changeLogRows = await readChangeLogRows(
    transaction,
    previousReadPosition?.oldestRunningTransactionId ?? oldestRunningTransactionId,
  );
  const replayedLsn = await readReplayedWalLsnInTransaction(transaction);

  const newChangeLogRows = previousReadPosition
    ? changeLogRows.filter((row) => !previousReadPosition.readSequences.has(row.sequence))
    : [];

  return {
    changes: newChangeLogRows.map(toChangeEvent),
    changeDetectionDelaySeconds: newChangeLogRows.reduce(
      (detectionDelay, row) => Math.max(detectionDelay, row.detection_delay_seconds),
      0,
    ),
    nextReadPosition: {
      oldestRunningTransactionId,
      readSequences: new Set(changeLogRows.map((row) => row.sequence)),
    },
    replayedLsn,
  };
};
