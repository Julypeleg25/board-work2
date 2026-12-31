-- Fills board.eagle_row from the source tables in ONE transaction, and fails as a whole if the result is not
-- complete: nothing is left half-built. Source writes wait until it ends.
-- Migration board_finish_build then creates the indexes on the filled table.

-- The chunk size is set for the migration transaction by whoever runs the migrations: the database service, from
-- its setting for the build chunk.
-- No change is logged: the table is empty and no board is open on it.
SELECT board.rebuild_blocking_source_writes(current_setting('board.eagles_per_build_chunk')::int, log_changes => false);
