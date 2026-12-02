#!/usr/bin/env bash
# Discover every replica; never count failed/censored runs as passes. K6_BIN is a HOST executable.
set -euo pipefail
HERE=$(cd "$(dirname "$0")" && pwd)
exec node "$HERE/run-matrix.mjs" "${1:?before|after}" "${2:-.}" "${@:3}"
