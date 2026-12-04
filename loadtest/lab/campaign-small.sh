#!/usr/bin/env bash
# The campaign the trigger / aggregator / coalescing-queue comparison was actually run with, sized to what one laptop
# can serve: 10 users and 50 users at the replicator's profile rates, then 50 users with every write stream at ten
# times its rate, and 50 users with a bulk sync of 10% of the eagles plus a 2087-prey wolf burst. 180 s per run, pods
# at 1536 MiB with no CPU cap (start them with HERD_CPU_LIMIT=0 HERD_MEMORY_LIMIT=1536m
# HERD_NODE_OPTIONS=--max-old-space-size=1075). campaign.sh is the full-size campaign (200 to 2000 users).
#   loadtest/lab/campaign-small.sh <label>
set -uo pipefail
LABEL=${1:?label, e.g. triggers or aggregator}
HERE=$(cd "$(dirname "$0")" && pwd)
export PERF_PROFILE=${PERF_PROFILE:-burst} PERF_MEMORY_MIB=${PERF_MEMORY_MIB:-1536} DURATION_S=${DURATION_S:-180}
"$HERE/run.sh" "$LABEL" 's01|s02' normal || echo "normal runs had failures"
"$HERE/run.sh" "$LABEL" 's02' x10 || echo "x10 run failed"
"$HERE/run.sh" "$LABEL" 's02' bulk || echo "bulk run failed"
curl -sf -X POST "${REPLICATOR_URL:-http://127.0.0.1:9400}/pause" >/dev/null
echo "campaign $LABEL finished"
