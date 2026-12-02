-- Synthetic Herd database: catalog-manifest.sql
\set ON_ERROR_STOP on
\if :{?schemas}
\else
  \set schemas 'herd,zoo,upstream,board'
\endif
WITH listed_schema AS (
  SELECT schema_row.oid, schema_row.nspname
    FROM pg_namespace schema_row
   WHERE schema_row.nspname = ANY (string_to_array(:'schemas', ','))
), relation AS (
  SELECT relation_row.oid, listed_schema.nspname AS schema_name, relation_row.relname AS relation_name, relation_row.relkind
    FROM pg_class relation_row JOIN listed_schema ON listed_schema.oid = relation_row.relnamespace
), manifest(line) AS (
  SELECT format('extension %s %s', extname, extversion) FROM pg_extension
  UNION ALL
  SELECT format('relation %s.%s kind=%s', schema_name, relation_name,
                CASE relkind WHEN 'r' THEN 'table' WHEN 'p' THEN 'partitioned table' WHEN 'v' THEN 'view'
                             WHEN 'm' THEN 'materialized view' WHEN 'S' THEN 'sequence' WHEN 'i' THEN 'index'
                             ELSE relkind::text END)
    FROM relation WHERE relkind <> 'i'
  UNION ALL
  SELECT format('column %s.%s #%s %s type=%s%s%s%s%s', relation.schema_name, relation.relation_name,
                lpad(row_number() OVER (PARTITION BY relation.oid ORDER BY column_row.attnum)::text, 3, '0'),
                column_row.attname, format_type(column_row.atttypid, column_row.atttypmod),
                CASE WHEN column_row.attnotnull THEN ' not-null' ELSE '' END,
                coalesce(' default=' || pg_get_expr(default_row.adbin, default_row.adrelid), ''),
                CASE column_row.attidentity WHEN '' THEN '' ELSE ' identity=' || column_row.attidentity END,
                CASE column_row.attgenerated WHEN '' THEN '' ELSE ' generated=' || column_row.attgenerated END)
    FROM relation
    JOIN pg_attribute column_row ON column_row.attrelid = relation.oid AND column_row.attnum > 0 AND NOT column_row.attisdropped
    LEFT JOIN pg_attrdef default_row ON default_row.adrelid = column_row.attrelid AND default_row.adnum = column_row.attnum
   WHERE relation.relkind IN ('r', 'p', 'v', 'm')
  UNION ALL
  SELECT format('constraint %s.%s %s type=%s %s', relation.schema_name, relation.relation_name, constraint_row.conname,
                CASE constraint_row.contype WHEN 'p' THEN 'primary key' WHEN 'u' THEN 'unique' WHEN 'c' THEN 'check'
                                            WHEN 'f' THEN 'foreign key' ELSE constraint_row.contype::text END,
                pg_get_constraintdef(constraint_row.oid))
    FROM pg_constraint constraint_row JOIN relation ON relation.oid = constraint_row.conrelid
  UNION ALL
  SELECT format('index %s.%s on %s valid=%s ready=%s comment=%s :: %s', relation.schema_name, index_relation.relname,
                relation.relation_name, index_row.indisvalid, index_row.indisready,
                coalesce(obj_description(index_row.indexrelid, 'pg_class'), '-'), pg_get_indexdef(index_row.indexrelid))
    FROM pg_index index_row
    JOIN relation ON relation.oid = index_row.indrelid
    JOIN pg_class index_relation ON index_relation.oid = index_row.indexrelid
  UNION ALL
  SELECT format('view %s.%s definition-md5=%s', schema_name, relation_name, md5(pg_get_viewdef(oid)))
    FROM relation WHERE relkind IN ('v', 'm')
  UNION ALL
  SELECT format('sequence %s.%s owned-by=%s', relation.schema_name, relation.relation_name,
                coalesce((SELECT owner_relation.relname || '.' || owner_column.attname
                            FROM pg_depend dependency
                            JOIN pg_class owner_relation ON owner_relation.oid = dependency.refobjid
                            JOIN pg_attribute owner_column ON owner_column.attrelid = dependency.refobjid
                                                           AND owner_column.attnum = dependency.refobjsubid
                           WHERE dependency.objid = relation.oid AND dependency.deptype IN ('a', 'i')
                             AND dependency.classid = 'pg_class'::regclass LIMIT 1), '-'))
    FROM relation WHERE relkind = 'S'
  UNION ALL
  SELECT format('routine %s.%s(%s) kind=%s returns=%s language=%s volatility=%s security-definer=%s settings=%s body-md5=%s',
                listed_schema.nspname, routine.proname, pg_get_function_identity_arguments(routine.oid),
                CASE routine.prokind WHEN 'f' THEN 'function' WHEN 'p' THEN 'procedure' ELSE routine.prokind::text END,
                coalesce(pg_get_function_result(routine.oid), '-'), routine_language.lanname, routine.provolatile,
                routine.prosecdef, coalesce(array_to_string(routine.proconfig, ','), '-'), md5(routine.prosrc))
    FROM pg_proc routine
    JOIN listed_schema ON listed_schema.oid = routine.pronamespace
    JOIN pg_language routine_language ON routine_language.oid = routine.prolang
  UNION ALL
  SELECT format('trigger %s.%s %s enabled=%s :: %s', relation.schema_name, relation.relation_name, trigger_row.tgname,
                trigger_row.tgenabled, pg_get_triggerdef(trigger_row.oid))
    FROM pg_trigger trigger_row JOIN relation ON relation.oid = trigger_row.tgrelid
   WHERE NOT trigger_row.tgisinternal
  UNION ALL
  SELECT format('schema %s owner=%s acl=%s', nspname,
    CASE WHEN nspowner = (SELECT oid FROM pg_roles WHERE rolname = current_user) THEN '$OWNER' ELSE pg_get_userbyid(nspowner) END,
    coalesce(replace(nspacl::text, current_user, '$OWNER'), 'default')) FROM listed_schema JOIN pg_namespace USING (oid, nspname)
  UNION ALL
  SELECT format('relation-properties %s.%s persistence=%s options=%s owner=%s acl=%s', schema_name, relation_name,
    c.relpersistence, coalesce(array_to_string(c.reloptions, ','), '-'),
    CASE WHEN c.relowner = (SELECT oid FROM pg_roles WHERE rolname = current_user) THEN '$OWNER' ELSE pg_get_userbyid(c.relowner) END,
    coalesce(replace(c.relacl::text, current_user, '$OWNER'), 'default')) FROM relation JOIN pg_class c USING (oid)
    WHERE relation.relkind IN ('r','p','v','m','S')
  UNION ALL
  SELECT format('collation %s.%s %s %s', schema_name, relation_name, a.attname,
    coalesce(n.nspname || '.' || co.collname, '-')) FROM relation
    JOIN pg_attribute a ON a.attrelid = relation.oid AND a.attnum > 0 AND NOT a.attisdropped
    LEFT JOIN pg_collation co ON co.oid = a.attcollation LEFT JOIN pg_namespace n ON n.oid = co.collnamespace
    WHERE relkind IN ('r','p','v','m')
  UNION ALL
  SELECT format('constraint-properties %s.%s %s validated=%s deferrable=%s deferred=%s inherited=%s',
    schema_name, relation_name, c.conname, c.convalidated, c.condeferrable, c.condeferred, NOT c.connoinherit)
    FROM relation JOIN pg_constraint c ON c.conrelid = relation.oid
  UNION ALL
  SELECT format('view-dependency %s.%s -> %s.%s', r.schema_name, r.relation_name, n.nspname, c.relname)
    FROM relation r JOIN pg_rewrite rw ON rw.ev_class = r.oid
    JOIN pg_depend d ON d.classid = 'pg_rewrite'::regclass AND d.objid = rw.oid AND d.refclassid = 'pg_class'::regclass
    JOIN pg_class c ON c.oid = d.refobjid JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE r.relkind IN ('v','m') AND c.oid <> r.oid GROUP BY 1
  UNION ALL
  SELECT format('materialized-view %s.%s populated=%s', schema_name, relation_name, c.relispopulated)
    FROM relation JOIN pg_class c USING (oid) WHERE relation.relkind = 'm'
  UNION ALL
  SELECT format('routine-properties %s.%s(%s) defaults=%s strict=%s parallel=%s owner=%s acl=%s',
    n.nspname, p.proname, pg_get_function_identity_arguments(p.oid), pg_get_function_arguments(p.oid), p.proisstrict, p.proparallel,
    CASE WHEN p.proowner = (SELECT oid FROM pg_roles WHERE rolname = current_user) THEN '$OWNER' ELSE pg_get_userbyid(p.proowner) END,
    coalesce(replace(p.proacl::text, current_user, '$OWNER'), 'default')) FROM pg_proc p JOIN listed_schema n ON n.oid = p.pronamespace

)
SELECT line FROM manifest ORDER BY line COLLATE "C";
