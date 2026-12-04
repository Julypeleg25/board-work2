#!/usr/bin/env bash
# run-matrix.mjs only runs from a clean commit whose revision is stamped on the pod image. This copies the current
# working tree (committed or not) into a sibling git worktree on a local throwaway branch and commits it there, so the
# main checkout and its branch are left alone.
#   loadtest/lab/snapshot.sh   -> prints the worktree path
set -euo pipefail
ROOT=$(cd "$(dirname "$0")/../.." && pwd)
RUN=${RUN_WORKTREE:-$ROOT-aggregator-run}
BRANCH=aggregator-stress-snapshot
if [[ ! -d "$RUN/.git" && ! -f "$RUN/.git" ]]; then
  git -C "$ROOT" worktree add -q -f -B "$BRANCH" "$RUN" HEAD
fi
rsync -a --delete --exclude .git --exclude node_modules --exclude dist --exclude '*.tsbuildinfo' \
  --exclude 'loadtest/results/*' --exclude 'loadtest/lab/.replicator-src' --exclude 'loadtest/lab/catalog' \
  --exclude .angular --exclude coverage "$ROOT/" "$RUN/"
git -C "$RUN" add -A
git -C "$RUN" diff --cached --quiet || git -C "$RUN" commit -q -m "Stress-test snapshot of the working tree (local, not for merge)"
echo "$RUN $(git -C "$RUN" rev-parse --short HEAD)"
