#!/usr/bin/env bash
# Run only on the approved private benchmark host with a representative, disposable board-lab database.
set -euo pipefail
HERE=$(cd "$(dirname "$0")" && pwd)
LAB=$(cd "$HERE/../.." && pwd)
cd "$LAB"
SOURCE_REVISION=$(git rev-parse HEAD)
export SOURCE_REVISION
export CAMPAIGN_ID=${CAMPAIGN_ID:-$(date -u +%Y%m%dT%H%M%SZ)}
export PERF_MEMORY_MIB=${PERF_MEMORY_MIB:-500}
export HERD_MEMORY_LIMIT="${PERF_MEMORY_MIB}m"
export HERD_NODE_OPTIONS="--max-old-space-size=$((PERF_MEMORY_MIB * 70 / 100))"
export HERD_REPLICAS=4 BOARD_API_REPLICAS=4 PERF_REPLICAS=4
export RESULTS_DIR=${RESULTS_DIR:-"$HERE/results"}
export K6_BIN=${K6_BIN:-k6}
mkdir -p "$RESULTS_DIR"
test -z "$(git status --porcelain)" || { echo 'Commit the source before starting the campaign'; exit 1; }
"$K6_BIN" version
docker info >/dev/null
ROOT=(docker compose --env-file "$LAB/.env" -f "$LAB/docker-compose.yml")
AFTER=(docker compose --env-file "$LAB/.env" -f "$HERE/deploy/docker-compose.yml")
BEFORE=(docker compose --env-file "$LAB/.env" -f "$LAB/docker-compose.yml" -f "$HERE/deploy/before-resources.yml")

# Only the explicitly named, unrelated disposable lab containers from the handoff.
for container in herd-board-test-db herd-cluster-primary herd-cluster-standby herd-lab-postgres; do
  if docker inspect "$container" >/dev/null 2>&1; then docker stop "$container"; fi
done
"${ROOT[@]}" stop board-api replicator
"${AFTER[@]}" stop herd-api
npm ci
(cd "$LAB/herd-board" && npm ci && npm run build)
"${BEFORE[@]}" build board-api replicator
"${ROOT[@]}" up -d --wait postgres
PG=$(docker ps --filter label=com.docker.compose.project=board-lab --filter label=com.docker.compose.service=postgres --format '{{.Names}}')
test -n "$PG"
# All lab API consumers and the synthetic writer are stopped during schema/build preparation.
# 20 does the initial rebuild/CLUSTER and clears only the board journal, never source data.
docker exec "$PG" sh -c 'exec psql -X -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB" -f /db/board/10-board-tables.sql -f /db/board/11-board-row-sync.sql -f /db/board/12-board-source-triggers.sql -f /db/board/13-board-maintenance.sql -f /db/board/14-board-source-indexes.sql -f /db/board/20-board-initial-build.sql' \
  >"$RESULTS_DIR/$CAMPAIGN_ID.schema.log" 2>&1
"${ROOT[@]}" up -d --no-deps replicator
node "$HERE/tools/injector.mjs" --lab-dir "$LAB" >"$RESULTS_DIR/$CAMPAIGN_ID.injector.log" 2>&1 &
INJECTOR_PID=$!
trap 'kill "$INJECTOR_PID" 2>/dev/null || true' EXIT
sleep 3

for PERF_PROFILE in floor burst; do
  export PERF_PROFILE
  if [ "$PERF_PROFILE" = floor ]; then export HERD_CPU_LIMIT=0.2; else export HERD_CPU_LIMIT=0; fi
  "${ROOT[@]}" stop board-api
  "${AFTER[@]}" up -d --build --force-recreate --wait herd-api herd-proxy
  node "$HERE/run-matrix.mjs" after .
  for FAILURE_CASE in pod-restart pg-restart writer-burst fanout slow-db; do
    FAILURE_CASE="$FAILURE_CASE" DURATION_S=180 node "$HERE/run-matrix.mjs" after '^s03-'
  done
  "${AFTER[@]}" stop herd-api
  "${BEFORE[@]}" up -d --force-recreate --wait board-api proxy
  node "$HERE/run-matrix.mjs" before '^s(01|02|03|04|13)-'
done
node "$HERE/report.mjs" --campaign "$CAMPAIGN_ID" --results "$RESULTS_DIR"
echo "Artifacts: $RESULTS_DIR ; campaign $CAMPAIGN_ID ; source $SOURCE_REVISION"
