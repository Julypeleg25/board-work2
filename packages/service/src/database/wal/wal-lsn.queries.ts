import type { Knex } from 'knex';
import type { Client } from 'pg';

export interface ReadDatabaseWalState {
  readonly replayedLsn: string;
  readonly isRequiredLsnReplayed: boolean;
}

const READ_REPLAYED_WAL_LSN = 'SELECT pg_last_wal_replay_lsn()::text AS lsn';

const READ_DATABASE_WAL_STATE = `
  SELECT pg_last_wal_replay_lsn()::text AS "replayedLsn",
         pg_last_wal_replay_lsn() >= $1::pg_lsn AS "isRequiredLsnReplayed"`;

export const readReplayedWalLsnInTransaction = async (transaction: Knex.Transaction): Promise<string> => {
  const {
    rows: [row],
  } = await transaction.raw<{ rows: { lsn: string }[] }>(READ_REPLAYED_WAL_LSN);

  return row.lsn;
};

export const readReplayedWalLsn = async (connection: Client): Promise<string> => {
  const {
    rows: [row],
  } = await connection.query<{ lsn: string }>(READ_REPLAYED_WAL_LSN);

  return row.lsn;
};

export const readDatabaseWalState = async (
  connection: Client,
  requiredLsn: string,
): Promise<ReadDatabaseWalState> => {
  const {
    rows: [walState],
  } = await connection.query<ReadDatabaseWalState>(READ_DATABASE_WAL_STATE, [requiredLsn]);

  return walState;
};
