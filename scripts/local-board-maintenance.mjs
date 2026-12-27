// Local stand-in for the replicator's Board maintenance timer (migrations-opencode/board-kit/replicator/board-maintenance.ts):
// drains the eagle sync queue every 5 seconds and deletes expired change-log rows every hour, on the primary.
// The service itself is read-only, so without this nothing drains the queue in a local run.
//
//   node --env-file=.env.local scripts/local-board-maintenance.mjs
import { createRequire } from 'node:module';

const require = createRequire(new URL('../packages/service/package.json', import.meta.url));
const knex = require('knex');

const JOBS = [
  { statement: 'SELECT board.sync_queued_eagles(?) AS handled_rows', batchRows: 500, intervalMs: 5_000 },
  {
    statement: 'SELECT board.delete_expired_change_log_rows(?) AS handled_rows',
    batchRows: 10_000,
    intervalMs: 3_600_000,
  },
];

if (!process.env.HERD_PG_PRIMARY_URL) throw new Error('Set HERD_PG_PRIMARY_URL to the local primary');

const database = knex({
  client: 'pg',
  connection: {
    connectionString: process.env.HERD_PG_PRIMARY_URL,
    application_name: 'herd-local-board-maintenance',
  },
  pool: { min: 0, max: 2 },
});

for (const { statement, batchRows, intervalMs } of JOBS) {
  const run = async () => {
    try {
      let handledRows = batchRows;
      while (handledRows === batchRows) {
        const result = await database.raw(statement, [batchRows]);
        handledRows = Number(result.rows[0].handled_rows);
      }
    } catch (error) {
      console.error(`board maintenance failed: ${statement}`, error);
    }
    setTimeout(run, intervalMs);
  };
  void run();
}

console.log('Local board maintenance started');
