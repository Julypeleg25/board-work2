-- Undo board initial build: back to installed and empty. The source triggers keep working, so rows for eagles that
-- change afterwards reappear until the triggers are rolled back too.
SET LOCAL lock_timeout = '30s';

TRUNCATE board.eagle_row;
-- A service that is still polling is not told about the truncate: stop or restart it.
