-- Runs after migration board_initial_build. Building each index once over the filled table is cheaper than maintaining
-- it for every row of the load. Writes to board.eagle_row wait while this runs; reads continue. Safe to run again.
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

-- The service reports ready from the moment this commits, so everything it relies on is checked first.
DO $$
DECLARE
  missing_rows  bigint;
  leftover_rows bigint;
  problems      text;
BEGIN
  SELECT missing, extra INTO missing_rows, leftover_rows FROM board.missing_and_leftover_rows();
  IF missing_rows <> 0 OR leftover_rows <> 0 THEN
    RAISE EXCEPTION 'board is not ready: % eagles have no flat row and % flat rows have no eagle; run the initial build',
                    missing_rows, leftover_rows;
  END IF;
  SELECT string_agg(format('%s.%s %s: %s', schema, "table", trigger, problem), '; ') INTO problems
    FROM board.trigger_problems;
  IF problems IS NOT NULL THEN
    RAISE EXCEPTION 'board is not ready: source triggers are not as expected: %', problems;
  END IF;
  SELECT string_agg(format('%s.%s %s: %s', schema, "table", "column", problem), '; ') INTO problems
    FROM board.index_problems;
  IF problems IS NOT NULL THEN
    RAISE EXCEPTION 'board is not ready: required indexes are not as expected: %', problems;
  END IF;

  UPDATE board.install_state SET initial_build_completed_at = clock_timestamp();
END $$;
