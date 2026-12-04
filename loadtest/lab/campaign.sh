#!/usr/bin/env bash
# The comparison campaign for whichever variant is installed: five load scenarios at the replicator's profile rates,
# then the 200-user scenario again with every write stream at ten times its rate, and once more with a bulk sync of
# 10% of the eagles plus a 2087-prey wolf burst in the middle. Soak scenarios run for SOAK_S (default 300 s here).
#   loadtest/lab/campaign.sh <label>
set -uo pipefail
LABEL=${1:?label, e.g. triggers or aggregator}
HERE=$(cd "$(dirname "$0")" && pwd)
export SOAK_S=${SOAK_S:-300}
"$HERE/run.sh" "$LABEL" 's01|s03|s04|s13|s14' normal || echo "normal campaign had failures"
DURATION_S=150 RAMP_S=20 "$HERE/run.sh" "$LABEL" 's03' x10 || echo "x10 run failed"
DURATION_S=150 RAMP_S=20 "$HERE/run.sh" "$LABEL" 's03' bulk || echo "bulk run failed"
curl -sf -X POST "${REPLICATOR_URL:-http://127.0.0.1:9400}/pause" >/dev/null
echo "campaign $LABEL finished"
