import type { Knex } from 'knex';
import type { Client } from 'pg';
import type {
  PrimaryWalPositionRow,
  QueryWalPositionRow,
  ReplicaReplayStateRow,
} from './database-wal-state.types';

/** The primary's current WAL insert position and timeline; both are null on a standby. */
const READ_PRIMARY_WAL_POSITION = `
  SELECT (SELECT system_identifier::text FROM pg_control_system()) AS system_id,
         primary_wal.insert_lsn::text AS lsn,
         ('x' || substr(pg_walfile_name(primary_wal.insert_lsn), 1, 8))::bit(32)::bigint::float8 AS timeline
    FROM (SELECT CASE WHEN NOT pg_is_in_recovery() THEN pg_current_wal_insert_lsn() END AS insert_lsn) primary_wal`;

/**
 * PG14 has no SQL function for the timeline a standby applied WAL on, so the applied position is bracketed between
 * the last checkpoint and a later WAL receiver sample. MATERIALIZED and OFFSET 0 keep that order.
 */
const READ_REPLICA_REPLAY_STATE = `
  WITH checkpoint AS MATERIALIZED (
    SELECT timeline_id, checkpoint_lsn FROM pg_control_checkpoint()
  ), read_position AS MATERIALIZED (
    SELECT checkpoint.*, pg_last_wal_replay_lsn() AS current_lsn FROM checkpoint
  )
  SELECT (SELECT system_identifier::text FROM pg_control_system()) AS system_id,
         pg_is_in_recovery() AS is_in_recovery,
         pg_has_role(current_user, 'pg_read_all_stats', 'USAGE') AS can_read_wal_receiver,
         read_position.checkpoint_lsn::text AS checkpoint_lsn,
         read_position.timeline_id AS checkpoint_timeline,
         read_position.current_lsn::text AS current_lsn,
         receiver.status AS receiver_status,
         receiver.received_tli AS receiver_timeline,
         receiver.flushed_lsn::text AS received_lsn
    FROM read_position LEFT JOIN LATERAL (
      SELECT * FROM pg_stat_get_wal_receiver() WHERE read_position.current_lsn IS NOT NULL OFFSET 0
    ) receiver ON true`;

const READ_QUERY_WAL_POSITION = `
  SELECT pg_is_in_recovery() AS is_in_recovery,
         pg_last_wal_replay_lsn()::text AS current_lsn`;

export const queryPrimaryWalPosition = async (
  transaction: Knex.Transaction,
): Promise<PrimaryWalPositionRow> => {
  const {
    rows: [row],
  } = await transaction.raw<{ rows: PrimaryWalPositionRow[] }>(READ_PRIMARY_WAL_POSITION);
  
  return row;
};

/** How far the read replica has replayed the primary's WAL, and whether its WAL receiver is streaming. */
export const queryReplicaReplayState = async (connection: Client): Promise<ReplicaReplayStateRow> => {
  const {
    rows: [row],
  } = await connection.query<ReplicaReplayStateRow>(READ_REPLICA_REPLAY_STATE);

  return row;
};

export const queryWalPosition = async (transaction: Knex.Transaction): Promise<QueryWalPositionRow> => {
  const {
    rows: [row],
  } = await transaction.raw<{ rows: QueryWalPositionRow[] }>(READ_QUERY_WAL_POSITION);

  return row;
};
