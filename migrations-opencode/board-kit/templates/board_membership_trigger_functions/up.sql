-- Trigger functions for the tables that are tied to an eagle through a list or through a row per eagle:
-- wolf (lists eagles by feather code, and lists hawks), hawk, elephant (lists eagles by id, and is listed by
-- eagles), hornet (listed by eagles), eagle policy and eagle score (one row per eagle).
--
-- Like the functions of board_entity_trigger_functions, each one finds the source rows in which a column the Board
-- reads really changed and calls board.sync_or_queue_eagles() for the eagles whose flat row depends on them.
-- None of these tables holds entity data outside the flat row, so none calls board.log_entity_data_changes().
SET LOCAL lock_timeout = '5s';

-- wolf: lists the eagles it hunts by their feather code, and the hawks that fly with it.
-- The flat row of an eagle holds the ids and names of its wolves and of their hawks.
CREATE OR REPLACE FUNCTION board.on_wolf_change() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  feather_codes text[];
BEGIN
  CASE TG_OP
    WHEN 'INSERT' THEN
      SELECT array_agg(DISTINCT feather_code) INTO feather_codes
        FROM new_rows new_row
        CROSS JOIN LATERAL unnest(new_row.{{i:wolf.preyIds}}) AS feather_code;
    WHEN 'DELETE' THEN
      SELECT array_agg(DISTINCT feather_code) INTO feather_codes
        FROM old_rows old_row
        CROSS JOIN LATERAL unnest(old_row.{{i:wolf.preyIds}}) AS feather_code;
    ELSE
      -- When the name or the hawks of a wolf changed, every eagle it lists is affected.
      -- Otherwise only the eagles that were added to its list or removed from it.
      WITH wolf_change AS (
        SELECT old_row.{{i:wolf.preyIds}} AS old_prey,
               new_row.{{i:wolf.preyIds}} AS new_prey,
               (old_row.{{i:wolf.id}} IS NULL
                OR new_row.{{i:wolf.id}} IS NULL
                OR old_row.{{i:wolf.name}} IS DISTINCT FROM new_row.{{i:wolf.name}}
                OR old_row.{{i:wolf.hawkIds}} IS DISTINCT FROM new_row.{{i:wolf.hawkIds}}) AS labels_changed
          FROM old_rows old_row
          FULL JOIN new_rows new_row USING ({{i:wolf.id}})
      )
      SELECT array_agg(DISTINCT affected_prey.feather_code) INTO feather_codes
        FROM wolf_change
        CROSS JOIN LATERAL (
          SELECT feather_code
            FROM unnest(wolf_change.old_prey || wolf_change.new_prey) AS feather_code
           WHERE wolf_change.labels_changed
          UNION ALL
          (SELECT unnest(wolf_change.old_prey) WHERE NOT wolf_change.labels_changed
           EXCEPT
           SELECT unnest(wolf_change.new_prey))
          UNION ALL
          (SELECT unnest(wolf_change.new_prey) WHERE NOT wolf_change.labels_changed
           EXCEPT
           SELECT unnest(wolf_change.old_prey))
        ) AS affected_prey(feather_code);
  END CASE;
  PERFORM board.sync_or_queue_eagles(board.eagle_ids_by_column('{{eagle.featherCode}}', feather_codes));
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION board.on_wolf_change() FROM PUBLIC;

-- hawk: listed by wolves. Its name is in the flat row of every eagle that one of those wolves lists.
CREATE OR REPLACE FUNCTION board.on_hawk_change() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  hawk_ids      text[];
  feather_codes text[];
BEGIN
  CASE TG_OP
    WHEN 'INSERT' THEN
      SELECT array_agg(DISTINCT {{i:hawk.id}}) INTO hawk_ids FROM new_rows;
    WHEN 'DELETE' THEN
      SELECT array_agg(DISTINCT {{i:hawk.id}}) INTO hawk_ids FROM old_rows;
    ELSE
      SELECT array_agg(DISTINCT coalesce(old_row.{{i:hawk.id}}, new_row.{{i:hawk.id}})) INTO hawk_ids
        FROM old_rows old_row
        FULL JOIN new_rows new_row USING ({{i:hawk.id}})
       WHERE old_row.{{i:hawk.id}} IS NULL
          OR new_row.{{i:hawk.id}} IS NULL
          OR old_row.{{i:hawk.name}} IS DISTINCT FROM new_row.{{i:hawk.name}};
  END CASE;
  IF hawk_ids IS NULL THEN
    RETURN NULL;
  END IF;
  SELECT array_agg(DISTINCT feather_code) INTO feather_codes
    FROM {{i:wolf@schema}}.{{i:wolf}} wolf_row
    CROSS JOIN LATERAL unnest(wolf_row.{{i:wolf.preyIds}}) AS feather_code
   WHERE wolf_row.{{i:wolf.hawkIds}} && hawk_ids::{{t:wolf.hawkIds}};
  PERFORM board.sync_or_queue_eagles(board.eagle_ids_by_column('{{eagle.featherCode}}', feather_codes));
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION board.on_hawk_change() FROM PUBLIC;

-- elephant: tied to eagles in two ways. The elephant lists eagle ids (that list decides the elephant ids of the
-- flat row), and the eagle lists elephant ids (that list decides the call signs of the flat row).
CREATE OR REPLACE FUNCTION board.on_elephant_change() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  listed_eagle_ids        text[];  -- eagles added to or removed from the list of an elephant
  relabelled_elephant_ids text[];  -- elephants whose call sign changed
BEGIN
  CASE TG_OP
    WHEN 'INSERT' THEN
      SELECT array_agg(DISTINCT listed_id) INTO listed_eagle_ids
        FROM new_rows new_row
        CROSS JOIN LATERAL unnest(new_row.{{i:elephant.eagleIds}}) AS listed_id;
      SELECT array_agg(DISTINCT {{i:elephant.id}}) INTO relabelled_elephant_ids FROM new_rows;
    WHEN 'DELETE' THEN
      SELECT array_agg(DISTINCT listed_id) INTO listed_eagle_ids
        FROM old_rows old_row
        CROSS JOIN LATERAL unnest(old_row.{{i:elephant.eagleIds}}) AS listed_id;
      SELECT array_agg(DISTINCT {{i:elephant.id}}) INTO relabelled_elephant_ids FROM old_rows;
    ELSE
      WITH elephant_change AS (
        SELECT old_row.{{i:elephant.eagleIds}} AS old_eagles,
               new_row.{{i:elephant.eagleIds}} AS new_eagles
          FROM old_rows old_row
          FULL JOIN new_rows new_row USING ({{i:elephant.id}})
      )
      SELECT array_agg(DISTINCT changed_member.id) INTO listed_eagle_ids
        FROM elephant_change
        CROSS JOIN LATERAL (
          (SELECT unnest(elephant_change.old_eagles) EXCEPT SELECT unnest(elephant_change.new_eagles))
          UNION ALL
          (SELECT unnest(elephant_change.new_eagles) EXCEPT SELECT unnest(elephant_change.old_eagles))
        ) AS changed_member(id);
      SELECT array_agg(DISTINCT coalesce(old_row.{{i:elephant.id}}, new_row.{{i:elephant.id}})) INTO relabelled_elephant_ids
        FROM old_rows old_row
        FULL JOIN new_rows new_row USING ({{i:elephant.id}})
       WHERE old_row.{{i:elephant.id}} IS NULL
          OR new_row.{{i:elephant.id}} IS NULL
          OR old_row.{{i:elephant.callSign}} IS DISTINCT FROM new_row.{{i:elephant.callSign}};
  END CASE;
  PERFORM board.sync_or_queue_eagles(
            board.eagle_ids_by_column('{{eagle.id}}', listed_eagle_ids)
            || board.eagle_ids_by_json_member('{{eagle.elephantIds}}', relabelled_elephant_ids));
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION board.on_elephant_change() FROM PUBLIC;

-- hornet: the catalog an eagle lists ids of. Its display name is in the flat row of every eagle that lists it.
-- This trigger is on the base table of the catalog, so it does not depend on any view being refreshed.
CREATE OR REPLACE FUNCTION board.on_hornet_change() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  hornet_ids text[];
BEGIN
  CASE TG_OP
    WHEN 'INSERT' THEN
      SELECT array_agg(DISTINCT {{i:hornet.id}}) INTO hornet_ids FROM new_rows;
    WHEN 'DELETE' THEN
      SELECT array_agg(DISTINCT {{i:hornet.id}}) INTO hornet_ids FROM old_rows;
    ELSE
      SELECT array_agg(DISTINCT coalesce(old_row.{{i:hornet.id}}, new_row.{{i:hornet.id}})) INTO hornet_ids
        FROM old_rows old_row
        FULL JOIN new_rows new_row USING ({{i:hornet.id}})
       WHERE old_row.{{i:hornet.id}} IS NULL
          OR new_row.{{i:hornet.id}} IS NULL
          OR old_row.{{i:hornet.trumpet}} IS DISTINCT FROM new_row.{{i:hornet.trumpet}};
  END CASE;
  IF hornet_ids IS NULL THEN
    RETURN NULL;
  END IF;
  PERFORM board.sync_or_queue_eagles(board.eagle_ids_by_json_member('{{eagle.hornetIds}}', hornet_ids));
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION board.on_hornet_change() FROM PUBLIC;

-- eagle policy: an eagle has a policy when at least one row here names it. Only the eagle a row names matters.
CREATE OR REPLACE FUNCTION board.on_eagle_policy_change() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  eagle_ids text[];
BEGIN
  CASE TG_OP
    WHEN 'INSERT' THEN
      SELECT array_agg(DISTINCT {{i:eaglePolicy.eagleId}}::text) INTO eagle_ids FROM new_rows;
    WHEN 'DELETE' THEN
      SELECT array_agg(DISTINCT {{i:eaglePolicy.eagleId}}::text) INTO eagle_ids FROM old_rows;
    ELSE
      SELECT array_agg(DISTINCT named_eagle_id::text) INTO eagle_ids
        FROM old_rows old_row
        FULL JOIN new_rows new_row USING ({{i:eaglePolicy.id}})
        CROSS JOIN LATERAL (VALUES (old_row.{{i:eaglePolicy.eagleId}}), (new_row.{{i:eaglePolicy.eagleId}})) AS named(named_eagle_id)
       WHERE named_eagle_id IS NOT NULL
         AND (old_row.{{i:eaglePolicy.id}} IS NULL
          OR new_row.{{i:eaglePolicy.id}} IS NULL
          OR old_row.{{i:eaglePolicy.eagleId}} IS DISTINCT FROM new_row.{{i:eaglePolicy.eagleId}});
  END CASE;
  PERFORM board.sync_or_queue_eagles(eagle_ids);
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION board.on_eagle_policy_change() FROM PUBLIC;

-- eagle score: each row gives one eagle one campaign id. The flat row holds the campaign ids of its eagle.
CREATE OR REPLACE FUNCTION board.on_eagle_score_change() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  eagle_ids text[];
BEGIN
  CASE TG_OP
    WHEN 'INSERT' THEN
      SELECT array_agg(DISTINCT {{i:eagleScore.eagleId}}::text) INTO eagle_ids FROM new_rows;
    WHEN 'DELETE' THEN
      SELECT array_agg(DISTINCT {{i:eagleScore.eagleId}}::text) INTO eagle_ids FROM old_rows;
    ELSE
      SELECT array_agg(DISTINCT named_eagle_id::text) INTO eagle_ids
        FROM old_rows old_row
        FULL JOIN new_rows new_row USING ({{i:eagleScore.id}})
        CROSS JOIN LATERAL (VALUES (old_row.{{i:eagleScore.eagleId}}), (new_row.{{i:eagleScore.eagleId}})) AS named(named_eagle_id)
       WHERE named_eagle_id IS NOT NULL
         AND (old_row.{{i:eagleScore.id}} IS NULL
          OR new_row.{{i:eagleScore.id}} IS NULL
          OR old_row.{{i:eagleScore.eagleId}} IS DISTINCT FROM new_row.{{i:eagleScore.eagleId}}
          OR old_row.{{i:eagleScore.campaignId}} IS DISTINCT FROM new_row.{{i:eagleScore.campaignId}});
  END CASE;
  PERFORM board.sync_or_queue_eagles(eagle_ids);
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION board.on_eagle_score_change() FROM PUBLIC;
