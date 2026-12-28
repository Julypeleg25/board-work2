-- Synthetic Herd database: migrations/0006-board-row-indexes.sql
-- Runs after migration 0005 has filled board.eagle_row: building each index once over the loaded table is
-- cheaper than maintaining it for every row of the load. Writes to board.eagle_row wait while this runs; reads
-- continue. Safe to run again.
SET LOCAL lock_timeout = '5s';

CREATE INDEX IF NOT EXISTS eagle_row_fox      ON board.eagle_row (fox_id);
CREATE INDEX IF NOT EXISTS eagle_row_owl      ON board.eagle_row (fox_owl_id);
CREATE INDEX IF NOT EXISTS eagle_row_boar     ON board.eagle_row (fox_boar_id);
CREATE INDEX IF NOT EXISTS eagle_row_otter    ON board.eagle_row (otter_id)      WHERE moose_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS eagle_row_moose    ON board.eagle_row (moose_id);
CREATE INDEX IF NOT EXISTS eagle_row_wolves   ON board.eagle_row USING gin (wolf_ids);
CREATE INDEX IF NOT EXISTS eagle_row_hawks    ON board.eagle_row USING gin (hawk_ids);
CREATE INDEX IF NOT EXISTS eagle_row_elephant ON board.eagle_row USING gin (elephant_ids);
CREATE INDEX IF NOT EXISTS eagle_row_hornets  ON board.eagle_row USING gin (hornet_ids)      WHERE moose_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS eagle_row_geo      ON board.eagle_row USING gist (moose_location) WHERE moose_id IS NOT NULL;

ANALYZE board.eagle_row;
