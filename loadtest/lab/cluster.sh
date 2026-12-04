#!/usr/bin/env bash
# Lab database pair for the trigger-vs-aggregator comparison: a primary and a streaming standby, tuned like
# db-config.md and with pg_stat_statements preloaded (run-matrix.mjs requires it). Uses the same container names,
# network and ownership label as scripts/test-cluster.mjs, so `npm run cluster:down` removes it.
#   loadtest/lab/cluster.sh up        start the primary
#   loadtest/lab/cluster.sh standby   (re)create the standby from a base backup; run after loading the data
#   loadtest/lab/cluster.sh down
set -euo pipefail
PRIMARY=herd-standalone-cluster-primary
STANDBY=herd-standalone-cluster-standby
NETWORK=herd-standalone-cluster-net
LABEL=herd.standalone.cluster=true
IMAGE=${HERD_LAB_PG_IMAGE:-postgis/postgis:14-3.4}
SETTINGS=(-c wal_level=replica -c max_wal_senders=5 -c hot_standby=on -c shared_preload_libraries=pg_stat_statements
  -c pg_stat_statements.track=all -c max_connections=300 -c work_mem=4MB -c effective_cache_size=8GB
  -c effective_io_concurrency=200 -c random_page_cost=1.1 -c jit=on -c max_wal_size=8GB -c checkpoint_timeout=15min)
psql_primary() { docker exec "$PRIMARY" psql -X -qAt -h 127.0.0.1 -U postgres "$@"; }

case "${1:-}" in
  down)
    docker rm -f -v "$STANDBY" "$PRIMARY" 2>/dev/null || true
    docker network rm "$NETWORK" 2>/dev/null || true
    ;;
  up)
    docker network inspect "$NETWORK" >/dev/null 2>&1 || docker network create --label "$LABEL" "$NETWORK" >/dev/null
    docker run -d --name "$PRIMARY" --label "$LABEL" --network "$NETWORK" --shm-size=1g \
      -p "127.0.0.1:${HERD_CLUSTER_PRIMARY_PORT:-55434}:5432" -e POSTGRES_HOST_AUTH_METHOD=trust \
      -e POSTGRES_USER=postgres -e POSTGRES_DB=postgres \
      "$IMAGE" "${SETTINGS[@]}" -c shared_buffers=4GB >/dev/null
    # The image starts a temporary server during initialization, then the real one: wait for the listening one.
    until psql_primary -c 'SELECT 1' >/dev/null 2>&1; do sleep 1; done
    psql_primary -c "COMMENT ON DATABASE postgres IS 'herd-disposable-test'"
    docker exec "$PRIMARY" bash -c "echo 'host replication all all trust' >> /var/lib/postgresql/data/pg_hba.conf"
    psql_primary -c "SELECT pg_reload_conf()" -c "SELECT pg_create_physical_replication_slot('herd_standby', true)" >/dev/null
    echo "primary ready"
    ;;
  standby)
    docker rm -f -v "$STANDBY" 2>/dev/null || true
    docker run -d --name "$STANDBY" --label "$LABEL" --network "$NETWORK" --shm-size=1g \
      -p "127.0.0.1:${HERD_CLUSTER_STANDBY_PORT:-55435}:5432" --user postgres --entrypoint bash "$IMAGE" -c "set -e
        D=/var/lib/postgresql/standby
        if [ ! -f \$D/PG_VERSION ]; then
          pg_basebackup -h $PRIMARY -U postgres -D \$D -R -X stream -S herd_standby --checkpoint=fast
          chmod 700 \$D
        fi
        exec postgres -D \$D ${SETTINGS[*]} -c listen_addresses='*' -c shared_buffers=2GB -c hot_standby_feedback=on" >/dev/null
    until docker exec "$STANDBY" psql -X -qAt -U postgres -c 'SELECT pg_is_in_recovery()' 2>/dev/null | grep -q t; do
      [[ $(docker inspect -f '{{.State.Running}}' "$STANDBY") == true ]] || { docker logs --tail 5 "$STANDBY" >&2; exit 1; }
      sleep 2
    done
    echo "standby ready"
    ;;
  *)
    echo "Expected up, standby or down" >&2
    exit 1
    ;;
esac
