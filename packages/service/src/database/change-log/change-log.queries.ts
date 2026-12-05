import type { Knex } from 'knex';
import type { ChangeLogReadStateRow, ChangeLogRow } from './change-log.queries.types';
import type { ChangeLogReadPosition, ChangeLogReadState } from './read-change-log.types';

/**
 * The current native transaction snapshot and whether cleanup may have deleted rows from transactions the previous
 * read could not see yet: at or beyond its xmax, or listed in progress that have since finished. The deletion
 * watermark is the highest deleted transaction ID, not the deleted set, so `has_missed_changes` is conservative.
 * The previous read position is NULL for the initial read.
 */
const READ_CHANGE_LOG_STATE_SQL = `
  WITH read_positions AS (
    SELECT pg_current_snapshot() AS current_read_position, ?::pg_snapshot AS previous_read_position
  ), cleanup_progress AS (
    SELECT highest_deleted_transaction_id::text::xid8 AS highest_deleted_transaction_id
      FROM board.change_log_cleanup
  )
  SELECT read_positions.current_read_position::text AS read_position,
         CASE
           WHEN read_positions.previous_read_position IS NULL THEN false
           WHEN cleanup_progress.highest_deleted_transaction_id = '0'::xid8 THEN false
           WHEN cleanup_progress.highest_deleted_transaction_id >= pg_snapshot_xmax(read_positions.previous_read_position)
             THEN true
           ELSE EXISTS (
             SELECT 1
               FROM pg_snapshot_xip(read_positions.previous_read_position) AS previous_transaction(transaction_id)
              WHERE previous_transaction.transaction_id <= cleanup_progress.highest_deleted_transaction_id
                AND pg_visible_in_snapshot(previous_transaction.transaction_id, read_positions.current_read_position))
         END AS has_missed_changes
    FROM read_positions CROSS JOIN cleanup_progress`;

/**
 * Rows of transactions the previous read could not see: at or beyond its xmax, or listed in progress. The surrounding
 * repeatable-read transaction returns only the ones visible now. Both bindings are the previous read position.
 */
const READ_CHANGE_LOG_ROWS_SQL = `
  SELECT kind, eagle_id::text AS eagle_id, operation, keys, impact, changed_fields, source_table
    FROM board.change_log
   WHERE transaction_id >= pg_snapshot_xmax(?::pg_snapshot)
      OR transaction_id = ANY (ARRAY(SELECT pg_snapshot_xip(?::pg_snapshot)))
   ORDER BY sequence`;

export const readChangeLogState = async (
  transaction: Knex.Transaction,
  previousReadPosition: ChangeLogReadPosition | undefined,
): Promise<ChangeLogReadState> => {
  const {
    rows: [stateRow],
  } = await transaction.raw<{ rows: ChangeLogReadStateRow[] }>(READ_CHANGE_LOG_STATE_SQL, [
    previousReadPosition ?? null,
  ]);

  return {
    readPosition: stateRow.read_position,
    hasMissedChanges: stateRow.has_missed_changes,
  };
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
