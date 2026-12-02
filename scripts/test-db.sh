#!/bin/bash
# Disposable PostgreSQL 14 (PostGIS image, as in the board lab) for the integration tests.
# Usage: bash scripts/test-db.sh up | down
set -euo pipefail
NAME=herd-board-test-db
PORT=${HERD_TEST_DB_PORT:-55433}
IMAGE=${HERD_TEST_DB_IMAGE:-postgis/postgis:14-3.4}

case "${1:-}" in
  up)
    docker rm -f "$NAME" >/dev/null 2>&1 || true
    docker run -d --name "$NAME" -e POSTGRES_HOST_AUTH_METHOD=trust -p "127.0.0.1:${PORT}:5432" "$IMAGE" >/dev/null
    ready=false
    for _ in $(seq 1 60); do
      if docker exec "$NAME" pg_isready -U postgres >/dev/null 2>&1; then
        ready=true
        break
      fi
      sleep 1
    done
    if [ "$ready" != true ]; then
      echo "test database did not become ready within 60 attempts: $NAME" >&2
      exit 1
    fi
    echo "test database ready: postgres://postgres@127.0.0.1:${PORT}/postgres"
    ;;
  down)
    docker rm -f "$NAME" >/dev/null 2>&1 || true
    echo "test database removed"
    ;;
  *)
    echo "usage: $0 up|down" >&2
    exit 1
    ;;
esac
