-- Synthetic Herd database: migrations/0003-board-source-triggers.sql
SET lock_timeout = '5s';

CREATE OR REPLACE FUNCTION board.inline_limit() RETURNS int
LANGUAGE sql STABLE AS $$
  SELECT greatest(0, coalesce(nullif(current_setting('board.inline_limit', true), '')::int, 200))
$$;

CREATE OR REPLACE FUNCTION board.queue_eagles(eagle_ids text[], queue_reason text)
RETURNS void LANGUAGE sql AS $$
  INSERT INTO board.eagle_sync_queue (eagle_id, queue_reason) SELECT queued_id, $2 FROM unnest(eagle_ids) queued_id;
$$;

CREATE OR REPLACE FUNCTION board.sync_or_queue_eagles(eagle_ids text[])
RETURNS void LANGUAGE plpgsql AS $$
DECLARE
  inline_sync_limit int := board.inline_limit();
BEGIN
  IF coalesce(cardinality(eagle_ids), 0) = 0 THEN RETURN; END IF;
  IF cardinality(eagle_ids) > inline_sync_limit THEN
    PERFORM board.queue_eagles(eagle_ids, 'large_statement');
    RETURN;
  END IF;
  BEGIN
    PERFORM board.sync_eagle_rows(eagle_ids);
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'board: sync of % eagles failed and was queued: %', cardinality(eagle_ids), SQLERRM;
    PERFORM board.queue_eagles(eagle_ids, 'sync_failed');
  END;
END $$;

CREATE OR REPLACE FUNCTION board.log_entity_data_changes(eagle_ids text[])
RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF coalesce(cardinality(eagle_ids), 0) = 0 THEN RETURN; END IF;
  BEGIN
    INSERT INTO board.change_log (kind, eagle_id, operation, keys, impact)
      SELECT 0, changed_id, 'U', ARRAY['eagle:' || changed_id], 2 FROM unnest(eagle_ids) changed_id;
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'board: entity-data change of % eagles could not be logged and was queued: %', cardinality(eagle_ids), SQLERRM;
    PERFORM board.queue_eagles(eagle_ids, 'change_log_failed');
  END;
END $$;

CREATE OR REPLACE FUNCTION board.eagle_ids_by_column(source_column text, source_values text[])
RETURNS text[] LANGUAGE plpgsql STABLE AS $$
DECLARE
  referencing_ids text[];
BEGIN
  IF source_values IS NULL OR cardinality(source_values) = 0 THEN RETURN NULL; END IF;
  EXECUTE format('SELECT array_agg(source_row.id::text) FROM herd.eagle source_row WHERE source_row.%I = ANY($1)', source_column)
     INTO referencing_ids USING source_values;
  RETURN referencing_ids;
END $$;

CREATE OR REPLACE FUNCTION board.eagle_ids_by_json_member(source_column text, source_values text[])
RETURNS text[] LANGUAGE plpgsql STABLE AS $$
DECLARE
  referencing_ids text[];
BEGIN
  IF source_values IS NULL OR cardinality(source_values) = 0 THEN RETURN NULL; END IF;
  EXECUTE format('SELECT array_agg(source_row.id::text) FROM herd.eagle source_row WHERE source_row.%I ?| $1', source_column)
     INTO referencing_ids USING source_values;
  RETURN referencing_ids;
END $$;

CREATE OR REPLACE FUNCTION board.eagle_ids_by_badger_ref(badger_refs text[])
RETURNS text[] LANGUAGE plpgsql STABLE SET plan_cache_mode = force_generic_plan AS $$
DECLARE
  referencing_ids text[];
BEGIN
  IF badger_refs IS NULL OR cardinality(badger_refs) = 0 THEN RETURN NULL; END IF;
  SELECT array_agg(DISTINCT source_row.id::text) INTO referencing_ids
    FROM unnest(badger_refs::varchar[]) badger_ref
    JOIN herd.eagle source_row ON source_row."attackableIds" @> ARRAY[badger_ref];
  RETURN referencing_ids;
END $$;

CREATE OR REPLACE FUNCTION board.on_eagle_change() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  changed_ids text[];
  changed_document_ids text[];
BEGIN
  CASE TG_OP
    WHEN 'INSERT' THEN SELECT array_agg(DISTINCT id::text) INTO changed_ids FROM new_rows;
    WHEN 'DELETE' THEN SELECT array_agg(DISTINCT id::text) INTO changed_ids FROM old_rows;
    ELSE SELECT array_agg(DISTINCT coalesce(old_row.id,new_row.id)::text) INTO changed_ids
           FROM old_rows old_row FULL JOIN new_rows new_row USING(id)
          WHERE old_row.id IS NULL OR new_row.id IS NULL
             OR old_row."featherCode" IS DISTINCT FROM new_row."featherCode"
             OR old_row."mooseId" IS DISTINCT FROM new_row."mooseId"
             OR old_row."foxId" IS DISTINCT FROM new_row."foxId"
             OR old_row."otterId" IS DISTINCT FROM new_row."otterId"
             OR old_row."trailStep" IS DISTINCT FROM new_row."trailStep"
             OR old_row."trailStepNumber" IS DISTINCT FROM new_row."trailStepNumber"
             OR old_row."roleAndStep" IS DISTINCT FROM new_row."roleAndStep"
             OR old_row."tetherStatus" IS DISTINCT FROM new_row."tetherStatus"
             OR old_row."groveRank" IS DISTINCT FROM new_row."groveRank"
             OR old_row."reserveRank" IS DISTINCT FROM new_row."reserveRank"
             OR old_row."tangleReason" IS DISTINCT FROM new_row."tangleReason"
             OR old_row."clan" IS DISTINCT FROM new_row."clan"
             OR old_row."chosenWolvesStatus" IS DISTINCT FROM new_row."chosenWolvesStatus"
             OR old_row."fang" IS DISTINCT FROM new_row."fang"
             OR old_row."tangle" IS DISTINCT FROM new_row."tangle"
             OR old_row."huntStatus" IS DISTINCT FROM new_row."huntStatus"
             OR old_row."method" IS DISTINCT FROM new_row."method"
             OR old_row."coordinationStatus" IS DISTINCT FROM new_row."coordinationStatus"
             OR old_row."approvalA" IS DISTINCT FROM new_row."approvalA"
             OR old_row."approvalB" IS DISTINCT FROM new_row."approvalB"
             OR old_row."approvalC" IS DISTINCT FROM new_row."approvalC"
             OR old_row."isGrazing" IS DISTINCT FROM new_row."isGrazing"
             OR old_row."isAlternative" IS DISTINCT FROM new_row."isAlternative"
             OR old_row."isTimeCritical" IS DISTINCT FROM new_row."isTimeCritical"
             OR old_row."latestEventAt" IS DISTINCT FROM new_row."latestEventAt"
             OR old_row."remark" IS DISTINCT FROM new_row."remark"
             OR old_row."elephantIds" IS DISTINCT FROM new_row."elephantIds"
             OR old_row."hornetIds" IS DISTINCT FROM new_row."hornetIds";
  END CASE;

  PERFORM board.sync_or_queue_eagles(changed_ids);

  IF TG_OP = 'UPDATE' THEN
    EXECUTE $q$
      SELECT array_agg(new_row.id::text)
        FROM new_rows new_row JOIN old_rows old_row ON old_row.id = new_row.id
       WHERE old_row.pelt IS DISTINCT FROM new_row.pelt OR old_row."reducedEntity" IS DISTINCT FROM new_row."reducedEntity"
          OR old_row."updatedAt" IS DISTINCT FROM new_row."updatedAt"
          OR old_row."attackableIds" IS DISTINCT FROM new_row."attackableIds"
          OR old_row."connectedPlans" IS DISTINCT FROM new_row."connectedPlans"
          OR old_row."linkStatus" IS DISTINCT FROM new_row."linkStatus"
    $q$ INTO changed_document_ids;
    PERFORM board.log_entity_data_changes(changed_document_ids);
  END IF;
  RETURN NULL;
END $$;

CREATE OR REPLACE FUNCTION board.on_moose_change() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  moose_ids text[];
BEGIN
  CASE TG_OP
    WHEN 'INSERT' THEN SELECT array_agg(DISTINCT id) INTO moose_ids FROM new_rows;
    WHEN 'DELETE' THEN SELECT array_agg(DISTINCT id) INTO moose_ids FROM old_rows;
    ELSE SELECT array_agg(DISTINCT coalesce(old_row.id,new_row.id)) INTO moose_ids
           FROM old_rows old_row FULL JOIN new_rows new_row USING(id)
          WHERE old_row.id IS NULL OR new_row.id IS NULL OR old_row."meadow" IS DISTINCT FROM new_row."meadow"
             OR old_row."biteCause" IS DISTINCT FROM new_row."biteCause"
             OR old_row."code" IS DISTINCT FROM new_row."code"
             OR old_row."hasPartner" IS DISTINCT FROM new_row."hasPartner"
             OR old_row."isPrevented" IS DISTINCT FROM new_row."isPrevented"
             OR public.ST_AsEWKB(old_row."location") IS DISTINCT FROM public.ST_AsEWKB(new_row."location");
  END CASE;
  IF moose_ids IS NOT NULL THEN
    PERFORM board.sync_or_queue_eagles(board.eagle_ids_by_column('mooseId', moose_ids));
  END IF;
  IF TG_OP = 'UPDATE' THEN
    EXECUTE $q$
      SELECT array_agg(new_row.id) FROM new_rows new_row JOIN old_rows old_row ON new_row.id = old_row.id
       WHERE old_row.pelt IS DISTINCT FROM new_row.pelt OR old_row."updatedAt" IS DISTINCT FROM new_row."updatedAt"
          OR old_row."isRestricted" IS DISTINCT FROM new_row."isRestricted" OR old_row."essenceId" IS DISTINCT FROM new_row."essenceId"
    $q$ INTO moose_ids;
    PERFORM board.log_entity_data_changes(board.eagle_ids_by_column('mooseId', moose_ids));
  END IF;
  RETURN NULL;
END $$;

CREATE OR REPLACE FUNCTION board.on_otter_change() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  otter_ids text[]; touched_otter_ids text[];
BEGIN
  CASE TG_OP
    WHEN 'INSERT' THEN SELECT array_agg(DISTINCT id) INTO otter_ids FROM new_rows;
    WHEN 'DELETE' THEN SELECT array_agg(DISTINCT id) INTO otter_ids FROM old_rows;

    ELSE SELECT array_agg(DISTINCT coalesce(old_row.id,new_row.id)) INTO otter_ids
           FROM old_rows old_row FULL JOIN new_rows new_row USING(id)
          WHERE old_row.id IS NULL OR new_row.id IS NULL OR old_row."name" IS DISTINCT FROM new_row."name";
  END CASE;
  IF otter_ids IS NOT NULL THEN
    INSERT INTO board.change_log (kind, eagle_id, operation, keys, impact, source_table)
      VALUES (2, 0, 'U', ARRAY['options:*'], 4, TG_TABLE_NAME);
  END IF;
  IF TG_OP = 'UPDATE' THEN
    EXECUTE $q$
      SELECT array_agg(new_row.id) FROM new_rows new_row JOIN old_rows old_row USING(id)
       WHERE old_row."updatedAt" IS DISTINCT FROM new_row."updatedAt"
    $q$ INTO touched_otter_ids;
    PERFORM board.log_entity_data_changes(board.eagle_ids_by_column('otterId', touched_otter_ids));
  END IF;
  IF otter_ids IS NULL THEN RETURN NULL; END IF;
  PERFORM board.sync_or_queue_eagles(board.eagle_ids_by_column('otterId', otter_ids));
  IF TG_OP <> 'UPDATE' THEN
    PERFORM board.log_entity_data_changes(board.eagle_ids_by_column('otterId', otter_ids));
  END IF;
  RETURN NULL;
END $$;

CREATE OR REPLACE FUNCTION board.on_badger_change() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  badger_refs text[];
BEGIN
  CASE TG_OP
    WHEN 'INSERT' THEN SELECT array_agg(DISTINCT ref) INTO badger_refs FROM new_rows WHERE ref IS NOT NULL;
    WHEN 'DELETE' THEN SELECT array_agg(DISTINCT ref) INTO badger_refs FROM old_rows WHERE ref IS NOT NULL;
    ELSE SELECT array_agg(DISTINCT badger_ref) INTO badger_refs
           FROM old_rows old_row FULL JOIN new_rows new_row USING(id), LATERAL unnest(ARRAY[old_row.ref,new_row.ref]) badger_ref
          WHERE badger_ref IS NOT NULL AND (old_row.id IS NULL OR new_row.id IS NULL OR old_row.pelt IS DISTINCT FROM new_row.pelt
                                  OR old_row.ref IS DISTINCT FROM new_row.ref OR old_row."updatedAt" IS DISTINCT FROM new_row."updatedAt");
  END CASE;
  PERFORM board.log_entity_data_changes(board.eagle_ids_by_badger_ref(badger_refs));
  RETURN NULL;
END $$;

CREATE OR REPLACE FUNCTION board.on_fox_change() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  den_ids text[];
BEGIN
  CASE TG_OP
    WHEN 'INSERT' THEN SELECT array_agg(DISTINCT "denId") INTO den_ids FROM new_rows;
    WHEN 'DELETE' THEN SELECT array_agg(DISTINCT "denId") INTO den_ids FROM old_rows;
    ELSE SELECT array_agg(DISTINCT den_id) INTO den_ids
           FROM old_rows old_row FULL JOIN new_rows new_row USING(id), LATERAL unnest(ARRAY[old_row."denId",new_row."denId"]) den_id
          WHERE den_id IS NOT NULL AND (old_row.id IS NULL OR new_row.id IS NULL OR
                ROW(old_row."denId",old_row.name,old_row."owlCall",old_row."owlId",old_row."boarId")
                  IS DISTINCT FROM ROW(new_row."denId",new_row.name,new_row."owlCall",new_row."owlId",new_row."boarId"));
  END CASE;
  PERFORM board.sync_or_queue_eagles(board.eagle_ids_by_column('foxId', den_ids));
  IF TG_OP = 'UPDATE' THEN
    SELECT array_agg(DISTINCT den_id) INTO den_ids
      FROM old_rows old_row FULL JOIN new_rows new_row USING(id), LATERAL unnest(ARRAY[old_row."denId",new_row."denId"]) den_id
     WHERE den_id IS NOT NULL AND (old_row.id IS NULL OR new_row.id IS NULL
       OR old_row."denId" IS DISTINCT FROM new_row."denId" OR old_row."updatedAt" IS DISTINCT FROM new_row."updatedAt"
       OR old_row.number IS DISTINCT FROM new_row.number);
    PERFORM board.log_entity_data_changes(board.eagle_ids_by_column('foxId', den_ids));
  END IF;
  RETURN NULL;
END $$;

CREATE OR REPLACE FUNCTION board.on_owl_or_boar_change() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  synced_parent_ids text[]; logged_parent_ids text[]; den_ids text[];
  is_boar boolean := TG_ARGV[0] = 'boarId';
BEGIN
  IF TG_ARGV[0] NOT IN ('owlId','boarId') OR TG_ARGV[0] IS NULL THEN
    RAISE EXCEPTION 'unsupported fox parent relationship' USING ERRCODE='22023';
  END IF;
  CASE TG_OP
    WHEN 'INSERT' THEN SELECT array_agg(DISTINCT id) INTO logged_parent_ids FROM new_rows;
                       synced_parent_ids := logged_parent_ids;
    WHEN 'DELETE' THEN SELECT array_agg(DISTINCT id) INTO logged_parent_ids FROM old_rows;
                       synced_parent_ids := logged_parent_ids;
    ELSE SELECT array_agg(DISTINCT parent_change.id) FILTER (WHERE parent_change.replaced OR parent_change.renamed),
                array_agg(DISTINCT parent_change.id) FILTER (WHERE parent_change.replaced OR parent_change.renumbered
                                                                OR (parent_change.renamed AND NOT is_boar))
           INTO synced_parent_ids, logged_parent_ids
           FROM (SELECT coalesce(old_row.id, new_row.id) AS id,
                        old_row.id IS NULL OR new_row.id IS NULL AS replaced,
                        old_row.name IS DISTINCT FROM new_row.name AS renamed,
                        old_row.number IS DISTINCT FROM new_row.number AS renumbered
                   FROM old_rows old_row FULL JOIN new_rows new_row ON new_row.id = old_row.id) parent_change;
  END CASE;
  IF is_boar AND synced_parent_ids IS NOT NULL THEN
    SELECT array_agg(fox_row."denId") INTO den_ids FROM herd.fox fox_row WHERE fox_row."boarId" = ANY(synced_parent_ids);
    PERFORM board.sync_or_queue_eagles(board.eagle_ids_by_column('foxId', den_ids));
  END IF;
  IF logged_parent_ids IS NOT NULL THEN
    EXECUTE format('SELECT array_agg(fox_row."denId") FROM herd.fox fox_row WHERE fox_row.%I = ANY($1)', TG_ARGV[0])
       INTO den_ids USING logged_parent_ids;
    PERFORM board.log_entity_data_changes(board.eagle_ids_by_column('foxId', den_ids));
  END IF;
  RETURN NULL;
END $$;

CREATE OR REPLACE FUNCTION board.on_wolf_change() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  feather_codes text[];
BEGIN
  CASE TG_OP
    WHEN 'INSERT' THEN SELECT array_agg(DISTINCT feather_code) INTO feather_codes FROM new_rows new_row, unnest(new_row."preyIds") feather_code;
    WHEN 'DELETE' THEN SELECT array_agg(DISTINCT feather_code) INTO feather_codes FROM old_rows old_row, unnest(old_row."preyIds") feather_code;
    ELSE
      WITH wolf_change AS (
        SELECT old_row."preyIds" AS old_prey, new_row."preyIds" AS new_prey,
               (old_row.id IS NULL OR new_row.id IS NULL OR old_row.name IS DISTINCT FROM new_row.name
                OR old_row."hawkIds" IS DISTINCT FROM new_row."hawkIds") AS labels_changed
          FROM old_rows old_row FULL JOIN new_rows new_row ON new_row.id = old_row.id
      )

      SELECT array_agg(DISTINCT affected_prey.feather_code) INTO feather_codes
        FROM wolf_change, LATERAL (
          SELECT feather_code FROM unnest(wolf_change.old_prey || wolf_change.new_prey) feather_code
           WHERE wolf_change.labels_changed
          UNION ALL
          (SELECT unnest(wolf_change.old_prey) WHERE NOT wolf_change.labels_changed
           EXCEPT SELECT unnest(wolf_change.new_prey))
          UNION ALL
          (SELECT unnest(wolf_change.new_prey) WHERE NOT wolf_change.labels_changed
           EXCEPT SELECT unnest(wolf_change.old_prey))
        ) affected_prey(feather_code);
  END CASE;
  PERFORM board.sync_or_queue_eagles(board.eagle_ids_by_column('featherCode', feather_codes));
  RETURN NULL;
END $$;

CREATE OR REPLACE FUNCTION board.on_hawk_change() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  hawk_ids text[]; feather_codes text[];
BEGIN
  CASE TG_OP
    WHEN 'INSERT' THEN SELECT array_agg(DISTINCT id) INTO hawk_ids FROM new_rows;
    WHEN 'DELETE' THEN SELECT array_agg(DISTINCT id) INTO hawk_ids FROM old_rows;
    ELSE SELECT array_agg(DISTINCT coalesce(old_row.id,new_row.id)) INTO hawk_ids
           FROM old_rows old_row FULL JOIN new_rows new_row USING(id)
          WHERE old_row.id IS NULL OR new_row.id IS NULL OR old_row."name" IS DISTINCT FROM new_row."name";
  END CASE;
  IF hawk_ids IS NULL THEN RETURN NULL; END IF;
  SELECT array_agg(DISTINCT feather_code) INTO feather_codes
    FROM herd.wolf wolf_row, unnest(wolf_row."preyIds") feather_code
   WHERE wolf_row."hawkIds" && hawk_ids::varchar[];
  PERFORM board.sync_or_queue_eagles(board.eagle_ids_by_column('featherCode', feather_codes));
  RETURN NULL;
END $$;

CREATE OR REPLACE FUNCTION board.on_elephant_change() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  listed_eagle_ids text[]; relabelled_elephant_ids text[];
BEGIN
  CASE TG_OP
    WHEN 'INSERT' THEN SELECT array_agg(DISTINCT entity_id) INTO listed_eagle_ids FROM new_rows new_row, unnest(new_row."eagleIds") entity_id;
                       SELECT array_agg(DISTINCT id) INTO relabelled_elephant_ids FROM new_rows;
    WHEN 'DELETE' THEN SELECT array_agg(DISTINCT entity_id) INTO listed_eagle_ids FROM old_rows old_row, unnest(old_row."eagleIds") entity_id;
                       SELECT array_agg(DISTINCT id) INTO relabelled_elephant_ids FROM old_rows;
    ELSE

         WITH elephant_change AS (
           SELECT old_row."eagleIds" AS old_eagles, new_row."eagleIds" AS new_eagles FROM old_rows old_row FULL JOIN new_rows new_row ON new_row.id = old_row.id
         )

         SELECT array_agg(DISTINCT changed_member.id) INTO listed_eagle_ids
           FROM elephant_change, LATERAL (
             (SELECT unnest(elephant_change.old_eagles) EXCEPT SELECT unnest(elephant_change.new_eagles))
             UNION ALL
             (SELECT unnest(elephant_change.new_eagles) EXCEPT SELECT unnest(elephant_change.old_eagles))
           ) changed_member(id);
         SELECT array_agg(DISTINCT coalesce(new_row.id, old_row.id)) INTO relabelled_elephant_ids
           FROM new_rows new_row FULL JOIN old_rows old_row ON old_row.id = new_row.id
          WHERE old_row.id IS NULL OR new_row.id IS NULL OR old_row."callSign" IS DISTINCT FROM new_row."callSign";
  END CASE;
  PERFORM board.sync_or_queue_eagles(board.eagle_ids_by_column('id', listed_eagle_ids)
                                     || board.eagle_ids_by_json_member('elephantIds', relabelled_elephant_ids));
  RETURN NULL;
END $$;

CREATE OR REPLACE FUNCTION board.on_moose_essence_change() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  essence_ids text[]; moose_ids text[];
BEGIN
  CASE TG_OP
    WHEN 'INSERT' THEN SELECT array_agg(DISTINCT id) INTO essence_ids FROM new_rows;
    WHEN 'DELETE' THEN SELECT array_agg(DISTINCT id) INTO essence_ids FROM old_rows;
    ELSE SELECT array_agg(DISTINCT coalesce(old_row.id,new_row.id)) INTO essence_ids
           FROM old_rows old_row FULL JOIN new_rows new_row USING(id)
          WHERE old_row.id IS NULL OR new_row.id IS NULL OR old_row."name" IS DISTINCT FROM new_row."name";
  END CASE;
  IF essence_ids IS NULL THEN RETURN NULL; END IF;
  SELECT array_agg(moose_row.id) INTO moose_ids FROM herd.moose moose_row WHERE moose_row."essenceId" = ANY(essence_ids);
  PERFORM board.log_entity_data_changes(board.eagle_ids_by_column('mooseId', moose_ids));
  RETURN NULL;
END $$;

CREATE OR REPLACE FUNCTION board.on_hornet_change() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  hornet_ids text[];
BEGIN
  CASE TG_OP
    WHEN 'INSERT' THEN SELECT array_agg(DISTINCT id) INTO hornet_ids FROM new_rows;
    WHEN 'DELETE' THEN SELECT array_agg(DISTINCT id) INTO hornet_ids FROM old_rows;
    ELSE SELECT array_agg(DISTINCT coalesce(old_row.id,new_row.id)) INTO hornet_ids
           FROM old_rows old_row FULL JOIN new_rows new_row USING(id)
          WHERE old_row.id IS NULL OR new_row.id IS NULL OR old_row."trumpet" IS DISTINCT FROM new_row."trumpet";
  END CASE;
  IF hornet_ids IS NULL THEN RETURN NULL; END IF;
  PERFORM board.sync_or_queue_eagles(board.eagle_ids_by_json_member('hornetIds', hornet_ids));
  RETURN NULL;
END $$;

CREATE OR REPLACE FUNCTION board.on_eagle_policy_or_score_change() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  eagle_ids text[];
BEGIN
  CASE TG_OP
    WHEN 'INSERT' THEN SELECT array_agg(DISTINCT "eagleId"::text) INTO eagle_ids FROM new_rows;
    WHEN 'DELETE' THEN SELECT array_agg(DISTINCT "eagleId"::text) INTO eagle_ids FROM old_rows;
    ELSE SELECT array_agg(DISTINCT eagle_id::text) INTO eagle_ids
           FROM old_rows old_row FULL JOIN new_rows new_row ON new_row.id = old_row.id
           CROSS JOIN LATERAL (VALUES (old_row."eagleId"), (new_row."eagleId")) referenced(eagle_id)
          WHERE eagle_id IS NOT NULL
            AND (old_row.id IS NULL OR new_row.id IS NULL OR old_row."eagleId" IS DISTINCT FROM new_row."eagleId"
                 OR (to_jsonb(old_row) -> 'campaignId') IS DISTINCT FROM (to_jsonb(new_row) -> 'campaignId'));
  END CASE;
  PERFORM board.sync_or_queue_eagles(eagle_ids);
  RETURN NULL;
END $$;

CREATE OR REPLACE FUNCTION board.on_preset_change() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  CASE TG_OP
    WHEN 'INSERT' THEN INSERT INTO board.change_log (kind, eagle_id, operation, keys)
                       SELECT 1, id, 'U', ARRAY['preset:' || id] FROM new_rows;
    WHEN 'DELETE' THEN INSERT INTO board.change_log (kind, eagle_id, operation, keys)
                       SELECT 1, id, 'D', ARRAY['preset:' || id] FROM old_rows;
    ELSE               INSERT INTO board.change_log (kind, eagle_id, operation, keys)
                       SELECT 1, coalesce(old_row.id,new_row.id), 'U', ARRAY['preset:' || coalesce(old_row.id,new_row.id)]
                         FROM old_rows old_row FULL JOIN new_rows new_row USING(id)
                        WHERE old_row.id IS NULL OR new_row.id IS NULL OR
                          ROW(old_row."foxIds", old_row."owlIds", old_row."boarIds")
                            IS DISTINCT FROM ROW(new_row."foxIds", new_row."owlIds", new_row."boarIds");
  END CASE;
  RETURN NULL;
END $$;

CREATE OR REPLACE FUNCTION board.on_wolf_or_hawk_name_change() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  label_keys text[];
BEGIN
  CASE TG_OP
    WHEN 'INSERT' THEN SELECT array_agg(TG_TABLE_NAME || ':' || id) INTO label_keys FROM new_rows;
    WHEN 'DELETE' THEN SELECT array_agg(TG_TABLE_NAME || ':' || id) INTO label_keys FROM old_rows;
    ELSE SELECT array_agg(label_key) INTO label_keys
           FROM old_rows old_row FULL JOIN new_rows new_row USING(id)
           CROSS JOIN LATERAL unnest(ARRAY[TG_TABLE_NAME || ':' || old_row.id, TG_TABLE_NAME || ':' || new_row.id]) label_key
          WHERE old_row.id IS NULL OR new_row.id IS NULL OR old_row.name IS DISTINCT FROM new_row.name;
  END CASE;
  SELECT array_agg(DISTINCT label_key ORDER BY label_key) INTO label_keys FROM unnest(label_keys) label_key WHERE label_key IS NOT NULL;
  IF coalesce(cardinality(label_keys), 0) > 0 THEN
    INSERT INTO board.change_log(kind, eagle_id, operation, keys, impact, source_table)
      VALUES(2, 0, 'U', label_keys, CASE WHEN TG_TABLE_NAME = 'hawk' THEN 1 | 4 ELSE 1 END, TG_TABLE_NAME);
  END IF;
  RETURN NULL;
END $$;

CREATE OR REPLACE FUNCTION board.on_filter_option_source_change() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  option_keys text[];
BEGIN
  IF TG_TABLE_NAME = 'wolf' THEN
    CASE TG_OP
      WHEN 'INSERT' THEN SELECT array_agg(option_key) INTO option_keys
                           FROM new_rows new_row
                           CROSS JOIN LATERAL (SELECT 'wolf:' || new_row.id
                                               UNION ALL SELECT 'hawk:' || hawk_id FROM unnest(new_row."hawkIds") hawk_id) keys(option_key);
      WHEN 'DELETE' THEN SELECT array_agg(option_key) INTO option_keys
                           FROM old_rows old_row
                           CROSS JOIN LATERAL (SELECT 'wolf:' || old_row.id
                                               UNION ALL SELECT 'hawk:' || hawk_id FROM unnest(old_row."hawkIds") hawk_id) keys(option_key);
      ELSE SELECT array_agg(option_key) INTO option_keys
             FROM old_rows old_row FULL JOIN new_rows new_row USING(id)
             CROSS JOIN LATERAL (SELECT 'wolf:' || wolf_id FROM unnest(ARRAY[old_row.id, new_row.id]) wolf_id
                                 UNION ALL
                                 SELECT 'hawk:' || hawk_id
                                   FROM unnest(coalesce(old_row."hawkIds", '{}') || coalesce(new_row."hawkIds", '{}')) hawk_id) keys(option_key)
            WHERE old_row.id IS NULL OR new_row.id IS NULL OR old_row.name IS DISTINCT FROM new_row.name
               OR old_row."hawkIds" IS DISTINCT FROM new_row."hawkIds";
    END CASE;
  ELSE
    CASE TG_OP
      WHEN 'INSERT' THEN SELECT array_agg(TG_TABLE_NAME || ':' || id) INTO option_keys FROM new_rows;
      WHEN 'DELETE' THEN SELECT array_agg(TG_TABLE_NAME || ':' || id) INTO option_keys FROM old_rows;
      ELSE SELECT array_agg(option_key) INTO option_keys
             FROM old_rows old_row FULL JOIN new_rows new_row USING(id)
             CROSS JOIN LATERAL unnest(ARRAY[TG_TABLE_NAME || ':' || old_row.id, TG_TABLE_NAME || ':' || new_row.id]) option_key
            WHERE old_row.id IS NULL OR new_row.id IS NULL OR old_row.name IS DISTINCT FROM new_row.name;
    END CASE;
  END IF;
  SELECT array_agg(DISTINCT option_key ORDER BY option_key) INTO option_keys FROM unnest(option_keys) option_key WHERE option_key IS NOT NULL;
  IF coalesce(cardinality(option_keys), 0) > 0 THEN
    INSERT INTO board.change_log(kind, eagle_id, operation, keys, impact, source_table) VALUES(2, 0, 'U', option_keys, 4, TG_TABLE_NAME);
  END IF;
  RETURN NULL;
END $$;

CREATE OR REPLACE FUNCTION board.install_source_triggers(
  source_schema text, source_table_name text, trigger_function_name text, trigger_argument text DEFAULT NULL,
  trigger_name_prefix text DEFAULT 'board')
RETURNS void LANGUAGE plpgsql AS $$
DECLARE
  argument text := coalesce(quote_literal(trigger_argument), '');
  trigger_event record;
BEGIN
  FOR trigger_event IN SELECT * FROM (VALUES
      ('after_insert', 'AFTER INSERT', 'REFERENCING NEW TABLE AS new_rows'),
      ('after_update', 'AFTER UPDATE', 'REFERENCING OLD TABLE AS old_rows NEW TABLE AS new_rows'),
      ('after_delete', 'AFTER DELETE', 'REFERENCING OLD TABLE AS old_rows')
    ) AS events(suffix, event, transition_tables)
  LOOP
    EXECUTE format('CREATE OR REPLACE TRIGGER %I %s ON %I.%I %s FOR EACH STATEMENT EXECUTE FUNCTION %s(%s)',
                   trigger_name_prefix || '_' || trigger_event.suffix, trigger_event.event, source_schema, source_table_name,
                   trigger_event.transition_tables, trigger_function_name, argument);
    EXECUTE format('ALTER TABLE %I.%I ENABLE ALWAYS TRIGGER %I',
                   source_schema, source_table_name, trigger_name_prefix || '_' || trigger_event.suffix);
  END LOOP;
END $$;

SELECT board.install_source_triggers('herd', 'eagle',        'board.on_eagle_change');
SELECT board.install_source_triggers('herd', 'moose',        'board.on_moose_change');
SELECT board.install_source_triggers('herd', 'otter',        'board.on_otter_change');
SELECT board.install_source_triggers('herd', 'badger',       'board.on_badger_change');
SELECT board.install_source_triggers('herd', 'fox',          'board.on_fox_change');
SELECT board.install_source_triggers('herd', 'owl',          'board.on_owl_or_boar_change', 'owlId');
SELECT board.install_source_triggers('herd', 'boar',         'board.on_owl_or_boar_change', 'boarId');
SELECT board.install_source_triggers('herd', 'wolf',         'board.on_wolf_change');
SELECT board.install_source_triggers('herd', 'hawk',         'board.on_hawk_change');
SELECT board.install_source_triggers('herd', 'elephant',     'board.on_elephant_change');
SELECT board.install_source_triggers('zoo',  'hornet_main',  'board.on_hornet_change');
SELECT board.install_source_triggers('herd', 'eaglePolicy',  'board.on_eagle_policy_or_score_change');
SELECT board.install_source_triggers('herd', 'eagleScore',   'board.on_eagle_policy_or_score_change');
SELECT board.install_source_triggers('herd', 'mooseEssence', 'board.on_moose_essence_change');
SELECT board.install_source_triggers('herd', 'preset',       'board.on_preset_change');

SELECT board.install_source_triggers('herd', 'wolf', 'board.on_wolf_or_hawk_name_change', trigger_name_prefix => 'board_name_change');
SELECT board.install_source_triggers('herd', 'hawk', 'board.on_wolf_or_hawk_name_change', trigger_name_prefix => 'board_name_change');

SELECT board.install_source_triggers('herd', 'wolf', 'board.on_filter_option_source_change', trigger_name_prefix => 'board_filter_option_change');
SELECT board.install_source_triggers('herd', 'boar', 'board.on_filter_option_source_change', trigger_name_prefix => 'board_filter_option_change');

DO $$
DECLARE trigger_function regprocedure;
BEGIN
  FOR trigger_function IN
    SELECT function_definition.oid::regprocedure FROM pg_proc function_definition
      JOIN pg_namespace function_schema ON function_schema.oid=function_definition.pronamespace
     WHERE function_schema.nspname='board' AND function_definition.prorettype='trigger'::regtype
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', trigger_function);
  END LOOP;
END $$;

RESET lock_timeout;
