SET LOCAL lock_timeout = '5s';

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
    CASE WHEN old_row.moose_is_blocked     IS DISTINCT FROM new_row.moose_is_blocked     THEN 'moose_is_blocked' END,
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

-- Computes the flat rows of the given eagles from the committed source data and writes the ones that differ; an eagle
-- that no longer exists loses its flat row. Returns the number of flat rows inserted, changed or deleted.
-- Takes no lock: callers must exclude concurrent writers of the same eagles. board.sync_eagle_rows() does so with
-- per-eagle advisory locks; the initial build does so by blocking source writes, and passes log_changes => false
-- because no reader can hold results from before it.
CREATE OR REPLACE FUNCTION board.write_eagle_rows(eagle_ids text[], log_changes boolean DEFAULT true)
RETURNS int LANGUAGE plpgsql SET jit = off AS $$
DECLARE
  changed_row_count int;
BEGIN
  IF eagle_ids IS NULL THEN
    RAISE EXCEPTION 'board.write_eagle_rows needs the eagle ids; board.rebuild syncs every eagle'
      USING ERRCODE='22004';
  END IF;
  -- Each statement must see the source data committed before it started, including after waiting for a lock.
  IF current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION 'board.write_eagle_rows must run under READ COMMITTED isolation' USING ERRCODE='25001';
  END IF;

  EXECUTE $q$

    WITH source_rows AS (
      SELECT source_row.{{i:eagle.id}}, source_row."{{eagle.featherCode}}", source_row."{{eagle.mooseId}}", source_row."{{eagle.foxId}}", source_row."{{eagle.otterId}}",
             source_row."{{eagle.elephantIds}}", source_row."{{eagle.hornetIds}}",
             source_row."{{eagle.isGrazing}}", source_row."{{eagle.isAlternative}}", source_row."{{eagle.isTimeCritical}}",
             source_row."{{eagle.trailStepNumber}}", source_row."{{eagle.groveRank}}", source_row."{{eagle.reserveRank}}",
             source_row."{{eagle.latestEventAt}}", source_row."{{eagle.trailStep}}", source_row."{{eagle.roleAndStep}}", source_row."{{eagle.tetherStatus}}",
             source_row."{{eagle.tangleReason}}", source_row.{{i:eagle.clan}}, source_row."{{eagle.chosenWolvesStatus}}", source_row.{{i:eagle.fang}},
             source_row.{{i:eagle.tangle}}, source_row."{{eagle.huntStatus}}", source_row."{{eagle.approvalA}}",
             source_row."{{eagle.approvalB}}", source_row."{{eagle.approvalC}}", source_row.{{i:eagle.method}}, source_row."{{eagle.coordinationStatus}}",
             source_row.{{i:eagle.remark}}
        FROM {{i:eagle@schema}}.{{i:eagle}} AS source_row
       WHERE source_row.{{i:eagle.id}} = ANY($1::text[])
    ),

    previous_rows AS (
      SELECT board_row.eagle_id, board_row.fox_id, board_row.fox_owl_id, board_row.fox_boar_id, board_row.otter_id,
             board_row.wolf_ids, board_row.hawk_ids, board_row.elephant_ids, board_row AS row_data
        FROM board.eagle_row board_row
       WHERE board_row.eagle_id = ANY($1)
    ),

    wolf_data AS (
      SELECT source_row.{{i:eagle.id}}::text AS eagle_id,
             array_agg(DISTINCT wolf_row.{{i:wolf.id}}::text ORDER BY wolf_row.{{i:wolf.id}}::text)                     AS wolf_ids,
             array_agg(DISTINCT wolf_row.{{i:wolf.name}} ORDER BY wolf_row.{{i:wolf.name}})                                AS wolf_names,
             coalesce(array_agg(DISTINCT hawk_membership.id::text ORDER BY hawk_membership.id::text) FILTER (WHERE hawk_membership.id IS NOT NULL), '{}') AS hawk_ids,
             coalesce(array_agg(DISTINCT hawk_row.{{i:hawk.name}} ORDER BY hawk_row.{{i:hawk.name}}) FILTER (WHERE hawk_row.{{i:hawk.name}} IS NOT NULL), '{}') AS hawk_names
        FROM source_rows source_row
        JOIN {{i:wolf@schema}}.{{i:wolf}} wolf_row ON wolf_row."{{wolf.preyIds}}" @> ARRAY[source_row."{{eagle.featherCode}}"]::{{t:wolf.preyIds}}
        LEFT JOIN LATERAL unnest(wolf_row."{{wolf.hawkIds}}") AS hawk_membership(id) ON true

        LEFT JOIN {{i:hawk@schema}}.{{i:hawk}} hawk_row ON hawk_row.{{i:hawk.id}} = hawk_membership.id
       GROUP BY source_row.{{i:eagle.id}}
    ),

    elephant_selection_data AS (
      SELECT source_row.{{i:eagle.id}}::text AS eagle_id,
             array_agg(DISTINCT elephant_row.{{i:elephant.id}}::text ORDER BY elephant_row.{{i:elephant.id}}::text) AS elephant_ids
        FROM source_rows source_row
        JOIN {{i:elephant@schema}}.{{i:elephant}} elephant_row ON elephant_row."{{elephant.eagleIds}}" @> ARRAY[source_row.{{i:eagle.id}}]::{{t:elephant.eagleIds}}
       GROUP BY source_row.{{i:eagle.id}}
    ),
    elephant_label_data AS (
      SELECT source_row.{{i:eagle.id}}::text AS eagle_id,
             array_agg(DISTINCT elephant_row."{{elephant.callSign}}" ORDER BY elephant_row."{{elephant.callSign}}") FILTER (WHERE elephant_row."{{elephant.callSign}}" IS NOT NULL) AS call_signs
        FROM source_rows source_row
        JOIN LATERAL jsonb_array_elements_text(source_row."{{eagle.elephantIds}}") AS elephant_membership(id) ON true
        JOIN {{i:elephant@schema}}.{{i:elephant}} elephant_row ON elephant_row.{{i:elephant.id}} = elephant_membership.id
       GROUP BY source_row.{{i:eagle.id}}
    ),
    hornet_data AS (
      SELECT source_row.{{i:eagle.id}}::text AS eagle_id,
             array_agg(hornet_membership.id ORDER BY hornet_membership.id) AS hornet_ids,
             -- One trumpet per distinct hornet id, in id order: two hornets sharing a trumpet list it twice.
             array_agg(hornet_row.{{i:hornet.trumpet}} ORDER BY hornet_membership.id) FILTER (WHERE hornet_row.{{i:hornet.trumpet}} IS NOT NULL) AS trumpets
        FROM source_rows source_row
        JOIN LATERAL (SELECT DISTINCT listed.id FROM jsonb_array_elements_text(source_row."{{eagle.hornetIds}}") AS listed(id)) AS hornet_membership ON true

        LEFT JOIN {{i:hornet@schema}}.{{i:hornet}} hornet_row ON hornet_row.{{i:hornet.id}} = hornet_membership.id
       GROUP BY source_row.{{i:eagle.id}}
    ),

    computed_rows AS (
      SELECT source_row.{{i:eagle.id}}::text                      AS eagle_id,
             source_row."{{eagle.mooseId}}"::text               AS moose_id,
             fox_row.{{i:fox.id}}::text                      AS fox_id,
             fox_row."{{fox.owlId}}"::text                 AS fox_owl_id,
             fox_row."{{fox.boarId}}"::text                AS fox_boar_id,
             source_row."{{eagle.otterId}}"::text               AS otter_id,
             coalesce(wolf_data.wolf_ids, '{}')       AS wolf_ids,
             coalesce(wolf_data.hawk_ids, '{}')       AS hawk_ids,
             coalesce(elephant_selection_data.elephant_ids, '{}')   AS elephant_ids,
             coalesce(hornet_data.hornet_ids, '{}')     AS hornet_ids,
             coalesce((SELECT array_agg(DISTINCT score_row."{{eagleScore.campaignId}}" ORDER BY score_row."{{eagleScore.campaignId}}")
                         FROM {{i:eagleScore@schema}}."{{eagleScore}}" score_row WHERE score_row."{{eagleScore.eagleId}}" = source_row.{{i:eagle.id}}), '{}') AS campaign_ids,
             EXISTS (SELECT 1 FROM {{i:eaglePolicy@schema}}."{{eaglePolicy}}" policy_row WHERE policy_row."{{eaglePolicy.eagleId}}" = source_row.{{i:eagle.id}})   AS has_policy,
             moose_row.{{i:moose.id}} IS NOT NULL                  AS moose_exists,
             moose_row."{{moose.hasPartner}}"                    AS moose_has_partner,
             source_row."{{eagle.isGrazing}}"                   AS is_grazing,
             source_row."{{eagle.isAlternative}}"               AS is_alternative,
             source_row."{{eagle.isTimeCritical}}"              AS is_time_critical,
             source_row."{{eagle.trailStepNumber}}"             AS trail_step_number,
             source_row."{{eagle.groveRank}}"                   AS grove_rank,
             source_row."{{eagle.reserveRank}}"                 AS reserve_rank,
             source_row."{{eagle.latestEventAt}}"::timestamptz  AS latest_event_at,
             source_row."{{eagle.trailStep}}"                   AS trail_step,
             source_row."{{eagle.roleAndStep}}"                 AS role_and_step,
             source_row."{{eagle.tetherStatus}}"                AS tether_status,
             source_row."{{eagle.tangleReason}}"                AS tangle_reason,
             source_row.{{i:eagle.clan}}                          AS clan,
             source_row."{{eagle.chosenWolvesStatus}}"          AS chosen_wolves_status,
             source_row.{{i:eagle.fang}}                          AS fang,
             source_row.{{i:eagle.tangle}}                        AS tangle,
             source_row."{{eagle.huntStatus}}"                  AS hunt_status,
             source_row."{{eagle.approvalA}}"                   AS approval_a,
             source_row."{{eagle.approvalB}}"                   AS approval_b,
             source_row."{{eagle.approvalC}}"                   AS approval_c,
             source_row.{{i:eagle.method}}                        AS method,
             source_row."{{eagle.coordinationStatus}}"          AS coordination_status,
             source_row.{{i:eagle.remark}}                        AS remark,
             moose_row."{{moose.isBlocked}}"::text               AS moose_is_blocked,
             moose_row.{{i:moose.code}}                            AS moose_code,
             fox_row.{{i:fox.name}}                            AS fox_name,
             fox_row."{{fox.owlCall}}"                       AS owl_call,
             boar_row.{{i:boar.name}}                           AS boar_name,
             moose_row.{{i:moose.meadow}}                          AS moose_meadow,
             moose_row."{{moose.biteCause}}"                     AS moose_bite_cause,
             otter_row.{{i:otter.name}}                            AS otter_name,
             coalesce(wolf_data.wolf_names, '{}')     AS wolf_names,
             coalesce(wolf_data.hawk_names, '{}')     AS hawk_names,
             coalesce(hornet_data.trumpets, '{}')       AS hornet_trumpets,
             coalesce(elephant_label_data.call_signs, '{}')     AS elephant_call_signs,
             moose_row.{{i:moose.location}}                        AS moose_location
        FROM source_rows source_row

        LEFT JOIN {{i:fox@schema}}.{{i:fox}}   fox_row  ON fox_row."{{fox.denId}}" = source_row."{{eagle.foxId}}"
        LEFT JOIN {{i:boar@schema}}.{{i:boar}}  boar_row ON boar_row.{{i:boar.id}} = fox_row."{{fox.boarId}}"
        LEFT JOIN {{i:moose@schema}}.{{i:moose}} moose_row  ON moose_row.{{i:moose.id}} = source_row."{{eagle.mooseId}}"
        LEFT JOIN {{i:otter@schema}}.{{i:otter}} otter_row  ON otter_row.{{i:otter.id}} = source_row."{{eagle.otterId}}"
        LEFT JOIN wolf_data ON wolf_data.eagle_id = source_row.{{i:eagle.id}}::text
        LEFT JOIN elephant_selection_data ON elephant_selection_data.eagle_id = source_row.{{i:eagle.id}}::text
        LEFT JOIN elephant_label_data ON elephant_label_data.eagle_id = source_row.{{i:eagle.id}}::text
        LEFT JOIN hornet_data ON hornet_data.eagle_id = source_row.{{i:eagle.id}}::text
    ),
    written_rows AS (
      INSERT INTO board.eagle_row AS board_row (
        eagle_id, moose_id, fox_id, fox_owl_id, fox_boar_id, otter_id,
        wolf_ids, hawk_ids, elephant_ids, hornet_ids, campaign_ids, has_policy, moose_exists, moose_has_partner,
        is_grazing, is_alternative, is_time_critical, trail_step_number, grove_rank, reserve_rank,
        latest_event_at,
        trail_step, role_and_step, tether_status, tangle_reason, clan, chosen_wolves_status, fang, tangle,
        hunt_status, approval_a, approval_b, approval_c, method, coordination_status, remark, moose_is_blocked, moose_code,
        fox_name, owl_call, boar_name, moose_meadow, moose_bite_cause, otter_name,
        wolf_names, hawk_names, hornet_trumpets, elephant_call_signs, moose_location)
      SELECT eagle_id, moose_id, fox_id, fox_owl_id, fox_boar_id, otter_id,
             wolf_ids, hawk_ids, elephant_ids, hornet_ids, campaign_ids, has_policy, moose_exists, moose_has_partner,
             is_grazing, is_alternative, is_time_critical, trail_step_number, grove_rank, reserve_rank,
             latest_event_at,
             trail_step, role_and_step, tether_status, tangle_reason, clan, chosen_wolves_status, fang, tangle,
             hunt_status, approval_a, approval_b, approval_c, method, coordination_status, remark, moose_is_blocked, moose_code,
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
        remark = EXCLUDED.remark, moose_is_blocked = EXCLUDED.moose_is_blocked, moose_code = EXCLUDED.moose_code,
        fox_name = EXCLUDED.fox_name, owl_call = EXCLUDED.owl_call, boar_name = EXCLUDED.boar_name,
        moose_meadow = EXCLUDED.moose_meadow, moose_bite_cause = EXCLUDED.moose_bite_cause, otter_name = EXCLUDED.otter_name,
        wolf_names = EXCLUDED.wolf_names, hawk_names = EXCLUDED.hawk_names, hornet_trumpets = EXCLUDED.hornet_trumpets,
        elephant_call_signs = EXCLUDED.elephant_call_signs, moose_location = EXCLUDED.moose_location

      WHERE board_row IS DISTINCT FROM EXCLUDED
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
         AND NOT EXISTS (SELECT 1 FROM source_rows source_row WHERE source_row.{{i:eagle.id}}::text = board_row.eagle_id)
      RETURNING board_row.eagle_id
    ),
    logged_changes AS (
      INSERT INTO board.change_log (kind, eagle_id, operation, keys, impact, changed_fields)

      SELECT 0, changed_row.eagle_id, 'U', changed_row.keys,
             3,
             changed_row.changed_fields
        FROM changed_rows changed_row
       WHERE $2
      UNION ALL
      SELECT 0, deleted_row.eagle_id, 'D',
             coalesce(board.selection_keys(previous_row.fox_id, previous_row.fox_owl_id, previous_row.fox_boar_id, previous_row.otter_id, previous_row.wolf_ids, previous_row.hawk_ids, previous_row.elephant_ids, deleted_row.eagle_id), '{}'),
             3, NULL::text[]
        FROM deleted_rows deleted_row LEFT JOIN previous_rows previous_row ON previous_row.eagle_id = deleted_row.eagle_id
       WHERE $2
    )
    SELECT (SELECT count(*) FROM changed_rows) + (SELECT count(*) FROM deleted_rows)
  $q$ INTO changed_row_count USING eagle_ids, log_changes;
  RETURN changed_row_count;
END $$;

-- The runtime entry point: serializes concurrent syncs of one eagle, so the later one recomputes from data committed
-- after the earlier one finished. The locks are held until the transaction ends.
CREATE OR REPLACE FUNCTION board.sync_eagle_rows(eagle_ids text[])
RETURNS int LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(lock_keys.lock_key)
     FROM (SELECT DISTINCT board.eagle_lock_key(eagle_id) AS lock_key
             FROM unnest(eagle_ids) eagle_id ORDER BY 1) lock_keys;
  RETURN board.write_eagle_rows(eagle_ids);
END $$;
