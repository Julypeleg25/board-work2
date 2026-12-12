import type { Knex } from 'knex';
import type { Client } from 'pg';
import { DATABASE_READ_ERROR_REASON, DatabaseReadError } from '../database-read.errors';
import type { WalPosition } from './wal-position.types';
import { createWalSourceId, parseLsn } from './wal-position.utils';

interface PrimaryWalPositionRow {
  system_id: string;
  lsn: string;
  timeline: number;
}

interface ReadDatabaseWalStateRow {
  system_id: string;
  is_in_recovery: boolean;
  timeline: number;
  current_lsn: string;
}

interface QueryWalPositionRow {
  current_lsn: string;
}

const READ_PRIMARY_WAL_POSITION = `
  SELECT (SELECT system_identifier::text FROM pg_control_system()) AS system_id,
         primary_wal.insert_lsn::text AS lsn,
         ('x' || substr(pg_walfile_name(primary_wal.insert_lsn), 1, 8))::bit(32)::bigint::float8 AS timeline
    FROM (SELECT pg_current_wal_insert_lsn() AS insert_lsn) primary_wal`;

const READ_DATABASE_WAL_STATE = `
  SELECT (SELECT system_identifier::text FROM pg_control_system()) AS system_id,
         pg_is_in_recovery() AS is_in_recovery,
         (SELECT timeline_id FROM pg_control_checkpoint()) AS timeline,
         pg_last_wal_replay_lsn()::text AS current_lsn`;

const READ_QUERY_WAL_POSITION = 'SELECT pg_last_wal_replay_lsn()::text AS current_lsn';

export const readPrimaryWalPosition = async (transaction: Knex.Transaction): Promise<WalPosition> => {
  const {
    rows: [row],
  } = await transaction.raw<{ rows: PrimaryWalPositionRow[] }>(READ_PRIMARY_WAL_POSITION);

  return { walSourceId: createWalSourceId(row.system_id, row.timeline), lsn: parseLsn(row.lsn) };
};

export const readDatabaseWalPosition = async (connection: Client): Promise<WalPosition> => {
  const {
    rows: [row],
  } = await connection.query<ReadDatabaseWalStateRow>(READ_DATABASE_WAL_STATE);

  if (!row.is_in_recovery) {
    throw new DatabaseReadError(
      DATABASE_READ_ERROR_REASON.DATABASE_SOURCE_CHANGED,
      'Read database is not in recovery',
    );
  }

  return { walSourceId: createWalSourceId(row.system_id, row.timeline), lsn: parseLsn(row.current_lsn) };
};

export const readQueryWalPosition = async (
  transaction: Knex.Transaction,
  walSourceId: string,
): Promise<WalPosition> => {
  const {
    rows: [row],
  } = await transaction.raw<{ rows: QueryWalPositionRow[] }>(READ_QUERY_WAL_POSITION);

  return { walSourceId, lsn: parseLsn(row.current_lsn) };
};
