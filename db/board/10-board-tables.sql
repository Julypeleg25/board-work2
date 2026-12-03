-- Synthetic Herd database: 10-board-tables.sql
SET lock_timeout = '5s';

CREATE SCHEMA IF NOT EXISTS board;

CREATE TABLE IF NOT EXISTS board.eagle_row (

  eagle_id            text        PRIMARY KEY,

  moose_id            text,
  fox_id              text,
  fox_owl_id          text,
  fox_boar_id         text,
  otter_id            text,
  wolf_ids            text[]    NOT NULL DEFAULT '{}',
  hawk_ids            text[]    NOT NULL DEFAULT '{}',
  elephant_ids        text[]    NOT NULL DEFAULT '{}',
  hornet_ids          text[]    NOT NULL DEFAULT '{}',
  campaign_ids        int[]       NOT NULL DEFAULT '{}',

  has_policy          boolean     NOT NULL DEFAULT false,
  moose_exists        boolean     NOT NULL DEFAULT false,
  moose_has_partner   boolean,
  is_grazing          boolean NOT NULL, is_alternative boolean, is_time_critical boolean NOT NULL,
  trail_step_number   text, grove_rank int, reserve_rank int,

  latest_event_at     timestamptz,

  trail_step text, role_and_step text, tether_status text, tangle_reason text, clan text,
  chosen_wolves_status text, fang text, tangle text, hunt_status text,
  approval_a text, approval_b text, approval_c text, method text, coordination_status text, remark text,
  moose_is_blocked    text,
  moose_code          text,

  fox_name            text,
  owl_call            text,
  boar_name           text,
  moose_meadow        text,
  moose_bite_cause    text,
  otter_name          text,
  wolf_names          text[]      NOT NULL DEFAULT '{}',
  hawk_names          text[]      NOT NULL DEFAULT '{}',
  hornet_trumpets     text[]      NOT NULL DEFAULT '{}',
  elephant_call_signs text[]      NOT NULL DEFAULT '{}',

  moose_location      geometry(Point, 4326)
)
WITH (fillfactor = 90);

COMMENT ON TABLE board.eagle_row IS
  'Flat board read model: one row per eagle, all joins resolved. Written only by board.sync_eagle_rows().';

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

CREATE TABLE IF NOT EXISTS board.change_log (
  sequence       bigserial   PRIMARY KEY,
  kind           smallint    NOT NULL,
  eagle_id       text        NOT NULL,
  operation      char(1)     NOT NULL,
  keys           text[]      NOT NULL,
  transaction_id xid8        NOT NULL DEFAULT pg_current_xact_id(),
  changed_at     timestamptz NOT NULL DEFAULT now(),
  impact         smallint    NOT NULL DEFAULT 3,
  changed_fields     text[],
  source_table       text
);
CREATE INDEX IF NOT EXISTS change_log_transaction_id      ON board.change_log (transaction_id);
CREATE INDEX IF NOT EXISTS change_log_changed_at ON board.change_log (changed_at, sequence);

CREATE TABLE IF NOT EXISTS board.change_log_cleanup (
  only_row                       boolean PRIMARY KEY DEFAULT true CHECK (only_row),
  highest_deleted_transaction_id bigint NOT NULL DEFAULT 0
);
INSERT INTO board.change_log_cleanup(only_row) VALUES (true) ON CONFLICT DO NOTHING;

-- Pending refresh work: at most one row per eagle. A row is a request to recompute that eagle's flat row from current
-- source data, not a record of one source change, so repeated changes before a refresh collapse into one row.
--   revision      equality token of the latest request; never reused, not a data version and not a commit order.
--                 A worker deletes the row only if the revision it read before refreshing is still there.
--   queued_at     when the oldest request not yet covered by a completed refresh arrived; repeated requests keep it.
--   requested_at  when the latest request arrived.
--   failed_attempts, last_failed_at  failed refreshes of the current revision; a new request resets both.
-- The block below also converts the earlier append-only queue (one row per source change, serial id) in one
-- transaction: source writes wait on the table lock, then continue against the new table and the new
-- board.queue_eagles(). Every eagle with outstanding work keeps one row, with its oldest queued_at.
DO $migration$
DECLARE
  append_only boolean := EXISTS (SELECT 1 FROM pg_attribute
                                  WHERE attrelid = to_regclass('board.eagle_sync_queue') AND attname = 'id'
                                    AND NOT attisdropped);
BEGIN
  IF append_only THEN
    LOCK TABLE board.eagle_sync_queue IN ACCESS EXCLUSIVE MODE;
    ALTER TABLE board.eagle_sync_queue RENAME TO eagle_sync_queue_append_only;
    ALTER INDEX board.eagle_sync_queue_pkey RENAME TO eagle_sync_queue_append_only_pkey;
  END IF;

  CREATE TABLE IF NOT EXISTS board.eagle_sync_queue (
    eagle_id        text        PRIMARY KEY,
    revision        bigserial   NOT NULL,
    queued_at       timestamptz NOT NULL DEFAULT now(),
    requested_at    timestamptz NOT NULL DEFAULT now(),
    failed_attempts int         NOT NULL DEFAULT 0,
    last_failed_at  timestamptz
  ) WITH (fillfactor = 70, autovacuum_vacuum_scale_factor = 0, autovacuum_vacuum_threshold = 2000,
          autovacuum_analyze_scale_factor = 0, autovacuum_analyze_threshold = 2000);
  CREATE INDEX IF NOT EXISTS eagle_sync_queue_fresh ON board.eagle_sync_queue (queued_at, eagle_id)
    WHERE failed_attempts = 0;

  -- The only writer of refresh requests. Ids are de-duplicated and upserted in id order, so one statement never
  -- touches a row twice and two statements never wait on each other in opposite orders. It takes no eagle advisory
  -- lock; it waits only on another uncommitted request for the same eagle, or on a worker's final delete.
  CREATE OR REPLACE FUNCTION board.queue_eagles(eagle_ids text[])
  RETURNS void LANGUAGE sql AS $function$
    INSERT INTO board.eagle_sync_queue AS pending (eagle_id)
      SELECT requested.eagle_id
        FROM (SELECT DISTINCT queued_id AS eagle_id FROM unnest(eagle_ids) queued_id WHERE queued_id IS NOT NULL) requested
       ORDER BY requested.eagle_id
    ON CONFLICT (eagle_id) DO UPDATE
      SET revision = nextval('board.eagle_sync_queue_revision_seq'), requested_at = now(),
          failed_attempts = 0, last_failed_at = NULL;
  $function$;

  IF append_only THEN
    INSERT INTO board.eagle_sync_queue (eagle_id, queued_at, requested_at)
      SELECT eagle_id, min(queued_at), max(queued_at) FROM board.eagle_sync_queue_append_only GROUP BY eagle_id;
    DROP TABLE board.eagle_sync_queue_append_only;
  END IF;
END $migration$;

RESET lock_timeout;
