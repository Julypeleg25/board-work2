import { createRequire } from 'node:module';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(new URL('../../packages/service/package.json', import.meta.url));
const knex = require('knex');
const connection = process.env.TEST_PG_URL ?? 'postgres://postgres@127.0.0.1:55433/postgres';
const target = new URL(connection);
if (!['127.0.0.1', 'localhost'].includes(target.hostname) || target.port !== '55433')
  throw new Error(
    'This write/rollback probe is restricted to the disposable test database on loopback:55433',
  );
const output = resolve(process.argv[2] ?? fileURLToPath(new URL('../../loadtest/results/component-plans.json', import.meta.url)));
const database = knex({ client: 'pg', connection, pool: { min: 0, max: 1 } });
let transaction;
try {
  transaction = await database.transaction();
  await transaction.raw(`INSERT INTO herd.eagle(id,"featherCode","mooseId","attackableIds")
    SELECT (900000+item)::text,md5('component-measure:'||item)::uuid::text,'201',
      ARRAY[CASE WHEN item % 1000=0 THEN 'r1' ELSE 'measure:'||item END]::varchar[]
    FROM generate_series(1,10000) AS generated(item)`);
  await transaction.raw('ANALYZE herd.eagle');
  const plans = {};
  const statements = {
    rejectedSiteFanout: `SELECT id FROM herd.eagle WHERE "mooseId"='201'`,
    correctedComponentFanout: `SELECT id FROM herd.eagle WHERE "attackableIds" && ARRAY['r1']::varchar[]`,
    componentDetails: `SELECT component.pelt FROM herd.badger component
      WHERE component.ref=ANY(ARRAY['r1','r2']::varchar[]) ORDER BY component.id`,
    sourceDocumentWrite: `UPDATE herd.badger SET pelt='{"measured":true}' WHERE ref='r1'`,
  };
  for (const [operation, statement] of Object.entries(statements)) {
    const result = await transaction.raw(`EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) ${statement}`);
    plans[operation] = result.rows[0]['QUERY PLAN'][0];
  }
  const report = {
    environment: 'Disposable loopback PostgreSQL; 10000 synthetic extra eagles; all mutations rolled back.',
    caveat:
      'The rejected site query has different and incorrect semantics. This measures eliminated fanout, not production parity or capacity.',
    plans,
  };
  await transaction.rollback();
  transaction = undefined;
  await database.raw('ANALYZE herd.eagle');
  mkdirSync(resolve(output, '..'), { recursive: true });
  writeFileSync(output, JSON.stringify(report, null, 2) + '\n');
  for (const [operation, plan] of Object.entries(plans))
    console.log(
      JSON.stringify({ operation, rows: plan.Plan['Actual Rows'], executionMs: plan['Execution Time'] }),
    );
} finally {
  if (transaction && !transaction.isCompleted()) await transaction.rollback();
  await database.destroy();
}
