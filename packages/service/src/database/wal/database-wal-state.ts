import type { Knex } from 'knex';
import type { Client } from 'pg';
import { DATABASE_READ_ERROR_REASON, DatabaseReadError } from '../database-read.errors';
import {
  queryPrimaryWalPosition,
  queryReadDatabaseWalState,
  queryWalPosition,
} from './database-wal-state.queries';
import { parseLsn, createWalSourceId } from './wal-position.utils';
import type { WalPosition } from './wal-position.types';

const WAL_RECEIVER_STREAMING_STATUS = 'streaming';

export const readPrimaryWalPosition = async (transaction: Knex.Transaction): Promise<WalPosition> => {
  const row = await queryPrimaryWalPosition(transaction);

  if (row.lsn === null || row.timeline === null) {
    throw new DatabaseReadError(
      DATABASE_READ_ERROR_REASON.DATABASE_SOURCE_CHANGED,
      'Change monitor database is not a primary',
    );
  }

  return { walSourceId: createWalSourceId(row.system_id, row.timeline), lsn: parseLsn(row.lsn) };
};

export const readDatabaseWalPosition = async (connection: Client): Promise<WalPosition | undefined> => {
  const row = await queryReadDatabaseWalState(connection);
  if (!row.is_in_recovery) {
    throw new DatabaseReadError(
      DATABASE_READ_ERROR_REASON.DATABASE_SOURCE_CHANGED,
      'Read database is not in recovery',
    );
  }
  if (!row.can_read_wal_receiver) {
    throw new DatabaseReadError(
      DATABASE_READ_ERROR_REASON.READ_DATABASE_PERMISSION_MISSING,
      'Read database requires pg_read_all_stats',
    );
  }
  if (
    row.current_lsn === null ||
    row.received_lsn === null ||
    row.receiver_timeline === null ||
    row.receiver_status !== WAL_RECEIVER_STREAMING_STATUS
  ) {
    return undefined;
  }

  const currentLsn = parseLsn(row.current_lsn);
  const checkpointLsn = parseLsn(row.checkpoint_lsn);
  const receivedLsn = parseLsn(row.received_lsn);
  if (
    row.checkpoint_timeline !== row.receiver_timeline ||
    currentLsn < checkpointLsn ||
    currentLsn > receivedLsn
  ) {
    return undefined;
  }

  return { walSourceId: createWalSourceId(row.system_id, row.checkpoint_timeline), lsn: currentLsn };
};

export const readQueryWalPosition = async (
  transaction: Knex.Transaction,
  walSourceId: string,
): Promise<WalPosition> => {
  const row = await queryWalPosition(transaction);

  if (!row.is_in_recovery) {
    throw new DatabaseReadError(
      DATABASE_READ_ERROR_REASON.DATABASE_SOURCE_CHANGED,
      'Read database is no longer in recovery',
    );
  }
  if (row.current_lsn === null) {
    throw new DatabaseReadError(
      DATABASE_READ_ERROR_REASON.DATABASE_SOURCE_CHANGED,
      'Query WAL position is unavailable',
    );
  }

  return { walSourceId, lsn: parseLsn(row.current_lsn) };
};
