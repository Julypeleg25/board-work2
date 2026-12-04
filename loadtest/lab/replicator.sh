#!/usr/bin/env bash
# Starts the synthetic lab replicator against the lab primary. The replicator is not part of this repository: its
# source is taken from the board-lab-replicator image and adapted to this schema in three places only
# (hornets live in zoo.hornet_main; a sync counter may be a timestamp or an integer; nothing else changes).
#   loadtest/lab/replicator.sh [extra docker -e NAME=value ...]
set -euo pipefail
WORK=${REPLICATOR_WORK_DIR:-$(cd "$(dirname "$0")" && pwd)/.replicator-src}
rm -rf "$WORK" && mkdir -p "$WORK"
SEED=$(docker create board-lab-replicator)
docker cp "$SEED":/app/replicator/src/. "$WORK" >/dev/null
docker rm "$SEED" >/dev/null

node - "$WORK" <<'PATCH'
const { readFileSync, writeFileSync } = require('node:fs');
const dir = process.argv[2];
const edit = (file, from, to) => {
  const path = `${dir}/${file}`;
  const text = readFileSync(path, 'utf8');
  if (!text.includes(from)) throw new Error(`replicator source changed: ${file}`);
  writeFileSync(path, text.replace(from, to));
};
edit('world.ts', `ids('zoo.hornet')`, `ids('zoo.hornet_main')`);
edit('streams/everywhere.ts', 'UPDATE zoo.hornet SET trumpet', 'UPDATE zoo.hornet_main SET trumpet');
// A sync counter only has to change; write a value of whatever type the column has.
edit(
  'tx.ts',
  "await c.query(`UPDATE ${s}.\"${table}_sync\" SET dataversion = nextval('herd.dataversion_a'), \"updatedAt\" = now()`);",
  `const type = (await c.query("SELECT data_type FROM information_schema.columns WHERE table_schema = $1 AND table_name = $2 AND column_name = 'dataversion'", [s, table + '_sync'])).rows[0].data_type;
      const value = type.startsWith('timestamp') ? 'clock_timestamp()' : type === 'integer' ? "(nextval('herd.dataversion_a') % 2000000000)::int" : "nextval('herd.dataversion_a')";
      await c.query(\`UPDATE \${s}."\${table}_sync" SET dataversion = \${value}, "updatedAt" = now()\`);`,
);
PATCH

docker rm -f herd-lab-replicator >/dev/null 2>&1 || true
docker run -d --name herd-lab-replicator --label herd.standalone.cluster=true --network herd-standalone-cluster-net \
  -p 127.0.0.1:9400:9400 -v "$WORK":/app/replicator/src:ro \
  -e PGHOST=herd-standalone-cluster-primary -e PGPORT=5432 -e PGUSER=postgres -e PGDATABASE=postgres \
  -e RATES_PROFILE=everywhere -e REPLICATOR_START_PAUSED=true "$@" board-lab-replicator >/dev/null
until curl -sf http://127.0.0.1:9400/status >/dev/null; do sleep 1; done
echo "replicator ready (paused): POST http://127.0.0.1:9400/resume to start writing"
