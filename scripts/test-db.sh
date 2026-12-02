#!/usr/bin/env bash
set -euo pipefail
HERE=$(cd "$(dirname "$0")" && pwd)
exec node "$HERE/database.mjs" "${1:?up|down}"
