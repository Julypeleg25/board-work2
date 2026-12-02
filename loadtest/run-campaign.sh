#!/usr/bin/env bash
# Standalone planning is available; full synthetic writer/catalog restoration is deferred.
set -euo pipefail
HERE=$(cd "$(dirname "$0")" && pwd)
exec node "$HERE/run-matrix.mjs" "${1:-after}" "${2:-.}" "${@:3}"
