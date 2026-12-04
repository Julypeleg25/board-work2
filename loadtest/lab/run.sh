#!/usr/bin/env bash
# One campaign of the trigger-vs-aggregator comparison: runs the selected scenarios through run-matrix.mjs against
# whichever variant is installed, and saves the replicator's per-transaction timings and the aggregator's counters
# next to the harness results.
#   loadtest/lab/run.sh <label> <scenario regex> [normal|x10|bulk]
#     normal  replicator at its profile rates
#     x10     every replicator stream at ten times its rate
#     bulk    profile rates, plus a bulk sync of 10% of the eagles and a 2087-prey wolf burst during the run
# Expects the lab cluster, the service stack (and the aggregator, for that variant), the replicator and the injector
# to be running. Extra environment (DURATION_S, SOAK_S, PROBE_EVERY_S, PERF_PROFILE ...) passes through.
set -euo pipefail
LABEL=${1:?label}
FILTER=${2:?scenario regex}
MODE=${3:-normal}
ROOT=$(cd "$(dirname "$0")/../.." && pwd)
REPLICATOR=${REPLICATOR_URL:-http://127.0.0.1:9400}
export HERD_PG_PRIMARY_URL=postgres://postgres@herd-standalone-cluster-primary:5432/postgres
export HERD_PG_URL=postgres://postgres@herd-standalone-cluster-standby:5432/postgres
export HERD_BENCHMARK_DATABASE_CONTAINER=herd-standalone-cluster-primary
# The compose stack joins the lab cluster's network (run-matrix.mjs recreates the proxy through compose).
export HERD_DATABASE_NETWORK=${HERD_DATABASE_NETWORK:-herd-standalone-cluster-net}
export CATALOG_DIR=${CATALOG_DIR:-$ROOT/loadtest/lab/catalog}
export REPLICATOR_URL=$REPLICATOR
export RESULTS_DIR=${RESULTS_DIR:-$ROOT/loadtest/results}
export CAMPAIGN_ID="$LABEL-$MODE"
export PROBE_EVERY_S=${PROBE_EVERY_S:-3}
mkdir -p "$RESULTS_DIR"

rates() { curl -sf "$REPLICATOR/status" | node -e "
  const rates = JSON.parse(require('fs').readFileSync(0, 'utf8')).rates;
  for (const [stream, rate] of Object.entries(rates)) console.log(stream, rate)"; }
scale() { # multiplies every stream rate
  rates | while read -r stream rate; do
    curl -sf -X POST "$REPLICATOR/rate?stream=$stream&value=$(node -e "console.log($rate * $1)")" >/dev/null
  done
}

curl -sf -X POST "$REPLICATOR/resume" >/dev/null
[[ "$MODE" == x10 ]] && scale 10
STARTED_MS=$(node -e 'console.log(Date.now())')
if [[ "$MODE" == bulk ]]; then
  ( sleep "${BULK_AFTER_S:-45}"
    curl -sf -X POST "$REPLICATOR/bulk?pct=10" >/dev/null
    sleep 20
    curl -sf -X POST "$REPLICATOR/burst-plan?size=2087" >/dev/null ) &
fi

STATUS=0
node "$ROOT/loadtest/run-matrix.mjs" after "$FILTER" || STATUS=$?

[[ "$MODE" == x10 ]] && scale 0.1
curl -sf "$REPLICATOR/status?since=$STARTED_MS" > "$RESULTS_DIR/$CAMPAIGN_ID.replicator-tx.json"
curl -sf http://127.0.0.1:9600/status > "$RESULTS_DIR/$CAMPAIGN_ID.aggregator.json" 2>/dev/null || rm -f "$RESULTS_DIR/$CAMPAIGN_ID.aggregator.json"
exit $STATUS
