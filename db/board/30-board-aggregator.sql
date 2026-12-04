-- Synthetic Herd database: 30-board-aggregator.sql
-- Trigger-free variant of the board install. The flat table is maintained by the aggregator services
-- (packages/aggregator), which poll the <table>_sync / <table>_monitor twins the replicators already write.
-- Installed instead of 11/12/13: no source triggers and no row-sync functions.
SET lock_timeout = '5s';

-- Per entity type that contributes to a flat row: the source sequence (the <table>_monitor id) of the last change
-- that altered that part of the row, and a hash of the entity fields the row is built from.
ALTER TABLE board.eagle_row
  ADD COLUMN IF NOT EXISTS eagle_seq    bigint, ADD COLUMN IF NOT EXISTS eagle_hash    bigint,
  ADD COLUMN IF NOT EXISTS eagle_ref_hash bigint,
  ADD COLUMN IF NOT EXISTS fox_seq      bigint, ADD COLUMN IF NOT EXISTS fox_hash      bigint,
  ADD COLUMN IF NOT EXISTS boar_seq     bigint, ADD COLUMN IF NOT EXISTS boar_hash     bigint,
  ADD COLUMN IF NOT EXISTS moose_seq    bigint, ADD COLUMN IF NOT EXISTS moose_hash    bigint,
  ADD COLUMN IF NOT EXISTS otter_seq    bigint, ADD COLUMN IF NOT EXISTS otter_hash    bigint,
  ADD COLUMN IF NOT EXISTS wolf_seq     bigint, ADD COLUMN IF NOT EXISTS wolf_hash     bigint,
  ADD COLUMN IF NOT EXISTS hawk_seq     bigint, ADD COLUMN IF NOT EXISTS hawk_hash     bigint,
  ADD COLUMN IF NOT EXISTS elephant_seq bigint, ADD COLUMN IF NOT EXISTS elephant_hash bigint,
  ADD COLUMN IF NOT EXISTS hornet_seq   bigint, ADD COLUMN IF NOT EXISTS hornet_hash   bigint,
  ADD COLUMN IF NOT EXISTS policy_seq   bigint, ADD COLUMN IF NOT EXISTS policy_hash   bigint,
  ADD COLUMN IF NOT EXISTS score_seq    bigint, ADD COLUMN IF NOT EXISTS score_hash    bigint;

COMMENT ON TABLE board.eagle_row IS
  'Flat board read model: one row per eagle, all joins resolved. Written only by the aggregator services.';

-- One row per aggregator: how far it has read its source monitor.
CREATE TABLE IF NOT EXISTS board.aggregator_cursor (
  entity      text        PRIMARY KEY,
  monitor_id  bigint      NOT NULL,
  dataversion text,
  updated_at  timestamptz NOT NULL DEFAULT now()
);

-- What an aggregator last saw of a source entity whose relevant fields are not (or not only) in the flat row:
-- names that drive filter options, membership lists, and the eagle a policy or score row pointed at.
CREATE TABLE IF NOT EXISTS board.aggregator_entity_state (
  entity text   NOT NULL,
  id     text   NOT NULL,
  hash   bigint NOT NULL,
  fields jsonb  NOT NULL,
  PRIMARY KEY (entity, id)
);

-- The service still calls these two. The queue is never written in this variant.
CREATE OR REPLACE FUNCTION board.sync_queued_eagles(max_eagles int DEFAULT 500) RETURNS int
LANGUAGE sql AS $$ SELECT 0 $$;

CREATE OR REPLACE FUNCTION board.delete_expired_change_log_rows(batch_size integer,
                                                                retention_period interval DEFAULT '1 day')
RETURNS bigint LANGUAGE sql AS $$
  WITH expired_rows AS (
    SELECT sequence FROM board.change_log WHERE changed_at < now() - retention_period
     ORDER BY changed_at, sequence LIMIT batch_size FOR UPDATE SKIP LOCKED
  ), deleted_rows AS (
    DELETE FROM board.change_log change_log_row USING expired_rows
     WHERE change_log_row.sequence = expired_rows.sequence
    RETURNING change_log_row.transaction_id::text::bigint AS transaction_id
  ), cleanup_progress AS (
    UPDATE board.change_log_cleanup
       SET highest_deleted_transaction_id =
             greatest(highest_deleted_transaction_id, (SELECT max(transaction_id) FROM deleted_rows))
     WHERE EXISTS (SELECT 1 FROM deleted_rows)
  )
  SELECT count(*) FROM deleted_rows;
$$;

RESET lock_timeout;
