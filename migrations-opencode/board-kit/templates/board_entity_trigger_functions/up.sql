-- Trigger functions for the eagle and for the tables an eagle points at with a single reference:
-- moose, its essence, otter, fox, the owl and boar of a fox, and the badgers an eagle lists.
--
-- The flat row holds only what a board filters, groups and sorts by. Everything else the entity shows (names,
-- numbers, the badgers, the documents) is read from the source tables when an entity is opened. So a source change
-- is one of two kinds, and every function keeps them apart:
--   flat-row change     a column the flat row is computed from changed: board.sync_or_queue_eagles() computes the
--                       flat rows again, and the change log tells board readers and entity readers;
--   entity-data change  a column only the entity shows changed: board.log_entity_data_changes() writes a
--                       change-log row for entity readers, and no flat row is touched.
--
-- Every function is a statement-level AFTER trigger. old_rows and new_rows are the rows the statement removed and
-- wrote. A column counts as changed only when its value really differs (never "the row was written"), and a
-- statement that changes none of the listed columns writes nothing.
SET LOCAL lock_timeout = '5s';

-- eagle: the main table. One flat row per eagle.
CREATE OR REPLACE FUNCTION board.on_eagle_change() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  changed_ids          text[];  -- eagles whose flat row must be computed again
  changed_document_ids text[];  -- eagles whose entity data changed outside the flat row
BEGIN
  CASE TG_OP
    WHEN 'INSERT' THEN
      SELECT array_agg(DISTINCT {{i:eagle.id}}::text) INTO changed_ids FROM new_rows;
    WHEN 'DELETE' THEN
      SELECT array_agg(DISTINCT {{i:eagle.id}}::text) INTO changed_ids FROM old_rows;
    ELSE
      -- Every eagle column the flat row is computed from. A changed id shows as one row removed and one added.
      SELECT array_agg(DISTINCT coalesce(old_row.{{i:eagle.id}}, new_row.{{i:eagle.id}})::text) INTO changed_ids
        FROM old_rows old_row
        FULL JOIN new_rows new_row USING ({{i:eagle.id}})
       WHERE old_row.{{i:eagle.id}} IS NULL
          OR new_row.{{i:eagle.id}} IS NULL
          OR old_row.{{i:eagle.featherCode}} IS DISTINCT FROM new_row.{{i:eagle.featherCode}}
          OR old_row.{{i:eagle.mooseId}} IS DISTINCT FROM new_row.{{i:eagle.mooseId}}
          OR old_row.{{i:eagle.foxId}} IS DISTINCT FROM new_row.{{i:eagle.foxId}}
          OR old_row.{{i:eagle.otterId}} IS DISTINCT FROM new_row.{{i:eagle.otterId}}
          OR old_row.{{i:eagle.elephantIds}} IS DISTINCT FROM new_row.{{i:eagle.elephantIds}}
          OR old_row.{{i:eagle.hornetIds}} IS DISTINCT FROM new_row.{{i:eagle.hornetIds}}
          OR old_row.{{i:eagle.isGrazing}} IS DISTINCT FROM new_row.{{i:eagle.isGrazing}}
          OR old_row.{{i:eagle.isAlternative}} IS DISTINCT FROM new_row.{{i:eagle.isAlternative}}
          OR old_row.{{i:eagle.isTimeCritical}} IS DISTINCT FROM new_row.{{i:eagle.isTimeCritical}}
          OR old_row.{{i:eagle.trailStepNumber}} IS DISTINCT FROM new_row.{{i:eagle.trailStepNumber}}
          OR old_row.{{i:eagle.groveRank}} IS DISTINCT FROM new_row.{{i:eagle.groveRank}}
          OR old_row.{{i:eagle.reserveRank}} IS DISTINCT FROM new_row.{{i:eagle.reserveRank}}
          OR old_row.{{i:eagle.latestEventAt}} IS DISTINCT FROM new_row.{{i:eagle.latestEventAt}}
          OR old_row.{{i:eagle.trailStep}} IS DISTINCT FROM new_row.{{i:eagle.trailStep}}
          OR old_row.{{i:eagle.roleAndStep}} IS DISTINCT FROM new_row.{{i:eagle.roleAndStep}}
          OR old_row.{{i:eagle.tetherStatus}} IS DISTINCT FROM new_row.{{i:eagle.tetherStatus}}
          OR old_row.{{i:eagle.tangleReason}} IS DISTINCT FROM new_row.{{i:eagle.tangleReason}}
          OR old_row.{{i:eagle.clan}} IS DISTINCT FROM new_row.{{i:eagle.clan}}
          OR old_row.{{i:eagle.chosenWolvesStatus}} IS DISTINCT FROM new_row.{{i:eagle.chosenWolvesStatus}}
          OR old_row.{{i:eagle.fang}} IS DISTINCT FROM new_row.{{i:eagle.fang}}
          OR old_row.{{i:eagle.tangle}} IS DISTINCT FROM new_row.{{i:eagle.tangle}}
          OR old_row.{{i:eagle.huntStatus}} IS DISTINCT FROM new_row.{{i:eagle.huntStatus}}
          OR old_row.{{i:eagle.approvalA}} IS DISTINCT FROM new_row.{{i:eagle.approvalA}}
          OR old_row.{{i:eagle.approvalB}} IS DISTINCT FROM new_row.{{i:eagle.approvalB}}
          OR old_row.{{i:eagle.approvalC}} IS DISTINCT FROM new_row.{{i:eagle.approvalC}}
          OR old_row.{{i:eagle.method}} IS DISTINCT FROM new_row.{{i:eagle.method}}
          OR old_row.{{i:eagle.coordinationStatus}} IS DISTINCT FROM new_row.{{i:eagle.coordinationStatus}}
          OR old_row.{{i:eagle.remark}} IS DISTINCT FROM new_row.{{i:eagle.remark}}
      ;
  END CASE;
  PERFORM board.sync_or_queue_eagles(changed_ids);

  IF TG_OP = 'UPDATE' THEN
    -- The eagle columns the entity shows that are not in the flat row. The list of badgers is one of them.
    SELECT array_agg(new_row.{{i:eagle.id}}::text) INTO changed_document_ids
      FROM new_rows new_row
      JOIN old_rows old_row USING ({{i:eagle.id}})
     WHERE old_row.{{i:eagle.pelt}} IS DISTINCT FROM new_row.{{i:eagle.pelt}}
        OR old_row.{{i:eagle.attackableIds}} IS DISTINCT FROM new_row.{{i:eagle.attackableIds}}
        OR old_row.{{i:eagle.reducedEntity}} IS DISTINCT FROM new_row.{{i:eagle.reducedEntity}}
        OR old_row.{{i:eagle.connectedPlans}} IS DISTINCT FROM new_row.{{i:eagle.connectedPlans}}
        OR old_row.{{i:eagle.linkStatus}} IS DISTINCT FROM new_row.{{i:eagle.linkStatus}}
    ;
    PERFORM board.log_entity_data_changes(changed_document_ids);
  END IF;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION board.on_eagle_change() FROM PUBLIC;

-- moose: an eagle points at one moose through its moose id column.
CREATE OR REPLACE FUNCTION board.on_moose_change() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  changed_ids          text[];  -- moose rows whose flat columns changed
  changed_document_ids text[];  -- moose rows whose entity data changed outside the flat row
BEGIN
  CASE TG_OP
    WHEN 'INSERT' THEN
      SELECT array_agg(DISTINCT {{i:moose.id}}) INTO changed_ids FROM new_rows;
    WHEN 'DELETE' THEN
      SELECT array_agg(DISTINCT {{i:moose.id}}) INTO changed_ids FROM old_rows;
    ELSE
      SELECT array_agg(DISTINCT coalesce(old_row.{{i:moose.id}}, new_row.{{i:moose.id}})) INTO changed_ids
        FROM old_rows old_row
        FULL JOIN new_rows new_row USING ({{i:moose.id}})
       WHERE old_row.{{i:moose.id}} IS NULL
          OR new_row.{{i:moose.id}} IS NULL
          OR old_row.{{i:moose.meadow}} IS DISTINCT FROM new_row.{{i:moose.meadow}}
          OR old_row.{{i:moose.biteCause}} IS DISTINCT FROM new_row.{{i:moose.biteCause}}
          OR old_row.{{i:moose.code}} IS DISTINCT FROM new_row.{{i:moose.code}}
          OR old_row.{{i:moose.hasPartner}} IS DISTINCT FROM new_row.{{i:moose.hasPartner}}
          OR old_row.{{i:moose.isBlocked}} IS DISTINCT FROM new_row.{{i:moose.isBlocked}}
          -- Geometry is compared by its bytes, which does not depend on the PostGIS version.
          OR public.ST_AsEWKB(old_row.{{i:moose.location}}) IS DISTINCT FROM public.ST_AsEWKB(new_row.{{i:moose.location}})
      ;
  END CASE;
  PERFORM board.sync_or_queue_eagles(board.eagle_ids_by_column('{{eagle.mooseId}}', changed_ids));

  IF TG_OP = 'UPDATE' THEN
    -- The moose columns the entity shows that are not in the flat row: its document, its name, its essence.
    SELECT array_agg(new_row.{{i:moose.id}}) INTO changed_document_ids
      FROM new_rows new_row
      JOIN old_rows old_row USING ({{i:moose.id}})
     WHERE old_row.{{i:moose.pelt}} IS DISTINCT FROM new_row.{{i:moose.pelt}}
        OR old_row.{{i:moose.isRestricted}} IS DISTINCT FROM new_row.{{i:moose.isRestricted}}
--#if mooseEssence
        OR old_row.{{i:moose.essenceId}} IS DISTINCT FROM new_row.{{i:moose.essenceId}}
--#end
        OR {{x:old_row:moose.name}} IS DISTINCT FROM {{x:new_row:moose.name}}
    ;
    PERFORM board.log_entity_data_changes(board.eagle_ids_by_column('{{eagle.mooseId}}', changed_document_ids));
  END IF;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION board.on_moose_change() FROM PUBLIC;

--#if mooseEssence
-- moose essence: the lookup table a moose points at. Its name is entity data of every eagle of such a moose.
CREATE OR REPLACE FUNCTION board.on_moose_essence_change() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  essence_ids text[];
  moose_ids   text[];
BEGIN
  CASE TG_OP
    WHEN 'INSERT' THEN
      SELECT array_agg(DISTINCT {{i:mooseEssence.id}}) INTO essence_ids FROM new_rows;
    WHEN 'DELETE' THEN
      SELECT array_agg(DISTINCT {{i:mooseEssence.id}}) INTO essence_ids FROM old_rows;
    ELSE
      SELECT array_agg(DISTINCT coalesce(old_row.{{i:mooseEssence.id}}, new_row.{{i:mooseEssence.id}})) INTO essence_ids
        FROM old_rows old_row
        FULL JOIN new_rows new_row USING ({{i:mooseEssence.id}})
       WHERE old_row.{{i:mooseEssence.id}} IS NULL
          OR new_row.{{i:mooseEssence.id}} IS NULL
          OR old_row.{{i:mooseEssence.name}} IS DISTINCT FROM new_row.{{i:mooseEssence.name}};
  END CASE;
  IF essence_ids IS NULL THEN
    RETURN NULL;
  END IF;
  SELECT array_agg(moose_row.{{i:moose.id}}) INTO moose_ids
    FROM {{i:moose@schema}}.{{i:moose}} moose_row
   WHERE moose_row.{{i:moose.essenceId}} = ANY(essence_ids);
  PERFORM board.log_entity_data_changes(board.eagle_ids_by_column('{{eagle.mooseId}}', moose_ids));
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION board.on_moose_essence_change() FROM PUBLIC;

--#end
-- otter: an eagle points at one otter. Its name is a flat column and a filter option.
CREATE OR REPLACE FUNCTION board.on_otter_change() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  otter_ids text[];
BEGIN
  CASE TG_OP
    WHEN 'INSERT' THEN
      SELECT array_agg(DISTINCT {{i:otter.id}}) INTO otter_ids FROM new_rows;
    WHEN 'DELETE' THEN
      SELECT array_agg(DISTINCT {{i:otter.id}}) INTO otter_ids FROM old_rows;
    ELSE
      SELECT array_agg(DISTINCT coalesce(old_row.{{i:otter.id}}, new_row.{{i:otter.id}})) INTO otter_ids
        FROM old_rows old_row
        FULL JOIN new_rows new_row USING ({{i:otter.id}})
       WHERE old_row.{{i:otter.id}} IS NULL
          OR new_row.{{i:otter.id}} IS NULL
          OR old_row.{{i:otter.name}} IS DISTINCT FROM new_row.{{i:otter.name}};
  END CASE;
  IF otter_ids IS NULL THEN
    RETURN NULL;
  END IF;
  -- The list of otters a board can be filtered by has changed for every reader.
  INSERT INTO board.change_log (kind, eagle_id, operation, keys, impact, source_table)
    VALUES (3, 0, 'U', ARRAY['options:*'], 4, 'otter');
  PERFORM board.sync_or_queue_eagles(board.eagle_ids_by_column('{{eagle.otterId}}', otter_ids));
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION board.on_otter_change() FROM PUBLIC;

-- fox: an eagle points at one fox through the den id of the fox, not through its id.
-- Its name, its owl call and its two parents are flat columns. Its number is entity data.
CREATE OR REPLACE FUNCTION board.on_fox_change() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  den_ids          text[];  -- dens whose eagles need their flat row computed again
  entity_den_ids   text[];  -- dens whose eagles show changed entity data
BEGIN
  CASE TG_OP
    WHEN 'INSERT' THEN
      SELECT array_agg(DISTINCT {{i:fox.denId}}) INTO den_ids FROM new_rows;
    WHEN 'DELETE' THEN
      SELECT array_agg(DISTINCT {{i:fox.denId}}) INTO den_ids FROM old_rows;
    ELSE
      -- A fox that moved to another den changes the eagles of the old den and of the new one.
      SELECT array_agg(DISTINCT den_id) INTO den_ids
        FROM old_rows old_row
        FULL JOIN new_rows new_row USING ({{i:fox.id}})
        CROSS JOIN LATERAL unnest(ARRAY[old_row.{{i:fox.denId}}, new_row.{{i:fox.denId}}]) AS den_id
       WHERE den_id IS NOT NULL
         AND (old_row.{{i:fox.id}} IS NULL
          OR new_row.{{i:fox.id}} IS NULL
          OR old_row.{{i:fox.denId}} IS DISTINCT FROM new_row.{{i:fox.denId}}
          OR old_row.{{i:fox.name}} IS DISTINCT FROM new_row.{{i:fox.name}}
          OR old_row.{{i:fox.owlCall}} IS DISTINCT FROM new_row.{{i:fox.owlCall}}
          OR old_row.{{i:fox.owlId}} IS DISTINCT FROM new_row.{{i:fox.owlId}}
          OR old_row.{{i:fox.boarId}} IS DISTINCT FROM new_row.{{i:fox.boarId}}
         );
  END CASE;
  PERFORM board.sync_or_queue_eagles(board.eagle_ids_by_column('{{eagle.foxId}}', den_ids));

  IF TG_OP = 'UPDATE' THEN
    -- The entity shows the number of the fox. A fox that moved to another den is a different fox for the eagles
    -- of both dens, also when none of its flat columns holds a value.
    SELECT array_agg(DISTINCT den_id) INTO entity_den_ids
      FROM old_rows old_row
      FULL JOIN new_rows new_row USING ({{i:fox.id}})
      CROSS JOIN LATERAL unnest(ARRAY[old_row.{{i:fox.denId}}, new_row.{{i:fox.denId}}]) AS den_id
     WHERE den_id IS NOT NULL
       AND (old_row.{{i:fox.id}} IS NULL
        OR new_row.{{i:fox.id}} IS NULL
        OR old_row.{{i:fox.denId}} IS DISTINCT FROM new_row.{{i:fox.denId}}
        OR {{x:old_row:fox.number}} IS DISTINCT FROM {{x:new_row:fox.number}}
       );
    PERFORM board.log_entity_data_changes(board.eagle_ids_by_column('{{eagle.foxId}}', entity_den_ids));
  END IF;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION board.on_fox_change() FROM PUBLIC;

-- owl and boar: the two parents of a fox. One function serves both tables; the trigger passes, as TG_ARGV[0], the
-- name of the fox column that points at the table it is on.
-- Only one column of the two tables is a flat column: the name of the boar. The name of the owl and the number of
-- either are entity data.
CREATE OR REPLACE FUNCTION board.on_owl_or_boar_change() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  on_boar_table     boolean := TG_ARGV[0] = '{{fox.boarId}}';
  flat_parent_ids   text[];  -- parents whose change shows in a flat column
  entity_parent_ids text[];  -- parents whose change shows in entity data
  den_ids           text[];
BEGIN
  IF TG_ARGV[0] IS NULL OR TG_ARGV[0] NOT IN ('{{fox.owlId}}', '{{fox.boarId}}') THEN
    RAISE EXCEPTION 'unsupported fox parent relationship' USING ERRCODE = '22023';
  END IF;
  CASE TG_OP
    WHEN 'INSERT' THEN
      SELECT array_agg(DISTINCT {{i:owl.id}}) INTO entity_parent_ids FROM new_rows;
      flat_parent_ids := entity_parent_ids;
    WHEN 'DELETE' THEN
      SELECT array_agg(DISTINCT {{i:owl.id}}) INTO entity_parent_ids FROM old_rows;
      flat_parent_ids := entity_parent_ids;
    ELSE
      -- A changed id shows as one row removed and one added ("replaced").
      SELECT array_agg(DISTINCT parent_change.id)
               FILTER (WHERE parent_change.replaced OR parent_change.renamed),
             array_agg(DISTINCT parent_change.id)
               FILTER (WHERE parent_change.replaced OR parent_change.renumbered
                          OR (parent_change.renamed AND NOT on_boar_table))
        INTO flat_parent_ids, entity_parent_ids
        FROM (SELECT coalesce(old_row.{{i:owl.id}}, new_row.{{i:owl.id}}) AS id,
                     old_row.{{i:owl.id}} IS NULL OR new_row.{{i:owl.id}} IS NULL AS replaced,
                     old_row.{{i:owl.name}} IS DISTINCT FROM new_row.{{i:owl.name}} AS renamed,
                     {{x:old_row:owl.number}} IS DISTINCT FROM {{x:new_row:owl.number}} AS renumbered
                FROM old_rows old_row
                FULL JOIN new_rows new_row USING ({{i:owl.id}})) parent_change;
  END CASE;

  -- The name of the boar is a flat column of every eagle whose fox points at it.
  IF on_boar_table AND flat_parent_ids IS NOT NULL THEN
    SELECT array_agg(fox_row.{{i:fox.denId}}) INTO den_ids
      FROM {{i:fox@schema}}.{{i:fox}} fox_row
     WHERE fox_row.{{i:fox.boarId}} = ANY(flat_parent_ids);
    PERFORM board.sync_or_queue_eagles(board.eagle_ids_by_column('{{eagle.foxId}}', den_ids));
  END IF;

  IF entity_parent_ids IS NOT NULL THEN
    EXECUTE format('SELECT array_agg(fox_row.{{i:fox.denId}})
                      FROM {{i:fox@schema}}.{{i:fox}} fox_row
                     WHERE fox_row.%I = ANY($1)', TG_ARGV[0])
       INTO den_ids USING entity_parent_ids;
    PERFORM board.log_entity_data_changes(board.eagle_ids_by_column('{{eagle.foxId}}', den_ids));
  END IF;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION board.on_owl_or_boar_change() FROM PUBLIC;

-- badger: an eagle lists badgers by their ref. Nothing of a badger is in the flat row: every change here is an
-- entity-data change of the eagles that list its ref.
CREATE OR REPLACE FUNCTION board.on_badger_change() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  badger_refs text[];
BEGIN
  CASE TG_OP
    WHEN 'INSERT' THEN
      SELECT array_agg(DISTINCT {{i:badger.ref}}) INTO badger_refs FROM new_rows WHERE {{i:badger.ref}} IS NOT NULL;
    WHEN 'DELETE' THEN
      SELECT array_agg(DISTINCT {{i:badger.ref}}) INTO badger_refs FROM old_rows WHERE {{i:badger.ref}} IS NOT NULL;
    ELSE
      -- A badger that moved to another ref changes the eagles that list the old ref and those that list the new one.
      SELECT array_agg(DISTINCT badger_ref) INTO badger_refs
        FROM old_rows old_row
        FULL JOIN new_rows new_row USING ({{i:badger.id}})
        CROSS JOIN LATERAL unnest(ARRAY[old_row.{{i:badger.ref}}, new_row.{{i:badger.ref}}]) AS badger_ref
       WHERE badger_ref IS NOT NULL
         AND (old_row.{{i:badger.id}} IS NULL
          OR new_row.{{i:badger.id}} IS NULL
          OR old_row.{{i:badger.ref}} IS DISTINCT FROM new_row.{{i:badger.ref}}
          OR old_row.{{i:badger.pelt}} IS DISTINCT FROM new_row.{{i:badger.pelt}}
          OR {{x:old_row:badger.name}} IS DISTINCT FROM {{x:new_row:badger.name}}
         );
  END CASE;
  PERFORM board.log_entity_data_changes(board.eagle_ids_by_badger_ref(badger_refs));
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION board.on_badger_change() FROM PUBLIC;
