-- Replaces live tables by the tables of the same names that were filled on the side. It is meant to take the place of
-- replications.clone_and_backup_tables_and_views and
-- replications.clone_and_backup_tables_with_sync_and_monitor_from_schemas.
--
-- It moves tables and copies no rows: the live table goes to the backup schema and the side table takes its place.
-- One call is one transaction, so either every table is replaced or nothing changed.
--
-- For each given name it also replaces <name>_sync and <name>_monitor when they exist on the side.
--
-- What the new live table gets from the old one: its owner and its grants on the whole table.
-- What is pointed at the new table: the views that read the old one, and the foreign keys of other tables that
-- referenced it. Such a foreign key comes back NOT VALID, so the rows are not checked under the lock. Check them
-- afterwards with ALTER TABLE ... VALIDATE CONSTRAINT.
-- What is not carried over: triggers. They are dropped from the table that goes to the backup, and whoever owns a
-- trigger creates it again on the new table. For the board that is the release that raises timesApplied of
-- board_source_indexes and board_source_triggers.
--
-- It fails, and changes nothing, when a given table is not on the side, when a backup table exists and
-- remove_old_backup_tables is false, when a materialized view reads a live table, when a view cannot be created on
-- the new table because a column it reads is gone or changed type, or when a lock is not given within lock_timeout.

CREATE SCHEMA IF NOT EXISTS replications;

CREATE OR REPLACE FUNCTION replications.replace_tables(
  table_names              character varying[],
  side_schema_name         character varying,
  live_schema_name         character varying,
  backup_schema_name       character varying,
  remove_old_backup_tables boolean DEFAULT false,
  lock_timeout             character varying DEFAULT '30s'
)
RETURNS void
LANGUAGE plpgsql
-- With an empty search path every name PostgreSQL writes out below (a view's query, a foreign key, a role) carries
-- its schema, so the same text points at the new table once it has the old one's place.
SET search_path = ''
AS $function$
DECLARE
  replaced_table_names text[];
  missing_side_tables  text[];
  existing_backups     text[];
  old_live_tables      oid[];
  view_scripts         text[];
  foreign_key_scripts  text[];
  grant_scripts        text[];
  script               text;
  table_name           text;
  trigger_name         text;
  foreign_key          record;
  old_live_table       regclass;
  old_owner            regrole;
BEGIN
  SELECT array_agg(given.name ORDER BY given.name) INTO missing_side_tables
    FROM unnest(table_names) AS given(name)
   WHERE to_regclass(format('%I.%I', side_schema_name, given.name)) IS NULL;
  IF missing_side_tables IS NOT NULL THEN
    RAISE EXCEPTION 'Nothing was replaced: schema % does not hold the tables %', side_schema_name, missing_side_tables;
  END IF;

  SELECT array_agg(candidate.name ORDER BY candidate.name) INTO replaced_table_names
    FROM (SELECT given.name FROM unnest(table_names) AS given(name)
          UNION
          SELECT given.name || suffix.ending
            FROM unnest(table_names) AS given(name)
           CROSS JOIN unnest(ARRAY['_sync', '_monitor']) AS suffix(ending)) AS candidate
   WHERE to_regclass(format('%I.%I', side_schema_name, candidate.name)) IS NOT NULL;

  IF NOT remove_old_backup_tables THEN
    SELECT array_agg(replaced.name ORDER BY replaced.name) INTO existing_backups
      FROM unnest(replaced_table_names) AS replaced(name)
     WHERE to_regclass(format('%I.%I', backup_schema_name, replaced.name)) IS NOT NULL
       AND to_regclass(format('%I.%I', live_schema_name, replaced.name)) IS NOT NULL;
    IF existing_backups IS NOT NULL THEN
      RAISE EXCEPTION 'Nothing was replaced: schema % already holds backups of the tables %. Pass true for remove_old_backup_tables to drop them, or give another backup schema',
        backup_schema_name, existing_backups;
    END IF;
  END IF;

  PERFORM set_config('lock_timeout', lock_timeout, true);
  EXECUTE format('CREATE SCHEMA IF NOT EXISTS %I', live_schema_name);
  EXECUTE format('CREATE SCHEMA IF NOT EXISTS %I', backup_schema_name);

  -- Every table is locked before anything changes, always in the order of the names, so two calls cannot wait for
  -- each other.
  FOREACH table_name IN ARRAY replaced_table_names LOOP
    IF to_regclass(format('%I.%I', live_schema_name, table_name)) IS NOT NULL THEN
      EXECUTE format('LOCK TABLE %I.%I IN ACCESS EXCLUSIVE MODE', live_schema_name, table_name);
    END IF;
    EXECUTE format('LOCK TABLE %I.%I IN ACCESS EXCLUSIVE MODE', side_schema_name, table_name);
  END LOOP;

  SELECT coalesce(array_agg(to_regclass(format('%I.%I', live_schema_name, replaced.name))::oid), '{}')
    INTO old_live_tables
    FROM unnest(replaced_table_names) AS replaced(name)
   WHERE to_regclass(format('%I.%I', live_schema_name, replaced.name)) IS NOT NULL;

  IF EXISTS (SELECT 1 FROM pg_catalog.pg_depend dependency
               JOIN pg_catalog.pg_rewrite view_rule ON view_rule.oid = dependency.objid
               JOIN pg_catalog.pg_class reader ON reader.oid = view_rule.ev_class
              WHERE dependency.classid = 'pg_catalog.pg_rewrite'::regclass
                AND dependency.refclassid = 'pg_catalog.pg_class'::regclass
                AND dependency.refobjid = ANY (old_live_tables) AND reader.relkind = 'm') THEN
    RAISE EXCEPTION 'Nothing was replaced: a materialized view reads one of the tables, and it cannot be pointed at a new table';
  END IF;

  -- A view and a foreign key hold the table itself, not its name: left alone they would follow the old table into
  -- the backup schema. Their definitions are read now, while the names still mean the old tables.
  SELECT coalesce(array_agg(format('CREATE OR REPLACE VIEW %s AS %s', reader.oid::regclass,
                                   pg_catalog.pg_get_viewdef(reader.oid))), '{}')
    INTO view_scripts
    FROM pg_catalog.pg_class reader
   WHERE reader.relkind = 'v'
     AND EXISTS (SELECT 1 FROM pg_catalog.pg_depend dependency
                   JOIN pg_catalog.pg_rewrite view_rule ON view_rule.oid = dependency.objid
                  WHERE dependency.classid = 'pg_catalog.pg_rewrite'::regclass
                    AND dependency.refclassid = 'pg_catalog.pg_class'::regclass
                    AND dependency.refobjid = ANY (old_live_tables) AND view_rule.ev_class = reader.oid);

  foreign_key_scripts := '{}';
  FOR foreign_key IN
    SELECT referencing.conrelid::regclass AS referencing_table, referencing.conname AS name,
           pg_catalog.pg_get_constraintdef(referencing.oid) AS definition
      FROM pg_catalog.pg_constraint referencing
     WHERE referencing.contype = 'f' AND referencing.confrelid = ANY (old_live_tables)
       AND NOT referencing.conrelid = ANY (old_live_tables)
  LOOP
    EXECUTE format('ALTER TABLE %s DROP CONSTRAINT %I', foreign_key.referencing_table, foreign_key.name);
    foreign_key_scripts := foreign_key_scripts || format(
      'ALTER TABLE %s ADD CONSTRAINT %I %s NOT VALID', foreign_key.referencing_table, foreign_key.name,
      regexp_replace(foreign_key.definition, ' NOT VALID$', ''));
  END LOOP;

  FOREACH table_name IN ARRAY replaced_table_names LOOP
    old_live_table := to_regclass(format('%I.%I', live_schema_name, table_name));

    IF old_live_table IS NOT NULL THEN
      SELECT live.relowner::regrole,
             coalesce((SELECT array_agg(format('GRANT %s ON TABLE %I.%I TO %s%s', granted.privilege_type,
                                               live_schema_name, table_name,
                                               CASE granted.grantee WHEN 0 THEN 'PUBLIC'
                                                    ELSE granted.grantee::regrole::text END,
                                               CASE WHEN granted.is_grantable THEN ' WITH GRANT OPTION' ELSE '' END))
                         FROM aclexplode(live.relacl) AS granted), '{}')
        INTO old_owner, grant_scripts
        FROM pg_catalog.pg_class live WHERE live.oid = old_live_table;

      FOR trigger_name IN
        SELECT tgname FROM pg_catalog.pg_trigger WHERE tgrelid = old_live_table AND NOT tgisinternal
      LOOP
        EXECUTE format('DROP TRIGGER %I ON %s', trigger_name, old_live_table);
      END LOOP;

      EXECUTE format('DROP TABLE IF EXISTS %I.%I', backup_schema_name, table_name);
      EXECUTE format('ALTER TABLE %s SET SCHEMA %I', old_live_table, backup_schema_name);
    END IF;

    EXECUTE format('ALTER TABLE %I.%I SET SCHEMA %I', side_schema_name, table_name, live_schema_name);

    IF old_live_table IS NOT NULL THEN
      EXECUTE format('ALTER TABLE %I.%I OWNER TO %s', live_schema_name, table_name, old_owner);
      FOREACH script IN ARRAY grant_scripts LOOP
        EXECUTE script;
      END LOOP;
    END IF;

    RAISE INFO 'Replaced %.% by the table from %', live_schema_name, table_name, side_schema_name;
  END LOOP;

  FOREACH script IN ARRAY foreign_key_scripts LOOP
    EXECUTE script;
    RAISE INFO 'Foreign key points at the new table and is not validated: %', script;
  END LOOP;

  FOREACH script IN ARRAY view_scripts LOOP
    EXECUTE script;
    RAISE INFO 'View reads the new table: %', split_part(script, ' AS ', 1);
  END LOOP;
END
$function$;
