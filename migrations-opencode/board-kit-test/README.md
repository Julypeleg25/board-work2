# Board kit test

Runs the rendered Board kit against a disposable local PostgreSQL 14 with PostGIS and writes the source tables
through Sequelize. It is not part of the kit and is not handed over.

Needs Docker running and the image `postgis/postgis:14-3.4` already on the machine (nothing is pulled).

    npm install
    npm test

The test starts its own container `board-kit-test-db` on port 55441 and removes it at the end. Set
`KEEP_TEST_DATABASE=1` to keep it for a look afterwards; `npm run db:down` removes it.

After every step the test drains the queue and compares `board.eagle_row` with the result of `CALL board.rebuild()`.
The source tables are the local copy in `db/init`, with the names of `board-kit/names.herd.json`.
