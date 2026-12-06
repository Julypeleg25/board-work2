# Hasura migrations for the board install

Hasura CLI project (config v3, Hasura v2) that installs the board objects onto a database whose source tables
(`herd`, `zoo`) already exist. `default` is the assumed Hasura database source name: rename the
`migrations/default` directory if yours differs. `config.yaml` holds the `hasura init` defaults.

| Migration            | up                                                           | down                                                         |
| -------------------- | ------------------------------------------------------------ | ------------------------------------------------------------ |
| `board_source_index` | Board-owned GIN index on `herd.eagle("elephantIds")`         | Drops it only if the board install created it                |
| `board_install`      | Board schema, tables, row sync, source triggers, maintenance | Drops board triggers, views, routines, tables and the schema |

`board_install/up.sql` is generated from `db/install-sequence.json`. After changing a `db/board` file run
`npm run hasura:migrations`; `npm run test:database` fails while it is stale.

## What is deliberately not a migration

- **Initial build** (`db/board/20-board-initial-build.sql`). It calls procedures that commit between batches,
  which cannot run inside the transaction Hasura wraps a migration in. Run it through `psql` after
  `hasura migrate apply`; the board tables are empty until then. Then run
  `db/board/22-board-row-indexes.sql`, which creates the indexes on the filled flat table.
- **Concurrent index build.** `board_source_index` builds the index non-concurrently and blocks writes to
  `herd.eagle` meanwhile. On a busy database run `db/board/14-board-source-indexes.sql` through `psql` first;
  the migration then does nothing.
- **Source tables** (`db/init`). They are the local stand-in for the existing source schema.
- **Index tuning** (`db/board/21-board-source-index-tuning.sql`). Optional maintenance, not part of the install.

## Metadata

`metadata/` tracks the four board tables (`change_log`, `change_log_cleanup`, `eagle_row`, `eagle_sync_queue`) on
the `default` source, which connects through `HASURA_GRAPHQL_DATABASE_URL`. No permissions are defined, so only
the admin role can query them, and there are no relationships: the board tables have no foreign keys. The board
views and the source tables are not tracked.
