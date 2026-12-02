#!/bin/bash
# A PostgreSQL 14 primary with one streaming hot standby, for the freshness-fence tests.
# Usage: bash scripts/test-cluster.sh up | down
#   primary: postgres://postgres@127.0.0.1:55434/postgres   standby: postgres://postgres@127.0.0.1:55435/postgres
set -euo pipefail
IMAGE=${HERD_TEST_DB_IMAGE:-postgis/postgis:14-3.4}
NET=herd-cluster-net
PRIMARY=herd-cluster-primary
STANDBY=herd-cluster-standby
PRIMARY_PORT=${HERD_CLUSTER_PRIMARY_PORT:-55434}
STANDBY_PORT=${HERD_CLUSTER_STANDBY_PORT:-55435}

down() {
  docker rm -f "$PRIMARY" "$STANDBY" >/dev/null 2>&1 || true
  docker network rm "$NET" >/dev/null 2>&1 || true
}

wait_for() { # container, SQL that must print t
  for _ in $(seq 1 90); do
    docker exec -u postgres "$1" psql -Atc "$2" 2>/dev/null | grep -q t && return 0
    sleep 1
  done
  echo "timed out waiting for $1" >&2
  docker logs "$1" 2>&1 | tail -5 >&2
  return 1
}

case "${1:-}" in
  up)
    down
    docker network create "$NET" >/dev/null
    docker run -d --name "$PRIMARY" --network "$NET" -p "127.0.0.1:${PRIMARY_PORT}:5432" \
      -e POSTGRES_HOST_AUTH_METHOD=trust "$IMAGE" \
      -c wal_level=replica -c max_wal_senders=5 -c hot_standby=on >/dev/null
    wait_for "$PRIMARY" "select true"
    docker exec "$PRIMARY" bash -c "echo 'host replication all all trust' >> /var/lib/postgresql/data/pg_hba.conf"
    docker exec -u postgres "$PRIMARY" psql -qAtc "select pg_reload_conf(); select pg_create_physical_replication_slot('herd_standby', true);" >/dev/null
    for attempt in 1 2 3; do
      docker rm -f "$STANDBY" >/dev/null 2>&1 || true
      docker run -d --name "$STANDBY" --network "$NET" -p "127.0.0.1:${STANDBY_PORT}:5432" --user postgres \
        --entrypoint bash "$IMAGE" -c "
          D=/var/lib/postgresql/standby && rm -rf \$D &&
          pg_basebackup -h $PRIMARY -U postgres -D \$D -R -X stream -S herd_standby && chmod 700 \$D &&
          exec postgres -D \$D -c hot_standby=on -c listen_addresses='*'" >/dev/null
      wait_for "$STANDBY" "select pg_is_in_recovery()" && break
      echo "standby attempt $attempt failed" >&2
    done
    wait_for "$STANDBY" "select pg_is_in_recovery()"
    echo "primary: postgres://postgres@127.0.0.1:${PRIMARY_PORT}/postgres"
    echo "standby: postgres://postgres@127.0.0.1:${STANDBY_PORT}/postgres"
    ;;
  down)
    down
    echo "test cluster removed"
    ;;
  *)
    echo "usage: $0 up|down" >&2
    exit 1
    ;;
esac
