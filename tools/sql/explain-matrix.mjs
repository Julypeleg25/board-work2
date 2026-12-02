// EXPLAIN (ANALYZE, BUFFERS) of the flat board, count and options statements for the lab's golden boards, on the
// lab database (read-only transactions). Writes a markdown summary and the raw JSON plans.
//
//   node tools/sql/explain-matrix.mjs [--out ../docs/board-refactor/evidence/explain] [--keys G1,G5] [--repeat 3]
//
// Each cell runs `repeat` times and keeps the fastest (warm cache); the first run's buffers show the cold reads.
// Requires `npm run build` (service dist) and the board schema on the lab database.
import { createRequire } from 'node:module';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(new URL('../../packages/service/package.json', import.meta.url));
const { createDatabasePool } = require('./dist/database/database-pool.factory');
const { buildBoardStatement, buildCountStatement } = require('./dist/board/query/board-query.sql');
const { PresetExpander } = require('./dist/board-query/preset-expander');
const { FilterOptionsRepository } = require('./dist/board/filter-options/filter-options.repository');
const { normalizeBoardQuery } = require('@herd/contract');

const args = Object.fromEntries(
  process.argv
    .slice(2)
    .reduce(
      (pairs, arg, argumentIndex, all) =>
        arg.startsWith('--') ? [...pairs, [arg.slice(2), all[argumentIndex + 1]]] : pairs,
      [],
    ),
);
const labDir = resolve(args['lab-dir'] ?? fileURLToPath(new URL('../../..', import.meta.url)));
const outDir = resolve(args.out ?? join(labDir, 'docs/board-refactor/evidence/explain'));
const repeat = Number(args.repeat ?? 3);
const env = Object.fromEntries(
  readFileSync(join(labDir, '.env'), 'utf8')
    .split(/\r?\n/)
    .filter((line) => /^[A-Z_]+=/.test(line))
    .map((line) => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1).trim()]),
);
const db = createDatabasePool({
  url: `postgres://${env.POSTGRES_USER}:${encodeURIComponent(env.POSTGRES_PASSWORD)}@127.0.0.1:${env.PG_PORT ?? 15432}/${env.POSTGRES_DB}`,
  maxConnections: 2,
  acquireTimeoutMs: 30_000,
  statementTimeoutMs: 300_000,
  applicationName: 'eagles-bff-explain',
});
const presets = new PresetExpander(db);
const options = new FilterOptionsRepository(db, presets);

const golden = JSON.parse(readFileSync(join(labDir, 'tools/loadgen/golden-boards.json'), 'utf8')).boards;
const keys = args.keys ? new Set(args.keys.split(',')) : undefined;

function queryOf(input, limit, groupBy) {
  const selection = Object.fromEntries(
    Object.entries(input).filter(
      ([fieldName, fieldValue]) =>
        fieldName.endsWith('Ids') && Array.isArray(fieldValue) && fieldValue.length,
    ),
  );
  return normalizeBoardQuery({
    herdEnvironment: 'LOCAL',
    selection,
    filters: {},
    groupBy,
    sort: { field: 'EAGLE_ID', direction: 'ASC' },
    limit,
  });
}

/** Walks a JSON plan: index names used, sequential scans, sorts that spilled, temp blocks. */
function summarise(plan) {
  const indexes = new Set();
  const seqScans = new Set();
  let spilled = false;
  const walk = (node) => {
    if (node['Index Name']) indexes.add(node['Index Name']);
    if (node['Node Type'] === 'Seq Scan') seqScans.add(node['Relation Name']);
    if (node['Sort Space Type'] === 'Disk') spilled = true;
    for (const child of node.Plans ?? []) walk(child);
  };
  walk(plan.Plan);
  return {
    ms: plan['Execution Time'],
    planMs: plan['Planning Time'],
    hit: plan.Plan['Shared Hit Blocks'],
    read: plan.Plan['Shared Read Blocks'],
    temp: (plan.Plan['Temp Written Blocks'] ?? 0) + (plan.Plan['Temp Read Blocks'] ?? 0),
    indexes: [...indexes].sort(),
    seqScans: [...seqScans].sort(),
    spilled,
  };
}

async function explain(statement) {
  let best;
  let first;
  let raw;
  for (let i = 0; i < repeat; i++) {
    const rows = await db.transaction(
      (trx) =>
        trx.raw(`EXPLAIN (ANALYZE, BUFFERS, SETTINGS, FORMAT JSON) ${statement.sql}`, statement.bindings),
      { isolationLevel: 'repeatable read', readOnly: true },
    );
    const plan = rows.rows[0]['QUERY PLAN'][0];
    const summary = summarise(plan);
    if (!first) first = summary;
    if (!best || summary.ms < best.ms) {
      best = summary;
      raw = plan;
    }
  }
  return { ...best, coldRead: first.read, raw };
}

async function timeOptions(query) {
  let best = Infinity;
  for (let i = 0; i < repeat; i++) {
    const start = performance.now();
    await db.transaction(
      async (transaction) =>
        options.fetchFilterOptions(
          { herdEnvironment: 'LOCAL', selection: query.selection },
          transaction,
          await presets.expandPresetSelections(query.selection.presetIds, transaction),
        ),
      {
        isolationLevel: 'repeatable read',
        readOnly: true,
      },
    );
    best = Math.min(best, performance.now() - start);
  }
  return best;
}

mkdirSync(outDir, { recursive: true });
const lines = [
  '| Board | groupBy | limit | total | board ms | buffers hit/read (cold read) | temp | indexes | seq scans | count ms | options ms |',
  '|---|---|---:|---:|---:|---|---:|---|---|---:|---:|',
];
const rawPlans = {};
try {
  for (const board of golden) {
    if (keys && !keys.has(board.key)) continue;
    for (const groupBy of [board.input.groupBy ?? [], []]) {
      for (const limit of [500, 5000]) {
        if (groupBy.length === 0 && (board.input.groupBy ?? []).length === 0 && limit === 500) continue;
        const query = queryOf(board.input, limit, groupBy);
        const expanded = await presets.expand(query.selection.presetIds);
        const boardPlan = await explain(buildBoardStatement(query, expanded));
        const countPlan = await explain(buildCountStatement(query, expanded));
        const optionsMs = await timeOptions(query);
        const total = (
          await db.raw(
            buildCountStatement(query, expanded).sql,
            buildCountStatement(query, expanded).bindings,
          )
        ).rows[0].total;
        const cell = `${board.key}|${groupBy.join('+') || '-'}|${limit}`;
        rawPlans[cell] = { board: boardPlan.raw, count: countPlan.raw };
        lines.push(
          `| ${board.key} | ${groupBy.join('+') || '-'} | ${limit} | ${total} | ${boardPlan.ms.toFixed(1)} | ${boardPlan.hit}/${boardPlan.read} (${boardPlan.coldRead}) | ${boardPlan.temp} | ${boardPlan.indexes.join(', ') || '-'} | ${boardPlan.seqScans.join(', ') || '-'} | ${countPlan.ms.toFixed(1)} | ${optionsMs.toFixed(1)} |`,
        );
        console.log(lines.at(-1));
      }
    }
  }
} finally {
  await db.destroy();
}
const stamp = new Date().toISOString().replace(/[:.]/g, '-');
writeFileSync(
  join(outDir, `explain-${stamp}.md`),
  `# Flat statements on the lab database (${new Date().toISOString()})\n\nRepeat ${repeat}, fastest kept; cold read = shared blocks read on the first run.\n\n${lines.join('\n')}\n`,
);
writeFileSync(join(outDir, `explain-${stamp}.json`), JSON.stringify(rawPlans));
console.log(`written to ${outDir}`);
