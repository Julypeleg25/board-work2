-- Synthetic Herd database: migrations/0002-board-row-sync.sql
SET lock_timeout = '5s';

CREATE OR REPLACE FUNCTION board.selection_keys(
  fox text, owl text, boar text, otter text, wolves text[], hawks text[], elephants text[], eagle text)
RETURNS text[] LANGUAGE sql IMMUTABLE AS $$
  SELECT array_remove(ARRAY['fox:' || fox, 'owl:' || owl, 'boar:' || boar, 'otter:' || otter, 'eagle:' || eagle], NULL)
      || coalesce((SELECT array_agg('wolf:' || wolf_id) FROM unnest(wolves) wolf_id), '{}')
      || coalesce((SELECT array_agg('hawk:' || hawk_id) FROM unnest(hawks) hawk_id), '{}')
      || coalesce((SELECT array_agg('elephant:' || elephant_id) FROM unnest(elephants) elephant_id), '{}');
$$;

CREATE OR REPLACE FUNCTION board.eagle_lock_key(eagle_id text)
RETURNS bigint LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE AS $$
  SELECT hashtextextended('board.eagle:' || eagle_id, 0)
$$;

CREATE OR REPLACE FUNCTION board.changed_fields(old_row board.eagle_row, new_row board.eagle_row) RETURNS text[]
LANGUAGE sql IMMUTABLE AS $$
  SELECT array_remove(ARRAY[
    CASE WHEN old_row.approval_a           IS DISTINCT FROM new_row.approval_a           THEN 'approval_a' END,
    CASE WHEN old_row.approval_b           IS DISTINCT FROM new_row.approval_b           THEN 'approval_b' END,
    CASE WHEN old_row.approval_c           IS DISTINCT FROM new_row.approval_c           THEN 'approval_c' END,
    CASE WHEN old_row.boar_name            IS DISTINCT FROM new_row.boar_name            THEN 'boar_name' END,
    CASE WHEN old_row.campaign_ids         IS DISTINCT FROM new_row.campaign_ids         THEN 'campaign_ids' END,
    CASE WHEN old_row.chosen_wolves_status IS DISTINCT FROM new_row.chosen_wolves_status THEN 'chosen_wolves_status' END,
    CASE WHEN old_row.clan                 IS DISTINCT FROM new_row.clan                 THEN 'clan' END,
    CASE WHEN old_row.coordination_status  IS DISTINCT FROM new_row.coordination_status  THEN 'coordination_status' END,
    CASE WHEN old_row.eagle_id             IS DISTINCT FROM new_row.eagle_id             THEN 'eagle_id' END,
    CASE WHEN old_row.elephant_call_signs  IS DISTINCT FROM new_row.elephant_call_signs  THEN 'elephant_call_signs' END,
    CASE WHEN old_row.elephant_ids         IS DISTINCT FROM new_row.elephant_ids         THEN 'elephant_ids' END,
    CASE WHEN old_row.fang                 IS DISTINCT FROM new_row.fang                 THEN 'fang' END,
    CASE WHEN old_row.fox_boar_id          IS DISTINCT FROM new_row.fox_boar_id          THEN 'fox_boar_id' END,
    CASE WHEN old_row.fox_id               IS DISTINCT FROM new_row.fox_id               THEN 'fox_id' END,
    CASE WHEN old_row.fox_name             IS DISTINCT FROM new_row.fox_name             THEN 'fox_name' END,
    CASE WHEN old_row.fox_owl_id           IS DISTINCT FROM new_row.fox_owl_id           THEN 'fox_owl_id' END,
    CASE WHEN old_row.grove_rank           IS DISTINCT FROM new_row.grove_rank           THEN 'grove_rank' END,
    CASE WHEN old_row.has_policy           IS DISTINCT FROM new_row.has_policy           THEN 'has_policy' END,
    CASE WHEN old_row.hawk_ids             IS DISTINCT FROM new_row.hawk_ids             THEN 'hawk_ids' END,
    CASE WHEN old_row.hawk_names           IS DISTINCT FROM new_row.hawk_names           THEN 'hawk_names' END,
    CASE WHEN old_row.hornet_ids           IS DISTINCT FROM new_row.hornet_ids           THEN 'hornet_ids' END,
    CASE WHEN old_row.hornet_trumpets      IS DISTINCT FROM new_row.hornet_trumpets      THEN 'hornet_trumpets' END,
    CASE WHEN old_row.hunt_status          IS DISTINCT FROM new_row.hunt_status          THEN 'hunt_status' END,
    CASE WHEN old_row.is_alternative       IS DISTINCT FROM new_row.is_alternative       THEN 'is_alternative' END,
    CASE WHEN old_row.is_grazing           IS DISTINCT FROM new_row.is_grazing           THEN 'is_grazing' END,
    CASE WHEN old_row.is_time_critical     IS DISTINCT FROM new_row.is_time_critical     THEN 'is_time_critical' END,
    CASE WHEN old_row.latest_event_at      IS DISTINCT FROM new_row.latest_event_at      THEN 'latest_event_at' END,
    CASE WHEN old_row.method               IS DISTINCT FROM new_row.method               THEN 'method' END,
    CASE WHEN old_row.moose_bite_cause     IS DISTINCT FROM new_row.moose_bite_cause     THEN 'moose_bite_cause' END,
    CASE WHEN old_row.moose_code           IS DISTINCT FROM new_row.moose_code           THEN 'moose_code' END,
    CASE WHEN old_row.moose_exists         IS DISTINCT FROM new_row.moose_exists         THEN 'moose_exists' END,
    CASE WHEN old_row.moose_has_partner    IS DISTINCT FROM new_row.moose_has_partner    THEN 'moose_has_partner' END,
    CASE WHEN old_row.moose_id             IS DISTINCT FROM new_row.moose_id             THEN 'moose_id' END,
    CASE WHEN old_row.moose_is_prevented   IS DISTINCT FROM new_row.moose_is_prevented   THEN 'moose_is_prevented' END,
    CASE WHEN public.ST_AsEWKB(old_row.moose_location) IS DISTINCT FROM public.ST_AsEWKB(new_row.moose_location) THEN 'moose_location' END,
    CASE WHEN old_row.moose_meadow         IS DISTINCT FROM new_row.moose_meadow         THEN 'moose_meadow' END,
    CASE WHEN old_row.otter_id             IS DISTINCT FROM new_row.otter_id             THEN 'otter_id' END,
    CASE WHEN old_row.otter_name           IS DISTINCT FROM new_row.otter_name           THEN 'otter_name' END,
    CASE WHEN old_row.owl_call             IS DISTINCT FROM new_row.owl_call             THEN 'owl_call' END,
    CASE WHEN old_row.remark               IS DISTINCT FROM new_row.remark               THEN 'remark' END,
    CASE WHEN old_row.reserve_rank         IS DISTINCT FROM new_row.reserve_rank         THEN 'reserve_rank' END,
    CASE WHEN old_row.role_and_step        IS DISTINCT FROM new_row.role_and_step        THEN 'role_and_step' END,
    CASE WHEN old_row.tangle               IS DISTINCT FROM new_row.tangle               THEN 'tangle' END,
    CASE WHEN old_row.tangle_reason        IS DISTINCT FROM new_row.tangle_reason        THEN 'tangle_reason' END,
    CASE WHEN old_row.tether_status        IS DISTINCT FROM new_row.tether_status        THEN 'tether_status' END,
    CASE WHEN old_row.trail_step           IS DISTINCT FROM new_row.trail_step           THEN 'trail_step' END,
    CASE WHEN old_row.trail_step_number    IS DISTINCT FROM new_row.trail_step_number    THEN 'trail_step_number' END,
    CASE WHEN old_row.wolf_ids             IS DISTINCT FROM new_row.wolf_ids             THEN 'wolf_ids' END,
    CASE WHEN old_row.wolf_names           IS DISTINCT FROM new_row.wolf_names           THEN 'wolf_names' END
  ], NULL)
$$;

CREATE OR REPLACE FUNCTION board.sync_eagle_rows(eagle_ids text[])
RETURNS int LANGUAGE plpgsql SET jit = off AS $$
DECLARE
  logged_rows int;
BEGIN
  IF eagle_ids IS NULL THEN
    RAISE EXCEPTION 'board.sync_eagle_rows needs the eagle ids; board.rebuild syncs every eagle'
      USING ERRCODE='22004';
  END IF;
  IF current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION 'board.sync_eagle_rows must run under READ COMMITTED isolation' USING ERRCODE='25001';
  END IF;

  -- The initial build holds a write lock on every source table and on board.eagle_row, so no other sync can run.
  -- One lock for each eagle, kept to the end of its single transaction, would also fill the server's lock table.
  IF coalesce(current_setting('board.initial_build', true), '') <> 'on' THEN
    PERFORM pg_advisory_xact_lock(lock_keys.lock_key)
       FROM (SELECT DISTINCT board.eagle_lock_key(eagle_id) AS lock_key
               FROM unnest(eagle_ids) eagle_id ORDER BY 1) lock_keys;
  END IF;
  EXECUTE $q$

    WITH source_rows AS (
      SELECT source_row.id, source_row."featherCode", source_row."mooseId", source_row."foxId", source_row."otterId",
             source_row."elephantIds", source_row."hornetIds",
             source_row."isGrazing", source_row."isAlternative", source_row."isTimeCritical",
             source_row."trailStepNumber", source_row."groveRank", source_row."reserveRank",
             source_row."latestEventAt", source_row."trailStep", source_row."roleAndStep", source_row."tetherStatus",
             source_row."tangleReason", source_row.clan, source_row."chosenWolvesStatus", source_row.fang,
             source_row.tangle, source_row."huntStatus", source_row."approvalA",
             source_row."approvalB", source_row."approvalC", source_row.method, source_row."coordinationStatus",
             source_row.remark
        FROM herd.eagle AS source_row
       WHERE source_row.id = ANY($1::text[])
    ),

    previous_rows AS (
      SELECT board_row.eagle_id, board_row.fox_id, board_row.fox_owl_id, board_row.fox_boar_id, board_row.otter_id,
             board_row.wolf_ids, board_row.hawk_ids, board_row.elephant_ids, board_row AS row_data
        FROM board.eagle_row board_row
       WHERE board_row.eagle_id = ANY($1)
    ),

    wolf_data AS (
      SELECT source_row.id::text AS eagle_id,
             array_agg(DISTINCT wolf_row.id::text ORDER BY wolf_row.id::text)                     AS wolf_ids,
             array_agg(DISTINCT wolf_row.name ORDER BY wolf_row.name)                                AS wolf_names,
             coalesce(array_agg(DISTINCT hawk_membership.id::text ORDER BY hawk_membership.id::text) FILTER (WHERE hawk_membership.id IS NOT NULL), '{}') AS hawk_ids,
             coalesce(array_agg(DISTINCT hawk_row.name ORDER BY hawk_row.name) FILTER (WHERE hawk_row.name IS NOT NULL), '{}') AS hawk_names
        FROM source_rows source_row
        JOIN herd.wolf wolf_row ON wolf_row."preyIds" @> ARRAY[source_row."featherCode"]::varchar[]
        LEFT JOIN LATERAL unnest(wolf_row."hawkIds") AS hawk_membership(id) ON true

        LEFT JOIN herd.hawk hawk_row ON hawk_row.id = hawk_membership.id
       GROUP BY source_row.id
    ),

    elephant_selection_data AS (
      SELECT source_row.id::text AS eagle_id,
             array_agg(DISTINCT elephant_row.id::text ORDER BY elephant_row.id::text) AS elephant_ids
        FROM source_rows source_row
        JOIN herd.elephant elephant_row ON elephant_row."eagleIds" @> ARRAY[source_row.id]::varchar[]
       GROUP BY source_row.id
    ),
    elephant_label_data AS (
      SELECT source_row.id::text AS eagle_id,
             array_agg(DISTINCT elephant_row."callSign" ORDER BY elephant_row."callSign") FILTER (WHERE elephant_row."callSign" IS NOT NULL) AS call_signs
        FROM source_rows source_row
        JOIN LATERAL jsonb_array_elements_text(source_row."elephantIds") AS elephant_membership(id) ON true
        JOIN herd.elephant elephant_row ON elephant_row.id = elephant_membership.id
       GROUP BY source_row.id
    ),
    hornet_data AS (
      SELECT source_row.id::text AS eagle_id,
             array_agg(hornet_membership.id ORDER BY hornet_membership.id) AS hornet_ids,
             -- One trumpet per distinct hornet id, in id order: two hornets sharing a trumpet list it twice.
             array_agg(hornet_row.trumpet ORDER BY hornet_membership.id) FILTER (WHERE hornet_row.trumpet IS NOT NULL) AS trumpets
        FROM source_rows source_row
        JOIN LATERAL (SELECT DISTINCT listed.id FROM jsonb_array_elements_text(source_row."hornetIds") AS listed(id)) AS hornet_membership ON true

        LEFT JOIN zoo.hornet_main hornet_row ON hornet_row.id = hornet_membership.id
       GROUP BY source_row.id
    ),

    computed_rows AS (
      SELECT source_row.id::text                      AS eagle_id,
             source_row."mooseId"::text               AS moose_id,
             fox_row.id::text                      AS fox_id,
             fox_row."owlId"::text                 AS fox_owl_id,
             fox_row."boarId"::text                AS fox_boar_id,
             source_row."otterId"::text               AS otter_id,
             coalesce(wolf_data.wolf_ids, '{}')       AS wolf_ids,
             coalesce(wolf_data.hawk_ids, '{}')       AS hawk_ids,
             coalesce(elephant_selection_data.elephant_ids, '{}')   AS elephant_ids,
             coalesce(hornet_data.hornet_ids, '{}')     AS hornet_ids,
             coalesce((SELECT array_agg(DISTINCT score_row."campaignId" ORDER BY score_row."campaignId")
                         FROM herd."eagleScore" score_row WHERE score_row."eagleId" = source_row.id), '{}') AS campaign_ids,
             EXISTS (SELECT 1 FROM herd."eaglePolicy" policy_row WHERE policy_row."eagleId" = source_row.id)   AS has_policy,
             moose_row.id IS NOT NULL                  AS moose_exists,
             moose_row."hasPartner"                    AS moose_has_partner,
             source_row."isGrazing", source_row."isAlternative", source_row."isTimeCritical",
             source_row."trailStepNumber", source_row."groveRank", source_row."reserveRank",
             source_row."latestEventAt",
             source_row."trailStep", source_row."roleAndStep", source_row."tetherStatus", source_row."tangleReason", source_row.clan,
             source_row."chosenWolvesStatus", source_row.fang, source_row.tangle, source_row."huntStatus",
             source_row."approvalA", source_row."approvalB", source_row."approvalC", source_row.method, source_row."coordinationStatus", source_row.remark,
             moose_row."isPrevented"                     AS moose_is_prevented,
             moose_row.code                            AS moose_code,
             fox_row.name                            AS fox_name,
             fox_row."owlCall"                       AS owl_call,
             boar_row.name                           AS boar_name,
             moose_row.meadow                          AS moose_meadow,
             moose_row."biteCause"                     AS moose_bite_cause,
             otter_row.name                            AS otter_name,
             coalesce(wolf_data.wolf_names, '{}')     AS wolf_names,
             coalesce(wolf_data.hawk_names, '{}')     AS hawk_names,
             coalesce(hornet_data.trumpets, '{}')       AS hornet_trumpets,
             coalesce(elephant_label_data.call_signs, '{}')     AS elephant_call_signs,
             moose_row.location                        AS moose_location
        FROM source_rows source_row

        LEFT JOIN herd.fox   fox_row  ON fox_row."denId" = source_row."foxId"
        LEFT JOIN herd.boar  boar_row ON boar_row.id = fox_row."boarId"
        LEFT JOIN herd.moose moose_row  ON moose_row.id = source_row."mooseId"
        LEFT JOIN herd.otter otter_row  ON otter_row.id = source_row."otterId"
        LEFT JOIN wolf_data ON wolf_data.eagle_id = source_row.id::text
        LEFT JOIN elephant_selection_data ON elephant_selection_data.eagle_id = source_row.id::text
        LEFT JOIN elephant_label_data ON elephant_label_data.eagle_id = source_row.id::text
        LEFT JOIN hornet_data ON hornet_data.eagle_id = source_row.id::text
    ),
    written_rows AS (
      INSERT INTO board.eagle_row AS board_row (
        eagle_id, moose_id, fox_id, fox_owl_id, fox_boar_id, otter_id,
        wolf_ids, hawk_ids, elephant_ids, hornet_ids, campaign_ids, has_policy, moose_exists, moose_has_partner,
        is_grazing, is_alternative, is_time_critical, trail_step_number, grove_rank, reserve_rank,
        latest_event_at,
        trail_step, role_and_step, tether_status, tangle_reason, clan, chosen_wolves_status, fang, tangle,
        hunt_status, approval_a, approval_b, approval_c, method, coordination_status, remark, moose_is_prevented, moose_code,
        fox_name, owl_call, boar_name, moose_meadow, moose_bite_cause, otter_name,
        wolf_names, hawk_names, hornet_trumpets, elephant_call_signs, moose_location)
      SELECT eagle_id, moose_id, fox_id, fox_owl_id, fox_boar_id, otter_id,
             wolf_ids, hawk_ids, elephant_ids, hornet_ids, campaign_ids, has_policy, moose_exists, moose_has_partner,
             "isGrazing", "isAlternative", "isTimeCritical", "trailStepNumber", "groveRank", "reserveRank",
             "latestEventAt",
             "trailStep", "roleAndStep", "tetherStatus", "tangleReason", clan, "chosenWolvesStatus", fang, tangle,
             "huntStatus", "approvalA", "approvalB", "approvalC", method, "coordinationStatus", remark, moose_is_prevented, moose_code,
             fox_name, owl_call, boar_name, moose_meadow, moose_bite_cause, otter_name,
             wolf_names, hawk_names, hornet_trumpets, elephant_call_signs, moose_location
        FROM computed_rows
      ON CONFLICT (eagle_id) DO UPDATE SET
        moose_id = EXCLUDED.moose_id, fox_id = EXCLUDED.fox_id,
        fox_owl_id = EXCLUDED.fox_owl_id, fox_boar_id = EXCLUDED.fox_boar_id, otter_id = EXCLUDED.otter_id,
        wolf_ids = EXCLUDED.wolf_ids, hawk_ids = EXCLUDED.hawk_ids, elephant_ids = EXCLUDED.elephant_ids,
        hornet_ids = EXCLUDED.hornet_ids, campaign_ids = EXCLUDED.campaign_ids, has_policy = EXCLUDED.has_policy,
        moose_exists = EXCLUDED.moose_exists, moose_has_partner = EXCLUDED.moose_has_partner,
        is_grazing = EXCLUDED.is_grazing, is_alternative = EXCLUDED.is_alternative, is_time_critical = EXCLUDED.is_time_critical,
        trail_step_number = EXCLUDED.trail_step_number, grove_rank = EXCLUDED.grove_rank,
        reserve_rank = EXCLUDED.reserve_rank,
        latest_event_at = EXCLUDED.latest_event_at,
        trail_step = EXCLUDED.trail_step, role_and_step = EXCLUDED.role_and_step, tether_status = EXCLUDED.tether_status,
        tangle_reason = EXCLUDED.tangle_reason, clan = EXCLUDED.clan, chosen_wolves_status = EXCLUDED.chosen_wolves_status,
        fang = EXCLUDED.fang, tangle = EXCLUDED.tangle, hunt_status = EXCLUDED.hunt_status,
        approval_a = EXCLUDED.approval_a, approval_b = EXCLUDED.approval_b, approval_c = EXCLUDED.approval_c,
        method = EXCLUDED.method, coordination_status = EXCLUDED.coordination_status,
        remark = EXCLUDED.remark, moose_is_prevented = EXCLUDED.moose_is_prevented, moose_code = EXCLUDED.moose_code,
        fox_name = EXCLUDED.fox_name, owl_call = EXCLUDED.owl_call, boar_name = EXCLUDED.boar_name,
        moose_meadow = EXCLUDED.moose_meadow, moose_bite_cause = EXCLUDED.moose_bite_cause, otter_name = EXCLUDED.otter_name,
        wolf_names = EXCLUDED.wolf_names, hawk_names = EXCLUDED.hawk_names, hornet_trumpets = EXCLUDED.hornet_trumpets,
        elephant_call_signs = EXCLUDED.elephant_call_signs, moose_location = EXCLUDED.moose_location,
        updated_at = clock_timestamp()

      WHERE board.changed_fields(board_row, EXCLUDED) <> '{}'
      RETURNING board_row.eagle_id, board_row.fox_id, board_row.fox_owl_id, board_row.fox_boar_id, board_row.otter_id,
                board_row.wolf_ids, board_row.hawk_ids, board_row.elephant_ids, board_row AS row_data
    ),

    changed_rows AS MATERIALIZED (
      SELECT written_row.eagle_id,
             board.selection_keys(written_row.fox_id, written_row.fox_owl_id, written_row.fox_boar_id, written_row.otter_id, written_row.wolf_ids, written_row.hawk_ids, written_row.elephant_ids, written_row.eagle_id)
             || coalesce(board.selection_keys(previous_row.fox_id, previous_row.fox_owl_id, previous_row.fox_boar_id, previous_row.otter_id, previous_row.wolf_ids, previous_row.hawk_ids, previous_row.elephant_ids, NULL), '{}') AS keys,
             CASE WHEN previous_row.eagle_id IS NOT NULL
                  THEN nullif(board.changed_fields(previous_row.row_data, written_row.row_data), '{}') END AS changed_fields
        FROM written_rows written_row
        LEFT JOIN previous_rows previous_row ON previous_row.eagle_id = written_row.eagle_id
    ),

    deleted_rows AS (
      DELETE FROM board.eagle_row board_row
       WHERE board_row.eagle_id = ANY($1)
         AND NOT EXISTS (SELECT 1 FROM source_rows source_row WHERE source_row.id::text = board_row.eagle_id)
      RETURNING board_row.eagle_id
    ),
    logged_changes AS (
      INSERT INTO board.change_log (kind, eagle_id, operation, keys, impact, changed_fields)

      SELECT 0, changed_row.eagle_id, 'U', changed_row.keys,
             3,
             changed_row.changed_fields
        FROM changed_rows changed_row
      UNION ALL
      SELECT 0, deleted_row.eagle_id, 'D',
             coalesce(board.selection_keys(previous_row.fox_id, previous_row.fox_owl_id, previous_row.fox_boar_id, previous_row.otter_id, previous_row.wolf_ids, previous_row.hawk_ids, previous_row.elephant_ids, deleted_row.eagle_id), '{}'),
             3, NULL::text[]
        FROM deleted_rows deleted_row LEFT JOIN previous_rows previous_row ON previous_row.eagle_id = deleted_row.eagle_id
      RETURNING 1
    )
    SELECT count(*) FROM logged_changes
  $q$ INTO logged_rows USING eagle_ids;
  RETURN logged_rows;
END $$;

CREATE OR REPLACE PROCEDURE board.rebuild(eagles_per_transaction int DEFAULT 500)
LANGUAGE plpgsql AS $$
DECLARE
  chunk_ids    text[];
  last_id      text;
  logged_rows  int := 0;
  chunks_done  int := 0;
  eagles_done  bigint := 0;
  started_at   CONSTANT timestamptz := clock_timestamp();
  chunks_per_progress_notice CONSTANT int := 20;
BEGIN
  IF eagles_per_transaction IS NULL OR eagles_per_transaction < 1 OR eagles_per_transaction > 5000 THEN
    RAISE EXCEPTION 'rebuild chunk must be between 1 and 5000';
  END IF;

  LOOP
    EXECUTE 'SELECT array_agg(source_page.id::text), max(source_page.id)
               FROM (SELECT source_row.id FROM herd.eagle source_row
                      WHERE $1::text IS NULL OR source_row.id > $1
                      ORDER BY source_row.id LIMIT $2) source_page'
       INTO chunk_ids, last_id USING last_id, eagles_per_transaction;
    EXIT WHEN chunk_ids IS NULL;
    logged_rows := logged_rows + board.sync_eagle_rows(chunk_ids);
    COMMIT;
    chunks_done := chunks_done + 1;
    eagles_done := eagles_done + cardinality(chunk_ids);
    IF chunks_done % chunks_per_progress_notice = 0 THEN
      RAISE NOTICE 'board.rebuild: % eagles done, % rows changed, % elapsed',
                   eagles_done, logged_rows, date_trunc('second', clock_timestamp() - started_at);
    END IF;
  END LOOP;

  LOOP
    SELECT array_agg(leftover.eagle_id) INTO chunk_ids
      FROM (SELECT board_row.eagle_id FROM board.eagle_row board_row
             WHERE NOT EXISTS (SELECT 1 FROM herd.eagle source_row WHERE source_row.id = board_row.eagle_id)
             ORDER BY board_row.eagle_id LIMIT eagles_per_transaction) leftover;
    EXIT WHEN chunk_ids IS NULL;
    logged_rows := logged_rows + board.sync_eagle_rows(chunk_ids);
    COMMIT;
  END LOOP;

  INSERT INTO board.change_log (kind, eagle_id, operation, keys, impact) VALUES (2, '0', 'U', ARRAY['entities:*'], 2);
  RAISE NOTICE 'board.rebuild: % rows changed', logged_rows;
END $$;

RESET lock_timeout;
