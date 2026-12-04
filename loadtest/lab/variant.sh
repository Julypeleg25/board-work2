#!/usr/bin/env bash
# Switches the lab primary to one board variant and builds the flat table from the current source data.
#   loadtest/lab/variant.sh triggers     source triggers maintain board.eagle_row (db/install-sequence.json "board")
#   loadtest/lab/variant.sh aggregator   no triggers; packages/aggregator maintains it ("boardAggregator")
# Stop the service pods, the aggregator and the replicator writes first: both builds assume a quiet source.
set -euo pipefail
VARIANT=${1:?triggers or aggregator}
ROOT=$(cd "$(dirname "$0")/../.." && pwd)
PRIMARY=herd-standalone-cluster-primary
URL=${HERD_PG_PRIMARY_URL:-postgres://postgres@127.0.0.1:55434/postgres}
run() { docker exec -i "$PRIMARY" psql -X -q -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres "$@"; }
files() { node -e "console.log(require('$ROOT/db/install-sequence.json')['$1'].join('\n'))"; }

case "$VARIANT" in
  triggers) SECTION=board ;;
  aggregator) SECTION=boardAggregator ;;
  *) echo "Expected triggers or aggregator" >&2; exit 1 ;;
esac

if [[ $(run -At -c "SELECT to_regnamespace('board') IS NOT NULL") == t ]]; then
  echo "removing the installed board"
  run < "$ROOT/db/board/99-board-uninstall.sql" >/dev/null
fi
for file in $(files "$SECTION"); do
  echo "installing $file"
  run < "$ROOT/$file" >/dev/null
done

echo "building board.eagle_row"
START=$(date +%s)
if [[ "$VARIANT" == triggers ]]; then
  run < "$ROOT/db/board/20-board-initial-build.sql" >/dev/null
else
  (cd "$ROOT" && HERD_PG_PRIMARY_URL="$URL" node packages/aggregator/dist/main.js build)
  # Same physical order as the trigger variant's initial build.
  run -c 'CLUSTER board.eagle_row USING eagle_row_fox' -c 'ANALYZE board.eagle_row'
fi
echo "built in $(( $(date +%s) - START ))s"
run -c 'VACUUM ANALYZE board.eagle_row' -c 'CREATE EXTENSION IF NOT EXISTS pg_stat_statements' -c 'SELECT pg_stat_statements_reset()' >/dev/null
run -At -c "SELECT 'variant=$VARIANT eagles=' || (SELECT count(*) FROM herd.eagle) || ' flat_rows=' || (SELECT count(*) FROM board.eagle_row)
  || ' flat_size=' || pg_size_pretty(pg_total_relation_size('board.eagle_row'))
  || ' board_triggers=' || (SELECT count(*) FROM pg_trigger t JOIN pg_proc p ON p.oid = t.tgfoid
                             WHERE NOT t.tgisinternal AND p.pronamespace = 'board'::regnamespace)"
