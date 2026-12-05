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

/** The primary's current WAL position: every transaction committed so far is at or before it. */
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

/**
 * Establishes read-database WAL progress before opening the transaction. Unavailable replication information or
 * progress that cannot yet be tied to the receiver's timeline leaves this attempt unsuccessful.
 */
export const readDatabaseWalPosition = async (connection: Client): Promise<WalPosition | undefined> => {
  const row = await queryReadDatabaseWalState(connection);
  // "In recovery" is PostgreSQL's term for a standby that replays the primary's WAL. A connection that is not in
  // recovery reached a primary (a promoted standby, or wrong routing), whose positions the service cannot use.
  if (!row.is_in_recovery) {
    throw new DatabaseReadError(
      DATABASE_READ_ERROR_REASON.DATABASE_SOURCE_CHANGED,
      'Read database is not in recovery',
    );
  }
  // Without this role the receiver columns read as null, which would otherwise look like a permanent delay.
  if (!row.can_read_wal_receiver) {
    throw new DatabaseReadError(
      DATABASE_READ_ERROR_REASON.READ_DATABASE_PERMISSION_MISSING,
      'Read database requires pg_read_all_stats',
    );
  }
  // SQL NULL means "not available yet"; `=== null` tests exactly that (a numeric 0 or an empty string is a value).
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
  // Replay progress belongs to the receiver's timeline only between its checkpoint and received WAL samples.
  if (
    row.checkpoint_timeline !== row.receiver_timeline ||
    currentLsn < checkpointLsn ||
    currentLsn > receivedLsn
  ) {
    return undefined;
  }

  return { walSourceId: createWalSourceId(row.system_id, row.checkpoint_timeline), lsn: currentLsn };
};

/**
 * Samples WAL replay progress in the transaction's first read statement as a conservative upper visibility bound.
 * Reuses the source ID checked before opening the transaction on the same PostgreSQL session.
 */
export const readQueryWalPosition = async (
  transaction: Knex.Transaction,
  walSourceId: string,
): Promise<WalPosition> => {
  const row = await queryWalPosition(transaction);

  // The same check inside the query's transaction: the standby may have been promoted since (see above).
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
