-- Synthetic Herd database: board-deployment-gate.sql
CALL board.count_stale_rows(0) \gset
SELECT json_agg(gates ORDER BY gate) FROM (

  SELECT 'G1 board objects installed' AS gate,
         to_regprocedure('board.sync_eagle_rows(text[])') IS NOT NULL
         AND to_regprocedure('board.rebuild(integer)') IS NOT NULL
         AND to_regprocedure('board.sync_queued_eagles(integer)') IS NOT NULL
         AND to_regprocedure('board.delete_expired_change_log_rows(integer, interval)') IS NOT NULL
         AND to_regclass('board.eagle_row') IS NOT NULL AND to_regclass('board.change_log') IS NOT NULL
         AND to_regclass('board.eagle_sync_queue') IS NOT NULL AND to_regclass('board.change_log_cleanup') IS NOT NULL AS passed,
         NULL::text AS detail
  UNION ALL

  SELECT 'G2 installed sync keeps the no-op guard',
         position('IS DISTINCT FROM EXCLUDED' in pg_get_functiondef('board.sync_eagle_rows(text[])'::regprocedure)) > 0, NULL
  UNION ALL

  SELECT 'G3 board triggers ENABLE ALWAYS', count(*) FILTER (WHERE tgenabled <> 'A') = 0, count(*) || ' installed'
    FROM pg_trigger WHERE NOT tgisinternal AND tgfoid IN (SELECT oid FROM pg_proc WHERE pronamespace = to_regnamespace('board'))
  UNION ALL

  SELECT 'G4 no invalid/unready index on board or source tables', count(*) = 0, string_agg(indexrelid::regclass::text, ', ')
    FROM pg_index WHERE (NOT indisvalid OR NOT indisready)
     AND indrelid IN (SELECT oid FROM pg_class WHERE relnamespace IN (to_regnamespace('board'), to_regnamespace('herd'), to_regnamespace('zoo')))
  UNION ALL

  SELECT 'G5 no missing and no leftover flat rows', missing = 0 AND extra = 0, 'missing ' || missing || ', leftover ' || extra
    FROM board.missing_and_leftover_rows()
  UNION ALL

  SELECT 'G6 direct eagle columns equal in every flat row', count(*) = 0, count(*) || ' rows differ'
    FROM herd.eagle source_row JOIN board.eagle_row board_row ON board_row.eagle_id = source_row.id
   WHERE (board_row.moose_id, board_row.otter_id, board_row.is_grazing, board_row.is_alternative, board_row.is_time_critical,
          board_row.trail_step_number, board_row.grove_rank, board_row.reserve_rank, board_row.latest_event_at, board_row.trail_step,
          board_row.role_and_step, board_row.tether_status, board_row.tangle_reason, board_row.clan, board_row.chosen_wolves_status,
          board_row.fang, board_row.tangle, board_row.hunt_status, board_row.approval_a, board_row.approval_b, board_row.approval_c,
          board_row.method, board_row.coordination_status, board_row.remark)
         IS DISTINCT FROM
         (source_row."mooseId"::text, source_row."otterId"::text, source_row."isGrazing", source_row."isAlternative", source_row."isTimeCritical",
          source_row."trailStepNumber"::text, source_row."groveRank", source_row."reserveRank", source_row."latestEventAt", source_row."trailStep"::text,
          source_row."roleAndStep"::text, source_row."tetherStatus"::text, source_row."tangleReason"::text, source_row.clan::text, source_row."chosenWolvesStatus"::text,
          source_row.fang::text, source_row.tangle::text, source_row."huntStatus"::text, source_row."approvalA"::text, source_row."approvalB"::text, source_row."approvalC"::text,
          source_row.method::text, source_row."coordinationStatus"::text, source_row.remark)
  UNION ALL

  SELECT 'G7 no pending or failing queue work',
         count(*) = 0,
         count(*) || ' queued, ' || count(*) FILTER (WHERE failed_attempts > 0) || ' failing'
    FROM board.eagle_sync_queue
  UNION ALL

  SELECT 'G8 no flat row differs from a fresh sync, joined columns included',
         :stale_rows = 0, :stale_rows || ' rows differ'
) gates;
