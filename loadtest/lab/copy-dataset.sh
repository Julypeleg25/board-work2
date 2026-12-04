#!/usr/bin/env bash
# Copies the reference-size synthetic dataset from the old board-lab database (read-only there) into the lab
# primary, which must already carry the source schema (db/install-sequence.json "source"). Tables are copied column
# by column, so the few columns that were renamed or added since the old lab are mapped here.
set -euo pipefail
SOURCE=${SOURCE_CONTAINER:-board-lab-postgres-1}
TARGET=${TARGET_CONTAINER:-herd-standalone-cluster-primary}
from() { docker exec "$SOURCE" psql -X -qAt -U board -d board_lab "$@"; }
to() { docker exec -i "$TARGET" psql -X -q -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres "$@"; }

# copy <target table> <target columns> <source SELECT>
copy() {
  echo "copying $1"
  from -c "COPY ($3) TO STDOUT" | to -c "COPY $1 ($2) FROM STDIN"
}

# Columns present under the same name on both sides, quoted, in target order.
common() { # <schema> <table> [excluded column ...]
  local schema=$1 table=$2; shift 2
  local excluded; excluded=$(printf "'%s'," "$@" "")
  local target; target=$(to -At -c "SELECT string_agg(column_name, ',' ORDER BY ordinal_position)
    FROM information_schema.columns WHERE table_schema='$schema' AND table_name='$table'")
  from -c "SELECT string_agg(format('%I', column_name), ', ' ORDER BY array_position(string_to_array('$target', ','), column_name::text))
    FROM information_schema.columns WHERE table_schema='$schema' AND table_name='$table'
     AND column_name = ANY(string_to_array('$target', ',')) AND column_name <> ALL(ARRAY[${excluded}'']::text[])"
}

if [[ -z "${ONLY_EAGLES:-}" ]]; then
for table in moose mooseEssence otter fox boar owl wolf hawk elephant preset eaglePolicy eagleScore; do
  columns=$(common herd "$table")
  copy "herd.\"$table\"" "$columns" "SELECT $columns FROM herd.\"$table\""
done

columns=$(common herd badger)
copy herd.badger "$columns, \"mooseId\"" "SELECT $columns, \"mooseGlxId\" FROM herd.badger"

copy zoo.hornet_main 'id, trumpet' 'SELECT id, trumpet FROM zoo.hornet'
to -c 'REFRESH MATERIALIZED VIEW zoo.hornet'

fi

# Eagles: isUrgent became isTimeCritical (and required, like isGrazing), trailStepNumber became text, reducedEntity
# is new and required. The old
# lab had no attackableIds; they are filled with the refs of the badgers at the eagle's moose, so badger changes
# reach eagles as they would in production.
for table in eagle bankEagle; do
  columns=$(common herd "$table" trailStepNumber isGrazing)
  copy "herd.\"$table\"" "$columns, \"trailStepNumber\", \"isGrazing\", \"isTimeCritical\", \"reducedEntity\", \"attackableIds\"" \
    "SELECT $(echo "$columns" | sed 's/\("[^"]*"\|[a-zA-Z_]*\)/e.\1/g'), e.\"trailStepNumber\"::text, coalesce(e.\"isGrazing\", false),
            coalesce(e.\"isUrgent\", false), '{}'::jsonb,
            coalesce(refs.refs, '{}')
       FROM herd.\"$table\" e
       LEFT JOIN (SELECT \"mooseGlxId\", array_agg(ref ORDER BY ref) AS refs FROM herd.badger GROUP BY 1) refs
         ON refs.\"mooseGlxId\" = e.\"mooseId\""
done

to -c 'ANALYZE'
to -At -c "SELECT 'eagles ' || count(*) FROM herd.eagle" -c "SELECT 'with badger refs ' || count(*) FROM herd.eagle WHERE cardinality(\"attackableIds\") > 0"
