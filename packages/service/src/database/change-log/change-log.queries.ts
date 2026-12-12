import type { Knex } from 'knex';
import type { ChangeLogRow } from './change-log.queries.types';
import type { ChangeLogReadPosition } from './read-change-log.types';

const READ_CHANGE_LOG_POSITION_SQL = `SELECT pg_current_snapshot()::text AS read_position`;

const READ_CHANGE_LOG_ROWS_SQL = `
  SELECT kind, eagle_id::text AS eagle_id, operation, keys, impact, changed_fields, source_table,
         EXTRACT(EPOCH FROM clock_timestamp() - changed_at)::float8 AS detection_delay_seconds
    FROM board.change_log
   WHERE transaction_id >= pg_snapshot_xmax(?::pg_snapshot)
      OR transaction_id = ANY (ARRAY(SELECT pg_snapshot_xip(?::pg_snapshot)))
   ORDER BY sequence`;

export const readChangeLogPosition = async (
  transaction: Knex.Transaction,
): Promise<ChangeLogReadPosition> => {
  const {
    rows: [positionRow],
  } = await transaction.raw<{ rows: { read_position: string }[] }>(READ_CHANGE_LOG_POSITION_SQL);

  return positionRow.read_position;
};

export const readChangeLogRows = async (
  transaction: Knex.Transaction,
  previousReadPosition: ChangeLogReadPosition,
): Promise<ChangeLogRow[]> => {
  const { rows } = await transaction.raw<{ rows: ChangeLogRow[] }>(READ_CHANGE_LOG_ROWS_SQL, [
    previousReadPosition,
    previousReadPosition,
  ]);

  return rows;
};
