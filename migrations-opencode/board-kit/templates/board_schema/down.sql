-- Undo board schema. Fails, on purpose, while anything is left in it.
SET LOCAL lock_timeout = '5s';

DROP SCHEMA board;
