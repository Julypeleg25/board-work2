# 008. The database service is one pod, with no leader election

**Status:** in force.
**Applies to:** `packages/board-db`.

## The decision

Everything that writes for the Board, apart from the triggers, is done by one small service, `board-db`,
that runs as **one pod**. For every reality, that pod installs and upgrades the `board` schema at its start, and then
runs two jobs: it drains the sync queue and trims the change log. It also reports, every minute, the Board's
triggers and indexes that are missing on the source tables. There is no leader election and no lock that
chooses which pod does the work.

## Why

**Nothing else can do this work.**

- The API service is connected to a read replica and cannot write.
- The replicator is many pods of several kinds. A timer inside it would run many times over.
- A migration tool that runs at another service's start applies migrations and runs no jobs afterwards.

**One pod needs nothing to choose a leader.** There is one drain for each reality because there is one
process.

**The work is small.** Each reality has a pool of at most two connections (`MAX_CONNECTIONS`), shared by the
two jobs and the report.

**The overlap of a rollout is safe for the jobs.** While the old and the new pod both run, the SQL functions of the
two jobs take their rows with `FOR UPDATE SKIP LOCKED`, so two callers take different rows and neither
waits for the rows of the other. The report only reads.

## The price

- **One pod is a single point.** While it is down or restarting, nothing drains the queue or trims the
  change log. Queued eagles stay stale on the boards until it is back. Changes that sync inside the
  writer's transaction are not affected.
- **A failure at start in one reality stops all of them,** because it ends the process. The realities are migrated one
  after another (`opr`, `drl`, `sim`): those before the failed one are already migrated and stay so, those after it
  are untouched, and no reality's queue is drained until a start succeeds.

## What breaks if you change it

- **A second pod that runs all the time:** the jobs do not corrupt data, for the reason above. Two things change.
  - Two pods that start at the same moment are not coordinated by the service. The second one either waits for the
    first and then finds nothing to do, or fails its start and finds nothing to do at its restart. In both cases it
    changes nothing (`docs/03-board-db-migrations-and-jobs.md` 4.3).
  - Every metric is reported by both pods, so a sum over the pods counts the same queue twice.
- **Moving the jobs into the API service:** it needs a connection to the primary that may write, which ends
  decision 005.
- **Moving the jobs into the replicator:** each of its pods runs them.
- **A process for each reality:** a failure in one reality no longer stops the others, at the price of
  three deployments to configure and watch.

More: `docs/03-board-db-migrations-and-jobs.md` sections 1, 7 and 10.
