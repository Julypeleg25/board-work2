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

CREATE TABLE IF NOT EXISTS board.eagle_sync_queue (
  id        bigserial   PRIMARY KEY,
  eagle_id  text        NOT NULL,
  queued_at timestamptz NOT NULL DEFAULT now(),
  failed_attempts int   NOT NULL DEFAULT 0
);
COMMENT ON COLUMN board.eagle_sync_queue.failed_attempts IS
  'Failed attempts by board.sync_queued_eagles() only. A row queued because its inline sync failed starts at 0.';

RESET lock_timeout;
