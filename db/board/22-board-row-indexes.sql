-- Synthetic Herd database: 22-board-row-indexes.sql
-- Run by the initial build after board.eagle_row is filled: building each index once over the loaded table is
-- cheaper than maintaining it for every row of the load. Safe to run again.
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
