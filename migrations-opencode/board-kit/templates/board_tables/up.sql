SET LOCAL lock_timeout = '5s';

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


CREATE TABLE IF NOT EXISTS board.change_log (
  sequence       bigserial   PRIMARY KEY,
  kind           smallint    NOT NULL,
  eagle_id       text        NOT NULL,
  operation      char(1)     NOT NULL,
  keys           text[]      NOT NULL,
  transaction_id xid8        NOT NULL DEFAULT pg_current_xact_id(),
  -- When the row was written, not when its transaction started: retention and latency are measured from it.
  changed_at     timestamptz NOT NULL DEFAULT clock_timestamp(),
  impact         smallint    NOT NULL DEFAULT 3,
  changed_fields     text[],
  source_table       text,
  -- The codes every deployed service version can decode; a row outside them would stop change polling.
  CONSTRAINT change_log_kind_is_known      CHECK (kind IN (0, 2, 3)),
  CONSTRAINT change_log_operation_is_known CHECK (operation IN ('U', 'D')),
  CONSTRAINT change_log_impact_is_known    CHECK (impact BETWEEN 1 AND 7)
);

CREATE TABLE IF NOT EXISTS board.change_log_cleanup (
  only_row                       boolean PRIMARY KEY DEFAULT true CHECK (only_row),
  highest_deleted_transaction_id bigint NOT NULL DEFAULT 0
);
INSERT INTO board.change_log_cleanup(only_row) VALUES (true) ON CONFLICT DO NOTHING;

CREATE TABLE IF NOT EXISTS board.eagle_sync_queue (
  id        bigserial   PRIMARY KEY,
  eagle_id  text        NOT NULL,
  -- When the row was written, not when the source transaction started. It becomes visible only at commit.
  queued_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  failed_attempts int   NOT NULL DEFAULT 0,
  retry_at  timestamptz
);
COMMENT ON COLUMN board.eagle_sync_queue.failed_attempts IS
  'Failed attempts by the queue worker only. A row queued because its inline sync failed starts at 0.';
COMMENT ON COLUMN board.eagle_sync_queue.retry_at IS
  'Earliest next attempt after a failure; NULL for a row that never failed. See board.defer_queue_rows().';

CREATE TABLE IF NOT EXISTS board.install_state (
  only_row                   boolean PRIMARY KEY DEFAULT true CHECK (only_row),
  initial_build_completed_at timestamptz
);
COMMENT ON TABLE board.install_state IS
  'Set once board.eagle_row is filled, indexed and checked; the service is not ready before it.';
INSERT INTO board.install_state(only_row) VALUES (true) ON CONFLICT DO NOTHING;
