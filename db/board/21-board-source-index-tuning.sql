-- Synthetic Herd database: 21-board-source-index-tuning.sql
ALTER INDEX herd.elephant_eagle_ids SET (fastupdate = off);
ALTER INDEX herd.wolf_prey_ids      SET (fastupdate = off);
ALTER INDEX herd.wolf_hawk_ids      SET (fastupdate = off);
SELECT gin_clean_pending_list('herd.elephant_eagle_ids'::regclass);
SELECT gin_clean_pending_list('herd.wolf_prey_ids'::regclass);
SELECT gin_clean_pending_list('herd.wolf_hawk_ids'::regclass);

ALTER INDEX herd.eagle_attackable_ids   SET (fastupdate = off);
ALTER INDEX herd.eagle_elephant_ids_gin SET (fastupdate = off);
SELECT gin_clean_pending_list('herd.eagle_attackable_ids'::regclass);
SELECT gin_clean_pending_list('herd.eagle_elephant_ids_gin'::regclass);
