-- Undo board finish build: the flat-row indexes are dropped. The rows stay.
SET LOCAL lock_timeout = '30s';

DROP INDEX board.eagle_row_geo;
DROP INDEX board.eagle_row_hornets;
DROP INDEX board.eagle_row_elephant;
DROP INDEX board.eagle_row_hawks;
DROP INDEX board.eagle_row_wolves;
DROP INDEX board.eagle_row_moose;
DROP INDEX board.eagle_row_otter;
DROP INDEX board.eagle_row_boar;
DROP INDEX board.eagle_row_owl;
DROP INDEX board.eagle_row_fox;
