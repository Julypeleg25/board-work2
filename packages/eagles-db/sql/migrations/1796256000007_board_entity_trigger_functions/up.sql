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

-- eagle: the main table. One flat row per eagle.
CREATE OR REPLACE FUNCTION board.on_eagle_change() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  changed_ids          text[];  -- eagles whose flat row must be computed again
  changed_document_ids text[];  -- eagles whose entity data changed outside the flat row
BEGIN
  CASE TG_OP
    WHEN 'INSERT' THEN
      SELECT array_agg(DISTINCT id::text) INTO changed_ids FROM new_rows;
    WHEN 'DELETE' THEN
      SELECT array_agg(DISTINCT id::text) INTO changed_ids FROM old_rows;
    ELSE
      -- Every eagle column the flat row is computed from. A changed id shows as one row removed and one added.
      SELECT array_agg(DISTINCT coalesce(old_row.id, new_row.id)::text) INTO changed_ids
        FROM old_rows old_row
        FULL JOIN new_rows new_row USING (id)
       WHERE old_row.id IS NULL
          OR new_row.id IS NULL
          OR old_row."featherCode" IS DISTINCT FROM new_row."featherCode"
          OR old_row."mooseId" IS DISTINCT FROM new_row."mooseId"
          OR old_row."foxId" IS DISTINCT FROM new_row."foxId"
          OR old_row."otterId" IS DISTINCT FROM new_row."otterId"
          OR old_row."elephantIds" IS DISTINCT FROM new_row."elephantIds"
          OR old_row."hornetIds" IS DISTINCT FROM new_row."hornetIds"
          OR old_row."isGrazing" IS DISTINCT FROM new_row."isGrazing"
          OR old_row."isAlternative" IS DISTINCT FROM new_row."isAlternative"
          OR old_row."isTimeCritical" IS DISTINCT FROM new_row."isTimeCritical"
          OR old_row."trailStepNumber" IS DISTINCT FROM new_row."trailStepNumber"
          OR old_row."groveRank" IS DISTINCT FROM new_row."groveRank"
          OR old_row."reserveRank" IS DISTINCT FROM new_row."reserveRank"
          OR old_row."latestEventAt" IS DISTINCT FROM new_row."latestEventAt"
          OR old_row."trailStep" IS DISTINCT FROM new_row."trailStep"
          OR old_row."roleAndStep" IS DISTINCT FROM new_row."roleAndStep"
          OR old_row."tetherStatus" IS DISTINCT FROM new_row."tetherStatus"
          OR old_row."tangleReason" IS DISTINCT FROM new_row."tangleReason"
          OR old_row.clan IS DISTINCT FROM new_row.clan
          OR old_row."chosenWolvesStatus" IS DISTINCT FROM new_row."chosenWolvesStatus"
          OR old_row.fang IS DISTINCT FROM new_row.fang
          OR old_row.tangle IS DISTINCT FROM new_row.tangle
          OR old_row."huntStatus" IS DISTINCT FROM new_row."huntStatus"
          OR old_row."approvalA" IS DISTINCT FROM new_row."approvalA"
          OR old_row."approvalB" IS DISTINCT FROM new_row."approvalB"
          OR old_row."approvalC" IS DISTINCT FROM new_row."approvalC"
          OR old_row.method IS DISTINCT FROM new_row.method
          OR old_row."coordinationStatus" IS DISTINCT FROM new_row."coordinationStatus"
          OR old_row.remark IS DISTINCT FROM new_row.remark
      ;
  END CASE;
  PERFORM board.sync_or_queue_eagles(changed_ids);

  IF TG_OP = 'UPDATE' THEN
    -- The eagle columns the entity shows that are not in the flat row. The list of badgers is one of them.
    SELECT array_agg(new_row.id::text) INTO changed_document_ids
      FROM new_rows new_row
      JOIN old_rows old_row USING (id)
     WHERE old_row.pelt IS DISTINCT FROM new_row.pelt
        OR old_row."attackableIds" IS DISTINCT FROM new_row."attackableIds"
        OR old_row."reducedEntity" IS DISTINCT FROM new_row."reducedEntity"
        OR old_row."connectedPlans" IS DISTINCT FROM new_row."connectedPlans"
        OR old_row."linkStatus" IS DISTINCT FROM new_row."linkStatus"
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
      SELECT array_agg(DISTINCT id) INTO changed_ids FROM new_rows;
    WHEN 'DELETE' THEN
      SELECT array_agg(DISTINCT id) INTO changed_ids FROM old_rows;
    ELSE
      SELECT array_agg(DISTINCT coalesce(old_row.id, new_row.id)) INTO changed_ids
        FROM old_rows old_row
        FULL JOIN new_rows new_row USING (id)
       WHERE old_row.id IS NULL
          OR new_row.id IS NULL
          OR old_row.meadow IS DISTINCT FROM new_row.meadow
          OR old_row."biteCause" IS DISTINCT FROM new_row."biteCause"
          OR old_row.code IS DISTINCT FROM new_row.code
          OR old_row."hasPartner" IS DISTINCT FROM new_row."hasPartner"
          OR old_row."isPrevented" IS DISTINCT FROM new_row."isPrevented"
          -- Geometry is compared by its bytes, which does not depend on the PostGIS version.
          OR public.ST_AsEWKB(old_row.location) IS DISTINCT FROM public.ST_AsEWKB(new_row.location)
      ;
  END CASE;
  PERFORM board.sync_or_queue_eagles(board.eagle_ids_by_column('mooseId', changed_ids));

  IF TG_OP = 'UPDATE' THEN
    -- The moose columns the entity shows that are not in the flat row: its document, its name, its essence.
    SELECT array_agg(new_row.id) INTO changed_document_ids
      FROM new_rows new_row
      JOIN old_rows old_row USING (id)
     WHERE old_row.pelt IS DISTINCT FROM new_row.pelt
        OR old_row."isRestricted" IS DISTINCT FROM new_row."isRestricted"
        OR old_row."essenceId" IS DISTINCT FROM new_row."essenceId"
        OR (old_row.pelt #>> '{name}') IS DISTINCT FROM (new_row.pelt #>> '{name}')
    ;
    PERFORM board.log_entity_data_changes(board.eagle_ids_by_column('mooseId', changed_document_ids));
  END IF;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION board.on_moose_change() FROM PUBLIC;

-- moose essence: the lookup table a moose points at. Its name is entity data of every eagle of such a moose.
CREATE OR REPLACE FUNCTION board.on_moose_essence_change() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  essence_ids text[];
  moose_ids   text[];
BEGIN
  CASE TG_OP
    WHEN 'INSERT' THEN
      SELECT array_agg(DISTINCT id) INTO essence_ids FROM new_rows;
    WHEN 'DELETE' THEN
      SELECT array_agg(DISTINCT id) INTO essence_ids FROM old_rows;
    ELSE
      SELECT array_agg(DISTINCT coalesce(old_row.id, new_row.id)) INTO essence_ids
        FROM old_rows old_row
        FULL JOIN new_rows new_row USING (id)
       WHERE old_row.id IS NULL
          OR new_row.id IS NULL
          OR old_row.name IS DISTINCT FROM new_row.name;
  END CASE;
  IF essence_ids IS NULL THEN
    RETURN NULL;
  END IF;
  SELECT array_agg(moose_row.id) INTO moose_ids
    FROM herd.moose moose_row
   WHERE moose_row."essenceId" = ANY(essence_ids);
  PERFORM board.log_entity_data_changes(board.eagle_ids_by_column('mooseId', moose_ids));
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION board.on_moose_essence_change() FROM PUBLIC;

-- otter: an eagle points at one otter. Its name is a flat column and a filter option.
CREATE OR REPLACE FUNCTION board.on_otter_change() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  otter_ids text[];
BEGIN
  CASE TG_OP
    WHEN 'INSERT' THEN
      SELECT array_agg(DISTINCT id) INTO otter_ids FROM new_rows;
    WHEN 'DELETE' THEN
      SELECT array_agg(DISTINCT id) INTO otter_ids FROM old_rows;
    ELSE
      SELECT array_agg(DISTINCT coalesce(old_row.id, new_row.id)) INTO otter_ids
        FROM old_rows old_row
        FULL JOIN new_rows new_row USING (id)
       WHERE old_row.id IS NULL
          OR new_row.id IS NULL
          OR old_row.name IS DISTINCT FROM new_row.name;
  END CASE;
  IF otter_ids IS NULL THEN
    RETURN NULL;
  END IF;
  -- The list of otters a board can be filtered by has changed for every reader.
  INSERT INTO board.change_log (kind, eagle_id, operation, keys, impact, source_table)
    VALUES (2, 0, 'U', ARRAY['options:*'], 4, 'otter');
  PERFORM board.sync_or_queue_eagles(board.eagle_ids_by_column('otterId', otter_ids));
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
      SELECT array_agg(DISTINCT "denId") INTO den_ids FROM new_rows;
    WHEN 'DELETE' THEN
      SELECT array_agg(DISTINCT "denId") INTO den_ids FROM old_rows;
    ELSE
      -- A fox that moved to another den changes the eagles of the old den and of the new one.
      SELECT array_agg(DISTINCT den_id) INTO den_ids
        FROM old_rows old_row
        FULL JOIN new_rows new_row USING (id)
        CROSS JOIN LATERAL unnest(ARRAY[old_row."denId", new_row."denId"]) AS den_id
       WHERE den_id IS NOT NULL
         AND (old_row.id IS NULL
          OR new_row.id IS NULL
          OR old_row."denId" IS DISTINCT FROM new_row."denId"
          OR old_row.name IS DISTINCT FROM new_row.name
          OR old_row."owlCall" IS DISTINCT FROM new_row."owlCall"
          OR old_row."owlId" IS DISTINCT FROM new_row."owlId"
          OR old_row."boarId" IS DISTINCT FROM new_row."boarId"
         );
  END CASE;
  PERFORM board.sync_or_queue_eagles(board.eagle_ids_by_column('foxId', den_ids));

  IF TG_OP = 'UPDATE' THEN
    -- The entity shows the number of the fox. A fox that moved to another den is a different fox for the eagles
    -- of both dens, also when none of its flat columns holds a value.
    SELECT array_agg(DISTINCT den_id) INTO entity_den_ids
      FROM old_rows old_row
      FULL JOIN new_rows new_row USING (id)
      CROSS JOIN LATERAL unnest(ARRAY[old_row."denId", new_row."denId"]) AS den_id
     WHERE den_id IS NOT NULL
       AND (old_row.id IS NULL
        OR new_row.id IS NULL
        OR old_row."denId" IS DISTINCT FROM new_row."denId"
        OR old_row.number IS DISTINCT FROM new_row.number
       );
    PERFORM board.log_entity_data_changes(board.eagle_ids_by_column('foxId', entity_den_ids));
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
  on_boar_table     boolean := TG_ARGV[0] = 'boarId';
  flat_parent_ids   text[];  -- parents whose change shows in a flat column
  entity_parent_ids text[];  -- parents whose change shows in entity data
  den_ids           text[];
BEGIN
  CASE TG_OP
    WHEN 'INSERT' THEN
      SELECT array_agg(DISTINCT id) INTO entity_parent_ids FROM new_rows;
      flat_parent_ids := entity_parent_ids;
    WHEN 'DELETE' THEN
      SELECT array_agg(DISTINCT id) INTO entity_parent_ids FROM old_rows;
      flat_parent_ids := entity_parent_ids;
    ELSE
      -- A changed id shows as one row removed and one added ("replaced").
      SELECT array_agg(DISTINCT parent_change.id)
               FILTER (WHERE parent_change.replaced OR parent_change.renamed),
             array_agg(DISTINCT parent_change.id)
               FILTER (WHERE parent_change.replaced OR parent_change.renumbered
                          OR (parent_change.renamed AND NOT on_boar_table))
        INTO flat_parent_ids, entity_parent_ids
        FROM (SELECT coalesce(old_row.id, new_row.id) AS id,
                     old_row.id IS NULL OR new_row.id IS NULL AS replaced,
                     old_row.name IS DISTINCT FROM new_row.name AS renamed,
                     old_row.number IS DISTINCT FROM new_row.number AS renumbered
                FROM old_rows old_row
                FULL JOIN new_rows new_row USING (id)) parent_change;
  END CASE;

  -- The name of the boar is a flat column of every eagle whose fox points at it.
  IF on_boar_table AND flat_parent_ids IS NOT NULL THEN
    SELECT array_agg(fox_row."denId") INTO den_ids
      FROM herd.fox fox_row
     WHERE fox_row."boarId" = ANY(flat_parent_ids);
    PERFORM board.sync_or_queue_eagles(board.eagle_ids_by_column('foxId', den_ids));
  END IF;

  IF entity_parent_ids IS NOT NULL THEN
    EXECUTE format('SELECT array_agg(fox_row."denId")
                      FROM herd.fox fox_row
                     WHERE fox_row.%I = ANY($1)', TG_ARGV[0])
       INTO den_ids USING entity_parent_ids;
    PERFORM board.log_entity_data_changes(board.eagle_ids_by_column('foxId', den_ids));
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
      SELECT array_agg(DISTINCT ref) INTO badger_refs FROM new_rows WHERE ref IS NOT NULL;
    WHEN 'DELETE' THEN
      SELECT array_agg(DISTINCT ref) INTO badger_refs FROM old_rows WHERE ref IS NOT NULL;
    ELSE
      -- A badger that moved to another ref changes the eagles that list the old ref and those that list the new one.
      SELECT array_agg(DISTINCT badger_ref) INTO badger_refs
        FROM old_rows old_row
        FULL JOIN new_rows new_row USING (id)
        CROSS JOIN LATERAL unnest(ARRAY[old_row.ref, new_row.ref]) AS badger_ref
       WHERE badger_ref IS NOT NULL
         AND (old_row.id IS NULL
          OR new_row.id IS NULL
          OR old_row.ref IS DISTINCT FROM new_row.ref
          OR old_row.pelt IS DISTINCT FROM new_row.pelt
          OR (old_row.pelt #>> '{part}') IS DISTINCT FROM (new_row.pelt #>> '{part}')
         );
  END CASE;
  PERFORM board.log_entity_data_changes(board.eagle_ids_by_badger_ref(badger_refs));
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION board.on_badger_change() FROM PUBLIC;
