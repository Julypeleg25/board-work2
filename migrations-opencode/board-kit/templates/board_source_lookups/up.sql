-- Lookups used by the source triggers: given the rows of a source table that changed, find the eagles whose flat
-- row or entity data depends on them. Each lookup is served by an index that board.required_source_indexes() lists.
SET LOCAL lock_timeout = '5s';

-- The eagles whose column source_column holds one of source_values.
-- Used for the eagle columns that point at one moose, fox or otter, and for the feather code that wolves list.
CREATE OR REPLACE FUNCTION board.eagle_ids_by_column(source_column text, source_values text[])
RETURNS text[] LANGUAGE plpgsql STABLE AS $$
DECLARE
  referencing_ids text[];
BEGIN
  IF source_values IS NULL OR cardinality(source_values) = 0 THEN
    RETURN NULL;
  END IF;
  EXECUTE format('SELECT array_agg(source_row.{{i:eagle.id}}::text)
                    FROM {{i:eagle@schema}}.{{i:eagle}} source_row
                   WHERE source_row.%I = ANY($1)', source_column)
     INTO referencing_ids USING source_values;
  RETURN referencing_ids;
END $$;

-- The eagles whose JSON array column source_column lists one of source_values.
-- Used for the elephant ids and the hornet ids an eagle lists.
CREATE OR REPLACE FUNCTION board.eagle_ids_by_json_member(source_column text, source_values text[])
RETURNS text[] LANGUAGE plpgsql STABLE AS $$
DECLARE
  referencing_ids text[];
BEGIN
  IF source_values IS NULL OR cardinality(source_values) = 0 THEN
    RETURN NULL;
  END IF;
  EXECUTE format('SELECT array_agg(source_row.{{i:eagle.id}}::text)
                    FROM {{i:eagle@schema}}.{{i:eagle}} source_row
                   WHERE source_row.%I ?| $1', source_column)
     INTO referencing_ids USING source_values;
  RETURN referencing_ids;
END $$;

-- The eagles that list one of badger_refs among their badgers.
-- One index probe per ref: a generic plan keeps that shape however many refs are passed.
CREATE OR REPLACE FUNCTION board.eagle_ids_by_badger_ref(badger_refs text[])
RETURNS text[] LANGUAGE plpgsql STABLE SET plan_cache_mode = force_generic_plan AS $$
DECLARE
  referencing_ids text[];
BEGIN
  IF badger_refs IS NULL OR cardinality(badger_refs) = 0 THEN
    RETURN NULL;
  END IF;
  SELECT array_agg(DISTINCT source_row.{{i:eagle.id}}::text) INTO referencing_ids
    FROM unnest(badger_refs) AS badger_ref
    JOIN {{i:eagle@schema}}.{{i:eagle}} source_row
      ON source_row.{{i:eagle.attackableIds}} @> ARRAY[badger_ref]::{{t:eagle.attackableIds}};
  RETURN referencing_ids;
END $$;
