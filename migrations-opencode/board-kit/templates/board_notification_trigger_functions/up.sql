-- Trigger functions that only write to the change log. They change no flat row: they tell readers that something
-- other than a flat row changed, so that a reader holding it fetches it again.
--   kind 2: a saved preset changed.
--   kind 3: a name or an option list changed. impact 1 = boards, 4 = filter options (5 = both).
SET LOCAL lock_timeout = '5s';

-- preset: a saved selection of fox, owl and boar ids. A reader that shows the preset is told that it changed.
CREATE OR REPLACE FUNCTION board.on_preset_change() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  CASE TG_OP
    WHEN 'INSERT' THEN
      INSERT INTO board.change_log (kind, eagle_id, operation, keys)
      SELECT 2, {{i:preset.id}}, 'U', ARRAY['preset:' || {{i:preset.id}}]
        FROM new_rows;
    WHEN 'DELETE' THEN
      INSERT INTO board.change_log (kind, eagle_id, operation, keys)
      SELECT 2, {{i:preset.id}}, 'D', ARRAY['preset:' || {{i:preset.id}}]
        FROM old_rows;
    ELSE
      INSERT INTO board.change_log (kind, eagle_id, operation, keys)
      SELECT 2, coalesce(old_row.{{i:preset.id}}, new_row.{{i:preset.id}}), 'U',
             ARRAY['preset:' || coalesce(old_row.{{i:preset.id}}, new_row.{{i:preset.id}})]
        FROM old_rows old_row
        FULL JOIN new_rows new_row USING ({{i:preset.id}})
       WHERE old_row.{{i:preset.id}} IS NULL
          OR new_row.{{i:preset.id}} IS NULL
          OR old_row.{{i:preset.foxIds}} IS DISTINCT FROM new_row.{{i:preset.foxIds}}
          OR old_row.{{i:preset.owlIds}} IS DISTINCT FROM new_row.{{i:preset.owlIds}}
          OR old_row.{{i:preset.boarIds}} IS DISTINCT FROM new_row.{{i:preset.boarIds}};
  END CASE;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION board.on_preset_change() FROM PUBLIC;

-- wolf and hawk names: a board grouped by wolf or by hawk shows the name as a group heading. One function serves
-- both tables; the trigger passes 'wolf' or 'hawk' as TG_ARGV[0], and that word is the prefix of the keys written.
-- The flat rows themselves are kept current by board.on_wolf_change() and board.on_hawk_change().
CREATE OR REPLACE FUNCTION board.on_wolf_or_hawk_name_change() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  label_source CONSTANT text := TG_ARGV[0];
  label_keys   text[];
BEGIN
  IF label_source IS NULL OR label_source NOT IN ('wolf', 'hawk') THEN
    RAISE EXCEPTION 'unsupported label source' USING ERRCODE = '22023';
  END IF;
  CASE TG_OP
    WHEN 'INSERT' THEN
      SELECT array_agg(label_source || ':' || {{i:wolf.id}}) INTO label_keys FROM new_rows;
    WHEN 'DELETE' THEN
      SELECT array_agg(label_source || ':' || {{i:wolf.id}}) INTO label_keys FROM old_rows;
    ELSE
      SELECT array_agg(label_key) INTO label_keys
        FROM old_rows old_row
        FULL JOIN new_rows new_row USING ({{i:wolf.id}})
        CROSS JOIN LATERAL unnest(ARRAY[label_source || ':' || old_row.{{i:wolf.id}},
                                        label_source || ':' || new_row.{{i:wolf.id}}]) AS label_key
       WHERE old_row.{{i:wolf.id}} IS NULL
          OR new_row.{{i:wolf.id}} IS NULL
          OR old_row.{{i:wolf.name}} IS DISTINCT FROM new_row.{{i:wolf.name}};
  END CASE;
  SELECT array_agg(DISTINCT label_key ORDER BY label_key) INTO label_keys
    FROM unnest(label_keys) AS label_key
   WHERE label_key IS NOT NULL;
  IF coalesce(cardinality(label_keys), 0) > 0 THEN
    -- A hawk is also a filter option; a wolf as a filter option is reported by the function below.
    INSERT INTO board.change_log (kind, eagle_id, operation, keys, impact, source_table)
      VALUES (3, 0, 'U', label_keys, CASE WHEN label_source = 'hawk' THEN 1 | 4 ELSE 1 END, label_source);
  END IF;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION board.on_wolf_or_hawk_name_change() FROM PUBLIC;

-- Filter options: the lists a board can be filtered by. One function serves the wolf table and the boar table;
-- the trigger passes 'wolf' or 'boar' as TG_ARGV[0]. A wolf also decides which hawks are options, through the
-- hawks it lists. (The otter options are reported by board.on_otter_change(), the hawk names by the function above.)
CREATE OR REPLACE FUNCTION board.on_filter_option_source_change() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  option_source CONSTANT text := TG_ARGV[0];
  option_keys   text[];
BEGIN
  IF option_source IS NULL OR option_source NOT IN ('wolf', 'boar') THEN
    RAISE EXCEPTION 'unsupported filter option source' USING ERRCODE = '22023';
  END IF;
  IF option_source = 'wolf' THEN
    CASE TG_OP
      WHEN 'INSERT' THEN
        SELECT array_agg(option_key) INTO option_keys
          FROM new_rows new_row
          CROSS JOIN LATERAL (
            SELECT 'wolf:' || new_row.{{i:wolf.id}}
            UNION ALL
            SELECT 'hawk:' || hawk_id FROM unnest(new_row.{{i:wolf.hawkIds}}) AS hawk_id
          ) AS keys(option_key);
      WHEN 'DELETE' THEN
        SELECT array_agg(option_key) INTO option_keys
          FROM old_rows old_row
          CROSS JOIN LATERAL (
            SELECT 'wolf:' || old_row.{{i:wolf.id}}
            UNION ALL
            SELECT 'hawk:' || hawk_id FROM unnest(old_row.{{i:wolf.hawkIds}}) AS hawk_id
          ) AS keys(option_key);
      ELSE
        SELECT array_agg(option_key) INTO option_keys
          FROM old_rows old_row
          FULL JOIN new_rows new_row USING ({{i:wolf.id}})
          CROSS JOIN LATERAL (
            SELECT 'wolf:' || wolf_id FROM unnest(ARRAY[old_row.{{i:wolf.id}}, new_row.{{i:wolf.id}}]) AS wolf_id
            UNION ALL
            SELECT 'hawk:' || hawk_id
              FROM unnest(coalesce(old_row.{{i:wolf.hawkIds}}, '{}') || coalesce(new_row.{{i:wolf.hawkIds}}, '{}')) AS hawk_id
          ) AS keys(option_key)
         WHERE old_row.{{i:wolf.id}} IS NULL
            OR new_row.{{i:wolf.id}} IS NULL
            OR old_row.{{i:wolf.name}} IS DISTINCT FROM new_row.{{i:wolf.name}}
            OR old_row.{{i:wolf.hawkIds}} IS DISTINCT FROM new_row.{{i:wolf.hawkIds}};
    END CASE;
  ELSE
    CASE TG_OP
      WHEN 'INSERT' THEN
        SELECT array_agg(option_source || ':' || {{i:boar.id}}) INTO option_keys FROM new_rows;
      WHEN 'DELETE' THEN
        SELECT array_agg(option_source || ':' || {{i:boar.id}}) INTO option_keys FROM old_rows;
      ELSE
        SELECT array_agg(option_key) INTO option_keys
          FROM old_rows old_row
          FULL JOIN new_rows new_row USING ({{i:boar.id}})
          CROSS JOIN LATERAL unnest(ARRAY[option_source || ':' || old_row.{{i:boar.id}},
                                          option_source || ':' || new_row.{{i:boar.id}}]) AS option_key
         WHERE old_row.{{i:boar.id}} IS NULL
            OR new_row.{{i:boar.id}} IS NULL
            OR old_row.{{i:boar.name}} IS DISTINCT FROM new_row.{{i:boar.name}};
    END CASE;
  END IF;
  SELECT array_agg(DISTINCT option_key ORDER BY option_key) INTO option_keys
    FROM unnest(option_keys) AS option_key
   WHERE option_key IS NOT NULL;
  IF coalesce(cardinality(option_keys), 0) > 0 THEN
    INSERT INTO board.change_log (kind, eagle_id, operation, keys, impact, source_table)
      VALUES (3, 0, 'U', option_keys, 4, option_source);
  END IF;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION board.on_filter_option_source_change() FROM PUBLIC;
