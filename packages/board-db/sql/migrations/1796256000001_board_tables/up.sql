-- The three tables of the board. All of them hold derived data: the source tables stay the truth.

-- The flat table: one row per eagle, with every join resolved. A board reads only this table.
CREATE TABLE board.eagle_row (
  eagle_id text PRIMARY KEY,

  moose_id text,
  fox_id text,
  fox_owl_id text,
  fox_boar_id text,
  otter_id text,
  wolf_ids text[] NOT NULL DEFAULT '{}',
  hawk_ids text[] NOT NULL DEFAULT '{}',
  elephant_ids text[] NOT NULL DEFAULT '{}',
  hornet_ids text[] NOT NULL DEFAULT '{}',
  campaign_ids int[] NOT NULL DEFAULT '{}',

  has_policy boolean NOT NULL DEFAULT false,
  moose_exists boolean NOT NULL DEFAULT false,
  moose_has_partner boolean,
  is_grazing boolean NOT NULL,
  is_alternative boolean,
  is_time_critical boolean NOT NULL,
  trail_step_number text,
  grove_rank int,
  reserve_rank int,

  latest_event_at timestamptz,

  trail_step text,
  role_and_step text,
  tether_status text,
  tangle_reason text,
  clan text,
  chosen_wolves_status text,
  fang text,
  tangle text,
  hunt_status text,
  approval_a text,
  approval_b text,
  approval_c text,
  method text,
  coordination_status text,
  remark text,
  moose_is_prevented text,
  moose_code text,

  fox_name text,
  owl_call text,
  boar_name text,
  moose_meadow text,
  moose_bite_cause text,
  otter_name text,
  wolf_names text[] NOT NULL DEFAULT '{}',
  hawk_names text[] NOT NULL DEFAULT '{}',
  hornet_trumpets text[] NOT NULL DEFAULT '{}',
  elephant_call_signs text[] NOT NULL DEFAULT '{}',

  moose_location geometry(Point, 4326),

  -- When the flat row was last written with a different value. Not part of the flat data: board.changed_fields()
  -- leaves it out, so it never causes a write or a change-log row by itself.
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
)
WITH (fillfactor = 90);

COMMENT ON TABLE board.eagle_row IS
  'Flat board read model: one row per eagle, all joins resolved. Written only by board.write_eagle_rows().';

-- The change log: one row for each change a reader of the board must hear about.
CREATE TABLE board.change_log (
  sequence bigserial PRIMARY KEY,
  kind smallint NOT NULL,
  eagle_id text NOT NULL,
  operation char(1) NOT NULL,
  keys text[] NOT NULL,
  transaction_id xid8 NOT NULL DEFAULT pg_current_xact_id(),
  -- When the row was written, not when its transaction started: retention and latency are measured from it.
  changed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  impact smallint NOT NULL DEFAULT 3,
  changed_fields text[],
  source_table text
);

COMMENT ON COLUMN board.change_log.kind IS
  '0: an eagle, its flat row or its entity data alone. 1: a preset. '
  '2: a row of another source table, or the key entities:* that tells entity readers to fetch everything again.';
COMMENT ON COLUMN board.change_log.eagle_id IS
  'The id of the eagle for kind 0, the id of the preset for kind 1, and 0 for kind 2.';
COMMENT ON COLUMN board.change_log.operation IS
  'U: inserted or changed. D: deleted.';
COMMENT ON COLUMN board.change_log.keys IS
  'The texts a query of a reader can depend on, such as fox:12. For a flat-row change: the keys of the row '
  'before and after it. See board.selection_keys().';
COMMENT ON COLUMN board.change_log.impact IS
  'Bit flags of who must act: 1 board queries, 2 entity readers, 4 filter options. 3 is 1 and 2, 5 is 1 and 4.';
COMMENT ON COLUMN board.change_log.changed_fields IS
  'The flat-row columns that differ. NULL for an insert, for a delete and for a row that is not a flat-row change.';
COMMENT ON COLUMN board.change_log.source_table IS
  'The source table whose trigger wrote the row, for kind 2.';

-- The sync queue: eagles whose flat row could not be written inside the source transaction.
CREATE TABLE board.eagle_sync_queue (
  id bigserial PRIMARY KEY,
  eagle_id text NOT NULL,
  -- Why the eagle was not synced inside the source transaction. See board.sync_or_queue_eagles().
  queue_reason text NOT NULL,
  -- When the row was written, not when the source transaction started. It becomes visible only at commit.
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  -- When the row last changed: equal to created_at until the sync queue drain fails on it.
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  failed_attempts int NOT NULL DEFAULT 0,
  retry_at timestamptz
);

COMMENT ON COLUMN board.eagle_sync_queue.queue_reason IS
  'large_statement: one statement changed more eagles than board.inline_limit(). '
  'eagle_locked: another transaction was syncing the eagle. sync_failed: the inline sync raised an error.';
COMMENT ON COLUMN board.eagle_sync_queue.failed_attempts IS
  'Failed attempts by the sync queue drain only. A row queued because its inline sync failed starts at 0.';
COMMENT ON COLUMN board.eagle_sync_queue.retry_at IS
  'Earliest next attempt after a failure; NULL for a row that never failed. See board.defer_queue_rows().';

-- Requests to compute every flat row again. A migration that changes how flat rows are computed adds a row, and
-- the database service serves it.
CREATE TABLE board.rebuild_request (
  id bigserial PRIMARY KEY,
  requested_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  blocks_source_writes boolean NOT NULL,
  -- The last eagle a rebuild in the background has computed. NULL before its first chunk.
  last_eagle_id text,
  finished_at timestamptz
);

COMMENT ON COLUMN board.rebuild_request.blocks_source_writes IS
  'true: served at the next start of the database service by board.rebuild_blocking_source_writes(), so every row '
  'changes at one moment and source writes wait. false: served by the service''s rebuild job with '
  'board.rebuild_next_eagles(), a chunk at a time, while source writes continue.';
