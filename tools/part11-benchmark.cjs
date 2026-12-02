/* Local synthetic algorithm measurements. Requires a disposable loopback DB with the fixture schema installed. */
const { execFileSync } = require('node:child_process');
const { mkdirSync, writeFileSync } = require('node:fs');
const { join, resolve, dirname } = require('node:path');
const Module = require('node:module');
const ts = require('typescript');
const knex = require('knex');
const { buildBoardStatement } = require('../packages/service/dist/board/query/board-query.sql');

const root = resolve(__dirname, '..');
const repo = resolve(root, '..');
const output = resolve(
  process.argv[2] ||
    (() => {
      throw new Error('Supply an evidence directory');
    })(),
);
const revision =
  process.argv[3] || execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repo, encoding: 'utf8' }).trim();
const url = process.env.HERD_PG_URL;
if (!url || !['localhost', '127.0.0.1'].includes(new URL(url).hostname))
  throw new Error('Set HERD_PG_URL to a disposable loopback database');
const baselineSource = execFileSync(
  'git',
  ['show', `${revision}:herd-board/packages/service/src/board-query/flat-sql.ts`],
  { cwd: repo, encoding: 'utf8' },
);
const baseline = new Module(join(root, 'packages/service/dist/board-query/part11-baseline.cjs'), module);
baseline.filename = baseline.id;
baseline.paths = Module._nodeModulePaths(dirname(baseline.filename));
baseline._compile(
  ts.transpileModule(baselineSource, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText,
  baseline.filename,
);
const presets = { foxIds: [], owlIds: [], boarIds: [] };
const db = knex({ client: 'pg', connection: url, pool: { min: 0, max: 1 } });

async function boardPlans(trx) {
  await trx.raw(`INSERT INTO board.eagle_row
    (kind,eagle_id,moose_id,fox_id,clan,fang,grove_rank)
    SELECT 0,100000+i,201,999,
      CASE WHEN i<=17000 THEN 'A' ELSE 'Z' END,
      CASE WHEN i<=7000 THEN 'first' ELSE 'second' END,60001-i
    FROM generate_series(1,60000) i`);
  await trx.raw('ANALYZE board.eagle_row');
  const results = [];
  for (const groupBy of [[], ['CLAN'], ['CLAN', 'FANG']]) {
    const query = {
      herdEnvironment: 'LOCAL',
      selection: { foxIds: ['999'] },
      filters: {},
      groupBy,
      sort: { field: 'GROVE_RANK', direction: 'ASC' },
      limit: 10000,
    };
    for (const [implementation, build] of [
      ['before', baseline.exports.buildBoardStatement],
      ['after', buildBoardStatement],
    ]) {
      const statement = build(query, presets);
      const plans = [];
      for (let sample = 0; sample < 3; sample += 1) {
        const read = await trx.raw(
          `EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) ${statement.sql}`,
          statement.bindings,
        );
        plans.push(read.rows[0]['QUERY PLAN'][0]);
      }
      const read = await trx.raw(statement.sql, statement.bindings);
      results.push({
        implementation,
        groupBy,
        samplesMs: plans.map((queryPlan) => queryPlan['Execution Time']),
        total: read.rows[0].total,
        included: read.rows[0].rows.length,
        firstId: read.rows[0].rows[0].id,
        jsonBytes: Buffer.byteLength(JSON.stringify(read.rows[0])),
        sql: statement.sql,
        bindings: statement.bindings,
        plans,
      });
      console.log(
        `${implementation} ${groupBy.join('/') || 'ungrouped'}: ${results.at(-1).samplesMs.join(', ')} ms`,
      );
    }
  }
  return results;
}

async function repairWrites(trx) {
  // Regular scratch table: TEMP/UNLOGGED tables would make WAL comparisons meaningless.
  // Transaction rollback removes it. No source/projector writes are performed by this microbenchmark.
  await trx.raw(
    'CREATE TABLE board.part11_repair_benchmark(id int PRIMARY KEY, eagle_ids bigint[], processed_count int DEFAULT 0)',
  );
  const results = [];
  for (const ids of [50000, 100000]) {
    for (const implementation of ['before', 'after']) {
      await trx.raw('TRUNCATE board.part11_repair_benchmark');
      await trx.raw(
        `INSERT INTO board.part11_repair_benchmark(id,eagle_ids)
        SELECT 1,array_agg(100000000000+i::bigint*104729) FROM generate_series(1,?) i`,
        [ids],
      );
      const start = await trx.raw('SELECT pg_current_wal_insert_lsn() AS lsn');
      const started = performance.now();
      await trx.raw('SAVEPOINT benchmark_run');
      let errorCode;
      try {
        await trx.raw(
          implementation === 'before'
            ? `DO $$ BEGIN FOR i IN 1..${ids / 50} LOOP
            UPDATE board.part11_repair_benchmark SET eagle_ids=eagle_ids[51:] WHERE id=1;
           END LOOP; END $$`
            : `DO $$ BEGIN FOR i IN 1..${ids / 50} LOOP
            UPDATE board.part11_repair_benchmark SET processed_count=processed_count+50 WHERE id=1;
           END LOOP; END $$`,
        );
      } catch (error) {
        errorCode = error.code;
        await trx.raw('ROLLBACK TO SAVEPOINT benchmark_run');
      }
      await trx.raw('RELEASE SAVEPOINT benchmark_run');
      const elapsedMs = performance.now() - started;
      const wal = await trx.raw(
        'SELECT pg_wal_lsn_diff(pg_current_wal_insert_lsn(),?::pg_lsn)::text AS bytes',
        [start.rows[0].lsn],
      );
      results.push({
        implementation,
        ids,
        slices: ids / 50,
        completed: !errorCode,
        errorCode,
        elapsedMs,
        walBytes: Number(wal.rows[0].bytes),
      });
      console.log(
        `repair ${implementation} ${ids}: ${elapsedMs.toFixed(1)} ms, ${wal.rows[0].bytes} WAL bytes`,
      );
    }
  }
  return results;
}

async function main() {
  const trx = await db.transaction();
  try {
    await trx.raw("SET LOCAL jit=off; SET LOCAL statement_timeout='60s'");
    const environment = (
      await trx.raw(
        "SELECT version(),current_setting('work_mem') AS work_mem,current_setting('shared_buffers') AS shared_buffers",
      )
    ).rows[0];
    const boards = await boardPlans(trx);
    const repair = await repairWrites(trx);
    mkdirSync(output, { recursive: true });
    writeFileSync(
      join(output, 'performance.json'),
      JSON.stringify(
        {
          baselineRevision: revision,
          node: process.version,
          environment,
          provenance:
            'Synthetic isolated DB; no application load, source-writer p99 or production sizing proof. Before and after grouped queries have different required semantics. Repair WAL isolates progress updates, not complete job execution.',
          boards,
          repair,
        },
        null,
        2,
      ) + '\n',
    );
  } finally {
    await trx.rollback();
    await db.destroy();
  }
}
main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
