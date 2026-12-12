## Decisions already taken and facts already established

These come from the owner and from a review of the reference on PostgreSQL 14. Where any other text in these
materials conflicts with this section, this section wins. Do not reopen a decision; do report evidence from the
actual repository that contradicts one.

**Initial build**

1. `CLUSTER` is removed. It was not measured first. Rows are loaded in entity-id order.
2. The indexes on the flat table are created after the load, in the last migration (`board_finish_build`), which
   also runs the final validation and sets the ready marker. The indexes on the change log and the sync queue are
   created early, because those tables are written from the first trigger on.
3. The build does not truncate the change log. It advances the cleanup watermark, so a service that is already
   polling refetches everything.

**Source table replacement** (owner's description of production)

4. About once a month, replacement tables are built on the side and filled for about half an hour. The live tables
   are then dropped and the new ones take their names. The live tables are written to between replacements.
5. The replacement job can run SQL after the swap. It must run, outside a transaction:
   `CALL board.restore_after_source_replacement();`
   This puts the triggers back, restores the board-owned source index, recomputes every flat row and verifies the
   triggers. The service keeps running. Verify the job's role may execute it in the actual database.
6. No board view may depend on a source table. In the reference, `DROP TABLE` on the main source table failed
   because a health view selected from it; with `CASCADE` it would have dropped the view. The health view now reads
   through a function. Check the same for every board object in the actual repository.
7. Known and accepted for now: from the swap until the rebuild finishes, lists and search (flat table) can lag
   detail views (source tables read directly). New entities are missing from lists, removed ones still listed.
   How long depends on the rebuild time on real volumes, which must be measured before this is signed off.

**Concurrent relationship discovery**

8. The race is real and reproduced: two overlapping transactions change both ends of one relationship, each
   trigger misses the other's uncommitted row, and a flat row stays wrong with an empty queue.
9. A post-commit recheck of trigger lookups was built, verified, and then removed by the owner: it adds a write to
   every parent-table statement, and concurrent writers on related tables have not been shown to exist in
   production. **Do not implement post-commit discovery.** Instead measure whether the race occurs: run
   `board.count_stale_rows` between replacements and report what it finds. The rebuild after each replacement
   repairs any stale row.

**Scope of what was verified**

10. Everything in the reference was run on PostgreSQL 14 against a five-entity synthetic schema only: install,
    build, rollback and re-apply of all migrations, queue behaviour, and a simulated drop-and-recreate. Nothing was
    run against the actual schema, on real volumes, or through Hasura itself. No automated test was run.
11. The reference changes database function contracts that the service depends on. The required service changes
    are in `service/board-service-changes.patch` in the reference package; the database and the service must be
    deployed together.
